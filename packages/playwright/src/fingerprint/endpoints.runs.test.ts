import { execFile } from "node:child_process";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { createServer } from "node:http";
import type { Server, ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { CalledEndpoint, JevyFingerprints } from "./schema.js";

/**
 * Which endpoints a fingerprint holds, in a real Playwright run, as a child
 * process, on `fixtures/endpoints`: real Chromium, Jevy's `test` and
 * reporter. Each case is a way of making a request that only a real browser
 * shows. Two servers on `127.0.0.1` stand for the app and for another site.
 * No other network and no model. It imports the built packages, so build
 * first.
 */
const HERE = dirname(fileURLToPath(import.meta.url));
const PACKAGE = join(HERE, "..", "..");
const PROJECT = join(PACKAGE, "fixtures", "endpoints");
const PLAYWRIGHT = join(PACKAGE, "node_modules", ".bin", "playwright");

/** What the fixture sends in a query string: it must reach no file. */
const TOKEN = "s3cret-token-value";

/** A page whose own script calls `endpoint` as it loads. */
function calling(endpoint: string): string {
  return `<output></output><script>
    fetch("${endpoint}?token=${TOKEN}").then(() => {
      document.querySelector("output").textContent = "called ${endpoint}";
    });
  </script>`;
}

const BODIES: Readonly<Record<string, string>> = {
  "/own-script": calling("/api/own"),
  "/form":
    '<form method="post" action="/api/form"><button>Send</button></form>',
  "/assets": `<link rel="stylesheet" href="/static/app.css?v=1">
    <output></output>
    <img alt="Pixel" src="/static/pixel.svg" width="8" height="8">
    <script src="/static/app.js"></script>`,
  "/frame-host": '<iframe src="/framed"></iframe>',
  "/framed": calling("/api/framed"),
  "/popup-host": '<a href="/popup" target="_blank">Popup</a>',
  "/popup": calling("/api/popup"),
};

/** The files a page is made of, each with its content type. */
const FILES: Readonly<Record<string, readonly [string, string]>> = {
  "/static/app.css": ["text/css", "output { color: green; }"],
  "/static/app.js": [
    "text/javascript",
    'document.querySelector("output").textContent = "script ran";',
  ],
  "/static/pixel.svg": [
    "image/svg+xml",
    '<svg xmlns="http://www.w3.org/2000/svg" width="8" height="8"><rect width="8" height="8"/></svg>',
  ],
};

let dir = "";
const servers: Server[] = [];
let code = -1;
let output = "";
let file = "";
let endpoints: ReadonlyMap<string, readonly CalledEndpoint[]> = new Map();

function send(
  response: ServerResponse,
  status: number,
  type: string,
  body: string,
): void {
  response
    // Any site may read the answer, so a call to the other site succeeds.
    .writeHead(status, {
      "content-type": type,
      "access-control-allow-origin": "*",
    })
    .end(body);
}

/** Answer every `/api/` path, whatever the method, and serve the pages. */
async function serve(): Promise<string> {
  const server = createServer((request, response) => {
    const path = (request.url ?? "/").split(/[?#]/)[0] ?? "/";
    const asset = Object.hasOwn(FILES, path) ? FILES[path] : undefined;
    if (asset !== undefined) {
      send(response, 200, asset[0], asset[1]);
    } else if (path === "/api/old") {
      response.writeHead(302, { location: "/api/new?via=redirect" }).end();
    } else if (path === "/api/broken") {
      response.destroy();
    } else if (path === "/api/stream") {
      send(response, 200, "text/event-stream", "data: hello\n\n");
    } else if (path === "/api/missing") {
      send(response, 404, "application/json", "{}");
    } else if (path.startsWith("/api/") && path !== "/api/form") {
      send(response, 200, "application/json", "{}");
    } else {
      const page = `<!doctype html><title>Fixture</title><h1>${path}</h1>${BODIES[path] ?? ""}`;
      send(response, 200, "text/html; charset=utf-8", page);
    }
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
  dir = await mkdtemp(join(tmpdir(), "jevy-endpoints-"));
  const env = childEnv({
    JEVY_ENDPOINTS_DIR: dir,
    JEVY_ENDPOINTS_URL: await serve(),
    JEVY_ENDPOINTS_OTHER_URL: await serve(),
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
  file = await readFile(join(dir, "fingerprints.json"), "utf8").catch(() => "");
  const { tests } = JSON.parse(file === "" ? '{"tests":[]}' : file) as Pick<
    JevyFingerprints,
    "tests"
  >;
  endpoints = new Map(
    tests.map((one) => [
      `${one.project}: ${one.test.join(" › ")}`,
      one.endpoints,
    ]),
  );
}, 120_000);

afterAll(async () => {
  for (const server of servers) {
    server.closeAllConnections();
    await new Promise<void>((resolve) => {
      server.close(() => {
        resolve();
      });
    });
  }
  await rm(dir, { recursive: true, force: true });
});

/** The page nearly every test opens: the browser asked the app for it. */
const APP = { method: "GET", path: "/app" };

function get(path: string): CalledEndpoint {
  return { method: "GET", path };
}

describe("the endpoints in a test's fingerprint, in a real run", () => {
  it("ran the project to a pass", () => {
    expect(code, output).toBe(0);
  });

  it.each<readonly [string, readonly CalledEndpoint[]]>([
    ["a fetch", [get("/api/items"), APP]],
    ["no request at all", []],
    ["a page that calls nothing", [APP]],
    [
      "a fetch with another method",
      [{ method: "POST", path: "/api/items" }, APP],
    ],
    ["an XMLHttpRequest", [{ method: "PUT", path: "/api/items/7" }, APP]],
    ["a query string and a fragment", [get("/api/search"), APP]],
    // By path, then by method, each pair once.
    [
      "one endpoint called twice, and with two methods",
      [{ method: "DELETE", path: "/api/items" }, get("/api/items"), APP],
    ],
    [
      "a call the page's own script makes",
      [get("/api/own"), get("/own-script")],
    ],
    [
      "a form posted without a script",
      [{ method: "POST", path: "/api/form" }, get("/form")],
    ],
    ["a call that is redirected", [get("/api/new"), get("/api/old"), APP]],
    ["a call to another site", [APP]],
    ["the files a page is made of", [get("/assets")]],
    [
      "a call from a frame inside a page",
      [get("/api/framed"), get("/frame-host"), get("/framed")],
    ],
    [
      "a call from a popup",
      [get("/api/popup"), get("/popup"), get("/popup-host")],
    ],
    ["a beacon", [{ method: "POST", path: "/api/beacon" }, APP]],
    ["an event source", [get("/api/stream"), APP]],
    ["an endpoint that is not found", [get("/api/missing"), APP]],
    ["a call that fails", [get("/api/broken"), APP]],
    [
      "personal data in a path, percent-encoded",
      [get("/api/users/[REDACTED]"), APP],
    ],
    // Known limit: the page made the call, and the test answered it.
    ["a call the test answers itself", [get("/api/mocked"), APP]],
    // Known limit: the test's own requests are not its page's.
    ["a request the test sends itself", []],
    ["a context from browser.newContext()", [get("/api/own-context"), APP]],
    ["a page from browser.newPage()", [get("/api/own-page"), APP]],
    [
      "hooks › a call in beforeEach and afterEach",
      [get("/api/after"), get("/api/before"), get("/api/body"), APP],
    ],
    ["a test that fails › after a call", [get("/api/before-failure"), APP]],
    // The calls in beforeAll belong to no test.
    ["a page opened in beforeAll › first, which only looks at it", []],
    [
      "a page opened in beforeAll › second, which calls from it",
      [get("/api/shared")],
    ],
    [
      "a page a test leaves open › the test that opens it",
      [get("/api/opened"), APP],
    ],
    // Known limit: whatever such a page asks for later, by itself too,
    // counts for the test that is running then.
    [
      "a page a test leaves open › the test after it, which calls from it",
      [get("/api/reused")],
    ],
    ["the last test", [get("/api/last"), APP]],
  ])("%s", (title, expected) => {
    expect(endpoints.get(`chromium: ${title}`), output).toEqual(expected);
  });

  it("keeps every site's requests for a test with no base URL", () => {
    expect(endpoints.get("bare: every site's requests"), output).toEqual([
      get("/api/elsewhere"),
      APP,
    ]);
  });

  it("holds nothing a query string held", () => {
    expect(file).not.toBe("");
    expect(file).not.toContain(TOKEN);
    expect(file).not.toContain("token");
    expect(file).not.toContain("?");
  });

  it("holds no email address from a path", () => {
    expect(file).not.toContain("jane.doe");
  });

  it("holds no host and no port", () => {
    expect(file).not.toContain("127.0.0.1");
  });

  it.each(["a skipped test", "a test declared with Playwright's own test"])(
    "has no fingerprint for %s",
    (title) => {
      expect(endpoints.has(`chromium: ${title}`)).toBe(false);
    },
  );

  it("lists exactly the tests above", () => {
    expect(endpoints.size).toBe(31);
  });
});
