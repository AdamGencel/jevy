import { describe, expect, it } from "vitest";
import type { AppMap } from "./app-router.js";
import { formatMap } from "./format.js";

const EMPTY: AppMap = { pages: [], endpoints: [], unmapped: [], links: [] };

describe("the app map, printed", () => {
  it("lists each page and each API endpoint with its route and its file", () => {
    const map: AppMap = {
      ...EMPTY,
      pages: [
        { route: "/", file: "app/page.tsx" },
        { route: "/cart", file: "app/(shop)/cart/page.tsx" },
        { route: "/orders/[id]", file: "app/orders/[id]/page.tsx" },
      ],
      endpoints: [
        { route: "/api/orders/[id]", file: "app/api/orders/[id]/route.ts" },
      ],
    };
    expect(formatMap(map)).toBe(
      [
        "jevy map: 3 pages and 1 API endpoint",
        "",
        "Pages",
        "  /  (app/page.tsx)",
        "  /cart  (app/(shop)/cart/page.tsx)",
        "  /orders/[id]  (app/orders/[id]/page.tsx)",
        "",
        "API endpoints",
        "  /api/orders/[id]  (app/api/orders/[id]/route.ts)",
        "",
      ].join("\n"),
    );
  });

  it.each([
    [1, 0, "1 page and 0 API endpoints"],
    [0, 2, "0 pages and 2 API endpoints"],
    [2, 1, "2 pages and 1 API endpoint"],
  ])("counts %i and %i", (pages, endpoints, line) => {
    const entry = (index: number): { route: string; file: string } => ({
      route: `/${String(index)}`,
      file: `app/${String(index)}/x.ts`,
    });
    const text = formatMap({
      ...EMPTY,
      pages: Array.from({ length: pages }, (_one, index) => entry(index)),
      endpoints: Array.from({ length: endpoints }, (_one, index) =>
        entry(index),
      ),
    });
    expect(text.split("\n")[0]).toBe(`jevy map: ${line}`);
  });

  it("leaves out the heading of a list that is empty", () => {
    const text = formatMap({
      ...EMPTY,
      endpoints: [{ route: "/api", file: "app/api/route.ts" }],
    });
    expect(text).toBe(
      [
        "jevy map: 0 pages and 1 API endpoint",
        "",
        "API endpoints",
        "  /api  (app/api/route.ts)",
        "",
      ].join("\n"),
    );
  });

  it("says so when the app directory holds no page and no endpoint", () => {
    expect(formatMap(EMPTY)).toBe(
      "jevy map: no page and no API endpoint found\n",
    );
  });

  it("names each file it did not map, with the reason", () => {
    const map: AppMap = {
      ...EMPTY,
      pages: [{ route: "/", file: "app/page.tsx" }],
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
    };
    expect(formatMap(map)).toBe(
      [
        "jevy map: 1 page and 0 API endpoints",
        "",
        "Pages",
        "  /  (app/page.tsx)",
        "",
        "Not mapped: 2 files",
        "  app/@modal/login/page.tsx  (under a parallel route, @modal)",
        "  app/feed/(..)photo/page.tsx  (under an intercepting route, (..)photo)",
        "",
      ].join("\n"),
    );
  });

  it("names the unmapped files when nothing was mapped at all", () => {
    const map: AppMap = {
      ...EMPTY,
      unmapped: [
        { file: "app/@a/page.tsx", why: "under a parallel route, @a" },
      ],
    };
    expect(formatMap(map)).toBe(
      [
        "jevy map: no page and no API endpoint found",
        "",
        "Not mapped: 1 file",
        "  app/@a/page.tsx  (under a parallel route, @a)",
        "",
      ].join("\n"),
    );
  });

  it("names the linked directories that were not walked into", () => {
    const text = formatMap({ ...EMPTY, links: ["app/b", "app/settings"] });
    expect(text).toBe(
      [
        "jevy map: no page and no API endpoint found",
        "",
        "Not followed: 2 symbolic links to a directory, whose pages and API endpoints are not listed",
        "  app/b",
        "  app/settings",
        "",
      ].join("\n"),
    );
    expect(formatMap({ ...EMPTY, links: ["app/b"] })).toContain(
      "Not followed: 1 symbolic link to a directory, whose",
    );
  });

  it("escapes control characters in names from the repository", () => {
    const text = formatMap({
      pages: [{ route: "/a\u001b[2K", file: "app/a\u001b[2K/page.tsx" }],
      endpoints: [{ route: "/b\r", file: "app/b\r/route.ts" }],
      unmapped: [
        {
          file: "app/@x\njevy map: 9 pages/page.tsx",
          why: "under a parallel route, @x\njevy map: 9 pages",
        },
      ],
      links: ["app/l‮"],
    });
    for (const control of ["\u001b", "\r", "‮"]) {
      expect(text).not.toContain(control);
    }
    expect(text).not.toContain("\njevy map: 9 pages");
    expect(text).toContain("@x\\njevy map: 9 pages");
  });
});
