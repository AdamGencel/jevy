import { mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { mapPages, readAppDir } from "./app-router.js";

describe("the app map, from the paths under a Next.js app directory", () => {
  it("has a page for each page file, named by its folders", () => {
    expect(
      mapPages(["page.tsx", "about/page.tsx", "docs/guides/install/page.tsx"]),
    ).toEqual({
      pages: [
        { route: "/", file: "page.tsx" },
        { route: "/about", file: "about/page.tsx" },
        { route: "/docs/guides/install", file: "docs/guides/install/page.tsx" },
      ],
      unmapped: [],
      links: [],
    });
  });

  it.each(["page.js", "page.jsx", "page.ts", "page.tsx"])(
    "reads %s as a page",
    (name) => {
      expect(mapPages([`a/${name}`]).pages).toEqual([
        { route: "/a", file: `a/${name}` },
      ]);
    },
  );

  it.each([
    "layout.tsx",
    "loading.tsx",
    "route.ts",
    "a/page.test.tsx",
    "a/page.module.css",
    "a/page.mdx",
    "a/page",
    "a/mypage.tsx",
    "a/Page.tsx",
    "a/page.tsx/notes.txt",
  ])("does not read %s as a page", (file) => {
    expect(mapPages([file])).toEqual({ pages: [], unmapped: [], links: [] });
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
    expect(mapPages(files).pages.map((page) => page.route)).toEqual(routes);
    expect(
      mapPages([...files].reverse()).pages.map((page) => page.route),
    ).toEqual(routes);
  });

  it("lists a route once when two files serve it, under the first", () => {
    expect(mapPages(["a/page.tsx", "a/page.js"]).pages).toEqual([
      { route: "/a", file: "a/page.js" },
    ]);
  });

  it("leaves out a page in a private folder, which Next.js does not route", () => {
    expect(mapPages(["_components/page.tsx", "a/_lib/b/page.tsx"])).toEqual({
      pages: [],
      unmapped: [],
      links: [],
    });
  });

  it.each([
    ["a dynamic segment", "orders/[id]/page.tsx"],
    ["a catch-all segment", "docs/[...slug]/page.tsx"],
    ["an optional catch-all segment", "docs/[[...slug]]/page.tsx"],
    ["a route group", "(shop)/cart/page.tsx"],
    ["a parallel route", "@modal/login/page.tsx"],
    ["an intercepting route", "feed/(..)photo/page.tsx"],
  ])(
    "does not guess the route of a page under %s, and says so",
    (_what, file) => {
      expect(mapPages([file, "page.tsx"])).toEqual({
        pages: [{ route: "/", file: "page.tsx" }],
        unmapped: [file],
        links: [],
      });
    },
  );

  it("carries the linked directories it is told of, sorted", () => {
    expect(mapPages(["page.tsx"], ["b", "a/c"]).links).toEqual(["a/c", "b"]);
  });

  it("lists the pages it did not map in code-unit order", () => {
    expect(
      mapPages(["b/[id]/page.tsx", "(a)/page.tsx", "B/[id]/page.tsx"]).unmapped,
    ).toEqual(["(a)/page.tsx", "B/[id]/page.tsx", "b/[id]/page.tsx"]);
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

  it("do not name a linked directory that could hold no page", async () => {
    await mkdir(join(dir, "_private"));
    await symlink(outside, join(dir, "_private", "linked"));
    await symlink(outside, join(dir, "_hidden"));
    await symlink(outside, join(dir, "node_modules"));
    expect((await readAppDir(dir)).links).toEqual([]);
  });
});
