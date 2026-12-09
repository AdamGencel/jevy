import type { CliResult } from "../../cli.js";
import { clip, printable } from "../text.js";
import {
  findingBrief,
  findingLine,
  listBody,
  MAX_FINDINGS,
  MAX_TITLE,
  outputBody,
} from "./report.js";
import {
  plain,
  shortHash,
  timeIsUp,
  unreadable,
  type Failure,
  type GuardFinding,
  type Progress,
  type Reported,
  type Run,
} from "./run.js";

/** The stage of `jevy hook stop` that runs `jevy guard` and reads its findings. */

/** Tried in this order when neither the config nor origin/HEAD names a branch. */
const FALLBACK_BRANCHES = ["main", "master"] as const;

/** The branches that may be the default one, most likely first. */
async function defaultBranches(run: Run): Promise<readonly string[]> {
  const named = run.config?.settings.mainBranch ?? null;
  if (named !== null) {
    return [named];
  }
  const remote = await run.deps.git.originHead(run.projectDir);
  return remote === null || FALLBACK_BRANCHES.some((name) => name === remote)
    ? FALLBACK_BRANCHES
    : [remote, ...FALLBACK_BRANCHES];
}

/**
 * The ref the branch is compared with, or the reason there is none.
 *
 * `ci.mainBranch` when the config sets it; else what the remote calls its
 * default branch; else `main`, then `master`. For each, the remote branch
 * first: the local one is often behind it, and tests merged since would
 * then look like tests this change removed. A ref that does not exist is
 * never handed to the guard, so the reason can name every ref that was
 * tried and the two ways to settle it.
 */
async function baseRef(run: Run): Promise<string | Failure> {
  const { config, options, deps, projectDir } = run;
  if (options.base !== undefined) {
    return options.base;
  }
  if (config !== null && unreadable(config, "ci.mainBranch")) {
    // Guessing `main` here could compare with the wrong branch and pass.
    return plain(
      "main-branch:unreadable",
      `The hook cannot read \`ci.mainBranch\` in ${config.path}, so it cannot tell which branch to compare with. It must be a string literal, or the hook must be given --base <ref>. The config is a protected path: ask the maintainer to fix it.`,
      `\`ci.mainBranch\` in ${config.path} is not a string literal, so the branch was not compared with the main branch`,
    );
  }
  const branches = await defaultBranches(run);
  const tried: string[] = [];
  for (const branch of branches) {
    for (const ref of [`origin/${branch}`, branch]) {
      if (await deps.refExists(ref, projectDir)) {
        return ref;
      }
      tried.push(printable(clip(ref, MAX_TITLE)));
    }
  }
  const fix =
    "give the hook --base <ref>, or set ci.mainBranch in jevy.config.*";
  return plain(
    "main-branch:missing",
    `The hook cannot tell which branch to compare with: none of ${tried.join(", ")} exists in this repository. A person has to ${fix}.`,
    `no branch to compare with: none of ${tried.join(", ")} exists; ${fix}`,
  );
}

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function weakeningFinding(value: unknown): GuardFinding | null {
  if (!isRecord(value) || value["severity"] !== "weakening") {
    return null;
  }
  const { kind, file, test, line, message } = value;
  if (typeof kind !== "string" || typeof file !== "string") {
    return null;
  }
  const titles = Array.isArray(test)
    ? test.filter((title): title is string => typeof title === "string")
    : [];
  return {
    kind,
    file,
    test: titles.length === 0 ? null : titles.join(" > "),
    line: typeof line === "number" ? line : null,
    message: typeof message === "string" ? message : "",
  };
}

/**
 * The weakening findings in the guard's `--json` report, or null when the
 * text is not such a report. The hook reads the JSON as data and checks every
 * field: it does not trust the shape, so a change to the report cannot make
 * the hook throw.
 */
function weakeningFindings(stdout: string): GuardFinding[] | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(stdout);
  } catch {
    return null;
  }
  if (!isRecord(parsed) || !Array.isArray(parsed["findings"])) {
    return null;
  }
  const out: GuardFinding[] = [];
  for (const entry of parsed["findings"] as readonly unknown[]) {
    const finding = weakeningFinding(entry);
    if (finding !== null) {
      out.push(finding);
    }
  }
  return out;
}

/** One run of the guard: what it compares with, and how to name it. */
interface Comparison {
  /** The rest of "since ...". */
  readonly since: string;
  readonly argv: readonly string[];
  /** Prefix of this comparison's failure keys. */
  readonly key: string;
  /** Goes after "jevy guard could not run", to say which run it was. */
  readonly what: string;
}

