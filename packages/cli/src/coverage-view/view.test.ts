import { describe, expect, it } from "vitest";
import type { AppMap, MappedPage } from "../map/app-router.js";
import type { CalledEndpoint, TestCalls } from "./fingerprints.js";
import { buildCoverage, formatCoverage, type CoverageView } from "./view.js";

function test(
  spec: string,
  titles: readonly string[],
  pages: readonly string[],
  project = "chromium",
): TestCalls {
  return { spec, project, test: titles, pages, endpoints: [] };
}

/** A test that visited no page and called these, each written "GET /path". */
function caller(
  spec: string,
  titles: readonly string[],
  calls: readonly string[],
  project = "chromium",
): TestCalls {
  const endpoints = calls.map((call): CalledEndpoint => {
    const [method = "", path = ""] = call.split(" ");
    return { method, path };
  });
  return { spec, project, test: titles, pages: [], endpoints };
}

/** Each endpoint of the view with its callers, each written "GET,POST spec". */
function callers(view: CoverageView): readonly (readonly string[])[] {
  return view.endpoints.map((endpoint) => [
    endpoint.route,
    ...endpoint.callers.map(
      (one) => `${one.methods.join(",")} ${one.test.spec}`,
    ),
  ]);
}

const MAP = {
  pages: [
    { route: "/", file: "app/page.tsx" },
    { route: "/about", file: "app/about/page.tsx" },
    { route: "/pricing", file: "app/pricing/page.tsx" },
  ],
  endpoints: [],
  unmapped: [],
  links: [],
};

/** A map of these routes, each with the file the App Router would read. */
function mapOf(
  pages: readonly string[],
  endpoints: readonly string[] = [],
): AppMap {
  const entry = (route: string, name: string): MappedPage => ({
    route,
    file: `app${route === "/" ? "" : route}/${name}`,
  });
  return {
    pages: pages.map((route) => entry(route, "page.tsx")),
    endpoints: endpoints.map((route) => entry(route, "route.ts")),
    unmapped: [],
    links: [],
  };
}

/** How many tests each page of the view has, in the view's order. */
function counts(view: CoverageView): readonly number[] {
  return view.pages.map((page) => page.tests.length);
}

