import process from "node:process";
import { test as plain } from "@playwright/test";
import type { Page } from "@playwright/test";
import { expect, test } from "@jevyjs/playwright";

// Each test has its page call endpoints one way.
// src/fingerprint/endpoints.runs.test.ts reads the fingerprints the run
// wrote and holds the expected endpoints, by title. Each test also checks
// what came back, so it fails if the call did not happen. The server and the
// pages are in that file too.
const OTHER = process.env["JEVY_ENDPOINTS_OTHER_URL"] ?? "";

/** What no fingerprint may hold: the page sends it in a query string. */
const TOKEN = "s3cret-token-value";

/** Have the page fetch an address; gives the status of what came back. */
async function call(page: Page, url: string, method = "GET"): Promise<number> {
  return await page.evaluate(
    async ([address, how]) => (await fetch(address, { method: how })).status,
    [url, method] as const,
  );
}

test("a fetch", async ({ page }) => {
  await page.goto("/app");
  expect(await call(page, "/api/items")).toBe(200);
});

test("no request at all", ({ browser }) => {
  expect(browser.contexts()).toEqual([]);
});

test("a page that calls nothing", async ({ page }) => {
  await page.goto("/app");
  await expect(page.getByRole("heading", { name: "/app" })).toBeVisible();
});

test("a fetch with another method", async ({ page }) => {
  await page.goto("/app");
  expect(await call(page, "/api/items", "POST")).toBe(200);
});

test("an XMLHttpRequest", async ({ page }) => {
  await page.goto("/app");
  const status = await page.evaluate(
    () =>
      new Promise<number>((resolve) => {
        const request = new XMLHttpRequest();
        request.open("PUT", "/api/items/7");
        request.onloadend = () => {
          resolve(request.status);
        };
        request.send("{}");
      }),
  );
  expect(status).toBe(200);
});

test("a query string and a fragment", async ({ page }) => {
  await page.goto(`/app?token=${TOKEN}#top`);
  expect(await call(page, `/api/search?token=${TOKEN}&q=jane#first`)).toBe(200);
});

test("one endpoint called twice, and with two methods", async ({ page }) => {
  await page.goto("/app");
  expect(await call(page, "/api/items?page=1")).toBe(200);
  expect(await call(page, "/api/items?page=2")).toBe(200);
  expect(await call(page, "/api/items", "DELETE")).toBe(200);
});

// The test names no endpoint: the page's own script calls one as it loads.
test("a call the page's own script makes", async ({ page }) => {
  await page.goto("/own-script");
  await expect(page.getByRole("status")).toHaveText("called /api/own");
});

test("a form posted without a script", async ({ page }) => {
  await page.goto("/form");
  await page.getByRole("button", { name: "Send" }).click();
  await expect(page.getByRole("heading", { name: "/api/form" })).toBeVisible();
});

// Both addresses were asked for: the one that redirects and where it led.
test("a call that is redirected", async ({ page }) => {
  await page.goto("/app");
  expect(await call(page, "/api/old")).toBe(200);
});

test("a call to another site", async ({ page }) => {
  await page.goto("/app");
  expect(await call(page, `${OTHER}/api/elsewhere`)).toBe(200);
});

// A script, a style sheet and an image: files, not calls.
test("the files a page is made of", async ({ page }) => {
  await page.goto("/assets");
  await expect(page.getByRole("status")).toHaveText("script ran");
  await expect(page.getByRole("img", { name: "Pixel" })).toBeVisible();
});

test("a call from a frame inside a page", async ({ page }) => {
  await page.goto("/frame-host");
  await expect(page.frameLocator("iframe").getByRole("status")).toHaveText(
    "called /api/framed",
  );
});

test("a call from a popup", async ({ page }) => {
  await page.goto("/popup-host");
  const opened = page.waitForEvent("popup");
  await page.getByRole("link", { name: "Popup" }).click();
  const popup = await opened;
  await expect(popup.getByRole("status")).toHaveText("called /api/popup");
});

test("a beacon", async ({ page }) => {
  await page.goto("/app");
  const sent = page.waitForRequest("**/api/beacon");
  expect(
    await page.evaluate(() => navigator.sendBeacon("/api/beacon", "seen")),
  ).toBe(true);
  expect((await sent).method()).toBe("POST");
});

