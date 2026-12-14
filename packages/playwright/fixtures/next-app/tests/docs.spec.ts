import { expect, test } from "@jevyjs/playwright";

// Two folders deep under a catch-all segment, /docs/[...slug].
test("a guide is a page under docs", async ({ page }) => {
  await page.goto("/docs/guides/install");
  await expect(page.getByRole("heading", { name: "Install" })).toBeVisible();
});
