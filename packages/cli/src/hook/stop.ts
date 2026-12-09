import { join, resolve } from "node:path";
import type { CliResult } from "../cli.js";
import { findConfig, readConfigSettings } from "../guard/config-source.js";
import { UsageError } from "../guard/errors.js";
import { parseFlags, secondsFlag } from "./args.js";
import { configElsewhere, elsewhereText } from "./config.js";
import { within } from "./deadline.js";
import type { HookDeps } from "./deps.js";
import { parseHookInput } from "./input.js";
import {
  clearState,
  decide,
  loadState,
  saveState,
  signatureOf,
  statePath,
} from "./state.js";
import { clip, messageOf, printable } from "./text.js";
import { checksStage } from "./stop/checks.js";
import { guardStage, weakeningFailures } from "./stop/guard.js";
import {
  allow,
  block,
  listBody,
  MAX_BRIEF,
  MAX_COMMAND,
  MAX_FINDINGS,
} from "./stop/report.js";
import {
  plain,
  thrownFailure,
  unreadable,
  type Baseline,
  type Config,
  type Failure,
  type Progress,
  type Run,
  type StopOptions,
} from "./stop/run.js";
import { configStage, sessionBaseline } from "./stop/session.js";

/**
 * `jevy hook stop`: what a coding agent runs before it may say it is done.
 *
 * It runs the project's own checks and `jevy guard`. When anything fails it
 * exits 2, which Claude Code reads as "do not stop; here is why" and hands
 * stderr to the agent. It never exits 1, and it always answers within its
 * deadline: Claude Code treats any other exit code, and a hook it had to
 * cancel, as a hook error and lets the agent stop, so an accident here would
 * switch the hook off without anyone noticing.
 */

// This file holds the options, the order of the stages, the deadline and the
// decision to block or let go. The stages and the wording are in `stop/`.

const DEFAULT_TIMEOUT_SECONDS = 300;

/**
 * The time the whole hook may take. Claude Code cancels a hook at its
 * `timeout` and then lets the agent stop, so the hook has to block before
 * that: this must stay below the 1800 seconds `jevy hook print` gives the
 * stop hook, with room to spare for the hook to start and to write its
 * answer.
 */
export const DEFAULT_STOP_DEADLINE_SECONDS = 1500;

export const STOP_USAGE = `Usage: jevy hook stop [--base <ref>] [--timeout <seconds>] [--deadline <seconds>]
                      [--cwd <dir>]

A stop hook for a coding agent. Runs the commands listed under \`checks\` in
jevy.config.*, then \`jevy guard\`, and blocks the agent from finishing while
any of them fails. Reads the agent's hook input (JSON) on stdin; with none,
it runs the same checks once.

The guard compares the working tree with the main branch (--merge-base) and,
when \`jevy hook session-start\` recorded where the session began, with that
commit too, so that a change the agent has committed is still checked. A
jevy.config.* that differs from that commit (from HEAD when none was
recorded) blocks as well: a person must approve a change to the config.

  --base <ref>          Ref the branch is compared with. Default: ci.mainBranch
                        in the config; else the branch origin/HEAD points at;
                        else main; else master. origin/<branch> is used when
                        it exists, else <branch>.
  --timeout <seconds>   Time limit for each check command. Default: ${String(DEFAULT_TIMEOUT_SECONDS)}.
  --deadline <seconds>  Time limit for the whole hook. When it passes, what is
                        running is killed and the agent is blocked. Default:
                        ${String(DEFAULT_STOP_DEADLINE_SECONDS)}. Keep it below the timeout the agent gives the hook.
  --cwd <dir>           The project directory: the one with jevy.config.*.
                        Default: the current directory.

After two blocks in a row for the same failure, or six blocks in one turn,
the agent is allowed to stop and the person is told that the checks fail.

Exit codes: 0 the agent may stop, 2 blocked (the reason is on stderr) or a
usage error. Never 1.
`;

/**
 * How long the hook waits for its own state files once it knows the answer.
 * They are small files in the temp directory; if they hang, the hook blocks
 * without counting.
 */
const SETTLE_LIMIT_MS = 10_000;

