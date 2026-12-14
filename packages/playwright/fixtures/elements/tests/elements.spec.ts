import { existsSync } from "node:fs";
import { chromium, test as plain } from "@playwright/test";
import type { Page } from "@playwright/test";
import { expect, test } from "@jevyjs/playwright";

// Each test uses elements one way. src/fingerprint/elements.runs.test.ts
// reads the fingerprints the run wrote and holds the expected elements, by
// title. Each test also checks what its action did, so it fails if the
// action did not happen. The pages are in that file too.

/** What no fingerprint may hold: the test types it into a password field. */
const SECRET = "hunter2-s3cret-value";

test("a click on a button", async ({ page }) => {
  await page.goto("/form");
  await page.getByRole("button", { name: "Save" }).click();
  await expect(page.getByRole("status")).toHaveText("Saved");
});

test("a field that is filled", async ({ page }) => {
  await page.goto("/form");
  await page.getByLabel("Name").fill("Ada");
  await expect(page.getByLabel("Name")).toHaveValue("Ada");
});

test("a box checked, unchecked and set", async ({ page }) => {
  await page.goto("/form");
  await page.getByLabel("Gift wrap").check();
  await page.getByLabel("Gift wrap").uncheck();
  await page.getByLabel("Newsletter").setChecked(true);
  await expect(page.getByLabel("Gift wrap")).not.toBeChecked();
  await expect(page.getByLabel("Newsletter")).toBeChecked();
});

test("a choice in a list", async ({ page }) => {
  await page.goto("/form");
  await page.getByLabel("Size").selectOption("Large");
  await expect(page.getByLabel("Size")).toHaveValue("Large");
});

test("a key pressed on a field", async ({ page }) => {
  await page.goto("/form");
  await page.getByLabel("Name").press("a");
  await expect(page.getByLabel("Name")).toHaveValue("a");
});

test("a field typed into and cleared", async ({ page }) => {
  await page.goto("/form");
  await page.getByLabel("Name").pressSequentially("Ada");
  await expect(page.getByLabel("Name")).toHaveValue("Ada");
  await page.getByLabel("Name").clear();
  await expect(page.getByLabel("Name")).toHaveValue("");
});

test("a double click", async ({ page }) => {
  await page.goto("/form");
  await page.getByRole("button", { name: "Count" }).dblclick();
  await expect(page.getByRole("status")).toHaveText("2 clicks");
});