describe("the coverage view", () => {
  it("joins each page with the tests that visit it", () => {
    const home = test("tests/home.spec.ts", ["home", "heading"], ["/"]);
    const about = test("tests/about.spec.ts", ["about"], ["/", "/about"]);
    expect(buildCoverage(MAP, [home, about])).toEqual({
      pages: [
        { route: "/", file: "app/page.tsx", tests: [about, home] },
        { route: "/about", file: "app/about/page.tsx", tests: [about] },
        { route: "/pricing", file: "app/pricing/page.tsx", tests: [] },
      ],
      endpoints: [],
      unmapped: [],
      links: [],
      recorded: 2,
    });
  });

  it("does not depend on the order of the tests", () => {
    const tests = [
      test("b.spec.ts", ["x"], ["/"]),
      test("a.spec.ts", ["y"], ["/"]),
      test("a.spec.ts", ["x"], ["/"], "firefox"),
      test("a.spec.ts", ["x"], ["/"], "chromium"),
      test("a.spec.ts", ["x", "inner"], ["/"]),
    ];
    const forwards = buildCoverage(MAP, tests);
    expect(buildCoverage(MAP, [...tests].reverse())).toEqual(forwards);
    expect(
      forwards.pages[0]?.tests.map((one) =>
        [one.spec, ...one.test, one.project].join(" "),
      ),
    ).toEqual([
      "a.spec.ts x chromium",
      "a.spec.ts x firefox",
      "a.spec.ts x inner chromium",
      "a.spec.ts y chromium",
      "b.spec.ts x chromium",
    ]);
  });

  it("lists a test once under a page it visited in two spellings", () => {
    const view = buildCoverage(MAP, [
      test("a.spec.ts", ["x"], ["/about", "/about/"]),
    ]);
    expect(view.pages[1]?.tests).toHaveLength(1);
  });

  it.each([
    ["a trailing slash", "/about/"],
    ["percent-encoding the route does not need", "/%61bout"],
  ])("matches a visit written with %s", (_what, page) => {
    const view = buildCoverage(MAP, [test("a.spec.ts", ["x"], [page])]);
    expect(view.pages[1]?.tests).toHaveLength(1);
  });

  it("matches a route with a character the browser percent-encodes", () => {
    const map = {
      pages: [
        // As macOS may store the name: e, then a combining accent.
        { route: "/café", file: "app/café/page.tsx" },
        { route: "/a b", file: "app/a b/page.tsx" },
      ],
      endpoints: [],
      unmapped: [],
      links: [],
    };
    const view = buildCoverage(map, [
      test("a.spec.ts", ["x"], ["/caf%C3%A9", "/a%20b"]),
    ]);
    expect(view.pages.map((page) => page.tests.length)).toEqual([1, 1]);
  });

  it.each([
    ["another page", "/about/team"],
    ["another case", "/About"],
    ["an encoded slash, which is not a path separator", "/about%2Fteam"],
    ["a redacted path", "/[REDACTED]"],
    ["encoding that does not decode", "/%E0%A4%A"],
  ])("does not match %s", (_what, page) => {
    const view = buildCoverage(MAP, [test("a.spec.ts", ["x"], [page])]);
    expect(view.pages.map((one) => one.tests.length)).toEqual([0, 0, 0]);
  });

  it("does not take an encoded slash for a deeper route", () => {
    const map = {
      pages: [{ route: "/about/team", file: "app/about/team/page.tsx" }],
      endpoints: [],
      unmapped: [],
      links: [],
    };
    const view = buildCoverage(map, [
      test("a.spec.ts", ["x"], ["/about%2Fteam"]),
    ]);
    expect(view.pages[0]?.tests).toEqual([]);
  });
});