/** Parse `jevy hook stop` arguments, or return "help". Throws `UsageError`. */
export function parseStopArgs(argv: readonly string[]): StopOptions | "help" {
  const flags = parseFlags(
    argv,
    new Set(["--base", "--timeout", "--deadline", "--cwd"]),
  );
  if (flags === "help") {
    return "help";
  }
  const base = flags.get("--base");
  if (base?.startsWith("-") === true) {
    throw new UsageError(`--base must not start with '-': ${base}`);
  }
  return {
    base,
    timeoutSeconds: secondsFlag(flags, "--timeout", DEFAULT_TIMEOUT_SECONDS),
    deadlineSeconds: secondsFlag(
      flags,
      "--deadline",
      DEFAULT_STOP_DEADLINE_SECONDS,
    ),
    cwd: flags.get("--cwd"),
  };
}

async function readConfig(
  projectDir: string,
  deps: HookDeps,
): Promise<Config | null> {
  const found = await findConfig(
    (path) => deps.readFile(join(projectDir, path)),
    "",
  );
  return found === null
    ? null
    : {
        path: found.path,
        settings: readConfigSettings(found.text, found.path),
      };
}

/**
 * Say so when the config is in another directory. The hook reads the config
 * of the directory it runs in; with none there it would run no check and
 * report nothing, which reads as "all checks pass".
 */
async function elsewhereStage(run: Run): Promise<void> {
  if (run.config !== null) {
    return;
  }
  run.progress.doing = "looking for a config in another directory";
  const found = await configElsewhere(run.projectDir, run.deps);
  if (found === null) {
    return;
  }
  const where = elsewhereText(run.projectDir, found);
  const cwd = printable(found.cwd);
  run.progress.failures.push(
    plain(
      "config:elsewhere",
      `${where}. The hook reads the config of the directory it runs in, so it ran no check. A person has to run the hook in the directory of the config: --cwd ${cwd}`,
      `${where}, so no check was run; the hook needs --cwd ${cwd}`,
    ),
  );
}

const STAGES = [elsewhereStage, checksStage, guardStage, configStage] as const;

/**
 * Find everything that failed, into `progress`. A stage that throws becomes
 * a failure of its own and does not hide what an earlier stage found. Once
 * the deadline has passed no further stage is started.
 */
async function findFailures(
  projectDir: string,
  options: StopOptions,
  deps: HookDeps,
  signal: AbortSignal,
  progress: Progress,
): Promise<void> {
  progress.doing = "reading the hook input";
  progress.input = parseHookInput(await stdinOf(deps));
  progress.doing = "reading the config";
  let config: Config | null;
  let baseline: Baseline;
  try {
    config = await readConfig(projectDir, deps);
    progress.configRead = true;
    if (config !== null && !unreadable(config, "checks")) {
      progress.unfinished = config.settings.checks ?? [];
    }
    progress.doing = "reading the record of where the session started";
    baseline = await sessionBaseline(
      projectDir,
      progress.input?.sessionId ?? null,
      deps,
    );
  } catch (error) {
    // Without the config neither the checks nor the main branch are known.
    progress.failures.push(thrownFailure(error));
    return;
  }
  const run: Run = {
    projectDir,
    options,
    deps,
    signal,
    progress,
    config,
    baseline,
  };
  for (const stage of STAGES) {
    if (signal.aborted) {
      return;
    }
    try {
      await stage(run);
    } catch (error) {
      progress.failures.push(thrownFailure(error));
    }
  }
}

/** One line for each check that did not finish. */
function checkLines(progress: Progress): string[] {
  if (!progress.configRead) {
    return ["not started: the checks (the config was not read)"];
  }
  const names = progress.unfinished.map((command) =>
    printable(clip(command, MAX_COMMAND)),
  );
  const [first, ...rest] = names;
  return progress.running && first !== undefined
    ? [
        `killed while it was running: ${first}`,
        ...rest.map((command) => `not started: ${command}`),
      ]
    : names.map((command) => `not started: ${command}`);
}

/**
 * The failure for a hook that ran out of time, naming what did not finish.
 * A check that was still running has not passed, and one that never started
 * has not either; nor has a guard comparison or the comparison of the
 * config. Every stage is named, so the list is never empty: the deadline
 * passes in one of them.
 */
