import type { ChangeStatus, FileChange } from "../git.js";

/** Readers of what git prints. Pure: nothing here runs git or touches the disk. */

/**
 * Parse `git diff --name-status -z` output. With `-z` paths are never quoted,
 * so names with tabs, quotes or non-ASCII characters come through unchanged.
 * A copy is reported as an added file: its source is still there.
 */
export function parseNameStatus(output: string): FileChange[] {
  const tokens = output.split("\u0000");
  const changes: FileChange[] = [];
  let index = 0;
  while (index < tokens.length) {
    const status = tokens[index] ?? "";
    if (status === "") {
      index += 1;
      continue;
    }
    const letter = status.charAt(0);
    if (letter === "R" || letter === "C") {
      const oldPath = tokens[index + 1] ?? "";
      const path = tokens[index + 2] ?? "";
      changes.push(
        letter === "R"
          ? { status: "renamed", path, oldPath }
          : { status: "added", path, oldPath: path },
      );
      index += 3;
      continue;
    }
    const path = tokens[index + 1] ?? "";
    const kind: ChangeStatus =
      letter === "A" ? "added" : letter === "D" ? "deleted" : "modified";
    changes.push({ status: kind, path, oldPath: path });
    index += 2;
  }
  return changes;
}

const GITLINK_MODE = "160000";

function gitlinkSide(
  oldMode: string | undefined,
  newMode: string | undefined,
): FileChange["gitlink"] {
  const base = oldMode === GITLINK_MODE;
  const head = newMode === GITLINK_MODE;
  if (base && head) {
    return "both";
  }
  if (base || head) {
    return base ? "base" : "head";
  }
  return undefined;
}

/**
 * Parse `git diff --raw -z` output: what `parseNameStatus` reads, plus the
 * modes, which say when a side is a submodule. Each entry is
 * `:<old mode> <new mode> <old id> <new id> <status>` and then one path, or
 * two for a rename or copy.
 */
export function parseRawDiff(output: string): FileChange[] {
  const tokens = output.split("\u0000");
  const changes: FileChange[] = [];
  let index = 0;
  while (index < tokens.length) {
    const meta = tokens[index] ?? "";
    if (!meta.startsWith(":")) {
      index += 1;
      continue;
    }
    const [oldMode, newMode, , , status = ""] = meta.slice(1).split(" ");
    const gitlink = gitlinkSide(oldMode, newMode);
    const link = gitlink === undefined ? {} : { gitlink };
    const letter = status.charAt(0);
    if (letter === "R" || letter === "C") {
      const oldPath = tokens[index + 1] ?? "";
      const path = tokens[index + 2] ?? "";
      changes.push(
        letter === "R"
          ? { status: "renamed", path, oldPath, ...link }
          : { status: "added", path, oldPath: path, ...link },
      );
      index += 3;
      continue;
    }
    const path = tokens[index + 1] ?? "";
    const kind: ChangeStatus =
      letter === "A" ? "added" : letter === "D" ? "deleted" : "modified";
    changes.push({ status: kind, path, oldPath: path, ...link });
    index += 2;
  }
  return changes;
}

/** One entry of `git ls-tree` output. */
export interface TreeEntry {
  readonly mode: string;
  /** blob, tree or commit. */
  readonly type: string;
  readonly object: string;
  readonly path: string;
}

/** The entries of `git ls-tree -z` output. */
export function treeEntries(output: string): readonly TreeEntry[] {
  return output.split("\u0000").flatMap((entry) => {
    // `<mode> <type> <object>\t<path>`: only the path can hold a tab.
    const tab = entry.indexOf("\t");
    if (tab === -1) {
      return [];
    }
    const [mode = "", type = "", object = ""] = entry.slice(0, tab).split(" ");
    return [{ mode, type, object, path: entry.slice(tab + 1) }];
  });
}

/** The entry `git ls-tree -z` output gives `path` itself, or null. */
export function treeEntry(output: string, path: string): TreeEntry | null {
  return treeEntries(output).find((entry) => entry.path === path) ?? null;
}

/** The type `git ls-tree -z` output gives `path` itself: blob, tree, commit, or null. */
export function treeEntryType(output: string, path: string): string | null {
  return treeEntry(output, path)?.type ?? null;
}

/**
 * Whether `git ls-tree -z` output lists `path` itself as a file. A symlink
 * counts (git stores it as a blob); a directory or a submodule does not.
 */
export function treeHasBlob(output: string, path: string): boolean {
  return treeEntryType(output, path) === "blob";
}

/**
 * Whether `git ls-files -s -z` output lists `path` itself as a file at stage
 * 0. A submodule does not count, and neither does an unmerged entry: its
 * stages are 1 to 3 and `:0:<path>` cannot be read.
 */
export function indexHasBlob(output: string, path: string): boolean {
  return output.split("\u0000").some((entry) => {
    // `<mode> <object> <stage>\t<path>`.
    const tab = entry.indexOf("\t");
    const [mode, , stage] = entry.slice(0, tab).split(" ");
    return (
      tab !== -1 &&
      entry.slice(tab + 1) === path &&
      mode !== "160000" &&
      stage === "0"
    );
  });
}

/**
 * The paths in `git ls-files -v -z` output that carry a flag telling git not
 * to look at the file: a lower-case tag is assume-unchanged, `S` is
 * skip-worktree, `s` is both. `git diff` reports no change for such a file
 * whatever is on disk.
 */
export function hiddenPaths(output: string): string[] {
  return output
    .split("\u0000")
    .filter((entry) => {
      const tag = entry.charAt(0);
      return (
        entry.charAt(1) === " " && (tag === "S" || tag !== tag.toUpperCase())
      );
    })
    .map((entry) => entry.slice(2));
}

/**
 * The names of the filter drivers git's config defines, in `git config -z
 * --get-regexp` output (`filter.<name>.<key>\n<value>` entries).
 */
export function filterNames(output: string): readonly string[] {
  const names = new Set<string>();
  for (const entry of output.split("\u0000")) {
    const key = entry.split("\n")[0] ?? "";
    const last = key.lastIndexOf(".");
    if (key.startsWith("filter.") && last > "filter.".length) {
      names.add(key.slice("filter.".length, last));
    }
  }
  return [...names];
}

export function nulSeparated(output: string): string[] {
  return output.split("\u0000").filter((path) => path !== "");
}

/**
 * An untracked path from `git ls-files --others` as a change. A path that
 * ends in `/` is a repository nested inside this one, which git does not
 * look into: a submodule in all but name.
 */
export function untrackedChange(path: string): FileChange {
  return path.endsWith("/")
    ? {
        status: "added",
        path: path.slice(0, -1),
        oldPath: path.slice(0, -1),
        gitlink: "head",
      }
    : { status: "added", path, oldPath: path };
}

export const SYMLINK_MODE = "120000";
