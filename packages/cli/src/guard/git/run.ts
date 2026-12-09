import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { GitError } from "../errors.js";
import { filterNames, nulSeparated } from "./output.js";

/**
 * Running git for the guard, with the settings that stop a repository from
 * changing what git reports or from running a program of its own.
 */

const execFileAsync = promisify(execFile);

/** Big enough for any source file a test suite would hold. */
const MAX_BUFFER = 256 * 1024 * 1024;

export function stderrOf(error: unknown): string {
  if (
    typeof error === "object" &&
    error !== null &&
    "stderr" in error &&
    typeof error.stderr === "string" &&
    error.stderr.trim() !== ""
  ) {
    return error.stderr.trim().split("\n")[0] ?? "";
  }
  return error instanceof Error ? error.message : String(error);
}

/**
 * Settings given on every git command line, so that git runs no program
 * the repository configures and trusts no cache an agent could forge:
 * - `core.fsmonitor`: a program git asks which files changed. It runs
 *   repository code, and by answering "none" it hides any edit.
 * - `core.hooksPath`: a directory with no hooks in it. No command the guard
 *   runs should start a hook, but `git diff` can rewrite the index, and
 *   writing the index starts `post-index-change`.
 * - `core.untrackedCache`: a record in the index of which directories
 *   hold no untracked files, which an agent could forge.
 * Clean and smudge filters are switched off per repository (see
 * `filterSettings`); `diff.external` by `--no-ext-diff`; textconv only runs
 * for patches, which the guard never asks for.
 */
export const SAFE_SETTINGS: readonly string[] = [
  "-c",
  "core.fsmonitor=false",
  "-c",
  `core.hooksPath=${process.platform === "win32" ? "NUL" : "/dev/null"}`,
  "-c",
  "core.untrackedCache=false",
];

/**
 * Run git with an argument array: no shell, so refs and paths are never
 * interpreted, and with pathspecs taken literally. `settings` go before
 * the command (see `SAFE_SETTINGS`). Callers reject refs that start with
 * `-` before getting here.
 * Rejects with whatever `execFile` rejects with.
 */
async function execGit(
  args: readonly string[],
  cwd: string,
  settings: readonly string[] = SAFE_SETTINGS,
): Promise<string> {
  const { stdout } = await execFileAsync("git", [...settings, ...args], {
    cwd,
    encoding: "utf8",
    maxBuffer: MAX_BUFFER,
    env: {
      ...process.env,
      GIT_TERMINAL_PROMPT: "0",
      GIT_PAGER: "cat",
      // A path given to git is a path. Without this a leading `:` is
      // pathspec magic and `*` a wildcard, so `:x/jevy.config.ts` would name
      // some other file or none.
      GIT_LITERAL_PATHSPECS: "1",
      // `git replace` makes one commit read as another everywhere. An agent
      // could replace the base with a commit that already holds its change.
      GIT_NO_REPLACE_OBJECTS: "1",
      // Nothing the guard runs needs to write the index.
      GIT_OPTIONAL_LOCKS: "0",
    },
  });
  return stdout;
}

/** `execGit`, with any failure turned into a `GitError`. */
export async function git(
  args: readonly string[],
  cwd: string,
  settings: readonly string[] = SAFE_SETTINGS,
): Promise<string> {
  try {
    return await execGit(args, cwd, settings);
  } catch (error) {
    throw new GitError(`git ${args[0] ?? ""} failed: ${stderrOf(error)}`);
  }
}

/** Git, run in one repository with one set of settings. */
export interface Git {
  /** The output, or a `GitError`. */
  readonly run: (args: readonly string[]) => Promise<string>;
  /** The output, or whatever `execFile` rejects with. */
  readonly exec: (args: readonly string[]) => Promise<string>;
}

export function gitIn(root: string, settings: readonly string[]): Git {
  return {
    run: (args) => git(args, root, settings),
    exec: (args) => execGit(args, root, settings),
  };
}

/**
 * Settings that switch off every filter driver git's config defines. A
 * clean filter is a program git runs on a working-tree file before it
 * compares it, so it runs repository code and can make an edited file read
 * as the committed one. Off, git compares the bytes on disk; a file stored
 * through a filter (git-lfs) then reads as changed, which is the safe side.
 * A driver that is not configured does nothing, so only configured ones
 * need this. A name `-c` cannot carry (one with `=`) is refused.
 */
export async function filterSettings(root: string): Promise<readonly string[]> {
  let output = "";
  try {
    output = await execGit(
      ["config", "-z", "--get-regexp", "^filter\\."],
      root,
    );
  } catch (error) {
    // `git config --get-regexp` exits 1 when nothing matches.
    if (codeOf(error) !== 1) {
      throw new GitError(`git config failed: ${stderrOf(error)}`);
    }
  }
  return filterNames(output).flatMap((name) => {
    if (name.includes("=")) {
      throw new GitError(
        `the filter driver "${name}" has a name with "=" in it, so the guard cannot switch it off for its own run. Rename the driver and run again.`,
      );
    }
    return ["clean=", "smudge=", "process=", "required=false"].flatMap(
      (setting) => ["-c", `filter.${name}.${setting}`],
    );
  });
}

/** The `code` of a failed file-system call or child process, if it has one. */
export function codeOf(error: unknown): unknown {
  return typeof error === "object" && error !== null && "code" in error
    ? error.code
    : undefined;
}

/**
 * `--raw` for the modes, which say when a path is a submodule.
 * `--ignore-submodules=dirty` compares the commit a submodule is at and
 * never looks inside it: that would run git in the submodule, under a
 * config of its own. It also overrides any `ignore` setting that would hide
 * a submodule whose commit changed.
 */
export const DIFF = [
  "diff",
  "--raw",
  "-M",
  "-z",
  "--no-color",
  "--no-ext-diff",
  "--ignore-submodules=dirty",
];

const UNTRACKED = ["ls-files", "--others", "--exclude-standard", "-z"];

export const IGNORED = [
  "ls-files",
  "--others",
  "--ignored",
  "--exclude-standard",
  "-z",
];

export async function listUntracked(run: Git["run"]): Promise<string[]> {
  return nulSeparated(await run(UNTRACKED));
}
