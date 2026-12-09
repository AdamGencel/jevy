import { GitError } from "./errors.js";
import { checkDirectory, checkNothingHidden } from "./git/checks.js";
import { onDisk, readWorkingTree } from "./git/disk.js";
import {
  existsAt,
  indexReader,
  once,
  type Opened,
  readRef,
  unseenChanges,
} from "./git/opened.js";
import { parseRawDiff, untrackedChange } from "./git/output.js";
import { checkUnambiguous, findMergeBase } from "./git/refs.js";
import {
  DIFF,
  filterSettings,
  git,
  gitIn,
  listUntracked,
  SAFE_SETTINGS,
} from "./git/run.js";

// The interface the guard reads a repository through, its two readers, and
// `openGitRepo`. The parts `openGitRepo` is built from are in `git/`.

export {
  filterNames,
  hiddenPaths,
  parseNameStatus,
  parseRawDiff,
  treeHasBlob,
} from "./git/output.js";

/**
 * Access to the two versions of the repository. The analysis only sees this
 * interface, so it stays pure and is tested against an in-memory reader;
 * only the git implementation touches processes and the file system.
 */

export type ChangeStatus = "added" | "modified" | "deleted" | "renamed";

export interface FileChange {
  readonly status: ChangeStatus;
  /** Repository-relative path in the head version (the old path when deleted). */
  readonly path: string;
  /** Path in the base version; equal to `path` unless renamed. */
  readonly oldPath: string;
  /**
   * Which side holds a submodule (a gitlink, mode 160000) at the path
   * rather than a file: there is no text to read on that side. Absent when
   * neither does.
   */
  readonly gitlink?: "base" | "head" | "both";
}

export interface RepoReader {
  changes(): Promise<readonly FileChange[]>;
  /**
   * Text of `path` in the base version. Only for a path the reader has said
   * is there: one `changes()` named on that side, or one `existsInBase`
   * answered true for. For any other path a reader may answer null or may
   * fail (the git reader fails, the in-memory one answers null), so a
   * caller that does not know asks `existsInBase` first.
   */
  readBase(path: string): Promise<string | null>;
  /**
   * Text of `path` in the head version, under the same contract as
   * `readBase`. Null is also the answer for a path `changes()` named that
   * has gone from the working tree since. A path that is there but is not
   * a file (a FIFO, a device) fails: reading it could wait for ever.
   */
  readHead(path: string): Promise<string | null>;
  /**
   * Whether `path` is a file in the base version. The read methods are for
   * paths the diff named; this is for a path that may not be there at all,
   * such as the Jevy config, where "absent" is an answer and not a failure.
   */
  existsInBase(path: string): Promise<boolean>;
  /**
   * Whether `path` is a file in the head version. Fails for a path that is
   * there but is neither a file, a symlink nor a directory.
   */
  existsInHead(path: string): Promise<boolean>;
}

/**
 * A reader over two in-memory snapshots, for tests. `renames` maps a new
 * path to its old path, as `git diff -M` would report it.
 */
export function memoryReader(
  before: Readonly<Record<string, string>>,
  after: Readonly<Record<string, string>>,
  renames: Readonly<Record<string, string>> = {},
): RepoReader {
  const base = new Map(Object.entries(before));
  const head = new Map(Object.entries(after));
  const renamedFrom = new Map(Object.entries(renames));
  const renamedOld = new Set(renamedFrom.values());
  const paths = [...new Set([...base.keys(), ...head.keys()])].sort();
  const changes: FileChange[] = [];
  for (const path of paths) {
    const oldPath = renamedFrom.get(path);
    if (oldPath !== undefined) {
      changes.push({ status: "renamed", path, oldPath });
    } else if (renamedOld.has(path) && !head.has(path)) {
      continue;
    } else if (!head.has(path)) {
      changes.push({ status: "deleted", path, oldPath: path });
    } else if (!base.has(path)) {
      changes.push({ status: "added", path, oldPath: path });
    } else if (base.get(path) !== head.get(path)) {
      changes.push({ status: "modified", path, oldPath: path });
    }
  }
  return {
    changes: () => Promise.resolve(changes),
    readBase: (path) => Promise.resolve(base.get(path) ?? null),
    readHead: (path) => Promise.resolve(head.get(path) ?? null),
    existsInBase: (path) => Promise.resolve(base.has(path)),
    existsInHead: (path) => Promise.resolve(head.has(path)),
  };
}

export interface GitReaderOptions {
  /** Any directory inside the repository. */
  readonly cwd: string;
  readonly base: string;
  /** A ref, or undefined to read the working tree. */
  readonly head: string | undefined;
  /**
   * Compare against the common ancestor of `base` and `head` (of `base` and
   * HEAD when reading the working tree), not the tip of `base`. Otherwise a
   * test added to the target branch after a pull request branched looks
   * like a test the pull request removed.
   */
  readonly mergeBase?: boolean;
}