describe("the coverage view of an app with dynamic routes", () => {
  it("puts a visited path under the dynamic route that serves it", () => {
    const map = mapOf(["/", "/docs/[...slug]", "/orders/[id]"]);
    const order = test("a.spec.ts", ["order"], ["/orders/42"]);
    const guide = test("b.spec.ts", ["guide"], ["/docs/guides/install"]);
    const view = buildCoverage(map, [order, guide]);
    expect(view.pages.map((page) => [page.route, page.tests])).toEqual([
      ["/", []],
      ["/docs/[...slug]", [guide]],
      ["/orders/[id]", [order]],
    ]);
  });

  it("lists a test once under a route it visited at two addresses", () => {
    const view = buildCoverage(mapOf(["/orders/[id]"]), [
      test("a.spec.ts", ["x"], ["/orders/1", "/orders/2", "/orders/2/"]),
    ]);
    expect(counts(view)).toEqual([1]);
  });

  it("puts a visit under the static route when one serves it, as Next.js does", () => {
    const map = mapOf(["/orders/[id]", "/orders/new"]);
    expect(
      counts(buildCoverage(map, [test("a.spec.ts", ["x"], ["/orders/new"])])),
    ).toEqual([0, 1]);
    expect(
      counts(buildCoverage(map, [test("a.spec.ts", ["x"], ["/orders/7"])])),
    ).toEqual([1, 0]);
  });

  it("puts a visit under one route only, the one that serves it", () => {
    const map = mapOf(["/[...rest]", "/[lang]", "/[lang]/about"]);
    const view = buildCoverage(map, [
      test("a.spec.ts", ["x"], ["/en", "/en/about", "/en/about/team"]),
    ]);
    expect(counts(view)).toEqual([1, 1, 1]);
    expect(
      counts(buildCoverage(map, [test("a.spec.ts", ["x"], ["/en"])])),
    ).toEqual([0, 1, 0]);
  });

  it("does not put an address an API endpoint answers under a catch-all page", () => {
    const map = mapOf(["/[...rest]"], ["/api/health", "/api/orders/[id]"]);
    const view = buildCoverage(map, [
      test("a.spec.ts", ["x"], ["/api/health", "/api/orders/42"]),
    ]);
    expect(counts(view)).toEqual([0]);
    expect(
      counts(buildCoverage(map, [test("a.spec.ts", ["x"], ["/api/other"])])),
    ).toEqual([1]);
  });

  it("puts a visit under the page when a page and an endpoint share a route", () => {
    // Next.js refuses to build such an app; the visit is still a page's.
    const view = buildCoverage(mapOf(["/a"], ["/a"]), [
      test("a.spec.ts", ["x"], ["/a"]),
    ]);
    expect(counts(view)).toEqual([1]);
  });

  it("does not put an address a parallel route's page answers under a dynamic page", () => {
    // /dashboard/settings is the slot's page; /dashboard/[id] never shows it.
    const map: AppMap = {
      ...mapOf(["/", "/dashboard/[id]"]),
      unmapped: [
        {
          file: "app/dashboard/@team/settings/page.tsx",
          why: "under a parallel route, @team",
          route: "/dashboard/settings",
        },
        {
          file: "app/@modal/page.tsx",
          why: "under a parallel route, @modal",
          route: "/",
        },
      ],
    };
    const view = buildCoverage(map, [
      test("a.spec.ts", ["x"], ["/dashboard/settings"]),
    ]);
    expect(counts(view)).toEqual([0, 0]);
    expect(
      counts(buildCoverage(map, [test("a.spec.ts", ["x"], ["/dashboard/7"])])),
    ).toEqual([0, 1]);
    // A slot that answers where a listed page does takes nothing from it.
    expect(
      counts(buildCoverage(map, [test("a.spec.ts", ["x"], ["/"])])),
    ).toEqual([1, 0]);
  });

  it("puts a path with one redacted part under its dynamic route", () => {
    const view = buildCoverage(mapOf(["/users/[email]"]), [
      test("a.spec.ts", ["x"], ["/users/[REDACTED]"]),
    ]);
    expect(counts(view)).toEqual([1]);
  });

  it("puts a path that was redacted whole under no route", () => {
    const view = buildCoverage(mapOf(["/[...rest]", "/[slug]"]), [
      test("a.spec.ts", ["x"], ["/[REDACTED]"]),
    ]);
    expect(counts(view)).toEqual([0, 0]);
  });

  it("puts a visit under both of two folders a browser cannot tell apart", () => {
    // One name in two Unicode forms: two folders on disk, one address.
    const view = buildCoverage(mapOf(["/cafe\u0301", "/caf\u00e9"]), [
      test("a.spec.ts", ["x"], ["/caf%C3%A9"]),
    ]);
    expect(counts(view)).toEqual([1, 1]);
  });

  it("carries the API endpoints of the map", () => {
    const map = mapOf(["/"], ["/api/health"]);
    // Each with its callers: none here.
    expect(buildCoverage(map, []).endpoints).toEqual([
      { route: "/api/health", file: "app/api/health/route.ts", callers: [] },
    ]);
  });
});