function weakeningFailure(reported: readonly Reported[]): Failure {
  const findings = reported.map((entry) => entry.finding);
  const since = [...new Set(reported.flatMap((entry) => [...entry.since]))]
    .map((name) => `since ${printable(name)}`)
    .join(" and ");
  const count =
    findings.length === 1
      ? "1 weakening change"
      : `${String(findings.length)} weakening changes`;
  const brief = findings.slice(0, MAX_FINDINGS).map(findingBrief);
  const more = findings.length - brief.length;
  return {
    keys: findings.map(
      (finding) =>
        `guard:${JSON.stringify([finding.kind, finding.file, finding.test])}`,
    ),
    headline: `jevy guard found ${count} ${since}:`,
    body: listBody(findings.map(findingLine), MAX_FINDINGS),
    brief:
      more > 0
        ? [...brief, `jevy guard: and ${String(more)} more weakening changes`]
        : brief,
  };
}

/** The guard's own first line of error text, for the message to the person. */
function firstLine(text: string): string {
  const line =
    text
      .split("\n")
      .map((part) => part.trim())
      .find((part) => part !== "") ?? "";
  return line.replace(/^jevy guard: /, "");
}

type GuardOutcome =
  | { readonly findings: readonly GuardFinding[] }
  | { readonly failure: Failure };

/**
 * What one run of the guard means: its weakening findings, or the failure
 * to report when its answer is anything but a readable report.
 */
function readGuard(result: CliResult, comparison: Comparison): GuardOutcome {
  if (result.code === 0) {
    return { findings: [] };
  }
  const findings = result.code === 1 ? weakeningFindings(result.stdout) : null;
  if (findings !== null && findings.length > 0) {
    return { findings };
  }
  const output = result.stderr.trim() === "" ? result.stdout : result.stderr;
  const since = printable(comparison.since);
  if (result.code === 1) {
    // Weakening, in a form this hook cannot read. Still weakening.
    return {
      failure: {
        keys: [`${comparison.key}:weakening`],
        headline: `jevy guard found weakening changes since ${since}:`,
        body: outputBody(output),
        brief: [`jevy guard: weakening changes since ${since}`],
      },
    };
  }
  // The guard's own words go to the person too: "could not run" alone does
  // not tell them that, say, the base ref is missing.
  const said = printable(firstLine(output));
  const ran = `jevy guard could not run${comparison.what} (exit ${String(result.code)})`;
  return {
    failure: {
      keys: [`${comparison.key}:could-not-run`],
      headline: `${ran}:`,
      body: outputBody(output),
      brief: [said === "" ? ran : `${ran}: ${said}`],
    },
  };
}

/**
 * Run the guard on the working tree: against the merge base with the main
 * branch, and against the commit the session started from.
 *
 * The first comparison is the pull request's view. It cannot see a commit
 * made in the session when the branch it compares with is the one the agent
 * commits to (work on `main` with no remote), or when that ref has been
 * moved up to `HEAD`. The second comparison starts from a commit the agent
 * cannot move, so it sees them. A finding both report is listed once.
 *
 * `--json` is asked for because the hook needs each finding's kind, file and
 * test to tell one failure from another; the human report would have to be
 * scraped.
 */
export async function guardStage(run: Run): Promise<void> {
  const { baseline, deps, progress, projectDir } = run;
  const comparisons: Comparison[] = [];
  const base = await baseRef(run);
  if (typeof base === "string") {
    comparisons.push({
      since: base,
      argv: ["--base", base, "--merge-base", "--cwd", projectDir, "--json"],
      key: "guard",
      what: "",
    });
  } else {
    progress.failures.push(base);
  }
  if (baseline.kind === "commit") {
    comparisons.push({
      since: `the session's start (${shortHash(baseline.commit)})`,
      argv: ["--base", baseline.commit, "--cwd", projectDir, "--json"],
      key: "guard:session",
      what: " on what this session committed",
    });
  } else if (baseline.kind === "lost") {
    progress.failures.push(baseline.failure);
  }
  for (const comparison of comparisons) {
    if (timeIsUp(run)) {
      return;
    }
    progress.doing = `running jevy guard against ${printable(comparison.since)}`;
    const outcome = readGuard(
      await deps.guard(comparison.argv, run.signal),
      comparison,
    );
    if ("failure" in outcome) {
      progress.failures.push(outcome.failure);
      continue;
    }
    for (const finding of outcome.findings) {
      const id = JSON.stringify(finding);
      const entry = progress.reported.get(id) ?? {
        finding,
        since: new Set<string>(),
      };
      entry.since.add(comparison.since);
      progress.reported.set(id, entry);
    }
  }
  if (timeIsUp(run)) {
    return;
  }
  progress.guardDone = true;
  progress.failures.push(...weakeningFailures(progress));
  progress.reported.clear();
}

/** The findings gathered so far as one failure; nothing when there are none. */
export function weakeningFailures(progress: Progress): Failure[] {
  return progress.reported.size === 0
    ? []
    : [weakeningFailure([...progress.reported.values()])];
}
