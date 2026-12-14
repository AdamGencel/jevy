import type { Dirent } from "node:fs";
import { readdir, stat } from "node:fs/promises";
import { join } from "node:path";
import { MapError } from "./errors.js";
import { readRoute, segmentsOf, type Segment } from "./segments.js";

/**
 * The app map's first source: the Next.js App Router (DESIGN.md §8.2).
 *
 * A route is read from a file's path alone. No file is opened, parsed or
 * run, so the map costs nothing to build and cannot be changed by what a
 * page does when it loads.
 *
 * It reads pages (`page.*`) and API endpoints (`route.*`), under static and
 * dynamic segments and route groups. Parallel and intercepting routes are
 * not read; their files are named in `unmapped`.
 */

/** One page of the app. */
export interface MappedPage {
  /**
   * The path the page is served at, the folder names as written: `/`,
   * `/a/b` or `/orders/[id]`. Route groups are left out.
   */
  readonly route: string;
  /** The page file, relative to the app directory, with forward slashes. */
  readonly file: string;
}

/** One API endpoint of the app: a `route.*` file. */
export interface MappedEndpoint {
  /** The path the endpoint answers at, written as a page's route is. */
  readonly route: string;
  /** The route file, relative to the app directory, with forward slashes. */
  readonly file: string;
}

/** A page or route file that is in neither list of the map. */
export interface UnmappedFile {
  readonly file: string;
  /** Why, in words that follow the file's name: "under a parallel route, @modal". */
  readonly why: string;
  /**
   * The route the file answers at, when that is known though the file is
   * not listed: a page in a parallel route, or a Markdown page. A view
   * needs it, so that a visit this file answers is not put under a dynamic
   * route beside it.
   */
  readonly route?: string;
}

export interface AppMap {
  /** In code-unit order of `route`, each route once. */
  readonly pages: readonly MappedPage[];
  /** In code-unit order of `route`, each route once. */
  readonly endpoints: readonly MappedEndpoint[];
  /**
   * Page and route files that are in neither list, in code-unit order of
   * `file`. They are kept so a caller can name them: a file dropped without
   * a word would read as "the app has no such page".
   */
  readonly unmapped: readonly UnmappedFile[];
  /** Linked directories that were not walked into (see `AppDir.links`). */
  readonly links: readonly string[];
}

/** Next.js's default `pageExtensions`. A project's own list is not read. */
const ROUTED_FILE = /^(page|route)\.(?:js|jsx|ts|tsx)$/;
/** A page where the project's `pageExtensions` lists the ending, as MDX sites do. */
const MARKDOWN_PAGE = /^page\.mdx?$/;
const MARKDOWN_WHY =
  "a page only if pageExtensions lists its ending, which the map does not read";

type FileKind = "page" | "route" | "markdown";

/** The routes of one list, and the addresses each already serves. */
interface Listing {
  readonly entries: MappedPage[];
  /** From what a route serves (`claimsOf`) to the route that serves it. */
  readonly owners: Map<string, string>;
}

/**
 * Build the map from the paths of the files under an app directory, each
 * relative to it with forward slashes. Pure: the same paths in any order
 * give the same map.
 *
 * - A page is a file named `page.js`, `.jsx`, `.ts` or `.tsx`, and an API
 *   endpoint one named `route` with the same endings. Its route is its
 *   folders, read by `readRoute`: `orders/[id]/page.tsx` is `/orders/[id]`.
 * - A folder whose name starts with `_` is private: Next.js routes nothing
 *   under it, so a page or route file there is left out.
 * - A file whose route cannot be read goes to `unmapped` with the reason,
 *   rather than to a guessed route. So does `page.md` or `page.mdx`, which
 *   is a page only in a project whose `pageExtensions` says so.
 * - When two files serve one address, the first in code-unit order is
 *   listed and the other goes to `unmapped`: `page.tsx` beside `page.js`,
 *   one page in each of two route groups, `[id]` beside `[slug]`, or a page
 *   beside an optional catch-all. Next.js refuses to build each of these. A
 *   page and an endpoint with one route are both listed: they are in
 *   different lists.
 */
