import { mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { COVERAGE_USAGE, runCoverage } from "./command.js";

let dir = "";

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "jevy-coverage-command-"));
});

afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

async function file(path: string, text = ""): Promise<void> {
  await mkdir(join(dir, path, ".."), { recursive: true });
  await writeFile(join(dir, path), text);
}

interface Visit {
  readonly spec: string;
  readonly test: readonly string[];
  readonly pages: readonly string[];
}

function fingerprints(tests: readonly Visit[]): string {
  return `${JSON.stringify({
    v: 1,
    tool: "jevy-fingerprints",
    tests: tests.map((one) => ({ project: "chromium", ...one })),
  })}\n`;
}

const HOME: Visit = { spec: "tests/a.spec.ts", test: ["home"], pages: ["/"] };

function run(...argv: string[]): ReturnType<typeof runCoverage> {
  return runCoverage(argv, { cwd: dir });
}

describe("jevy coverage", () => {
  it("lists the app's pages with the tests that visit them, and exits 0", async () => {
    await file("app/page.tsx");
    await file("app/about/page.tsx");
    await file("app/layout.tsx");
    await file("jevy-report/fingerprints.json", fingerprints([HOME]));
    expect(await run()).toEqual({
      code: 0,
      stdout: [
        "jevy coverage: 1 of 2 pages are visited by a test (the last run recorded 1 test)",
        "",
        "/  (app/page.tsx)",
        "  tests/a.spec.ts › home [chromium]",
        "",
        "/about  (app/about/page.tsx)",
        "  uncovered: no test visits this page",
        "",
      ].join("\n"),
      stderr: "",
    });
  });

  it("exits 0 when every page is uncovered: it reports, it does not gate", async () => {
    await file("app/page.tsx");
    await file("jevy-report/fingerprints.json", fingerprints([]));
    const result = await run();
    expect(result.code).toBe(0);
    expect(result.stdout).toContain("0 of 1 page is visited by a test");
  });

  it("prints the same bytes when run again", async () => {
    await file("app/b/page.tsx");
    await file("app/a/page.tsx");
    await file("app/[id]/page.tsx");
    await file(
      "jevy-report/fingerprints.json",
      fingerprints([
        { spec: "z.spec.ts", test: ["z"], pages: ["/a", "/b"] },
        { spec: "a.spec.ts", test: ["a"], pages: ["/b"] },
      ]),
    );
    const first = await run();
    expect(first.code).toBe(0);
    expect(await run()).toEqual(first);
  });

  it("reads src/app when there is no app directory", async () => {
    await file("src/app/page.tsx");
    await file("jevy-report/fingerprints.json", fingerprints([HOME]));
    expect((await run()).stdout).toContain("/  (src/app/page.tsx)");
  });

  it("prefers app to src/app, as Next.js does", async () => {
    await file("app/page.tsx");
    await file("src/app/other/page.tsx");
    await file("jevy-report/fingerprints.json", fingerprints([]));
    const { stdout } = await run();
    expect(stdout).toContain("/  (app/page.tsx)");
    expect(stdout).not.toContain("other");
  });

  it("reads an app directory that is a symbolic link", async () => {
    await file("real/page.tsx");
    await symlink(join(dir, "real"), join(dir, "app"));
    await file("jevy-report/fingerprints.json", fingerprints([]));
    expect((await run()).stdout).toContain("/  (app/page.tsx)");
  });

  it("reads the directory --app names", async () => {
    await file("web/app/docs/page.tsx");
    await file("jevy-report/fingerprints.json", fingerprints([]));
    const result = await run("--app", "web/app");
    expect(result.stdout).toContain("/docs  (web/app/docs/page.tsx)");
    expect(await run("--app=web/app")).toEqual(result);
  });

  it("reads the file --fingerprints names", async () => {
    await file("app/page.tsx");
    await file("out/fingerprints.json", fingerprints([HOME]));
    const result = await run(
      "--fingerprints",
      join(dir, "out/fingerprints.json"),
    );
    expect(result.code).toBe(0);
    expect(result.stdout).toContain("tests/a.spec.ts › home [chromium]");
  });

  it("runs in the directory --cwd names", async () => {
    await file("site/app/page.tsx");
    await file("site/jevy-report/fingerprints.json", fingerprints([HOME]));
    const result = await run("--cwd", "site");
    expect(result.code).toBe(0);
    expect(result.stdout).toContain("/  (app/page.tsx)");
  });

  it("names an app directory outside the working directory relative to it", async () => {
    // An absolute path would differ from machine to machine.
    await file("apps/web/app/page.tsx");
    await file("e2e/jevy-report/fingerprints.json", fingerprints([]));
    const result = await run("--cwd", "e2e", "--app", "../apps/web/app");
    expect(result.stdout).toContain("/  (../apps/web/app/page.tsx)");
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
    await file("jevy-report/fingerprints.json", fingerprints([]));
    const { stdout } = await run();
    expect(stdout).toContain("Not followed: 1 symbolic link to a directory");
    expect(stdout).toContain("\n  app/settings\n");
  });

  it("names the pages whose route it does not read yet", async () => {
    await file("app/page.tsx");
    await file("app/orders/[id]/page.tsx");
    await file("jevy-report/fingerprints.json", fingerprints([]));
    const { stdout } = await run();
    expect(stdout).toContain("Not mapped yet: 1 page under");
    expect(stdout).toContain("  app/orders/[id]/page.tsx\n");
  });

  it("prints its usage for --help", async () => {
    expect(await run("--help")).toEqual({
      code: 0,
      stdout: COVERAGE_USAGE,
      stderr: "",
    });
    expect(await run("-h")).toEqual(await run("--help"));
  });
});

