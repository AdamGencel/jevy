import { describe, expect, it } from "vitest";
import { routeKey, routeMatcher } from "./match.js";

const ROUTES = [
  "/",
  "/about",
  "/orders/[id]",
  "/orders/new",
  "/docs/[...slug]",
  "/shop/[[...filters]]",
  "/[team]/[repo]",
];

function served(path: string, routes: readonly string[] = ROUTES): unknown {
  return routeMatcher(routes)(path);
}

describe("the route that serves a visited path", () => {
  it.each([
    ["/", "/"],
    ["/about", "/about"],
    ["/orders/42", "/orders/[id]"],
    ["/docs/install", "/docs/[...slug]"],
    ["/docs/guides/install", "/docs/[...slug]"],
    ["/shop", "/shop/[[...filters]]"],
    ["/shop/shoes/red", "/shop/[[...filters]]"],
    ["/acme/site", "/[team]/[repo]"],
  ])("is, for %s, %s", (path, route) => {
    expect(served(path)).toBe(route);
  });

  it.each([
    ["no route at all", "/pricing"],
    ["a dynamic segment with nothing in it", "/orders"],
    ["a dynamic segment with more below it", "/orders/42/items"],
    ["a catch-all segment with nothing in it", "/docs"],
    ["another case", "/About"],
    ["an empty part inside a catch-all", "/docs//install"],
  ])("is none for %s", (_what, path) => {
    expect(served(path)).toBeUndefined();
  });

  it("is none where a dynamic segment would have to be empty", () => {
    expect(served("/a//b", ["/a/[id]/b"])).toBeUndefined();
    expect(served("/a/1/b", ["/a/[id]/b"])).toBe("/a/[id]/b");
  });

  it("is the static route before the dynamic one, as in Next.js", () => {
    expect(served("/orders/new")).toBe("/orders/new");
    expect(served("/orders/newer")).toBe("/orders/[id]");
  });

  it("is the dynamic route before the catch-all, and that before the optional one", () => {
    const routes = ["/a/[[...rest]]", "/a/[...rest]", "/a/[id]", "/a"];
    expect(served("/a", routes)).toBe("/a");
    expect(served("/a/1", routes)).toBe("/a/[id]");
    expect(served("/a/1/2", routes)).toBe("/a/[...rest]");
    expect(served("/a", ["/a/[[...rest]]"])).toBe("/a/[[...rest]]");
    expect(served("/a/1", ["/a/[[...rest]]", "/a/[...rest]"])).toBe(
      "/a/[...rest]",
    );
  });

  it("goes by the first part that differs, not by how many parts are static", () => {
    // Next.js tries /a/[id]/x first, which does not fit, then /[b]/c/y.
    const routes = ["/[b]/c/y", "/a/[id]/x"];
    expect(served("/a/c/y", routes)).toBe("/[b]/c/y");
    expect(served("/a/c/x", routes)).toBe("/a/[id]/x");
    // Both fit: the one whose first part is static wins.
    expect(served("/a/c", ["/[b]/c", "/a/[id]"])).toBe("/a/[id]");
  });

  it("does not depend on the order the routes come in", () => {
    for (const path of ["/orders/new", "/orders/7", "/shop", "/x/y"]) {
      expect(served(path, [...ROUTES].reverse())).toBe(served(path));
    }
    // Two routes Next.js would refuse side by side still give one answer.
    expect(served("/1", ["/[b]", "/[a]"])).toBe("/[a]");
    expect(served("/1", ["/[a]", "/[b]"])).toBe("/[a]");
  });

  it.each([
    ["a trailing slash", "/orders/42/", "/orders/[id]"],
    ["percent-encoding the route does not need", "/%61bout", "/about"],
    ["an encoded slash, which is one part", "/orders/a%2Fb", "/orders/[id]"],
    ["a redacted part", "/orders/[REDACTED]", "/orders/[id]"],
    ["encoding that does not decode", "/orders/%E0%A4%A", "/orders/[id]"],
  ])("reads a path written with %s", (_what, path, route) => {
    expect(served(path)).toBe(route);
  });

  it("does not take an encoded slash for a step into a folder", () => {
    expect(served("/docs%2Finstall")).toBeUndefined();
    expect(served("/about%2Fteam", ["/about/team"])).toBeUndefined();
  });

  it("matches a static part in any Unicode form and encoding", () => {
    // As macOS may store the name: e, then a combining accent.
    const route = "/cafe\u0301/[id]";
    expect(served("/caf%C3%A9/1", [route])).toBe(route);
    expect(served("/cafe%CC%81/1", ["/caf\u00e9/[id]"])).toBe(
      "/caf\u00e9/[id]",
    );
    expect(served("/a%20b", ["/a b"])).toBe("/a b");
  });

  it("gives no route to a path that was redacted whole", () => {
    // Nothing is known of such a path, not even how many parts it had.
    expect(served("/[REDACTED]", ["/[slug]", "/[...rest]"])).toBeUndefined();
    expect(served("/[REDACTED]/", ["/[[...rest]]"])).toBeUndefined();
    expect(served("/%5BREDACTED%5D", ["/[slug]"])).toBeUndefined();
    // One redacted part of a longer path is still one part.
    expect(served("/[REDACTED]/edit", ["/[slug]/edit"])).toBe("/[slug]/edit");
  });

  it("reads a path of very many slashes in little time", () => {
    // A pattern that looks for the trailing slashes from every slash took
    // seconds on such a path, and a fingerprints file can hold any path.
    const slashes = "/".repeat(200_000);
    const started = performance.now();
    expect(served(`/orders${slashes}a`)).toBeUndefined();
    expect(served(`/orders/42${slashes}`)).toBe("/orders/[id]");
    expect(performance.now() - started).toBeLessThan(1000);
  });

  it("reads a bracket form it does not know as a static part", () => {
    expect(served("/[[id]]", ["/[[id]]"])).toBe("/[[id]]");
    expect(served("/7", ["/[[id]]"])).toBeUndefined();
  });
});

describe("the key of a route", () => {
  it("is the same for two spellings of one static route", () => {
    expect(routeKey("/cafe\u0301")).toBe(routeKey("/caf\u00e9"));
    expect(routeKey("/%61bout")).toBe(routeKey("/about"));
  });

  it("differs between routes that are not the same", () => {
    const keys = [
      "/",
      "/a",
      "/a/b",
      "/[a]",
      "/[b]",
      "/[...a]",
      "/[[...a]]",
      "/%5Ba%5D",
      "/a%2Fb",
    ].map(routeKey);
    expect(new Set(keys).size).toBe(keys.length);
  });
});
