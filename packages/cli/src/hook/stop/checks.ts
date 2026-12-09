import type { CommandResult } from "../shell.js";
import { clip, messageOf, printable } from "../text.js";
import { BRIEF_COMMAND, MAX_COMMAND, outputBody } from "./report.js";
import { plain, timeIsUp, unreadable, type Failure, type Run } from "./run.js";

/** The stage of `jevy hook stop` that runs the project's own checks. */

function checkStatus(result: CommandResult, timeoutSeconds: number): string {
  if (result.timedOut) {
    return `timed out after ${String(timeoutSeconds)} s`;
  }
  return result.code === null ? "no exit code" : `exit ${String(result.code)}`;
}

function checkFailure(
  command: string,
  status: string,
  output: string,
): Failure {
  return {
    keys: [`check:${command}`],
    headline: `Check failed (${status}): ${printable(clip(command, MAX_COMMAND))}`,
    body: outputBody(output),
    brief: [`check: ${printable(clip(command, BRIEF_COMMAND))} (${status})`],
    bulk: true,
  };
}

async function runCheck(command: string, run: Run): Promise<Failure | null> {
  const { timeoutSeconds } = run.options;
  let result: CommandResult;
  try {
    result = await run.deps.runCommand(command, {
      cwd: run.projectDir,
      timeoutMs: timeoutSeconds * 1000,
      signal: run.signal,
    });
  } catch (error) {
    return checkFailure(command, "could not be run", messageOf(error));
  }
  return result.code === 0 && !result.timedOut
    ? null
    : checkFailure(command, checkStatus(result, timeoutSeconds), result.output);
}

/**
 * Run every check, in the order the config lists them, and keep going after
 * one fails: the agent then sees every failure at once, where stopping at
 * the first would cost it one blocked attempt for each. Once the deadline
 * has passed no further check is started.
 */
export async function checksStage(run: Run): Promise<void> {
  const { config, progress } = run;
  if (config === null) {
    return;
  }
  if (unreadable(config, "checks")) {
    progress.failures.push(
      plain(
        "checks:unreadable",
        `The hook cannot read \`checks\` in ${config.path}. It must be a list of string literals, so that the hook can read it without running the config. The config is a protected path: ask the maintainer to fix it.`,
        `\`checks\` in ${config.path} is not a list of string literals, so no check was run`,
      ),
    );
    return;
  }
  const commands = config.settings.checks ?? [];
  for (const [index, command] of commands.entries()) {
    if (timeIsUp(run)) {
      return;
    }
    progress.unfinished = commands.slice(index);
    progress.running = true;
    progress.doing = `running the check ${printable(clip(command, MAX_COMMAND))}`;
    const failure = await runCheck(command, run);
    if (timeIsUp(run)) {
      // Killed by the deadline: it is reported as unfinished, not failed.
      return;
    }
    progress.running = false;
    if (failure !== null) {
      progress.failures.push(failure);
    }
  }
  progress.unfinished = [];
}
