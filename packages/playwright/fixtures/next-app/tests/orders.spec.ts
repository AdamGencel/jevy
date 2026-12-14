import { expect, test } from "@jevyjs/playwright";

// The app has no page file for order 42: /orders/[id] serves it.
test("an order has its own page", async ({ page }) => {
  await page.goto("/orders/42");
  await expect(page.getByRole("heading", { name: "Order 42" })).toBeVisible();
});
