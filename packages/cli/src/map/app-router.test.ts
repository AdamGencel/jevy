import {
  chmod,
  mkdir,
  mkdtemp,
  rm,
  symlink,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { mapApp, readAppDir } from "./app-router.js";
import { MapError } from "./errors.js";

describe("the app map, from the paths under a Next.js app directory", () => {
  it("has a page for each page file, named by its folders", () => {
    expect(
      mapApp(["page.tsx", "about/page.tsx", "docs/guides/install/page.tsx"]),
    ).toEqual({
      pages: [
        { route: "/", file: "page.tsx" },
        { route: "/about", file: "about/page.tsx" },
        { route: "/docs/guides/install", file: "docs/guides/install/page.tsx" },
      ],
      endpoints: [],
      unmapped: [],
      links: [],
    });
  });

  it.each(["page.js", "page.jsx", "page.ts", "page.tsx"])(
    "reads %s as a page",
    (name) => {
      expect(mapApp([`a/${name}`]).pages).toEqual([
        { route: "/a", file: `a/${name}` },
      ]);
    },
  );

  it.each([
    "layout.tsx",
    "loading.tsx",
    "a/page.test.tsx",
    "a/page.module.css",
    "a/page",
    "a/mypage.tsx",
    "a/Page.tsx",
    "a/page.tsx/notes.txt",
  ])("does not read %s as a page", (file) => {
    expect(mapApp([file])).toEqual({
      pages: [],
      endpoints: [],
      unmapped: [],
      links: [],
    });
  });

  it("is in code-unit order whatever order the files come in", () => {
    const files = [
      "b/page.tsx",
      "page.tsx",
      "a/z/page.tsx",
      "a/page.tsx",
      "B/page.tsx",
    ];
    const routes = ["/", "/B", "/a", "/a/z", "/b"];
    expect(mapApp(files).pages.map((page) => page.route)).toEqual(routes);
    expect(
      mapApp([...files].reverse()).pages.map((page) => page.route),
    ).toEqual(routes);
  });

  it("lists a route once when two files serve it, under the first", () => {
    expect(mapApp(["a/page.tsx", "a/page.js"]).pages).toEqual([
      { route: "/a", file: "a/page.js" },
    ]);
  });

  it("leaves out a page in a private folder, which Next.js does not route", () => {
    expect(
      mapApp([
        "_components/page.tsx",
        "a/_lib/b/page.tsx",
        "_internal/route.ts",
      ]),
    ).toEqual({
      pages: [],
      endpoints: [],
      unmapped: [],
      links: [],
    });
  });

  it.each([
    ["a dynamic segment", "orders/[id]/page.tsx", "/orders/[id]"],
    ["a dynamic segment at the root", "[lang]/page.tsx", "/[lang]"],
    ["two dynamic segments", "[team]/[repo]/page.tsx", "/[team]/[repo]"],
    ["a catch-all segment", "docs/[...slug]/page.tsx", "/docs/[...slug]"],
    [
      "an optional catch-all segment",
      "docs/[[...slug]]/page.tsx",
      "/docs/[[...slug]]",
    ],
    ["a route group, which is in no route", "(shop)/cart/page.tsx", "/cart"],
    ["a route group at the root", "(marketing)/page.tsx", "/"],
    ["a group inside a group", "(a)/(b)/c/page.tsx", "/c"],
    ["a group after a segment", "a/(b)/[id]/page.tsx", "/a/[id]"],
    ["a group after a catch-all", "a/[...slug]/(b)/page.tsx", "/a/[...slug]"],
  ])("reads the route of a page under %s", (_what, file, route) => {
    expect(mapApp([file])).toEqual({
      pages: [{ route, file }],
      endpoints: [],
      unmapped: [],
      links: [],
    });
  });

  it.each([
    [
      "an intercepting route",
      "feed/(..)photo/page.tsx",
      "under an intercepting route, (..)photo",
    ],
    [
      "an intercepting route of the same level",
      "feed/(.)photo/page.tsx",
      "under an intercepting route, (.)photo",
    ],
    [
      "an intercepting route from the root",
      "feed/(...)photo/page.tsx",
      "under an intercepting route, (...)photo",
    ],
    [
      "an intercepting route two levels up",
      "a/b/(..)(..)photo/page.tsx",
      "under an intercepting route, (..)(..)photo",
    ],
    [
      "a bracket that is not closed",
      "orders/[id/page.tsx",
      "under a folder name the map cannot read, [id",
    ],
    [
      "a bracket inside a name",
      "orders/order-[id]/page.tsx",
      "under a folder name the map cannot read, order-[id]",
    ],
    [
      "an optional segment that is not a catch-all",
      "orders/[[id]]/page.tsx",
      "under a folder name the map cannot read, [[id]]",
    ],
    [
      "a segment with no name",
      "orders/[]/page.tsx",
      "under a folder name the map cannot read, []",
    ],
    [
      "a catch-all with no name",
      "docs/[...]/page.tsx",
      "under a folder name the map cannot read, [...]",
    ],
    [
      "a group that is not closed",
      "(shop/cart/page.tsx",
      "under a folder name the map cannot read, (shop",
    ],
    [
      "a catch-all segment with a folder after it",
      "docs/[...slug]/edit/page.tsx",
      "the catch-all segment [...slug] is not the last part of the route",
    ],
    [
      "an optional catch-all segment with a folder after it",
      "docs/[[...slug]]/[id]/page.tsx",
      "the catch-all segment [[...slug]] is not the last part of the route",
    ],
  ])(
    "does not guess the route of a page under %s, and says why",
    (_what, file, why) => {
      expect(mapApp([file, "page.tsx"])).toEqual({
        pages: [{ route: "/", file: "page.tsx" }],
        endpoints: [],
        unmapped: [{ file, why }],
        links: [],
      });
    },
  );

  it("names a page in a parallel route, with the route it answers at", () => {
    // A slot's name is in no address: this page answers at /dashboard/settings.
    expect(
      mapApp(["dashboard/@team/settings/page.tsx", "@modal/(auth)/page.tsx"]),
    ).toEqual({
      pages: [],
      endpoints: [],
      unmapped: [
        {
          file: "@modal/(auth)/page.tsx",
          why: "under a parallel route, @modal",
          route: "/",
        },
        {
          file: "dashboard/@team/settings/page.tsx",
          why: "under a parallel route, @team",
          route: "/dashboard/settings",
        },
      ],
      links: [],
    });
  });

  it("gives no route to a parallel route's page when the rest cannot be read", () => {
    expect(
      mapApp(["@a/(..)b/page.tsx", "@a/[...c]/d/page.tsx", "@a/x[y]/page.tsx"])
        .unmapped,
    ).toEqual([
      { file: "@a/(..)b/page.tsx", why: "under a parallel route, @a" },
      { file: "@a/[...c]/d/page.tsx", why: "under a parallel route, @a" },
      { file: "@a/x[y]/page.tsx", why: "under a parallel route, @a" },
    ]);
  });

  it.each(["page.mdx", "page.md"])(
    "names %s, which is a page only where the project says so",
    (name) => {
      // Next.js reads it as a page when pageExtensions lists the ending.
      expect(mapApp([`blog/${name}`, "page.tsx"])).toEqual({
        pages: [{ route: "/", file: "page.tsx" }],
        endpoints: [],
        unmapped: [
          {
            file: `blog/${name}`,
            why: "a page only if pageExtensions lists its ending, which the map does not read",
            route: "/blog",
          },
        ],
        links: [],
      });
    },
  );

  it("leaves out a Markdown file that could be no page", () => {
    expect(
      mapApp(["_drafts/page.mdx", "a/route.mdx", "a/page.test.mdx"]).unmapped,
    ).toEqual([]);
  });

  it("names a second dynamic segment that serves what another one serves", () => {
    // Next.js refuses two names for one dynamic part of an address.
    expect(mapApp(["(b)/t/[slug]/page.tsx", "(a)/t/[id]/page.tsx"])).toEqual({
      pages: [{ route: "/t/[id]", file: "(a)/t/[id]/page.tsx" }],
      endpoints: [],
      unmapped: [
        {
          file: "(b)/t/[slug]/page.tsx",
          why: "serves the addresses /t/[id] serves, which another file already serves",
        },
      ],
      links: [],
    });
    expect(
      mapApp(["a/[...x]/page.tsx", "a/[...y]/page.tsx"]).unmapped,
    ).toHaveLength(1);
    // A dynamic segment and a catch-all are two routes, and Next.js builds both.
    expect(mapApp(["a/[x]/page.tsx", "a/[...y]/page.tsx"]).unmapped).toEqual(
      [],
    );
  });

  it("names a page beside an optional catch-all that serves its address", () => {
    // Next.js refuses /shop beside /shop/[[...filters]]: both serve /shop.
    expect(mapApp(["shop/[[...filters]]/page.tsx", "shop/page.tsx"])).toEqual({
      pages: [
        {
          route: "/shop/[[...filters]]",
          file: "shop/[[...filters]]/page.tsx",
        },
      ],
      endpoints: [],
      unmapped: [
        {
          file: "shop/page.tsx",
          why: "serves the addresses /shop/[[...filters]] serves, which another file already serves",
        },
      ],
      links: [],
    });
    expect(
      mapApp(["(a)/shop/page.tsx", "(b)/shop/[[...filters]]/page.tsx"])
        .unmapped,
    ).toEqual([
      {
        file: "(b)/shop/[[...filters]]/page.tsx",
        why: "serves the addresses /shop serves, which another file already serves",
      },
    ]);
    // At the root too.
    expect(mapApp(["[[...all]]/page.tsx", "page.tsx"]).unmapped).toHaveLength(
      1,
    );
  });

  it("names a second file that serves a route, and lists the route once", () => {
    // Next.js refuses to build two pages that resolve to one route.
    expect(mapApp(["(b)/about/page.tsx", "(a)/about/page.tsx"])).toEqual({
      pages: [{ route: "/about", file: "(a)/about/page.tsx" }],
      endpoints: [],
      unmapped: [
        {
          file: "(b)/about/page.tsx",
          why: "serves /about, which another file already serves",
        },
      ],
      links: [],
    });
    expect(mapApp(["a/page.tsx", "a/page.js"]).unmapped).toEqual([
      {
        file: "a/page.tsx",
        why: "serves /a, which another file already serves",
      },
    ]);
  });

  it("carries the linked directories it is told of, sorted", () => {
    expect(mapApp(["page.tsx"], ["b", "a/c"]).links).toEqual(["a/c", "b"]);
  });

  it("lists the files it did not map in code-unit order", () => {
    expect(
      mapApp(["b/@x/page.tsx", "@a/route.ts", "B/@x/page.tsx"]).unmapped.map(
        (one) => one.file,
      ),
    ).toEqual(["@a/route.ts", "B/@x/page.tsx", "b/@x/page.tsx"]);
  });
});

describe("the API endpoints of the app map", () => {
  it("has an endpoint for each route file, named by its folders", () => {
    expect(
      mapApp([
        "api/orders/[id]/route.ts",
        "api/health/route.ts",
        "(internal)/api/[...path]/route.ts",
        "page.tsx",
      ]),
    ).toEqual({
      pages: [{ route: "/", file: "page.tsx" }],
      endpoints: [
        { route: "/api/[...path]", file: "(internal)/api/[...path]/route.ts" },
        { route: "/api/health", file: "api/health/route.ts" },
        { route: "/api/orders/[id]", file: "api/orders/[id]/route.ts" },
      ],
      unmapped: [],
      links: [],
    });
  });

  it.each(["route.js", "route.jsx", "route.ts", "route.tsx"])(
    "reads %s as an endpoint",
    (name) => {
      expect(mapApp([`api/${name}`]).endpoints).toEqual([
        { route: "/api", file: `api/${name}` },
      ]);
    },
  );

  it.each([
    "api/route.test.ts",
    "api/routes.ts",
    "api/Route.ts",
    "api/route.json",
    "api/route",
    "api/route.ts/notes.txt",
  ])("does not read %s as an endpoint", (file) => {
    expect(mapApp([file])).toEqual({
      pages: [],
      endpoints: [],
      unmapped: [],
      links: [],
    });
  });

  it("names an endpoint whose route it cannot read", () => {
    // No route is told for it: Next.js has no endpoint in a slot.
    expect(mapApp(["@slot/api/route.ts"]).unmapped).toEqual([
      { file: "@slot/api/route.ts", why: "under a parallel route, @slot" },
    ]);
  });

  it("lists a page and an endpoint that share a route, each in its own list", () => {
    // Next.js refuses to build this; the map drops neither file.
    const map = mapApp(["a/page.tsx", "a/route.ts"]);
    expect(map.pages).toEqual([{ route: "/a", file: "a/page.tsx" }]);
    expect(map.endpoints).toEqual([{ route: "/a", file: "a/route.ts" }]);
    expect(map.unmapped).toEqual([]);
  });
});

describe("the files under an app directory", () => {
  let dir = "";
  let outside = "";

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "jevy-map-"));
    outside = await mkdtemp(join(tmpdir(), "jevy-map-outside-"));
  });

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
    await rm(outside, { recursive: true, force: true });
  });

  async function file(path: string, root = dir): Promise<void> {
    await mkdir(join(root, path, ".."), { recursive: true });
    await writeFile(join(root, path), "");
  }

  it("are listed relative to it, with forward slashes, sorted", async () => {
    await file("page.tsx");
    await file("b/page.tsx");
    await file("a/deep/er/page.tsx");
    await file("a/layout.tsx");
    expect(await readAppDir(dir)).toEqual({
      files: ["a/deep/er/page.tsx", "a/layout.tsx", "b/page.tsx", "page.tsx"],
      links: [],
    });
  });

  it("do not include what is under node_modules", async () => {
    await file("node_modules/pkg/app/page.tsx");
    await file("page.tsx");
    expect((await readAppDir(dir)).files).toEqual(["page.tsx"]);
  });

  it("include a file that is a symbolic link: only its path is read", async () => {
    await file("shared-page.tsx", outside);
    await mkdir(join(dir, "linked"));
    await symlink(
      join(outside, "shared-page.tsx"),
      join(dir, "linked", "page.tsx"),
    );
    expect(await readAppDir(dir)).toEqual({
      files: ["linked/page.tsx"],
      links: [],
    });
  });

  it("name a directory that is a symbolic link, and do not walk into it", async () => {
    await file("page.tsx", outside);
    await file("page.tsx");
    await symlink(outside, join(dir, "settings"));
    // A link back to the directory itself would otherwise never end.
    await mkdir(join(dir, "a"));
    await symlink(dir, join(dir, "a", "loop"));
    expect(await readAppDir(dir)).toEqual({
      files: ["page.tsx"],
      links: ["a/loop", "settings"],
    });
  });

  it("pass over a link that leads nowhere", async () => {
    await symlink(join(outside, "gone"), join(dir, "page.tsx"));
    expect(await readAppDir(dir)).toEqual({ files: [], links: [] });
  });

  it("say which folder could not be read, without the machine's path", async () => {
    await file("page.tsx");
    await file("secret/page.tsx");
    await chmod(join(dir, "secret"), 0o000);
    try {
      const error = await readAppDir(dir).catch((thrown: unknown) => thrown);
      expect(error).toBeInstanceOf(MapError);
      const { message } = error as MapError;
      expect(message).toBe(
        "cannot read the folder secret of the app directory (EACCES)",
      );
      expect(message).not.toContain(dir);
    } finally {
      await chmod(join(dir, "secret"), 0o700);
    }
  });

  it("do not name a linked directory that could hold no page", async () => {
    await mkdir(join(dir, "_private"));
    await symlink(outside, join(dir, "_private", "linked"));
    await symlink(outside, join(dir, "_hidden"));
    await symlink(outside, join(dir, "node_modules"));
    expect((await readAppDir(dir)).links).toEqual([]);
  });
});