function deadlineFailure(progress: Progress, seconds: number): Failure {
  const lines = [
    ...checkLines(progress),
    ...(progress.guardDone ? [] : ["not finished: jevy guard"]),
    ...(progress.configCompared
      ? []
      : [
          "not finished: the comparison of the config with the start of the session",
        ]),
  ];
  const limit = `${String(seconds)} s`;
  return {
    keys: [`deadline:${progress.doing}`],
    headline: `The hook ran out of time: its limit of ${limit} passed while it was ${progress.doing}. What did not finish has not passed:`,
    body: listBody(lines, MAX_FINDINGS),
    brief: [
      `the hook ran out of time (${limit}) while it was ${progress.doing}`,
      ...lines.slice(0, MAX_FINDINGS).map((line) => clip(line, MAX_BRIEF)),
    ],
  };
}

/**
 * Block, or let go when the agent is stuck. The count is per session and per
 * chain: `stop_hook_active` is false on the first attempt after a person's
 * message, and whatever an older chain left behind is ignored then.
 *
 * When the count cannot be read or saved, the hook blocks the first attempt
 * of a chain and lets the next one go, telling the person. Blocking every
 * time would never end: Claude Code's own cap on consecutive blocks starts
 * again whenever the agent calls a tool.
 */
async function settle(
  failures: readonly Failure[],
  path: string,
  stopHookActive: boolean,
  deps: HookDeps,
): Promise<CliResult> {
  if (failures.length === 0) {
    await clearState(deps.state, path);
    return { code: 0, stdout: "", stderr: "" };
  }
  const prior = stopHookActive ? await loadState(deps.state, path) : null;
  if (prior === "unusable") {
    return allow(failures, "state");
  }
  const signature = signatureOf(failures.flatMap((failure) => failure.keys));
  const decision = decide(prior, signature);
  if (decision.action === "allow") {
    await clearState(deps.state, path);
    return allow(failures, decision.why);
  }
  const saved = await saveState(deps.state, path, decision.next);
  return !saved && stopHookActive ? allow(failures, "state") : block(failures);
}

async function stdinOf(deps: HookDeps): Promise<string> {
  try {
    return await deps.readStdin();
  } catch {
    // No input is how a person runs it; the checks decide either way.
    return "";
  }
}

function usageFailure(error: unknown): CliResult {
  const usage = error instanceof UsageError ? `\n${STOP_USAGE}` : "";
  return {
    code: 2,
    stdout: "",
    stderr: `jevy hook stop: ${messageOf(error)}\n${usage}`,
  };
}

/**
 * Run `jevy hook stop`. Never throws and never exits 1. An error nobody
 * planned for blocks (exit 2): a hook that fails open would let the agent
 * finish with nothing checked.
 *
 * The work is raced against the deadline and is not waited for once the
 * deadline has passed, so a check, a git command or a file read that never
 * comes back cannot hold the hook until Claude Code cancels it. What had
 * failed by then is reported together with what did not finish. The state
 * files get a short limit of their own for the same reason.
 */
export async function runStop(
  argv: readonly string[],
  deps: HookDeps,
): Promise<CliResult> {
  try {
    const options = parseStopArgs(argv);
    if (options === "help") {
      return { code: 0, stdout: STOP_USAGE, stderr: "" };
    }
    const projectDir = resolve(deps.cwd, options.cwd ?? ".");
    const progress: Progress = {
      input: null,
      doing: "starting",
      failures: [],
      configRead: false,
      unfinished: [],
      running: false,
      guardDone: false,
      configCompared: false,
      reported: new Map(),
    };
    const deadlineMs = options.deadlineSeconds * 1000;
    const raced = await within(deadlineMs, (signal) =>
      findFailures(projectDir, options, deps, signal, progress),
    );
    // Copied: the abandoned work may still add to `progress`.
    const failures = raced.inTime
      ? [...progress.failures]
      : [
          ...progress.failures,
          ...weakeningFailures(progress),
          deadlineFailure(progress, options.deadlineSeconds),
        ];
    const { input } = progress;
    const settled = await within(Math.min(SETTLE_LIMIT_MS, deadlineMs), () =>
      settle(
        failures,
        statePath(deps.state.dir, projectDir, input?.sessionId ?? ""),
        input?.stopHookActive ?? false,
        deps,
      ),
    );
    if (settled.inTime) {
      return settled.value;
    }
    return failures.length === 0
      ? { code: 0, stdout: "", stderr: "" }
      : block(failures);
  } catch (error) {
    return usageFailure(error);
  }
}
