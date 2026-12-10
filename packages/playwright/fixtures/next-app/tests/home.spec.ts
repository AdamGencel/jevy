import { expect, test } from "@jevyjs/playwright";

test.describe("home", () => {
  test("shows the heading", async ({ page }) => {
    await page.goto("/");
    await expect(page.getByRole("heading", { name: "Home" })).toBeVisible();
  });
});
