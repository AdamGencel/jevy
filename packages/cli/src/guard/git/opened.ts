import type { FileChange, RepoReader, Watched } from "../git.js";
import { stateOnDisk } from "./disk.js";
import {
  indexHasBlob,
  nulSeparated,
  parseRawDiff,
  treeEntries,
  treeHasBlob,
} from "./output.js";
import { DIFF, type Git, IGNORED } from "./run.js";

/** One opened repository: what its readers share, and the reads built on it. */

/** Run `make` once, however often the result is asked for. */
export function once<T>(make: () => Promise<T>): () => Promise<T> {
  let made: Promise<T> | undefined;
  return () => (made ??= make());
}

/** What the readers and the checks of one opened repository share. */
export interface Opened {
  readonly root: string;
  /** Git in this repository. Rejects with a `GitError`. */
  readonly run: Git["run"];
  /** The commit compared against: the merge base when one was asked for. */
  readonly base: string;
  /** A ref, or undefined when the working tree is read. */
  readonly head: string | undefined;
  /** What git lists as changed, asked once. */
  readonly changes: () => Promise<readonly FileChange[]>;
}

// `cat-file` rather than `show`: plumbing applies no textconv driver or
// other repository-configured filter, so the bytes are the committed ones.
// A failure is an error, never "file absent": the diff already said the
// file exists, and treating a failed read as absent would hide weakening.
export function readRef(
  open: Opened,
  ref: string,
  path: string,
): Promise<string> {
  return open.run(["cat-file", "blob", `${ref}:${path}`]);
}

// `ls-tree` rather than trying to read: it exits 0 with no output when
// the path is absent, so absence and a git failure stay apart. The path
// is taken literally, never as a pattern (see `execGit`).
export function lsTree(
  open: Opened,
  ref: string,
  path: string,
): Promise<string> {
  return open.run(["ls-tree", "-z", "--full-tree", ref, "--", path]);
}

export async function existsAt(
  open: Opened,
  ref: string,
  path: string,
): Promise<boolean> {
  return treeHasBlob(await lsTree(open, ref, path), path);
}

/** Base against the index (see `GitRepo.index`). */
export function indexReader(open: Opened): RepoReader {
  const { base, run } = open;
  return {
    // Unmerged paths are left out (`--diff-filter=u`): they have no staged
    // version to read, and nothing can be committed while they are there.
    changes: once(async () =>
      parseRawDiff(
        await run([...DIFF, "--cached", "--diff-filter=u", base, "--"]),
      ),
    ),
    existsInBase: (path) => existsAt(open, base, path),
    readBase: (path) => readRef(open, base, path),
    existsInHead: async (path) =>
      indexHasBlob(await run(["ls-files", "-s", "-z", "--", path]), path),
    // `:0:` and not `:`: a path that starts `1:` would read as stage 1.
    readHead: (path) => run(["cat-file", "blob", `:0:${path}`]),
  };
}

/**
 * Base files that `watched.matters` names and whose bytes on disk differ
 * from the base blob though git listed no change; then ignored files that
 * `watched.isTest` names, as added.
 */
export async function unseenChanges(
  open: Opened,
  watched: Watched,
  listed: readonly FileChange[],
): Promise<readonly FileChange[]> {
  const { base, root, run } = open;
  const known = new Set(
    listed.flatMap((change) => [change.path, change.oldPath]),
  );
  const format = (await run(["rev-parse", "--show-object-format"])).trim();
  const out: FileChange[] = [];
  const entries = treeEntries(
    await run(["ls-tree", "-r", "-z", "--full-tree", base]),
  );
  for (const entry of entries) {
    if (
      entry.type !== "blob" ||
      known.has(entry.path) ||
      !watched.matters(entry.path)
    ) {
      continue;
    }
    const state = await stateOnDisk(root, entry, format);
    if (state !== "same") {
      out.push({ status: state, path: entry.path, oldPath: entry.path });
    }
  }
  for (const path of nulSeparated(await run(IGNORED))) {
    if (!path.endsWith("/") && !known.has(path) && watched.isTest(path)) {
      out.push({ status: "added", path, oldPath: path });
    }
  }
  return out;
}
