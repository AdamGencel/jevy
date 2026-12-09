import { join } from "node:path";
import { CONFIG_FILENAMES } from "../../guard/config-source.js";
import type { HookDeps } from "../deps.js";
import { loadStart, startPath } from "../state.js";
import { printable } from "../text.js";
import { plain, shortHash, type Baseline, type Run } from "./run.js";

/**
 * What `jevy hook stop` compares with the start of the session: the commit
 * the session began at, and the Jevy config as it was then.
 */

/**
 * Where this session started, from the record `jevy hook session-start`
 * left under the repository's top level. A record that cannot be read, or
 * that names a commit the repository no longer has, is a failure: reading
 * either as "no record" would let an agent hide its commits by damaging the
 * file or rewriting history. So is a repository whose top level git cannot
 * name, since the record cannot be looked for.
 */
export async function sessionBaseline(
  projectDir: string,
  sessionId: string | null,
  deps: HookDeps,
): Promise<Baseline> {
  if (sessionId === null) {
    return { kind: "none" };
  }
  const top = await deps.git.topLevel(projectDir);
  if (top === null) {
    // Outside a repository there is nothing to compare; the guard says so.
    return (await deps.git.head(projectDir)) === null
      ? { kind: "none" }
      : {
          kind: "lost",
          failure: plain(
            "session-start:no-root",
            "The hook cannot find the root of the repository, so it cannot find its record of where this session started. A person has to look at what changed.",
            "the hook cannot find the root of the repository, so what the session committed was not checked",
          ),
        };
  }
  const record = await loadStart(
    deps.state,
    startPath(deps.state.dir, top, sessionId),
  );
  if (record.kind === "none") {
    return record;
  }
  if (record.kind === "unusable") {
    return {
      kind: "lost",
      failure: plain(
        "session-start:unusable",
        `The hook cannot read its record of where this session started (${printable(record.why)}), so it cannot check what the session committed. A person has to look at what changed.`,
        `the hook's record of where the session started cannot be read (${printable(record.why)}), so what the session committed was not checked`,
      ),
    };
  }
  if (!(await deps.refExists(record.commit, projectDir))) {
    const hash = shortHash(record.commit);
    return {
      kind: "lost",
      failure: plain(
        "session-start:missing",
        `The commit this session started from (${hash}) no longer exists in the repository, so jevy guard cannot check what the session committed. History was rewritten or the repository was replaced: a person has to look at what changed.`,
        `the commit the session started from (${hash}) no longer exists, so what the session committed was not checked`,
      ),
    };
  }
  return record;
}

/** Line endings are git's business (`core.autocrlf`), not a change to the config. */
function sameText(a: string, b: string): boolean {
  return a.replaceAll("\r\n", "\n") === b.replaceAll("\r\n", "\n");
}

function changeOf(then: string | null, now: string | null): string | null {
  if (then === null) {
    return now === null ? null : "added";
  }
  if (now === null) {
    return "removed";
  }
  return sameText(then, now) ? null : "changed";
}

/**
 * Block when a `jevy.config.*` in the project directory is not what it was
 * when the session started, whatever the guard says.
 *
 * The config decides what this hook runs and what it compares with: an
 * agent that edits `checks` or `ci.mainBranch` through a shell command, and
 * commits the edit, would otherwise pick the rules it is judged by. The
 * config is compared as text, read from git and from the disk; it is never
 * imported. With no record of the session's start the comparison is with
 * `HEAD`, which still catches an edit that is not committed.
 */
export async function configStage(run: Run): Promise<void> {
  const { baseline, deps, progress, projectDir } = run;
  progress.doing = "comparing the config with the start of the session";
  const commit =
    baseline.kind === "commit"
      ? baseline.commit
      : await deps.git.head(projectDir);
  if (commit === null) {
    // No commit to compare with: not a repository, or nothing committed
    // yet. The guard has already said so.
    progress.configCompared = true;
    return;
  }
  const changed: string[] = [];
  for (const name of CONFIG_FILENAMES) {
    const then = await deps.git.readAt(commit, name, projectDir);
    const now = await deps.readFile(join(projectDir, name));
    const change = changeOf(then, now);
    if (change !== null) {
      changed.push(`${name} (${change})`);
    }
  }
  progress.configCompared = true;
  if (changed.length === 0) {
    return;
  }
  const reason =
    "the Jevy config changed in this session; a person must approve that change";
  const what = `${changed.join(", ")} since ${shortHash(commit)}`;
  progress.failures.push({
    keys: changed.map((entry) => `config-changed:${entry}`),
    headline: `The work is blocked because ${reason}: ${what}. Put the config back as it was and ask the maintainer to make the change.`,
    body: null,
    brief: [`${reason}: ${what}`],
  });
}