export interface GitRepo {
  readonly root: string;
  readonly reader: RepoReader;
  /** Full hash of the commit compared against, when `mergeBase` was asked for. */
  readonly mergeBase?: string;
  /**
   * Base against the index, when `reader` reads the working tree; absent
   * when two commits are compared. What is staged is what the next commit
   * holds, whatever is on disk: a weakening that is added and then undone
   * on disk is in no working-tree diff and would be committed unseen.
   */
  readonly index?: RepoReader;
  /**
   * Fails when git cannot vouch for `dir`, the directory the guard runs in
   * (repository-relative, "" for the root): git knows it under another
   * spelling; the config the guard would read there is a symbolic link; or,
   * when the working tree is read, it holds a Jevy config that git ignores
   * and that the loader would read before the one git reports. Each way the
   * guard would take its settings from something no diff shows. Absent for
   * a repository not read through git.
   */
  readonly checkDirectory?: (dir: string) => Promise<void>;
  /**
   * `reader`, made not to rely on git's own change detection for the files
   * the guard cares about; only when the working tree is read. Git decides
   * a file is unchanged from its timestamps and size, or from a monitor
   * program, and an agent can forge either. This compares the bytes on disk
   * of every base file `watched.matters` names with the base blob itself,
   * and reports a difference as a change whether or not git listed it. It
   * also lists, as added, the files git ignores that `watched.isTest`
   * names: Playwright and Vitest run an ignored test file all the same.
   */
  readonly watch?: (watched: Watched) => RepoReader;
}

/** What the guard compares or protects, for `GitRepo.watch`. */
export interface Watched {
  /** Whether a change at this repository-relative path is one the guard reports. */
  readonly matters: (path: string) => boolean;
  /** Whether a file at this path would be compared as a test. */
  readonly isTest: (path: string) => boolean;
}

/**
 * Open the repository around `cwd`. Every ref is checked to name a commit
 * first, so a typo is a clear error rather than an empty diff, and to name
 * only one (see `checkUnambiguous`). When the working tree is read, the
 * index must hide no file from git (see `checkNothingHidden`).
 */
export async function openGitRepo(options: GitReaderOptions): Promise<GitRepo> {
  const root = (
    await git(["rev-parse", "--show-toplevel"], options.cwd)
  ).trim();
  const repo = gitIn(root, [...SAFE_SETTINGS, ...(await filterSettings(root))]);
  const run = repo.run;
  const refs =
    options.head === undefined ? [options.base] : [options.base, options.head];
  for (const ref of refs) {
    try {
      await run(["rev-parse", "--verify", "--quiet", `${ref}^{commit}`]);
    } catch {
      throw new GitError(`unknown revision '${ref}'`);
    }
    await checkUnambiguous(repo, ref);
  }
  const { head } = options;
  if (head === undefined) {
    await checkNothingHidden(repo);
  }
  const mergeBase =
    options.mergeBase === true
      ? await findMergeBase(repo, options.base, head ?? "HEAD")
      : undefined;
  const base = mergeBase ?? options.base;

  const changes = once(async (): Promise<readonly FileChange[]> => {
    const tracked = parseRawDiff(
      await run([...DIFF, base, ...(head === undefined ? [] : [head]), "--"]),
    );
    if (head !== undefined) {
      return tracked;
    }
    // `git diff <base>` does not list untracked files. An agent's new test
    // file or new decision record is exactly what must not be missed.
    return [...tracked, ...(await listUntracked(run)).map(untrackedChange)];
  });
  const open: Opened = { root, run, base, head, changes };

  const reader: RepoReader = {
    changes,
    existsInBase: (path) => existsAt(open, base, path),
    existsInHead: async (path) =>
      head === undefined
        ? (await onDisk(root, path)) !== "absent"
        : existsAt(open, head, path),
    readBase: (path) => readRef(open, base, path),
    readHead: (path) =>
      head === undefined
        ? readWorkingTree(root, path)
        : readRef(open, head, path),
  };

  return {
    root,
    ...(mergeBase === undefined ? {} : { mergeBase }),
    ...(head === undefined
      ? {
          index: indexReader(open),
          watch: (watched: Watched): RepoReader => ({
            ...reader,
            changes: once(async () => {
              const listed = await changes();
              return [
                ...listed,
                ...(await unseenChanges(open, watched, listed)),
              ];
            }),
          }),
        }
      : {}),
    checkDirectory: (dir) => checkDirectory(open, dir),
    reader,
  };
}
