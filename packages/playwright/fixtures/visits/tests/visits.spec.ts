import process from "node:process";
import { test as plain } from "@playwright/test";
import type { Page } from "@playwright/test";
import { expect, test } from "@jevyjs/playwright";

// Each test visits pages one way. src/fingerprint/visits.runs.test.ts reads
// the fingerprints the run wrote and holds the expected pages, by title.
// Each test also checks where it ended up, so it fails if the visit did not
// happen; the server's heading is the path it served.
const OTHER = process.env["JEVY_VISITS_OTHER_URL"] ?? "";

test("a goto", async ({ page }) => {
  await page.goto("/a");
  await expect(page.getByRole("heading", { name: "/a" })).toBeVisible();
});

test("no page at all", ({ browser }) => {
  expect(browser.contexts()).toEqual([]);
});

test("a page set without a navigation", async ({ page }) => {
  await page.setContent("<h1>Inline</h1>");
  await expect(page.getByRole("heading", { name: "Inline" })).toBeVisible();
});

test("the same page twice, and its query string and fragment", async ({
  page,
}) => {
  await page.goto("/a?token=s3cret-value");
  await page.goto("/a#section");
  await page.goto("/a");
  await expect(page.getByRole("heading", { name: "/a" })).toBeVisible();
});

test("a click on a link", async ({ page }) => {
  await page.goto("/links");
  await page.getByRole("link", { name: "Next" }).click();
  await expect(page.getByRole("heading", { name: "/next" })).toBeVisible();
});

test("a redirect", async ({ page }) => {
  await page.goto("/redirect");
  await expect(page.getByRole("heading", { name: "/landed" })).toBeVisible();
});

test("a client-side route change", async ({ page }) => {
  await page.goto("/spa");
  await page.getByRole("button", { name: "Go" }).click();
  await expect(page).toHaveURL(/\/spa\/inner\?tab=2$/);
});

test("a popup", async ({ page }) => {
  await page.goto("/links");
  const opened = page.waitForEvent("popup");
  await page.getByRole("link", { name: "Popup" }).click();
  const popup = await opened;
  await expect(popup.getByRole("heading", { name: "/popup" })).toBeVisible();
});

test("a frame inside a page", async ({ page }) => {
  await page.goto("/frame-host");
  await expect(
    page.frameLocator("iframe").getByRole("heading", { name: "/framed" }),
  ).toBeVisible();
});

test("a page that is not found", async ({ page }) => {
  const response = await page.goto("/missing");
  expect(response?.status()).toBe(404);
});

test("another site", async ({ page }) => {
  await page.goto("/a");
  await page.goto(`${OTHER}/elsewhere`);
  await expect(page.getByRole("heading", { name: "/elsewhere" })).toBeVisible();
});

test("a context from browser.newContext()", async ({ browser, baseURL }) => {
  const context = await browser.newContext({ baseURL });
  const page = await context.newPage();
  await page.goto("/own-context");
  await expect(
    page.getByRole("heading", { name: "/own-context" }),
  ).toBeVisible();
  await context.close();
});

test("a page from browser.newPage()", async ({ browser, baseURL }) => {
  const page = await browser.newPage({ baseURL });
  await page.goto("/own-page");
  await expect(page.getByRole("heading", { name: "/own-page" })).toBeVisible();
  await page.close();
});

test.describe("hooks", () => {
  test.beforeEach(async ({ page }) => {
    await page.goto("/before");
  });

  test.afterEach(async ({ page }) => {
    await page.goto("/after");
  });

  test("a visit in beforeEach and afterEach", async ({ page }) => {
    await page.goto("/body");
    await expect(page.getByRole("heading", { name: "/body" })).toBeVisible();
  });
});

test.describe("a test that fails", () => {
  test("after a visit", async ({ page }) => {
    test.fail();
    await page.goto("/before-failure");
    expect(1).toBe(2);
  });
});

test.describe("a base URL with a path", () => {
  test.use({
    baseURL: `${process.env["JEVY_VISITS_URL"] ?? ""}/prefix/`,
  });

  test("the origin's pages", async ({ page }) => {
    await page.goto("/outside-prefix");
    await page.goto("inside");
    await expect(
      page.getByRole("heading", { name: "/prefix/inside" }),
    ).toBeVisible();
  });
});

test("a path that starts with two slashes", async ({ page, baseURL }) => {
  // What `${baseURL}/${path}` gives when the base ends in a slash.
  await page.goto(`${baseURL ?? ""}//doubled`);
  await expect(page.getByRole("heading", { name: "//doubled" })).toBeVisible();
});

test("personal data in a path, percent-encoded", async ({ page }) => {
  await page.goto(`/unsubscribe/${encodeURIComponent("jane.doe@example.com")}`);
  await expect(page).toHaveURL(/\/unsubscribe\/jane\.doe%40example\.com$/);
});

test.describe("a page opened in beforeAll", () => {
  test.describe.configure({ mode: "serial" });
  let shared: Page;

  test.beforeAll(async ({ browser, baseURL }) => {
    shared = await browser.newPage({ baseURL });
    await shared.goto("/shared-setup");
    await shared.goto("/shared");
  });

  test.afterAll(async () => {
    await shared.close();
  });

  test("first, which only looks at it", async () => {
    await expect(
      shared.getByRole("heading", { name: "/shared" }),
    ).toBeVisible();
  });

  test("second, which moves it", async () => {
    await shared.goto("/shared-next");
    await expect(
      shared.getByRole("heading", { name: "/shared-next" }),
    ).toBeVisible();
  });

  test("third, which looks at where the second left it", async () => {
    await expect(
      shared.getByRole("heading", { name: "/shared-next" }),
    ).toBeVisible();
  });
});

test.describe("a context a test leaves open", () => {
  test.describe.configure({ mode: "serial" });

  test("the test that opens it", async ({ browser, baseURL }) => {
    const page = await browser.newPage({ baseURL });
    await page.goto("/left-open");
    await expect(
      page.getByRole("heading", { name: "/left-open" }),
    ).toBeVisible();
  });

  test("the test after it", ({ browser }) => {
    // The context is still open, and this test visited none of its pages.
    expect(browser.contexts()).toHaveLength(1);
  });
});

test.skip("a skipped test", async ({ page }) => {
  await page.goto("/never");
});

plain("a test declared with Playwright's own test", async ({ page }) => {
  await page.goto("/plain");
  await expect(page.getByRole("heading", { name: "/plain" })).toBeVisible();
});

// Last, in the same worker as every test above: it must hold only its own.
test("the last test", async ({ page }) => {
  await page.goto("/last");
  await expect(page.getByRole("heading", { name: "/last" })).toBeVisible();
});