export function mapApp(
  files: readonly string[],
  links: readonly string[] = [],
): AppMap {
  const lists = { page: listing(), route: listing() };
  const unmapped: UnmappedFile[] = [];
  for (const file of [...files].sort(compareText)) {
    const folders = file.split("/");
    const kind = fileKind(folders.pop() ?? "");
    if (kind === undefined || folders.some(isPrivate)) continue;
    const { route, why } = readRoute(folders);
    if (kind !== "markdown" && why === undefined && route !== undefined) {
      const taken = conflict(lists[kind], route);
      if (taken === undefined) list(lists[kind], route, file);
      else unmapped.push({ file, why: taken });
    } else {
      // An endpoint in a parallel route answers nowhere: Next.js has none.
      const answers = kind === "route" ? undefined : route;
      unmapped.push({
        file,
        why: why ?? MARKDOWN_WHY,
        ...(answers === undefined ? {} : { route: answers }),
      });
    }
  }
  return {
    pages: sorted(lists.page),
    endpoints: sorted(lists.route),
    unmapped,
    links: [...links].sort(compareText),
  };
}

/** Whether a file name is a page's, an endpoint's (`route`), or neither. */
function fileKind(name: string): FileKind | undefined {
  const kind = ROUTED_FILE.exec(name)?.[1];
  if (kind === "page" || kind === "route") return kind;
  return MARKDOWN_PAGE.test(name) ? "markdown" : undefined;
}

function listing(): Listing {
  return { entries: [], owners: new Map<string, string>() };
}

function list(to: Listing, route: string, file: string): void {
  to.entries.push({ route, file });
  for (const claim of claimsOf(route)) to.owners.set(claim, route);
}

/** Why `route` cannot join the list: a route there already serves its addresses. */
function conflict(list: Listing, route: string): string | undefined {
  const owner = claimsOf(route)
    .map((claim) => list.owners.get(claim))
    .find((one) => one !== undefined);
  if (owner === undefined) return undefined;
  return owner === route
    ? `serves ${route}, which another file already serves`
    : `serves the addresses ${owner} serves, which another file already serves`;
}

/**
 * What a route serves, in a form two routes share when Next.js would refuse
 * them side by side. The name of a dynamic segment is left out: `/t/[id]`
 * and `/t/[slug]` serve the same addresses. A route that ends in an
 * optional catch-all also serves the route above it: `/shop/[[...filters]]`
 * answers `/shop`.
 */
function claimsOf(route: string): readonly string[] {
  const segments = segmentsOf(route);
  const shape = (parts: readonly Segment[]): string =>
    JSON.stringify(
      parts.map((part) => (part.kind === "static" ? part.text : [part.kind])),
    );
  return segments.at(-1)?.kind === "optional-catch-all"
    ? [shape(segments), shape(segments.slice(0, -1))]
    : [shape(segments)];
}

function sorted(list: Listing): readonly MappedPage[] {
  return [...list.entries].sort((a, b) => compareText(a.route, b.route));
}

function isPrivate(folder: string): boolean {
  return folder.startsWith("_");
}

/** What is under an app directory, as far as the map needs it. */
export interface AppDir {
  /** Every file, relative to the directory with forward slashes, in code-unit order. */
  readonly files: readonly string[];
  /**
   * Directories that are symbolic links, which are not walked into: a link
   * can point back at itself or at a tree of any size. They are named so a
   * caller can say so; pages and endpoints below one would otherwise vanish
   * unseen.
   */
  readonly links: readonly string[];
}

/**
 * List what is under `dir`. A file that is a symbolic link counts as a
 * file, since only its path is read. A link that leads nowhere is passed
 * over. Nothing under `node_modules` is listed, and a linked directory that
 * could hold no page or endpoint (a private one, or one under a private
 * folder) is not named.
 */
export async function readAppDir(dir: string): Promise<AppDir> {
  const files: string[] = [];
  const links: string[] = [];
  const walk = async (folder: string, prefix: string): Promise<void> => {
    for (const entry of await entriesOf(folder, prefix)) {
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

/**
 * What is in a folder. A folder that cannot be read stops the map: its
 * pages would otherwise be missing from it without a word. The message
 * names the folder from the app directory, never by the machine's path.
 */
async function entriesOf(folder: string, prefix: string): Promise<Dirent[]> {
  try {
    return await readdir(folder, { withFileTypes: true });
  } catch (error) {
    const code =
      error instanceof Error &&
      "code" in error &&
      typeof error.code === "string"
        ? error.code
        : "unknown error";
    const what =
      prefix === ""
        ? "the app directory"
        : `the folder ${prefix.slice(0, -1)} of the app directory`;
    throw new MapError(`cannot read ${what} (${code})`);
  }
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