test("an event source", async ({ page }) => {
  await page.goto("/app");
  const message = await page.evaluate(
    () =>
      new Promise<string>((resolve) => {
        const source = new EventSource("/api/stream");
        source.onmessage = (event) => {
          source.close();
          resolve(String(event.data));
        };
      }),
  );
  expect(message).toBe("hello");
});

test("an endpoint that is not found", async ({ page }) => {
  await page.goto("/app");
  expect(await call(page, "/api/missing")).toBe(404);
});

// The server drops the connection. The page still made the call.
test("a call that fails", async ({ page }) => {
  await page.goto("/app");
  const failed = await page.evaluate(() =>
    fetch("/api/broken").then(
      () => false,
      () => true,
    ),
  );
  expect(failed).toBe(true);
});

test("personal data in a path, percent-encoded", async ({ page }) => {
  await page.goto("/app");
  const path = `/api/users/${encodeURIComponent("jane.doe@example.com")}`;
  expect(await call(page, path)).toBe(200);
});

// Known limit: the app never saw this call, and it is recorded all the same.
test("a call the test answers itself", async ({ page }) => {
  await page.route("**/api/mocked", (route) =>
    route.fulfill({ status: 201, body: "{}" }),
  );
  await page.goto("/app");
  expect(await call(page, "/api/mocked")).toBe(201);
});

// Known limit: a request the test sends is not one its page made.
test("a request the test sends itself", async ({ page, request }) => {
  expect((await request.post("/api/direct")).status()).toBe(200);
  expect((await page.request.get("/api/direct")).status()).toBe(200);
});

test("a context from browser.newContext()", async ({ browser, baseURL }) => {
  const context = await browser.newContext({ baseURL });
  const page = await context.newPage();
  await page.goto("/app");
  expect(await call(page, "/api/own-context")).toBe(200);
  await context.close();
});

test("a page from browser.newPage()", async ({ browser, baseURL }) => {
  const page = await browser.newPage({ baseURL });
  await page.goto("/app");
  expect(await call(page, "/api/own-page")).toBe(200);
  await page.close();
});

test.describe("hooks", () => {
  test.beforeEach(async ({ page }) => {
    await page.goto("/app");
    expect(await call(page, "/api/before")).toBe(200);
  });

  test.afterEach(async ({ page }) => {
    expect(await call(page, "/api/after")).toBe(200);
  });

  test("a call in beforeEach and afterEach", async ({ page }) => {
    expect(await call(page, "/api/body")).toBe(200);
  });
});

test.describe("a test that fails", () => {
  test("after a call", async ({ page }) => {
    test.fail();
    await page.goto("/app");
    expect(await call(page, "/api/before-failure")).toBe(200);
    expect(1).toBe(2);
  });
});

test.describe("a page opened in beforeAll", () => {
  test.describe.configure({ mode: "serial" });
  let shared: Page;

  test.beforeAll(async ({ browser, baseURL }) => {
    shared = await browser.newPage({ baseURL });
    await shared.goto("/app");
    expect(await call(shared, "/api/setup")).toBe(200);
  });

  test.afterAll(async () => {
    await shared.close();
  });

  // The calls in beforeAll belong to no test.
  test("first, which only looks at it", async () => {
    await expect(shared.getByRole("heading", { name: "/app" })).toBeVisible();
  });

  test("second, which calls from it", async () => {
    expect(await call(shared, "/api/shared")).toBe(200);
  });
});

// A page one test opens and the next goes on using. A request belongs to
// the test that is running when it starts, whoever opened the page.
test.describe("a page a test leaves open", () => {
  test.describe.configure({ mode: "serial" });
  let left: Page;

  test.afterAll(async () => {
    await left.close();
  });

  test("the test that opens it", async ({ browser, baseURL }) => {
    left = await browser.newPage({ baseURL });
    await left.goto("/app");
    expect(await call(left, "/api/opened")).toBe(200);
  });

  test("the test after it, which calls from it", async () => {
    expect(await call(left, "/api/reused")).toBe(200);
  });
});

test.skip("a skipped test", async ({ page }) => {
  await page.goto("/app");
  await call(page, "/api/never");
});

plain("a test declared with Playwright's own test", async ({ page }) => {
  await page.goto("/app");
  await page.evaluate(() => fetch("/api/plain"));
});

// Last, in the same worker as every test above: it must hold only its own.
test("the last test", async ({ page }) => {
  await page.goto("/app");
  expect(await call(page, "/api/last")).toBe(200);
});