test("elements that are only looked at", async ({ page }) => {
  await page.goto("/form");
  await expect(page.getByRole("heading", { name: "Form" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Save" })).toBeEnabled();
  expect(await page.getByRole("button", { name: "Save" }).isVisible()).toBe(
    true,
  );
  expect(await page.getByRole("link", { name: "Next" }).textContent()).toBe(
    "Next",
  );
  expect(await page.getByLabel("Name").inputValue()).toBe("");
});

// A trial run waits for the button and checks it can be clicked, and does
// not click it.
test("a click that is only tried", async ({ page }) => {
  await page.goto("/form");
  await page.getByRole("button", { name: "Save" }).click({ trial: true });
  await page.getByLabel("Gift wrap").check({ trial: true });
  await expect(page.getByRole("status")).toHaveText("");
  await expect(page.getByLabel("Gift wrap")).not.toBeChecked();
});

test("the same element used twice", async ({ page }) => {
  await page.goto("/form");
  await page.getByRole("button", { name: "Save" }).click();
  await page.locator("#save").click();
  await expect(page.getByRole("status")).toHaveText("Saved");
});

test("several elements, used in another order than they are listed", async ({
  page,
}) => {
  await page.goto("/form");
  await page.getByLabel("Name").fill("Ada");
  await page.getByRole("button", { name: "Save" }).click();
  await page.getByLabel("Gift wrap").check();
  await page.getByRole("button", { name: "Count" }).click();
  await expect(page.getByRole("status")).toHaveText("1 clicks");
});

test("a click that leaves the page", async ({ page }) => {
  await page.goto("/form");
  await page.getByRole("link", { name: "Next" }).click();
  await expect(page.getByRole("heading", { name: "Next" })).toBeVisible();
});

test("a button that removes itself", async ({ page }) => {
  await page.goto("/vanish");
  await page.getByRole("button", { name: "Dismiss" }).click();
  await expect(page.getByRole("button", { name: "Dismiss" })).toHaveCount(0);
});

test("an element that appears late", async ({ page }) => {
  await page.goto("/late");
  await page.getByRole("button", { name: "Late" }).click();
  await expect(page.getByRole("status")).toHaveText("Clicked late");
});

// getByText names the <span>, which has no role: the button around it is
// what the test clicked.
test("the text inside a button", async ({ page }) => {
  await page.goto("/inside");
  await page.getByText("Save order").click();
  await expect(page.getByRole("status")).toHaveText("Saved");
});

test("the icon inside a button", async ({ page }) => {
  await page.goto("/inside");
  await page.locator("svg").click();
  await expect(page.getByRole("status")).toHaveText("Closed");
});

// A label is no control, and nothing around it is one.
// A role that says "this element is nothing" does not make it a control.
test("text inside a button that is marked as presentation", async ({
  page,
}) => {
  await page.goto("/inside");
  await page.getByText("Archive").click();
  await expect(page.getByRole("status")).toHaveText("Archived");
});

test("the text of a label", async ({ page }) => {
  await page.goto("/form");
  await page.getByText("Gift wrap").click();
  await expect(page.getByLabel("Gift wrap")).toBeChecked();
});

test("an element with no role", async ({ page }) => {
  await page.goto("/form");
  await page.locator("#plain").click();
  await expect(page.locator("#plain")).toHaveAttribute("data-clicked", "yes");
});

test("a password field", async ({ page }) => {
  await page.goto("/form");
  await page.getByLabel("Password").fill(SECRET);
  await expect(page.getByLabel("Password")).toHaveValue(SECRET);
});

// The second action reads the field while it holds the password.
test("a password field that already holds a value", async ({ page }) => {
  await page.goto("/form");
  await page.getByLabel("Password").fill(SECRET);
  await page.getByLabel("Password").press("End");
  await page.getByLabel("Password").pressSequentially("!");
  await expect(page.getByLabel("Password")).toHaveValue(`${SECRET}!`);
});

test("a name that holds what a password field holds", async ({ page }) => {
  await page.goto("/echo");
  await page.getByLabel("Password").fill(SECRET);
  // The page writes the password into the button's name.
  await page.locator("#use").click();
  await expect(page.getByRole("status")).toHaveText("Used");
});

test("a name that holds an email address", async ({ page }) => {
  await page.goto("/account");
  await page.locator("#sign-out").click();
  await expect(page.getByRole("status")).toHaveText("Signed out");
});

test("a row of a table", async ({ page }) => {
  await page.goto("/people");
  await page.getByRole("row", { name: "Jane Doe" }).click();
  await expect(page.getByRole("status")).toHaveText("Row chosen");
});

test("a cell of a table", async ({ page }) => {
  await page.goto("/people");
  await page.getByRole("cell", { name: "Card 5500" }).click();
  await expect(page.getByRole("status")).toHaveText("Cell chosen");
});

test("an option of a list box", async ({ page }) => {
  await page.goto("/people");
  await page.getByRole("option", { name: "Team plan" }).click();
  await expect(page.getByRole("status")).toHaveText("Plan chosen");
});

test("an element inside a frame", async ({ page }) => {
  await page.goto("/frame-host");
  const frame = page.frameLocator("iframe");
  await frame.getByRole("button", { name: "Framed" }).click();
  await expect(frame.getByRole("status")).toHaveText("Clicked in frame");
});

test("a context from browser.newContext()", async ({ browser, baseURL }) => {
  const context = await browser.newContext({ baseURL });
  const page = await context.newPage();
  await page.goto("/form");
  await page.getByRole("button", { name: "Save" }).click();
  await expect(page.getByRole("status")).toHaveText("Saved");
  await context.close();
});

test.describe("hooks", () => {
  test.beforeEach(async ({ page }) => {
    await page.goto("/form");
    await page.getByLabel("Name").fill("Ada");
  });

  test.afterEach(async ({ page }) => {
    await page.getByRole("button", { name: "Save" }).click();
  });

  test("an element used in beforeEach and afterEach", async ({ page }) => {
    await page.getByLabel("Gift wrap").check();
    await expect(page.getByLabel("Gift wrap")).toBeChecked();
  });
});

function clickMissing(page: Page): Promise<void> {
  return page.getByRole("button", { name: "Missing" }).click({ timeout: 300 });
}

test.describe("actions that fail", () => {
  // The error is Playwright's own, with the locator and the timeout of the
  // action. It comes from the wait Jevy makes before the action, so it is
  // named for that wait.
  test("on an element that never appears", async ({ page }) => {
    await page.goto("/form");
    const started = Date.now();
    await expect(
      page.getByRole("button", { name: "Missing" }).click({ timeout: 300 }),
    ).rejects.toThrow(
      /locator\.waitFor: Timeout 300ms exceeded[^]*getByRole\('button', \{ name: 'Missing' \}\)/,
    );
    // Once, not once for Jevy and once for the action.
    expect(Date.now() - started).toBeLessThan(550);
  });

  test("on a locator that names two elements", async ({ page }) => {
    await page.goto("/form");
    await expect(page.getByRole("button").click()).rejects.toThrow(
      /locator\.waitFor: Error: strict mode violation/,
    );
  });

  // Without Jevy this click is refused, so it must be with Jevy: the button
  // is there 150 ms after the action has given up.
  test("on an element that appears after the action's timeout", async ({
    page,
  }) => {
    await page.goto("/late");
    const outcome = await page
      .getByRole("button", { name: "Late" })
      .click({ timeout: 250 })
      .then(
        () => "clicked",
        () => "refused",
      );
    expect(outcome).toBe("refused");
    await expect(page.getByRole("button", { name: "Late" })).toBeVisible();
  });

  // The page's own default timeout bounds the action, and Jevy's wait too.
  test("within the page's default timeout", async ({ page }) => {
    await page.goto("/form");
    page.setDefaultTimeout(300);
    const started = Date.now();
    await expect(
      page.getByRole("button", { name: "Missing" }).click(),
    ).rejects.toThrow(/Timeout 300ms exceeded/);
    expect(Date.now() - started).toBeLessThan(550);
  });

  // The error still names the helper that called the action, though the
  // helper does not await it: Jevy calls Playwright before it first waits.
  test("called in a helper that returns the promise", async ({ page }) => {
    await page.goto("/form");
    const error: unknown = await clickMissing(page).catch(
      (thrown: unknown) => thrown,
    );
    expect(error).toBeInstanceOf(Error);
    expect(error instanceof Error ? error.stack : "").toContain("clickMissing");
  });

  test("after an element was used", async ({ page }) => {
    test.fail();
    await page.goto("/form");
    await page.getByRole("button", { name: "Save" }).click();
    expect(1).toBe(2);
  });
});

// Not recorded: the action names no locator, so Jevy does not see it.
test("a page's own click and a key on the keyboard", async ({ page }) => {
  await page.goto("/form");
  await page.click("#save");
  await page.getByLabel("Name").focus();
  await page.keyboard.press("a");
  await expect(page.getByRole("status")).toHaveText("Saved");
  await expect(page.getByLabel("Name")).toHaveValue("a");
});

test.describe("a page opened in beforeAll", () => {
  let shared: Page;

  test.beforeAll(async ({ browser, baseURL }) => {
    shared = await browser.newPage({ baseURL });
    await shared.goto("/form");
    // In no test: a click in beforeAll belongs to none.
    await shared.getByRole("button", { name: "Count" }).click();
  });

  test.afterAll(async () => {
    await shared.close();
  });

  test("first, which only looks at it", async () => {
    await expect(shared.getByRole("status")).toHaveText("1 clicks");
  });

  test("second, which uses it", async () => {
    await shared.getByRole("button", { name: "Save" }).click();
    await expect(shared.getByRole("status")).toHaveText("Saved");
  });
});

// Not recorded, whatever ran before in the worker: Jevy does not watch a
// browser the test launches itself.
test("a browser launched by hand", async ({ baseURL }) => {
  const fallback = "/opt/pw-browsers/chromium";
  const browser = await chromium.launch(
    existsSync(fallback) ? { executablePath: fallback } : {},
  );
  const page = await browser.newPage({ baseURL });
  await page.goto("/form");
  await page.getByRole("button", { name: "Save" }).click();
  await expect(page.getByRole("status")).toHaveText("Saved");
  await browser.close();
});

test.skip("a skipped test", async ({ page }) => {
  await page.goto("/form");
  await page.getByRole("button", { name: "Save" }).click();
});

// Playwright's own test in the same worker: its actions still work, and it
// has no fingerprint.
plain("a test declared with Playwright's own test", async ({ page }) => {
  await page.goto("/form");
  await page.getByRole("button", { name: "Save" }).click();
  await expect(page.getByRole("status")).toHaveText("Saved");
});

// After a test that used elements, in the same worker: none of them is here.
test("the last test, which uses nothing", async ({ page }) => {
  await page.goto("/form");
  await expect(page.getByRole("heading", { name: "Form" })).toBeVisible();
});
