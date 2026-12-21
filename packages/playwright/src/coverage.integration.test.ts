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
import type {
  CalledEndpoint,
  JevyFingerprints,
  UsedElement,
} from "./fingerprint/schema.js";

/**
 * The app map and the coverage view of roadmap step 5, end to end: the real
 * Playwright runner, as a child process, on `fixtures/next-app`, with real
 * Chromium, Jevy's `test` and reporter; then the built `jevy coverage` on
 * what the run wrote, and the built `jevy map` on the app. The app is a file
 * tree in the Next.js App Router layout whose pages a server here serves
 * from `127.0.0.1`. No Next.js, no other network, no model. Build before
 * testing.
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

/** What the orders page sends in a query string. */
const TOKEN = "s3cret-token-value";

/**
 * What the app serves, by path. `/pricing` and `/cart` exist and no test
 * visits them. `/orders/42` and `/docs/guides/install` have no page file of
 * their own: a dynamic segment and a catch-all segment serve them.
 * `/orders` fetches its list from the API endpoint `/api/orders`.
 */
const PAGES: Readonly<Record<string, string>> = {
  // The link carries a query string and a fragment: neither is part of a page.
  "/": '<h1>Home</h1><a href="/about?from=home#team">About</a>',
  "/about": "<h1>About</h1>",
  "/pricing": "<h1>Pricing</h1>",
  "/cart": "<h1>Cart</h1>",
  // A field to fill, a button to click, and a status that is only read.
  "/orders/42":
    '<h1>Order 42</h1><label>Note <input name="note"></label>' +
    `<button type="button" onclick="document.querySelector('output').textContent = 'Saved'">Save note</button>` +
    "<output></output>",
  "/docs/guides/install": "<h1>Install</h1>",
  // The query string carries a token: it must reach no file.
  "/orders": `<h1>Orders</h1><ul></ul><script>
    fetch("/api/orders?token=${TOKEN}")
      .then((response) => response.json())
      .then((orders) => {
        for (const order of orders) {
          const item = document.createElement("li");
          item.textContent = order;
          document.querySelector("ul").append(item);
        }
      });
  </script>`,
};

/** What the app's API endpoints answer, by path. Nothing asks for an order. */
const API: Readonly<Record<string, string>> = {
  "/api/orders": '["Order 42"]',
};

/** What `jevy map` prints for the fixture app, byte for byte. */
const MAP = `jevy map: 7 pages and 2 API endpoints

Pages
  /  (app/page.tsx)
  /about  (app/about/page.tsx)
  /cart  (app/(shop)/cart/page.tsx)
  /docs/[...slug]  (app/docs/[...slug]/page.tsx)
  /orders  (app/orders/page.tsx)
  /orders/[id]  (app/orders/[id]/page.tsx)
  /pricing  (app/pricing/page.tsx)

API endpoints
  /api/orders  (app/api/orders/route.ts)
  /api/orders/[id]  (app/api/orders/[id]/route.ts)

Not mapped: 1 file
  app/@modal/login/page.tsx  (under a parallel route, @modal)
`;

interface Run {
  readonly code: number;
  readonly stdout: string;
  /** Standard output and standard error, for failure messages. */
  readonly output: string;
}

/** One pass: the fixture's tests, then `jevy coverage` and `jevy map`. */
interface Pass {
  readonly tests: Run;
  readonly coverage: Run;
  readonly map: Run;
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
    const answer = Object.hasOwn(API, path) ? API[path] : undefined;
    if (answer !== undefined) {
      response.writeHead(200, { "content-type": "application/json" });
      response.end(answer);
      return;
    }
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
  const map = await exec(process.execPath, [JEVY, "map"], PROJECT, {});
  const fingerprints = await readFile(file, "utf8").catch(() => "");
  return { tests, coverage, map, fingerprints };
}

/** The elements in one test's fingerprint, by the test's title. */
function elementsOf(
  fingerprints: string,
  title: string,
): readonly UsedElement[] | undefined {
  const { tests } = JSON.parse(fingerprints) as JevyFingerprints;
  return tests.find((one) => one.test.at(-1) === title)?.elements;
}

/** The endpoints in one test's fingerprint, by the test's title. */
function endpointsOf(
  fingerprints: string,
  title: string,
): readonly CalledEndpoint[] | undefined {
  const { tests } = JSON.parse(fingerprints) as JevyFingerprints;
  return tests.find((one) => one.test.at(-1) === title)?.endpoints;
}

