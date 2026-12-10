import { execFile } from "node:child_process";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { createServer } from "node:http";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

/**
 * The tracer of roadmap step 5, end to end: the real Playwright runner, as a
 * child process, on `fixtures/next-app`, with real Chromium, Jevy's `test`
 * and reporter; then the built `jevy coverage` on what the run wrote. The
 * app is a file tree in the Next.js App Router layout whose pages a server
 * here serves from `127.0.0.1`. No Next.js, no other network, no model.
 * Build before testing.
 *
 * The whole thing runs twice, each time in a new directory and against a
 * server on another port, so that "two runs print the same bytes" is checked
 * where it is most likely to break.
 */
const HERE = dirname(fileURLToPath(import.meta.url));
const PACKAGE = join(HERE, "..");
const PROJECT = join(PACKAGE, "fixtures", "next-app");
const PLAYWRIGHT = join(PACKAGE, "node_modules", ".bin", "playwright");
const JEVY = join(PACKAGE, "..", "cli", "dist", "bin.js");

const RUN_TIMEOUT = 120_000;

/** What the app serves, by path. `/pricing` exists and no test visits it. */
const PAGES: Readonly<Record<string, string>> = {
  // The link carries a query string and a fragment: neither is part of a page.
  "/": '<h1>Home</h1><a href="/about?from=home#team">About</a>',
  "/about": "<h1>About</h1>",
  "/pricing": "<h1>Pricing</h1>",
};

interface Run {
  readonly code: number;
  readonly stdout: string;
  /** Standard output and standard error, for failure messages. */
  readonly output: string;
}

/** One pass: the fixture's tests, then `jevy coverage`. */
interface Pass {
  readonly tests: Run;
  readonly coverage: Run;
  /** The bytes of `fingerprints.json`. */
  readonly fingerprints: string;
}

const dirs: string[] = [];
const servers: Server[] = [];
const passes: Pass[] = [];

/** The child's environment: no CI or Jevy variable from this machine. */
function childEnv(extra: Readonly<Record<string, string>>): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {};
  for (const [name, value] of Object.entries(process.env)) {
    if (/^(CI|CI_.*|GITHUB_.*|JEVY_.*)$/.test(name)) continue;
    env[name] = value;
  }
  return { ...env, FORCE_COLOR: "0", ...extra };
}

/** Run a program to its end; never rejects. */
function exec(
  file: string,
  args: readonly string[],
  cwd: string,
  extra: Readonly<Record<string, string>>,
): Promise<Run> {
  return new Promise((resolve) => {
    execFile(
      file,
      args,
      { cwd, env: childEnv(extra), timeout: 110_000 },
      (error, stdout, stderr) => {
        const code =
          error === null ? 0 : typeof error.code === "number" ? error.code : -1;
        resolve({ code, stdout, output: `${stdout}\n${stderr}` });
      },
    );
  });
}

/** Serve `PAGES` on a port of the system's choosing. */
async function serve(): Promise<string> {
  const server = createServer((request, response) => {
    const path = new URL(request.url ?? "/", "http://app.invalid").pathname;
    const body = Object.hasOwn(PAGES, path) ? PAGES[path] : undefined;
    if (body === undefined) {
      response.writeHead(404).end();
      return;
    }
    response
      .writeHead(200, { "content-type": "text/html; charset=utf-8" })
      .end(`<!doctype html><title>Fixture</title><main>${body}</main>`);
  });
  await new Promise<void>((resolve) => {
    server.listen(0, "127.0.0.1", resolve);
  });
  servers.push(server);
  const { port } = server.address() as AddressInfo;
  return `http://127.0.0.1:${String(port)}`;
}

async function pass(): Promise<Pass> {
  const dir = await mkdtemp(join(tmpdir(), "jevy-coverage-"));
  dirs.push(dir);
  const url = await serve();
  const tests = await exec(PLAYWRIGHT, ["test"], PROJECT, {
    JEVY_NEXT_APP_DIR: dir,
    JEVY_NEXT_APP_URL: url,
  });
  const file = join(dir, "fingerprints.json");
  const coverage = await exec(
    process.execPath,
    [JEVY, "coverage", "--fingerprints", file],
    PROJECT,
    {},
  );
  const fingerprints = await readFile(file, "utf8").catch(() => "");
  return { tests, coverage, fingerprints };
}

/**
 * The lines under each page's own line, by route. A page's line starts at
 * the margin with its route; what is said about it is indented below.
 */
function byRoute(stdout: string): ReadonlyMap<string, readonly string[]> {
  const pages = new Map<string, string[]>();
  let current: string[] | undefined;
  for (const line of stdout.split("\n")) {
    if (line.startsWith("/")) {
      current = [];
      pages.set(line.split(" ")[0] ?? "", current);
    } else if (line.startsWith("  ")) {
      current?.push(line.trim());
    }
  }
  return pages;
}

beforeAll(async () => {
  passes.push(await pass(), await pass());
}, 2 * RUN_TIMEOUT);

afterAll(async () => {
  for (const server of servers) {
    await new Promise<void>((resolve) => {
      server.close(() => {
        resolve();
      });
    });
  }
  for (const dir of dirs) {
    await rm(dir, { recursive: true, force: true });
  }
});

describe("jevy coverage, after the fixture app's tests", () => {
  it("runs both and exits 0", () => {
    for (const { tests, coverage } of passes) {
      expect(tests.code, tests.output).toBe(0);
      expect(coverage.code, coverage.output).toBe(0);
    }
  });

  it("lists every static page of the app, and nothing else", () => {
    const pages = byRoute(passes[0]?.coverage.stdout ?? "");
    // app/layout.tsx is not a page.
    expect([...pages.keys()]).toEqual(["/", "/about", "/pricing"]);
  });

  it("lists both tests under a page two tests visit", () => {
    const pages = byRoute(passes[0]?.coverage.stdout ?? "");
    expect(pages.get("/")).toEqual([
      "tests/about.spec.ts › about is one click from home [chromium]",
      "tests/home.spec.ts › home › shows the heading [chromium]",
    ]);
    // Reached by a click on a link with a query string and a fragment.
    expect(pages.get("/about")).toEqual([
      "tests/about.spec.ts › about is one click from home [chromium]",
    ]);
  });

  it("lists a page no test visits as uncovered", () => {
    const stdout = passes[0]?.coverage.stdout ?? "";
    expect(byRoute(stdout).get("/pricing")).toEqual([
      "uncovered: no test visits this page",
    ]);
    expect(stdout.split("\n")[0]).toBe(
      "jevy coverage: 2 of 3 pages are visited by a test (the last run recorded 2 tests)",
    );
  });

  it("prints the same bytes on a second run", () => {
    const [first, second] = passes;
    expect(first?.coverage.stdout).not.toBe("");
    expect(second?.coverage.stdout).toBe(first?.coverage.stdout);
  });

  it("writes the same fingerprints on a second run", () => {
    const [first, second] = passes;
    expect(first?.fingerprints).not.toBe("");
    // The two servers had different ports: a page is a path, not an address.
    expect(second?.fingerprints).toBe(first?.fingerprints);
    expect(first?.fingerprints).not.toContain("127.0.0.1");
  });
});
