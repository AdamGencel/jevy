import { segmentsOf, type SegmentKind } from "./segments.js";

/**
 * Which route of the app map serves a visited path (DESIGN.md §8.2):
 * `/orders/42` is served by `/orders/[id]`. Only the two paths are compared;
 * nothing is run.
 */

/** A route's part, with a static name in the spelling paths are compared in. */
interface Part {
  readonly kind: SegmentKind;
  readonly text: string;
}

interface Ranked {
  readonly route: string;
  readonly parts: readonly Part[];
}

/**
 * What a whole path becomes when its redaction could not be vouched for
 * (`@jevyjs/playwright`'s `redactPath`). The two packages share no code, so
 * the word is written here a second time.
 */
const REDACTED = "[REDACTED]";

/** Static first, then the segment that matches least. */
const RANK: Readonly<Record<SegmentKind, number>> = {
  static: 0,
  dynamic: 1,
  "catch-all": 2,
  "optional-catch-all": 3,
};

/**
 * A function from a visited path to the route that serves it, or undefined
 * when none does. `routes` are routes as the map writes them.
 *
 * When several routes fit, the answer is the one Next.js would pick. It
 * tries the routes in an order set part by part: a static part before a
 * dynamic one, a dynamic one before a catch-all, a catch-all before an
 * optional catch-all, and a route before the routes below it. So
 * `/orders/new` is served by `/orders/new`, not by `/orders/[id]`.
 *
 * A path of the one part `[REDACTED]` is served by no route. It is what a
 * path is written as when nothing about it could be kept, so a root
 * `/[slug]` that seems to fit may never have been visited.
 */
export function routeMatcher(
  routes: readonly string[],
): (path: string) => string | undefined {
  const ranked = [...new Set(routes)]
    .map((route) => ({ route, parts: partsOf(route) }))
    .sort(byPrecedence);
  return (path) => {
    const visited = visitedParts(path);
    if (visited.length === 1 && visited[0] === REDACTED) return undefined;
    return ranked.find((one) => serves(one.parts, visited))?.route;
  };
}

/**
 * One key for every spelling of a route, so that two folders a browser
 * cannot tell apart (`café` stored in two Unicode forms) are one route.
 */
export function routeKey(route: string): string {
  return JSON.stringify(partsOf(route).map((part) => [part.kind, part.text]));
}

function partsOf(route: string): readonly Part[] {
  return segmentsOf(route).map(({ kind, text }) => ({
    kind,
    text: kind === "static" ? spelled(text) : text,
  }));
}

/**
 * The parts of a visited path, each in the spelling a static part of a
 * route is compared in. A trailing slash is not a part.
 */
function visitedParts(path: string): readonly string[] {
  // Not a pattern: `/\/+$/` looks for the end from every slash in turn,
  // which takes seconds on a path of many slashes.
  let end = path.length;
  while (end > 0 && path[end - 1] === "/") end -= 1;
  return path.slice(0, end).split("/").slice(1).map(spelled);
}

/**
 * One spelling for a folder name and for what the browser wrote. They
 * differ in two ways that do not make them different names:
 * percent-encoding (`caf%C3%A9` for `café`) and the Unicode form of an
 * accented letter (macOS may store `é` as two code points).
 *
 * A part that does not decode, or decodes to something with a slash in it
 * (`a%2Fb`), is kept as written: an encoded slash is part of a name, not a
 * step into a folder.
 */
function spelled(part: string): string {
  return decoded(part).normalize("NFC");
}

function decoded(part: string): string {
  try {
    const text = decodeURIComponent(part);
    return text.includes("/") ? part : text;
  } catch {
    return part;
  }
}

/**
 * Whether a route's parts fit a visited path. A dynamic or catch-all
 * segment never fits an empty part: Next.js does not serve `/orders//`
 * from `/orders/[id]`. A catch-all segment is the route's last part.
 */
function serves(parts: readonly Part[], visited: readonly string[]): boolean {
  for (const [index, part] of parts.entries()) {
    const rest = visited.slice(index);
    if (part.kind === "optional-catch-all") return rest.every(isFilled);
    if (part.kind === "catch-all") {
      return rest.length > 0 && rest.every(isFilled);
    }
    const [here] = rest;
    if (here === undefined || here === "") return false;
    if (part.kind === "static" && here !== part.text) return false;
  }
  return visited.length === parts.length;
}

function isFilled(part: string): boolean {
  return part !== "";
}

/** The order Next.js tries routes in; the route's text settles a tie. */
function byPrecedence(a: Ranked, b: Ranked): number {
  const shared = Math.min(a.parts.length, b.parts.length);
  for (let index = 0; index < shared; index += 1) {
    const order =
      RANK[a.parts[index]?.kind ?? "static"] -
      RANK[b.parts[index]?.kind ?? "static"];
    if (order !== 0) return order;
  }
  return a.parts.length - b.parts.length || compareText(a.route, b.route);
}

/** Code-unit order: `localeCompare` depends on the machine's locale. */
function compareText(a: string, b: string): number {
  if (a < b) return -1;
  if (a > b) return 1;
  return 0;
}