describe("the coverage view of the API endpoints", () => {
  const API = mapOf(["/", "/orders"], ["/api/orders", "/api/orders/[id]"]);

  it("joins each endpoint with the tests that call it, and their methods", () => {
    const list = caller("a.spec.ts", ["list"], ["GET /api/orders"]);
    const add = caller(
      "b.spec.ts",
      ["add"],
      ["GET /api/orders", "POST /api/orders"],
    );
    expect(buildCoverage(API, [add, list]).endpoints).toEqual([
      {
        route: "/api/orders",
        file: "app/api/orders/route.ts",
        callers: [
          { test: list, methods: ["GET"] },
          { test: add, methods: ["GET", "POST"] },
        ],
      },
      {
        route: "/api/orders/[id]",
        file: "app/api/orders/[id]/route.ts",
        callers: [],
      },
    ]);
  });

  it("puts a called path under the dynamic endpoint that serves it", () => {
    const view = buildCoverage(API, [
      caller("a.spec.ts", ["x"], ["DELETE /api/orders/42"]),
    ]);
    expect(callers(view)).toEqual([
      ["/api/orders"],
      ["/api/orders/[id]", "DELETE a.spec.ts"],
    ]);
  });

  it("lists a test once under an endpoint it called at two addresses", () => {
    const view = buildCoverage(API, [
      caller(
        "a.spec.ts",
        ["x"],
        ["GET /api/orders/1", "GET /api/orders/2", "PUT /api/orders/2/"],
      ),
    ]);
    expect(callers(view)).toEqual([
      ["/api/orders"],
      ["/api/orders/[id]", "GET,PUT a.spec.ts"],
    ]);
  });

  it("lists the methods once each, in code-unit order", () => {
    const view = buildCoverage(API, [
      caller(
        "a.spec.ts",
        ["x"],
        ["POST /api/orders", "GET /api/orders", "DELETE /api/orders/"],
      ),
    ]);
    expect(callers(view)[0]).toEqual([
      "/api/orders",
      "DELETE,GET,POST a.spec.ts",
    ]);
  });

  it("does not depend on the order of the tests", () => {
    const tests = [
      caller("b.spec.ts", ["x"], ["GET /api/orders"]),
      caller("a.spec.ts", ["y"], ["GET /api/orders"]),
      caller("a.spec.ts", ["x"], ["GET /api/orders"], "firefox"),
      caller("a.spec.ts", ["x"], ["GET /api/orders"], "chromium"),
    ];
    const forwards = buildCoverage(API, tests);
    expect(buildCoverage(API, [...tests].reverse())).toEqual(forwards);
    expect(
      forwards.endpoints[0]?.callers.map(({ test: one }) =>
        [one.spec, ...one.test, one.project].join(" "),
      ),
    ).toEqual([
      "a.spec.ts x chromium",
      "a.spec.ts x firefox",
      "a.spec.ts y chromium",
      "b.spec.ts x chromium",
    ]);
  });

  it("does not put the request for a page under an endpoint", () => {
    // Every page the browser loads is a GET in the fingerprint.
    const view = buildCoverage(mapOf(["/orders"], ["/[...rest]", "/api"]), [
      caller("a.spec.ts", ["x"], ["GET /orders"]),
    ]);
    expect(callers(view)).toEqual([["/[...rest]"], ["/api"]]);
  });

  it("does not count a call for a page", () => {
    const view = buildCoverage(API, [
      caller("a.spec.ts", ["x"], ["GET /orders", "GET /api/orders"]),
    ]);
    expect(counts(view)).toEqual([0, 0]);
  });

  it("counts a visit to an endpoint's address as a call only when it is recorded as one", () => {
    // The pages alone do not say a request reached the endpoint.
    const visited = test("a.spec.ts", ["x"], ["/api/orders"]);
    expect(callers(buildCoverage(API, [visited]))).toEqual([
      ["/api/orders"],
      ["/api/orders/[id]"],
    ]);
  });

  it("puts a call under the endpoint when a page and an endpoint share a route", () => {
    // Next.js refuses to build such an app; the call is still the endpoint's.
    const view = buildCoverage(mapOf(["/a"], ["/a"]), [
      caller("a.spec.ts", ["x"], ["POST /a"]),
    ]);
    expect(callers(view)).toEqual([["/a", "POST a.spec.ts"]]);
    expect(counts(view)).toEqual([0]);
  });

  it("does not put a call a parallel route's page answers under a dynamic endpoint", () => {
    const map: AppMap = {
      ...mapOf([], ["/dashboard/[id]"]),
      unmapped: [
        {
          file: "app/dashboard/@team/settings/page.tsx",
          why: "under a parallel route, @team",
          route: "/dashboard/settings",
        },
      ],
    };
    const view = buildCoverage(map, [
      caller("a.spec.ts", ["x"], ["GET /dashboard/settings"]),
    ]);
    expect(callers(view)).toEqual([["/dashboard/[id]"]]);
  });

  it("puts a path with one redacted part under its dynamic endpoint", () => {
    const view = buildCoverage(mapOf([], ["/api/users/[email]"]), [
      caller("a.spec.ts", ["x"], ["GET /api/users/[REDACTED]"]),
    ]);
    expect(callers(view)).toEqual([["/api/users/[email]", "GET a.spec.ts"]]);
  });

  it("puts a path that was redacted whole under no endpoint", () => {
    const view = buildCoverage(mapOf([], ["/[...rest]", "/[slug]"]), [
      caller("a.spec.ts", ["x"], ["GET /[REDACTED]"]),
    ]);
    expect(callers(view)).toEqual([["/[...rest]"], ["/[slug]"]]);
  });

  it("puts a call under both of two folders a browser cannot tell apart", () => {
    const view = buildCoverage(mapOf([], ["/cafe\u0301", "/caf\u00e9"]), [
      caller("a.spec.ts", ["x"], ["GET /caf%C3%A9"]),
    ]);
    expect(callers(view).map((one) => one.length)).toEqual([2, 2]);
  });
});

