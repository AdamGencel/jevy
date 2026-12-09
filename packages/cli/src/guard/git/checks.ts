import { join } from "node:path";
import { CONFIG_FILENAMES } from "../config-source.js";
import { GitError } from "../errors.js";
import { configsOnDisk, fold, loadRank, onDisk, spelledAs } from "./disk.js";
import { existsAt, lsTree, type Opened } from "./opened.js";
import {
  hiddenPaths,
  nulSeparated,
  SYMLINK_MODE,
  treeEntry,
  treeEntryType,
} from "./output.js";
import { type Git, listUntracked } from "./run.js";

/** The checks that fail when git cannot vouch for what the guard would read. */

/** How many hidden paths the message names before it counts the rest. */
const MAX_HIDDEN_LISTED = 10;

/**
 * Fail when the index tells git not to look at a file. `git diff` trusts
 * the flag, so a weakened test marked assume-unchanged or skip-worktree is
 * in no diff. A sparse checkout sets skip-worktree for good reasons, but
 * the guard cannot tell those from a file hidden on purpose.
 */
export async function checkNothingHidden(repo: Git): Promise<void> {
  const hidden = hiddenPaths(await repo.run(["ls-files", "-v", "-z"]));
  if (hidden.length === 0) {
    return;
  }
  const more = hidden.length - MAX_HIDDEN_LISTED;
  throw new GitError(
    `the guard cannot check a working tree with hidden files. Git is told not to look at these (assume-unchanged or skip-worktree, which a sparse checkout also sets): ${hidden
      .slice(0, MAX_HIDDEN_LISTED)
      .join(
        ", ",
      )}${more > 0 ? ` and ${String(more)} more` : ""}. Clear the flags (git update-index --no-assume-unchanged --no-skip-worktree <path>), or compare commits with --head HEAD.`,
  );
}

/** Fail when git knows `dir` (not the root) under another spelling. */
async function checkSpelling(open: Opened, dir: string): Promise<void> {
  const { base, head, run } = open;
  if (treeEntryType(await lsTree(open, base, dir), dir) === "tree") {
    return;
  }
  const allFiles = ["ls-tree", "-r", "-z", "--name-only", "--full-tree"];
  const known = [
    ...nulSeparated(await run([...allFiles, base])),
    ...(head === undefined ? [] : nulSeparated(await run([...allFiles, head]))),
    ...nulSeparated(await run(["ls-files", "-z"])),
    ...(await listUntracked(run)),
  ];
  if (known.some((path) => path.startsWith(`${dir}/`))) {
    return;
  }
  const folded = dir.split("/").map(fold);
  for (const path of known) {
    const other = spelledAs(folded, path);
    if (other !== null) {
      // On a disk that ignores case the directory opens under either
      // name, but git's paths carry only one: under the other, no config
      // is found and no glob matches.
      throw new GitError(
        `the directory the guard runs in is "${dir}" on disk, but git knows it as "${other}", so the guard cannot tell which files are in it. Give the two the same spelling (rename the directory back, or rename it in git with git mv) and run again.`,
      );
    }
  }
}

/**
 * Fail when `dir` holds a Jevy config on disk that is neither in base nor
 * in the changes (git ignores it) and that the loader tries no later than
 * the first config git does report. The loader would run it, yet no diff
 * will ever show it. One the loader never reaches, such as a compiled
 * `jevy.config.js` beside a tracked `jevy.config.ts`, is left alone.
 */
async function checkConfigsSeen(open: Opened, dir: string): Promise<void> {
  const onDiskNames = await configsOnDisk(join(open.root, dir));
  const unseen: string[] = [];
  let firstSeen: number = CONFIG_FILENAMES.length;
  for (const name of onDiskNames) {
    const path = dir === "" ? name : `${dir}/${name}`;
    const seen =
      (await existsAt(open, open.base, path)) ||
      (await open.changes()).some((change) => change.path === path);
    if (seen) {
      firstSeen = Math.min(firstSeen, loadRank(name));
    } else {
      unseen.push(path);
    }
  }
  const shadowing = unseen.find(
    (path) => loadRank(path.slice(path.lastIndexOf("/") + 1)) <= firstSeen,
  );
  if (shadowing !== undefined) {
    throw new GitError(
      `${shadowing} is on disk but git does not report it: git ignores it, or knows it under another spelling. The guard cannot see changes to a config git ignores. Stop ignoring the file (or remove it) and run again.`,
    );
  }
}

/** The mode of `path` at `ref`, or null when it holds no file there. */
async function modeAt(
  open: Opened,
  ref: string,
  path: string,
): Promise<string | null> {
  const entry = treeEntry(await lsTree(open, ref, path), path);
  return entry?.type === "blob" ? entry.mode : null;
}

/**
 * Whether the config at `path` on the side the guard reads is a symbolic
 * link, or null when that side has no config there.
 */
async function linkAt(
  open: Opened,
  side: "base" | "head",
  path: string,
): Promise<boolean | null> {
  const { base, head, root } = open;
  if (side === "head" && head === undefined) {
    const kind = await onDisk(root, path);
    return kind === "absent" ? null : kind === "symlink";
  }
  const mode = await modeAt(
    open,
    side === "base" ? base : (head ?? base),
    path,
  );
  return mode === null ? null : mode === SYMLINK_MODE;
}

/**
 * Fail when the config the guard would read in `dir` is a symbolic link.
 * Git stores a link as its target's path, so its text is not the
 * config's, and the file it points to can change while the link does not.
 */
async function checkConfigNotLink(open: Opened, dir: string): Promise<void> {
  for (const side of ["base", "head"] as const) {
    for (const name of CONFIG_FILENAMES) {
      const path = dir === "" ? name : `${dir}/${name}`;
      const link = await linkAt(open, side, path);
      if (link === true) {
        throw new GitError(
          `${path} is a symbolic link. The guard reads the config as a file, not through a link, because the file a link points to can change while the link does not. Commit the config itself in this directory and run again.`,
        );
      }
      if (link === false) {
        return;
      }
    }
  }
}

/** Fail when git cannot vouch for `dir` (see `GitRepo.checkDirectory`). */
export async function checkDirectory(open: Opened, dir: string): Promise<void> {
  if (dir !== "") {
    await checkSpelling(open, dir);
  }
  await checkConfigNotLink(open, dir);
  if (open.head === undefined) {
    await checkConfigsSeen(open, dir);
  }
}
