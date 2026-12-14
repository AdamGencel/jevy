/**
 * How the Next.js App Router turns folder names into a route (DESIGN.md
 * §8.2). A name is read only when its meaning is certain. Anything else is
 * reported as unreadable, because a guessed route would list a page the app
 * does not serve, or credit a test with a page it never saw.
 */

/** What one part of a route matches. */
export type SegmentKind =
  "static" | "dynamic" | "catch-all" | "optional-catch-all";

/** One part of a route: `orders`, `[id]`, `[...slug]` or `[[...slug]]`. */
export interface Segment {
  readonly kind: SegmentKind;
  /** The folder name as written, brackets included. */
  readonly text: string;
}

/** What the folders of a file say about its route. */
export interface ReadRoute {
  /** The route, or undefined when the folders cannot be read. */
  readonly route: string | undefined;
  /**
   * Why the file is no part of the map, or undefined when it is one. A file
   * in a parallel route has both: the route it answers at, and this reason.
   */
  readonly why: string | undefined;
}

type Folder =
  | Segment
  | { readonly kind: "group" }
  | { readonly kind: "slot"; readonly why: string }
  | { readonly kind: "unreadable"; readonly why: string };

/** `(.)`, `(..)`, `(...)` and `(..)(..)` open an intercepting route. */
const INTERCEPTING = /^\(\.{1,3}\)/;
const OPTIONAL_CATCH_ALL = /^\[\[\.\.\.[^[\]]+\]\]$/;
const CATCH_ALL = /^\[\.\.\.[^[\]]+\]$/;
const DYNAMIC = /^\[[^[\]]+\]$/;

/**
 * The route of a file from the folders it is in, outermost first.
 *
 * - `[id]` matches one part of an address, `[...slug]` one or more, and
 *   `[[...slug]]` any number, none included.
 * - A route group, `(shop)`, is left out of the route.
 * - A parallel route (`@modal`) is a slot of another page. Its files are
 *   not read as pages of their own, and each is reported. The slot's name is
 *   in no address, so the route such a file answers at is still told: a
 *   visit there must not be taken for a visit to a dynamic route beside it.
 * - An intercepting route (`(..)photo`) shows another route's page. It is
 *   not read, and is reported.
 * - A catch-all segment must come last, as Next.js requires.
 */
export function readRoute(folders: readonly string[]): ReadRoute {
  const segments: Segment[] = [];
  let slot: string | undefined;
  for (const name of folders) {
    const folder = readFolder(name);
    if (folder.kind === "unreadable") {
      return { route: undefined, why: slot ?? folder.why };
    }
    if (folder.kind === "slot") slot ??= folder.why;
    else if (folder.kind !== "group") segments.push(folder);
  }
  const early = segments.slice(0, -1).find(isCatchAll);
  if (early !== undefined) {
    const why = `the catch-all segment ${early.text} is not the last part of the route`;
    return { route: undefined, why: slot ?? why };
  }
  const route = `/${segments.map((segment) => segment.text).join("/")}`;
  return { route, why: slot };
}

/**
 * The parts of a route this module wrote, such as `/orders/[id]`. A part
 * that is not one of the three bracket forms is static.
 */
export function segmentsOf(route: string): readonly Segment[] {
  return route
    .split("/")
    .filter((text) => text !== "")
    .map((text) => ({ kind: bracketKind(text) ?? "static", text }));
}

export function isCatchAll(segment: Segment): boolean {
  return segment.kind === "catch-all" || segment.kind === "optional-catch-all";
}

function readFolder(name: string): Folder {
  if (name.startsWith("@")) {
    return { kind: "slot", why: `under a parallel route, ${name}` };
  }
  if (INTERCEPTING.test(name)) {
    return { kind: "unreadable", why: `under an intercepting route, ${name}` };
  }
  if (name.startsWith("(")) {
    return name.endsWith(")") ? { kind: "group" } : unreadable(name);
  }
  if (!/[[\]]/.test(name)) return { kind: "static", text: name };
  const kind = bracketKind(name);
  return kind === undefined ? unreadable(name) : { kind, text: name };
}

/** The kind of a name written in one of the three bracket forms. */
function bracketKind(name: string): SegmentKind | undefined {
  if (OPTIONAL_CATCH_ALL.test(name)) return "optional-catch-all";
  if (CATCH_ALL.test(name)) return "catch-all";
  // `[...]` has the brackets of a dynamic segment and the dots of a
  // catch-all with no name; it is neither.
  if (DYNAMIC.test(name) && !name.startsWith("[...")) return "dynamic";
  return undefined;
}

function unreadable(name: string): Folder {
  return {
    kind: "unreadable",
    why: `under a folder name the map cannot read, ${name}`,
  };
}
