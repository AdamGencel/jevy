import { expect, test } from "@jevyjs/playwright";

// Reaches /about by a click, not a goto: a visit is a navigation, however
// it started.
test("about is one click from home", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("link", { name: "About" }).click();
  await expect(page.getByRole("heading", { name: "About" })).toBeVisible();
});