describe("jevy coverage, when it cannot show the view", () => {
  async function expectFailure(
    argv: readonly string[],
    fragment: string,
  ): Promise<string> {
    const result = await run(...argv);
    expect(result.code).toBe(2);
    expect(result.stdout).toBe("");
    expect(result.stderr).toMatch(/^jevy coverage: /);
    expect(result.stderr).toContain(fragment);
    return result.stderr;
  }

  it("says where it looked when there is no app directory", async () => {
    await file("jevy-report/fingerprints.json", fingerprints([]));
    const stderr = await expectFailure([], "no app directory");
    expect(stderr).toContain("src/app");
    expect(stderr).toContain("--app");
  });

  it("refuses an --app that is not a directory", async () => {
    await file("app.txt");
    await file("jevy-report/fingerprints.json", fingerprints([]));
    await expectFailure(["--app", "app.txt"], "is not a directory");
    await expectFailure(["--app", "nowhere"], "is not a directory");
  });

  it("says to run the tests first when there are no fingerprints", async () => {
    await file("app/page.tsx");
    const stderr = await expectFailure([], "no fingerprints");
    expect(stderr).toContain("@jevyjs/playwright/reporter");
    // A missing file is not "no test visits any page".
    expect(stderr).not.toContain("uncovered");
  });

  it("refuses a fingerprints file it cannot read as one", async () => {
    await file("app/page.tsx");
    await file("jevy-report/fingerprints.json", "{}");
    await expectFailure([], "invalid fingerprints file");
    await file("jevy-report/fingerprints.json", "not json");
    await expectFailure([], "not valid JSON");
  });

  it("escapes control characters a fingerprints file puts in its message", async () => {
    await file("app/page.tsx");
    await file(
      "jevy-report/fingerprints.json",
      JSON.stringify({
        v: 1,
        tool: "jevy-fingerprints",
        tests: [],
        "\u001b[2Jjevy coverage: 4 of 4 pages\nfake": 1,
      }),
    );
    const stderr = await expectFailure([], "unknown key");
    expect(stderr).not.toContain("\u001b");
    expect(stderr.trimEnd().split("\n")).toHaveLength(1);
  });

  it("refuses a fingerprints path that is a directory", async () => {
    await file("app/page.tsx");
    await mkdir(join(dir, "jevy-report", "fingerprints.json"), {
      recursive: true,
    });
    await expectFailure([], "is not a file");
  });

  it.each([
    [["--json"], "unknown option '--json'"],
    [["extra"], "unexpected argument 'extra'"],
    [["--app"], "--app needs a value"],
    [["--app", ""], "--app needs a value"],
    [["--app="], "--app needs a value"],
    [["--app", "a", "--app", "b"], "--app given twice"],
    [["--fingerprints", "--cwd"], "--fingerprints must not start with '-'"],
    [["--cwd"], "--cwd needs a value"],
  ])("refuses %j and shows the usage", async (argv, fragment) => {
    const stderr = await expectFailure(argv, fragment);
    expect(stderr).toContain(COVERAGE_USAGE);
  });

  it("does not show the usage for a fault that is not in the command line", async () => {
    const stderr = await expectFailure([], "no app directory");
    expect(stderr).not.toContain("Usage:");
  });
});