/**
 * The lines under each page's own line, by route. A page's line starts at
 * the margin with its route; what is said about it is indented below. Any
 * other line at the margin starts a part of the view that is not a page.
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
    } else if (line !== "") {
      current = undefined;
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
    // app/layout.tsx is not a page, and the route group (shop) is in no route.
    expect([...pages.keys()]).toEqual([
      "/",
      "/about",
      "/cart",
      "/docs/[...slug]",
      "/orders",
      "/orders/[id]",
      "/pricing",
    ]);
  });

  it("puts a visited address under the dynamic route that serves it", () => {
    const pages = byRoute(passes[0]?.coverage.stdout ?? "");
    // The test went to /orders/42.
    expect(pages.get("/orders/[id]")).toEqual([
      "tests/orders.spec.ts › an order has its own page [chromium]",
      "tests/orders.spec.ts › an order takes a note [chromium]",
    ]);
    // The test went to /docs/guides/install.
    expect(pages.get("/docs/[...slug]")).toEqual([
      "tests/docs.spec.ts › a guide is a page under docs [chromium]",
    ]);
  });

  it("lists the API endpoint, and names the file whose route it cannot read", () => {
    const stdout = passes[0]?.coverage.stdout ?? "";
    expect(stdout).toContain(
      "\n  /api/orders/[id]  (app/api/orders/[id]/route.ts)\n",
    );
    expect(stdout).toContain(
      "\n  app/@modal/login/page.tsx  (under a parallel route, @modal)\n",
    );
  });

  it("lists a test under the API endpoint its page calls, with the method", () => {
    const stdout = passes[0]?.coverage.stdout ?? "";
    expect(stdout).toContain("\nAPI endpoints: 1 of 2 are called by a test\n");
    expect(stdout).toContain(
      "\n  /api/orders  (app/api/orders/route.ts)\n" +
        "    GET  tests/orders.spec.ts › the orders list comes from the API [chromium]\n",
    );
  });

  it("lists an API endpoint no test calls as uncovered", () => {
    expect(passes[0]?.coverage.stdout).toContain(
      "\n  /api/orders/[id]  (app/api/orders/[id]/route.ts)\n" +
        "    uncovered: no test calls this endpoint\n",
    );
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
    expect(byRoute(stdout).get("/cart")).toEqual([
      "uncovered: no test visits this page",
    ]);
    expect(stdout.split("\n")[0]).toBe(
      "jevy coverage: 5 of 7 pages are visited by a test (the last run recorded 6 tests)",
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

describe("the elements in a fingerprint, after the fixture app's tests", () => {
  it("lists the button a test clicks and the field it fills, by role and name", () => {
    const fingerprints = passes[0]?.fingerprints ?? "";
    expect(elementsOf(fingerprints, "an order takes a note")).toEqual([
      { role: "button", name: "Save note" },
      { role: "textbox", name: "Note" },
    ]);
    // Reached by a click on a link: the link is an element the test used.
    expect(elementsOf(fingerprints, "about is one click from home")).toEqual([
      { role: "link", name: "About" },
    ]);
  });

  it("leaves out an element a test only looks at", () => {
    const fingerprints = passes[0]?.fingerprints ?? "";
    // Each of these tests reads a heading and uses nothing.
    expect(elementsOf(fingerprints, "shows the heading")).toEqual([]);
    expect(elementsOf(fingerprints, "an order has its own page")).toEqual([]);
    // The test that takes a note reads the heading and the status.
    expect(fingerprints).not.toContain('"heading"');
    expect(fingerprints).not.toContain('"status"');
  });

  it("holds nothing a test typed into a field", () => {
    expect(passes[0]?.fingerprints).not.toContain("Leave it at the door");
  });

  it("writes the same elements on a second run", () => {
    const [first, second] = passes;
    expect(first?.fingerprints).toContain('"elements"');
    expect(second?.fingerprints).toBe(first?.fingerprints);
  });
});

describe("the endpoints in a fingerprint, after the fixture app's tests", () => {
  it("lists the endpoint a test's page fetches, with its method", () => {
    const fingerprints = passes[0]?.fingerprints ?? "";
    expect(
      endpointsOf(fingerprints, "the orders list comes from the API"),
    ).toEqual([
      { method: "GET", path: "/api/orders" },
      // The page itself: the browser asked the app for it.
      { method: "GET", path: "/orders" },
    ]);
  });

  it("lists only the page for a test whose page calls nothing", () => {
    const fingerprints = passes[0]?.fingerprints ?? "";
    expect(endpointsOf(fingerprints, "an order has its own page")).toEqual([
      { method: "GET", path: "/orders/42" },
    ]);
  });

  it("holds no query string, and so not the token in one", () => {
    const fingerprints = passes[0]?.fingerprints ?? "";
    expect(fingerprints).toContain('"/api/orders"');
    expect(fingerprints).not.toContain(TOKEN);
    expect(fingerprints).not.toContain("?");
  });

  it("writes the same endpoints on a second run", () => {
    const [first, second] = passes;
    expect(first?.fingerprints).toContain('"endpoints"');
    expect(second?.fingerprints).toBe(first?.fingerprints);
  });
});

describe("jevy map, on the fixture app", () => {
  it("lists every route and API endpoint, and exits 0", () => {
    const map = passes[0]?.map;
    expect(map?.code, map?.output).toBe(0);
    expect(map?.stdout).toBe(MAP);
  });

  it("prints the same bytes on a second run", () => {
    expect(passes[1]?.map.stdout).toBe(MAP);
  });
});
