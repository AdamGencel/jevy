import { readdir, stat } from "node:fs/promises";
import { join } from "node:path";

/**
 * The app map's first source: the Next.js App Router (DESIGN.md §8.2).
 *
 * A route is read from a file's path alone. No file is opened, parsed or
 * run, so the map costs nothing to build and cannot be changed by what a
 * page does when it loads.
 *
 * So far it reads static pages. Dynamic segments, route groups, parallel
 * and intercepting routes, and API endpoints (`route.*`) are planned.
 */

/** One page of the app. */
export interface MappedPage {
  /** The path the page is served at: `/` or `/a/b`, the folder names as written. */
  readonly route: string;
  /** The page file, relative to the app directory, with forward slashes. */
  readonly file: string;
}

export interface AppMap {
  /** In code-unit order of `route`, each route once. */
  readonly pages: readonly MappedPage[];
  /**
   * Page files whose route is not read yet, in code-unit order. They are
   * kept so a caller can name them: a page dropped without a word would
   * read as "the app has no such page".
   */
  readonly unmapped: readonly string[];
  /** Linked directories that were not walked into (see `AppDir.links`). */
  readonly links: readonly string[];
}

/** Next.js's default `pageExtensions`. A project's own list is not read. */
const PAGE_FILE = /^page\.(?:js|jsx|ts|tsx)$/;

/**
 * Build the map from the paths of the files under an app directory, each
 * relative to it with forward slashes. Pure: the same paths in any order
 * give the same map.
 *
 * - A page is a file named `page.js`, `.jsx`, `.ts` or `.tsx`. Its route is
 *   its folders: `about/page.tsx` is `/about`.
 * - A folder whose name starts with `_` is private: Next.js routes nothing
 *   under it, so a page file there is not a page.
 * - A folder whose name starts with `[`, `(` or `@` changes how the route is
 *   formed (a dynamic segment, a route group or an intercepting route, a
 *   parallel route). Its pages go to `unmapped` rather than to a guessed
 *   route.
 * - When two files serve one route (`page.tsx` beside `page.js`), the route
 *   is listed once, under the file that sorts first.
 */
export function mapPages(
  files: readonly string[],
  links: readonly string[] = [],
): AppMap {
  const byRoute = new Map<string, string>();
  const unmapped: string[] = [];
  for (const file of [...files].sort(compareText)) {
    const folders = file.split("/");
    const name = folders.pop() ?? "";
    if (!PAGE_FILE.test(name) || folders.some(isPrivate)) continue;
    if (folders.some(isSpecial)) {
      unmapped.push(file);
      continue;
    }
    const route = `/${folders.join("/")}`;
    if (!byRoute.has(route)) byRoute.set(route, file);
  }
  const pages = [...byRoute]
    .map(([route, file]) => ({ route, file }))
    .sort((a, b) => compareText(a.route, b.route));
  return { pages, unmapped, links: [...links].sort(compareText) };
}

function isPrivate(folder: string): boolean {
  return folder.startsWith("_");
}

function isSpecial(folder: string): boolean {
  return /^[[(@]/.test(folder);
}

/** What is under an app directory, as far as the map needs it. */
export interface AppDir {
  /** Every file, relative to the directory with forward slashes, in code-unit order. */
  readonly files: readonly string[];
  /**
   * Directories that are symbolic links, which are not walked into: a link
   * can point back at itself or at a tree of any size. They are named so a
   * caller can say so; pages below one would otherwise vanish unseen.
   */
  readonly links: readonly string[];
}

/**
 * List what is under `dir`. A file that is a symbolic link counts as a
 * file, since only its path is read. A link that leads nowhere is passed
 * over. Nothing under `node_modules` is listed, and a linked directory that
 * could hold no page (a private one, or one under a private folder) is not
 * named.
 */
export async function readAppDir(dir: string): Promise<AppDir> {
  const files: string[] = [];
  const links: string[] = [];
  const walk = async (folder: string, prefix: string): Promise<void> => {
    for (const entry of await readdir(folder, { withFileTypes: true })) {
      const path = `${prefix}${entry.name}`;
      const kind = entry.isSymbolicLink()
        ? await linkKind(join(folder, entry.name))
        : entry.isFile()
          ? "file"
          : entry.isDirectory()
            ? "directory"
            : "other";
      if (kind === "file") {
        files.push(path);
      } else if (kind === "linked-directory") {
        if (!path.split("/").some(isUnrouted)) links.push(path);
      } else if (kind === "directory" && entry.name !== "node_modules") {
        await walk(join(folder, entry.name), `${path}/`);
      }
    }
  };
  await walk(dir, "");
  return { files: files.sort(compareText), links: links.sort(compareText) };
}

/** What a symbolic link leads to; "other" when it leads nowhere. */
async function linkKind(
  path: string,
): Promise<"file" | "linked-directory" | "other"> {
  try {
    const target = await stat(path);
    if (target.isFile()) return "file";
    return target.isDirectory() ? "linked-directory" : "other";
  } catch {
    return "other";
  }
}

/** A folder Next.js routes nothing under, or one this walk never enters. */
function isUnrouted(folder: string): boolean {
  return isPrivate(folder) || folder === "node_modules";
}

/** Code-unit order: `localeCompare` depends on the machine's locale. */
function compareText(a: string, b: string): number {
  if (a < b) return -1;
  if (a > b) return 1;
  return 0;
}
