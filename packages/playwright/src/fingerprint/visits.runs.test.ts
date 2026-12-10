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
import type { JevyFingerprints } from "./schema.js";

/**
 * Which pages a fingerprint holds, in a real Playwright run, as a child
 * process, on `fixtures/visits`: real Chromium, Jevy's `test` and reporter.
 * Each case is a way of reaching a page that only a real browser shows. Two
 * servers on `127.0.0.1` stand for the app and for another site. No other
 * network and no model. It imports the built packages, so build first.
 */
const HERE = dirname(fileURLToPath(import.meta.url));
const PACKAGE = join(HERE, "..", "..");
const PROJECT = join(PACKAGE, "fixtures", "visits");
const PLAYWRIGHT = join(PACKAGE, "node_modules", ".bin", "playwright");

const BODIES: Readonly<Record<string, string>> = {
  "/links":
    '<a href="/next?from=links#top">Next</a> <a href="/popup" target="_blank">Popup</a>',
  "/spa": `<button onclick="history.pushState({}, '', '/spa/inner?tab=2')">Go</button>`,
  "/frame-host": '<iframe src="/framed"></iframe>',
};

let dir = "";
const servers: Server[] = [];
let code = -1;
let output = "";
let pages: ReadonlyMap<string, readonly string[]> = new Map();

/** Serve a page at every path but `/missing`; `/redirect` goes to `/landed`. */
async function serve(): Promise<string> {
  const server = createServer((request, response) => {
    // Cut by hand: `new URL` would read "//doubled" as a host.
    const path = (request.url ?? "/").split(/[?#]/)[0] ?? "/";
    if (path === "/redirect") {
      response.writeHead(302, { location: "/landed?via=redirect" }).end();
      return;
    }
    response
      .writeHead(path === "/missing" ? 404 : 200, {
        "content-type": "text/html; charset=utf-8",
      })
      .end(
        `<!doctype html><title>Fixture</title><main><h1>${path}</h1>${BODIES[path] ?? ""}</main>`,
      );
  });
  await new Promise<void>((resolve) => {
    server.listen(0, "127.0.0.1", resolve);
  });
  servers.push(server);
  const { port } = server.address() as AddressInfo;
  return `http://127.0.0.1:${String(port)}`;
}

/** The child's environment: no CI or Jevy variable from this machine. */
function childEnv(extra: Readonly<Record<string, string>>): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {};
  for (const [name, value] of Object.entries(process.env)) {
    if (/^(CI|CI_.*|GITHUB_.*|JEVY_.*)$/.test(name)) continue;
    env[name] = value;
  }
  return { ...env, FORCE_COLOR: "0", ...extra };
}

beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), "jevy-visits-"));
  const env = childEnv({
    JEVY_VISITS_DIR: dir,
    JEVY_VISITS_URL: await serve(),
    JEVY_VISITS_OTHER_URL: await serve(),
  });
  await new Promise<void>((resolve) => {
    execFile(
      PLAYWRIGHT,
      ["test"],
      { cwd: PROJECT, env, timeout: 110_000 },
      (error, stdout, stderr) => {
        code =
          error === null ? 0 : typeof error.code === "number" ? error.code : -1;
        output = `${stdout}\n${stderr}`;
        resolve();
      },
    );
  });
  const text = await readFile(join(dir, "fingerprints.json"), "utf8");
  const { tests } = JSON.parse(text) as JevyFingerprints;
  pages = new Map(
    tests.map((one) => [`${one.project}: ${one.test.join(" › ")}`, one.pages]),
  );
}, 120_000);

afterAll(async () => {
  for (const server of servers) {
    await new Promise<void>((resolve) => {
      server.close(() => {
        resolve();
      });
    });
  }
  await rm(dir, { recursive: true, force: true });
});

describe("the pages in a test's fingerprint, in a real run", () => {
  it("ran the project to a pass", () => {
    expect(code, output).toBe(0);
  });

  it.each([
    ["a goto", ["/a"]],
    ["no page at all", []],
    ["a page set without a navigation", []],
    ["the same page twice, and its query string and fragment", ["/a"]],
    ["a click on a link", ["/links", "/next"]],
    // The address a redirect leaves is never a page the test saw.
    ["a redirect", ["/landed"]],
    ["a client-side route change", ["/spa", "/spa/inner"]],
    ["a popup", ["/links", "/popup"]],
    // The frame's own address is not a page the test visited.
    ["a frame inside a page", ["/frame-host"]],
    ["a page that is not found", ["/missing"]],
    ["another site", ["/a"]],
    ["a context from browser.newContext()", ["/own-context"]],
    ["a page from browser.newPage()", ["/own-page"]],
    [
      "hooks › a visit in beforeEach and afterEach",
      ["/after", "/before", "/body"],
    ],
    ["a test that fails › after a visit", ["/before-failure"]],
    [
      "a base URL with a path › the origin's pages",
      ["/outside-prefix", "/prefix/inside"],
    ],
    // The test passed: recording a page must never fail the test.
    ["a path that starts with two slashes", ["//doubled"]],
    ["personal data in a path, percent-encoded", ["/unsubscribe/[REDACTED]"]],
    // A test starts where a page opened in beforeAll already is.
    ["a page opened in beforeAll › first, which only looks at it", ["/shared"]],
    [
      "a page opened in beforeAll › second, which moves it",
      ["/shared", "/shared-next"],
    ],
    [
      "a page opened in beforeAll › third, which looks at where the second left it",
      ["/shared-next"],
    ],
    ["a context a test leaves open › the test that opens it", ["/left-open"]],
    // A page one test left open is not a page the next test visited.
    ["a context a test leaves open › the test after it", []],
    ["the last test", ["/last"]],
  ])("%s", (title, expected) => {
    expect(pages.get(`chromium: ${title}`), output).toEqual(expected);
  });

  it("keeps every site's pages for a test with no base URL", () => {
    expect(pages.get("bare: every site's pages"), output).toEqual([
      "/elsewhere",
      "/here",
    ]);
  });

  it.each(["a skipped test", "a test declared with Playwright's own test"])(
    "has no fingerprint for %s",
    (title) => {
      expect(pages.has(`chromium: ${title}`)).toBe(false);
    },
  );

  it("lists exactly the tests above", () => {
    expect(pages.size).toBe(25);
  });
});
