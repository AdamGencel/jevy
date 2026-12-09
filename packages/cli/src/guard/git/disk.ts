import { createHash } from "node:crypto";
import type { Stats } from "node:fs";
import { lstat, readdir, readFile, readlink } from "node:fs/promises";
import { join } from "node:path";
import { CONFIG_FILENAMES } from "../config-source.js";
import { GuardError } from "../errors.js";
import { SYMLINK_MODE, type TreeEntry } from "./output.js";
import { codeOf } from "./run.js";

/**
 * What is on disk in the working tree, read without trusting git's own record
 * of what changed.
 */

function isMissing(error: unknown): boolean {
  const code = codeOf(error);
  return code === "ENOENT" || code === "EISDIR";
}

function kindOf(stats: Stats): string {
  if (stats.isFIFO()) {
    return "a FIFO";
  }
  if (stats.isSocket()) {
    return "a socket";
  }
  return stats.isCharacterDevice() || stats.isBlockDevice()
    ? "a device"
    : "of an unknown kind";
}

/**
 * What is at a working-tree path, as far as reading goes. A directory is
 * "absent": no file is there. Anything else that is not a file or a symlink
 * fails, and is never opened: reading a FIFO waits until someone writes to
 * it, which nobody may ever do.
 */
export async function onDisk(
  root: string,
  path: string,
): Promise<"file" | "symlink" | "absent"> {
  let stats: Stats;
  try {
    stats = await lstat(join(root, path));
  } catch (error) {
    // ENOTDIR: a parent of the path is a file.
    if (isMissing(error) || codeOf(error) === "ENOTDIR") {
      return "absent";
    }
    throw error;
  }
  if (stats.isFile()) {
    return "file";
  }
  if (stats.isSymbolicLink()) {
    return "symlink";
  }
  if (stats.isDirectory()) {
    return "absent";
  }
  throw new GuardError(
    `${path} is not a regular file (it is ${kindOf(stats)}), so the guard cannot read it`,
  );
}

export async function readWorkingTree(
  root: string,
  path: string,
): Promise<string | null> {
  const kind = await onDisk(root, path);
  if (kind === "absent") {
    return null;
  }
  const file = join(root, path);
  try {
    // Git stores a symlink as its target path; read it the same way so the
    // working tree compares like a commit and nothing outside the
    // repository is read.
    return kind === "symlink"
      ? await readlink(file, "utf8")
      : await readFile(file, "utf8");
  } catch (error) {
    if (isMissing(error)) {
      return null;
    }
    throw error;
  }
}

/** The names core's loader tries, in any case: some disks ignore it. */
const CONFIG_NAME = /^jevy\.config\.(ts|mts|js|mjs)$/i;

/**
 * Where a config name comes in the loader's order (`CONFIG_FILENAMES`),
 * whatever its case; a name that is not a config comes last.
 */
export function loadRank(name: string): number {
  const rank = CONFIG_FILENAMES.findIndex(
    (known) => known === name.toLowerCase(),
  );
  return rank === -1 ? CONFIG_FILENAMES.length : rank;
}

/** The Jevy config files in a directory on disk, by name; none if it is gone. */
export async function configsOnDisk(
  directory: string,
): Promise<readonly string[]> {
  try {
    const entries = await readdir(directory, { withFileTypes: true });
    return entries
      .filter((entry) => CONFIG_NAME.test(entry.name) && !entry.isDirectory())
      .map((entry) => entry.name)
      .sort();
  } catch (error) {
    if (isMissing(error) || codeOf(error) === "ENOTDIR") {
      return [];
    }
    throw error;
  }
}

/**
 * `text` as a disk that ignores case and Unicode form compares it; the same
 * folding `protect.ts` uses. It errs towards calling two names the same.
 */
export function fold(text: string): string {
  return text.normalize("NFC").toUpperCase().toLowerCase().normalize("NFC");
}

/**
 * The directory at the start of `path` that is `folded` in some spelling,
 * or null. `folded` is a directory's segments, each one folded.
 */
export function spelledAs(
  folded: readonly string[],
  path: string,
): string | null {
  const lead = path.split("/").slice(0, folded.length);
  return path.split("/").length > folded.length &&
    lead.every((part, index) => fold(part) === folded[index])
    ? lead.join("/")
    : null;
}

/** Bytes with every CRLF made LF, as git stores text with `core.autocrlf`. */
function withoutCarriageReturns(bytes: Buffer): Buffer {
  return Buffer.from(
    bytes.toString("latin1").replaceAll("\r\n", "\n"),
    "latin1",
  );
}

/** The id git gives a blob holding `bytes`, in the repository's hash. */
function blobId(format: string, bytes: Buffer): string {
  return createHash(format === "sha256" ? "sha256" : "sha1")
    .update(`blob ${String(bytes.length)}\u0000`)
    .update(bytes)
    .digest("hex");
}

/**
 * How the working tree holds a base file, judged by its bytes alone: the
 * same, modified, or deleted. A text file checked out with CRLF line ends
 * is the same. A FIFO or device where the file was fails (see `onDisk`).
 */
export async function stateOnDisk(
  root: string,
  entry: TreeEntry,
  format: string,
): Promise<"same" | "modified" | "deleted"> {
  const kind = await onDisk(root, entry.path);
  if (kind === "absent") {
    return "deleted";
  }
  if ((kind === "symlink") !== (entry.mode === SYMLINK_MODE)) {
    return "modified";
  }
  const file = join(root, entry.path);
  let bytes: Buffer;
  try {
    bytes =
      kind === "symlink"
        ? await readlink(file, { encoding: "buffer" })
        : await readFile(file);
  } catch (error) {
    if (isMissing(error)) {
      return "deleted";
    }
    throw error;
  }
  return blobId(format, bytes) === entry.object ||
    (kind === "file" &&
      blobId(format, withoutCarriageReturns(bytes)) === entry.object)
    ? "same"
    : "modified";
}