describe("the coverage view, printed", () => {
  it("lists each page with its tests, and says which are uncovered", () => {
    const view = buildCoverage(MAP, [
      test("tests/home.spec.ts", ["home", "heading"], ["/"]),
      test("tests/about.spec.ts", ["about"], ["/", "/about"]),
    ]);
    expect(formatCoverage(view)).toBe(
      [
        "jevy coverage: 2 of 3 pages are visited by a test (the last run recorded 2 tests)",
        "",
        "/  (app/page.tsx)",
        "  tests/about.spec.ts › about [chromium]",
        "  tests/home.spec.ts › home › heading [chromium]",
        "",
        "/about  (app/about/page.tsx)",
        "  tests/about.spec.ts › about [chromium]",
        "",
        "/pricing  (app/pricing/page.tsx)",
        "  uncovered: no test visits this page",
        "",
      ].join("\n"),
    );
  });

  it("leaves the brackets off a test in an unnamed project", () => {
    const view = buildCoverage(MAP, [test("a.spec.ts", ["x"], ["/"], "")]);
    expect(formatCoverage(view)).toContain("\n  a.spec.ts › x\n");
  });

  it.each([
    [0, 1, "0 of 1 page is visited by a test (the last run recorded 0 tests)"],
    [1, 1, "1 of 1 page is visited by a test (the last run recorded 1 test)"],
    [
      0,
      2,
      "0 of 2 pages are visited by a test (the last run recorded 0 tests)",
    ],
  ])("counts %i of %i", (covered, total, line) => {
    const pages = MAP.pages.slice(0, total);
    const tests = covered === 0 ? [] : [test("a.spec.ts", ["x"], ["/"])];
    const text = formatCoverage(
      buildCoverage({ pages, endpoints: [], unmapped: [], links: [] }, tests),
    );
    expect(text.split("\n")[0]).toBe(`jevy coverage: ${line}`);
  });

  it("says so when the map has no page", () => {
    expect(
      formatCoverage(
        buildCoverage(
          { pages: [], endpoints: [], unmapped: [], links: [] },
          [],
        ),
      ),
    ).toBe("jevy coverage: no page found\n");
  });

  it("names the pages it could not map, so none is dropped unseen", () => {
    const view = buildCoverage(
      {
        pages: [{ route: "/", file: "app/page.tsx" }],
        endpoints: [],
        unmapped: [
          {
            file: "app/@modal/login/page.tsx",
            why: "under a parallel route, @modal",
          },
          {
            file: "app/feed/(..)photo/page.tsx",
            why: "under an intercepting route, (..)photo",
          },
        ],
        links: [],
      },
      [],
    );
    expect(formatCoverage(view)).toBe(
      [
        "jevy coverage: 0 of 1 page is visited by a test (the last run recorded 0 tests)",
        "",
        "/  (app/page.tsx)",
        "  uncovered: no test visits this page",
        "",
        "Not mapped: 2 files",
        "  app/@modal/login/page.tsx  (under a parallel route, @modal)",
        "  app/feed/(..)photo/page.tsx  (under an intercepting route, (..)photo)",
        "",
      ].join("\n"),
    );
  });

  it("lists the API endpoints, and says their callers are not recorded", () => {
    // The callers are recorded now. With no test recorded, none is listed.
    const view = buildCoverage(
      mapOf(["/"], ["/api/health", "/api/orders/[id]"]),
      [],
    );
    expect(formatCoverage(view)).toBe(
      [
        "jevy coverage: 0 of 1 page is visited by a test (the last run recorded 0 tests)",
        "",
        "/  (app/page.tsx)",
        "  uncovered: no test visits this page",
        "",
        "API endpoints: 0 of 2 are called by a test",
        "  /api/health  (app/api/health/route.ts)",
        "    uncovered: no test calls this endpoint",
        "  /api/orders/[id]  (app/api/orders/[id]/route.ts)",
        "    uncovered: no test calls this endpoint",
        "",
      ].join("\n"),
    );
  });

  it("lists each API endpoint with the tests that call it, and says which are uncovered", () => {
    const view = buildCoverage(
      mapOf(["/"], ["/api/health", "/api/orders", "/api/orders/[id]"]),
      [
        caller("tests/b.spec.ts", ["orders", "add"], ["POST /api/orders"]),
        caller(
          "tests/a.spec.ts",
          ["list"],
          ["GET /api/orders", "GET /api/orders/7", "DELETE /api/orders/7"],
          "",
        ),
      ],
    );
    expect(formatCoverage(view)).toBe(
      [
        "jevy coverage: 0 of 1 page is visited by a test (the last run recorded 2 tests)",
        "",
        "/  (app/page.tsx)",
        "  uncovered: no test visits this page",
        "",
        "API endpoints: 2 of 3 are called by a test",
        "  /api/health  (app/api/health/route.ts)",
        "    uncovered: no test calls this endpoint",
        "  /api/orders  (app/api/orders/route.ts)",
        "    GET  tests/a.spec.ts › list",
        "    POST  tests/b.spec.ts › orders › add [chromium]",
        "  /api/orders/[id]  (app/api/orders/[id]/route.ts)",
        "    DELETE, GET  tests/a.spec.ts › list",
        "",
      ].join("\n"),
    );
  });

  it.each([
    [1, 1, "API endpoints: 1 of 1 is called by a test"],
    [1, 2, "API endpoints: 1 of 2 are called by a test"],
    [2, 2, "API endpoints: 2 of 2 are called by a test"],
    [0, 2, "API endpoints: 0 of 2 are called by a test"],
  ])("counts %i of %i called endpoints", (called, total, line) => {
    const routes = ["/api/a", "/api/b"].slice(0, total);
    const calls = routes.slice(0, called).map((route) => `GET ${route}`);
    const text = formatCoverage(
      buildCoverage(mapOf([], routes), [caller("a.spec.ts", ["x"], calls)]),
    );
    expect(text.split("\n")[2]).toBe(line);
  });

  it("lists the API endpoints of an app with no page", () => {
    expect(formatCoverage(buildCoverage(mapOf([], ["/api"]), []))).toBe(
      [
        "jevy coverage: no page found",
        "",
        "API endpoints: 0 of 1 is called by a test",
        "  /api  (app/api/route.ts)",
        "    uncovered: no test calls this endpoint",
        "",
      ].join("\n"),
    );
  });

  it("counts the tests of the run, so a partial run can be told", () => {
    // A run of one file leaves the pages of the others "uncovered".
    const tests = [
      test("a.spec.ts", ["x"], ["/"]),
      test("b.spec.ts", ["visits nothing in the map"], ["/elsewhere"]),
      test("c.spec.ts", ["visits nothing"], []),
    ];
    expect(formatCoverage(buildCoverage(MAP, tests)).split("\n")[0]).toBe(
      "jevy coverage: 1 of 3 pages are visited by a test (the last run recorded 3 tests)",
    );
  });

  it("names the linked directories it did not walk into", () => {
    const view = buildCoverage(
      {
        pages: [{ route: "/", file: "app/page.tsx" }],
        endpoints: [],
        unmapped: [],
        links: ["app/b", "app/settings"],
      },
      [],
    );
    expect(formatCoverage(view)).toBe(
      [
        "jevy coverage: 0 of 1 page is visited by a test (the last run recorded 0 tests)",
        "",
        "/  (app/page.tsx)",
        "  uncovered: no test visits this page",
        "",
        "Not followed: 2 symbolic links to a directory, whose pages and API endpoints are not listed",
        "  app/b",
        "  app/settings",
        "",
      ].join("\n"),
    );
  });

  it("names the unmapped pages when no page was mapped at all", () => {
    const view = buildCoverage(
      {
        pages: [],
        endpoints: [],
        unmapped: [
          { file: "app/@a/page.tsx", why: "under a parallel route, @a" },
        ],
        links: [],
      },
      [],
    );
    expect(formatCoverage(view)).toBe(
      [
        "jevy coverage: no page found",
        "",
        "Not mapped: 1 file",
        "  app/@a/page.tsx  (under a parallel route, @a)",
        "",
      ].join("\n"),
    );
  });

  it("escapes control characters in names from the repository", () => {
    const view = buildCoverage(
      {
        pages: [{ route: "/a\u001b[2K", file: "app/a\u001b[2K/page.tsx" }],
        endpoints: [{ route: "/b\u001b[2K", file: "app/b\u001b[2K/route.ts" }],
        unmapped: [
          { file: "app/@x\n/page.tsx", why: "under a parallel route, @x\n" },
        ],
        links: [],
      },
      [
        test(
          "a\r.spec.ts",
          ["fake\njevy coverage: 9 of 9"],
          ["/a%1B[2K"],
          "p\u202e",
        ),
      ],
    );
    const text = formatCoverage(view);
    for (const control of ["\u001b", "\r", "\u202e"]) {
      expect(text).not.toContain(control);
    }
    expect(text).not.toContain("\njevy coverage: 9 of 9");
    expect(text).toContain("fake\\njevy coverage: 9 of 9");
  });

  it("escapes control characters in the name of a test that calls an endpoint", () => {
    const view = buildCoverage(mapOf([], ["/api/a", "/api/b"]), [
      caller(
        "a\r.spec.ts",
        ["x\n  /api/b  (app/api/b/route.ts)\n    GET  fake.spec.ts › forged"],
        ["GET /api/a"],
        "p\u001b[2K",
      ),
    ]);
    const text = formatCoverage(view);
    for (const control of ["\u001b", "\r"]) {
      expect(text).not.toContain(control);
    }
    // The forged caller is on the real caller's line, and /api/b is uncovered.
    expect(text).not.toContain("\n    GET  fake.spec.ts › forged");
    // Three lines of headline, two endpoints with a line each, a final newline.
    expect(text.split("\n")).toHaveLength(8);
    expect(text).toContain(
      "  /api/b  (app/api/b/route.ts)\n    uncovered: no test calls this endpoint\n",
    );
  });
});
