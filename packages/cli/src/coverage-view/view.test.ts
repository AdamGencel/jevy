import { describe, expect, it } from "vitest";
import type { TestPages } from "./fingerprints.js";
import { buildCoverage, formatCoverage } from "./view.js";

function test(
  spec: string,
  titles: readonly string[],
  pages: readonly string[],
  project = "chromium",
): TestPages {
  return { spec, project, test: titles, pages };
}

const MAP = {
  pages: [
    { route: "/", file: "app/page.tsx" },
    { route: "/about", file: "app/about/page.tsx" },
    { route: "/pricing", file: "app/pricing/page.tsx" },
  ],
  unmapped: [],
  links: [],
};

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
      unmapped: [],
      links: [],
    };
    const view = buildCoverage(map, [
      test("a.spec.ts", ["x"], ["/about%2Fteam"]),
    ]);
    expect(view.pages[0]?.tests).toEqual([]);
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
      buildCoverage({ pages, unmapped: [], links: [] }, tests),
    );
    expect(text.split("\n")[0]).toBe(`jevy coverage: ${line}`);
  });

  it("says so when the map has no page", () => {
    expect(
      formatCoverage(buildCoverage({ pages: [], unmapped: [], links: [] }, [])),
    ).toBe("jevy coverage: no page found\n");
  });

  it("names the pages it could not map, so none is dropped unseen", () => {
    const view = buildCoverage(
      {
        pages: [{ route: "/", file: "app/page.tsx" }],
        unmapped: ["app/(shop)/cart/page.tsx", "app/orders/[id]/page.tsx"],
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
        "Not mapped yet: 2 pages under a dynamic segment, a route group or a parallel route",
        "  app/(shop)/cart/page.tsx",
        "  app/orders/[id]/page.tsx",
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
        "Not followed: 2 symbolic links to a directory, whose pages are not listed",
        "  app/b",
        "  app/settings",
        "",
      ].join("\n"),
    );
  });

  it("names the unmapped pages when no page was mapped at all", () => {
    const view = buildCoverage(
      { pages: [], unmapped: ["app/[id]/page.tsx"], links: [] },
      [],
    );
    expect(formatCoverage(view)).toBe(
      [
        "jevy coverage: no page found",
        "",
        "Not mapped yet: 1 page under a dynamic segment, a route group or a parallel route",
        "  app/[id]/page.tsx",
        "",
      ].join("\n"),
    );
  });

  it("escapes control characters in names from the repository", () => {
    const view = buildCoverage(
      {
        pages: [{ route: "/a\u001b[2K", file: "app/a\u001b[2K/page.tsx" }],
        unmapped: ["app/[x]\n/page.tsx"],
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
});
