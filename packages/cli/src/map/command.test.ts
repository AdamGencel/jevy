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
import { MAP_USAGE, runMap } from "./command.js";

let dir = "";

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "jevy-map-command-"));
});

afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

async function file(path: string): Promise<void> {
  await mkdir(join(dir, path, ".."), { recursive: true });
  await writeFile(join(dir, path), "");
}

function run(...argv: string[]): ReturnType<typeof runMap> {
  return runMap(argv, { cwd: dir });
}

describe("jevy map", () => {
  it("lists every page and API endpoint of the app, and exits 0", async () => {
    await file("app/page.tsx");
    await file("app/layout.tsx");
    await file("app/orders/[id]/page.tsx");
    await file("app/docs/[...slug]/page.tsx");
    await file("app/(shop)/cart/page.tsx");
    await file("app/api/orders/route.ts");
    await file("app/@modal/login/page.tsx");
    expect(await run()).toEqual({
      code: 0,
      stdout: [
        "jevy map: 4 pages and 1 API endpoint",
        "",
        "Pages",
        "  /  (app/page.tsx)",
        "  /cart  (app/(shop)/cart/page.tsx)",
        "  /docs/[...slug]  (app/docs/[...slug]/page.tsx)",
        "  /orders/[id]  (app/orders/[id]/page.tsx)",
        "",
        "API endpoints",
        "  /api/orders  (app/api/orders/route.ts)",
        "",
        "Not mapped: 1 file",
        "  app/@modal/login/page.tsx  (under a parallel route, @modal)",
        "",
      ].join("\n"),
      stderr: "",
    });
  });

  it("needs no fingerprints: it reads the app alone", async () => {
    await file("app/page.tsx");
    const result = await run();
    expect(result.code).toBe(0);
    expect(result.stdout).toContain("  /  (app/page.tsx)\n");
  });

  it("prints the same bytes when run again", async () => {
    for (const name of ["b", "a", "[id]", "(g)/c", "B"]) {
      await file(`app/${name}/page.tsx`);
      await file(`app/api/${name}/route.ts`);
    }
    const first = await run();
    expect(first.code).toBe(0);
    expect(await run()).toEqual(first);
  });

  it("exits 0 for an app directory with nothing in it", async () => {
    await mkdir(join(dir, "app"));
    expect(await run()).toEqual({
      code: 0,
      stdout: "jevy map: no page and no API endpoint found\n",
      stderr: "",
    });
  });

  it("reads src/app when there is no app directory, and app first", async () => {
    await file("src/app/page.tsx");
    expect((await run()).stdout).toContain("  /  (src/app/page.tsx)\n");
    await file("app/other/page.tsx");
    const { stdout } = await run();
    expect(stdout).toContain("  /other  (app/other/page.tsx)\n");
    expect(stdout).not.toContain("src/app");
  });

  it("reads the directory --app names", async () => {
    await file("web/app/docs/page.tsx");
    const result = await run("--app", "web/app");
    expect(result.stdout).toContain("  /docs  (web/app/docs/page.tsx)\n");
    expect(await run("--app=web/app")).toEqual(result);
  });

  it("runs in the directory --cwd names", async () => {
    await file("site/app/page.tsx");
    const result = await run("--cwd", "site");
    expect(result.code).toBe(0);
    expect(result.stdout).toContain("  /  (app/page.tsx)\n");
  });

  it("names an app directory outside the working directory relative to it", async () => {
    await file("apps/web/app/page.tsx");
    await mkdir(join(dir, "e2e"));
    const result = await run("--cwd", "e2e", "--app", "../apps/web/app");
    expect(result.stdout).toContain("  /  (../apps/web/app/page.tsx)\n");
    expect(result.stdout).not.toContain(dir);
    const absolute = await run(
      "--cwd",
      "e2e",
      "--app",
      join(dir, "apps/web/app"),
    );
    expect(absolute.stdout).toBe(result.stdout);
  });

  it("names a linked directory it did not walk into", async () => {
    await file("app/page.tsx");
    await file("shared/settings/page.tsx");
    await symlink(
      join(dir, "shared", "settings"),
      join(dir, "app", "settings"),
    );
    const { stdout } = await run();
    expect(stdout).toContain("Not followed: 1 symbolic link to a directory");
    expect(stdout).toContain("\n  app/settings\n");
  });

  it("prints its usage for --help", async () => {
    expect(await run("--help")).toEqual({
      code: 0,
      stdout: MAP_USAGE,
      stderr: "",
    });
    expect(await run("-h")).toEqual(await run("--help"));
  });
});

describe("jevy map, when it cannot print the map", () => {
  async function expectFailure(
    argv: readonly string[],
    fragment: string,
  ): Promise<string> {
    const result = await run(...argv);
    expect(result.code).toBe(2);
    expect(result.stdout).toBe("");
    expect(result.stderr).toMatch(/^jevy map: /);
    expect(result.stderr).toContain(fragment);
    return result.stderr;
  }

  it("says where it looked when there is no app directory", async () => {
    const stderr = await expectFailure([], "no app directory");
    expect(stderr).toContain("src/app");
    expect(stderr).toContain("--app");
    expect(stderr).not.toContain("Usage:");
  });

  it("refuses an --app that is not a directory", async () => {
    await file("app.txt");
    await expectFailure(["--app", "app.txt"], "is not a directory");
    await expectFailure(["--app", "nowhere"], "is not a directory");
  });

  it("says which folder it could not read, and is not surprised", async () => {
    await file("app/page.tsx");
    await file("app/secret/page.tsx");
    await chmod(join(dir, "app", "secret"), 0o000);
    try {
      const stderr = await expectFailure([], "cannot read the folder secret");
      expect(stderr).not.toContain("unexpected error");
      expect(stderr).not.toContain(dir);
    } finally {
      await chmod(join(dir, "app", "secret"), 0o700);
    }
  });

  it("escapes control characters a path puts in its message", async () => {
    const stderr = await expectFailure(
      ["--app", "no\u001b[2Jwhere\njevy map: 3 pages"],
      "is not a directory",
    );
    expect(stderr).not.toContain("\u001b");
    expect(stderr.trimEnd().split("\n")).toHaveLength(1);
  });

  it.each([
    [["--json"], "unknown option '--json'"],
    [["--fingerprints", "f.json"], "unknown option '--fingerprints'"],
    [["extra"], "unexpected argument 'extra'"],
    [["--app"], "--app needs a value"],
    [["--app", ""], "--app needs a value"],
    [["--app="], "--app needs a value"],
    [["--app", "a", "--app", "b"], "--app given twice"],
    [["--app", "--cwd"], "--app must not start with '-'"],
    [["--cwd"], "--cwd needs a value"],
  ])("refuses %j and shows the usage", async (argv, fragment) => {
    const stderr = await expectFailure(argv, fragment);
    expect(stderr).toContain(MAP_USAGE);
  });
});
