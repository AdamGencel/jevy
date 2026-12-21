import { expect, test } from "@jevyjs/playwright";

// The app has no page file for order 42: /orders/[id] serves it.
test("an order has its own page", async ({ page }) => {
  await page.goto("/orders/42");
  await expect(page.getByRole("heading", { name: "Order 42" })).toBeVisible();
});

// Fills a field and clicks a button: both are elements the test uses. The
// heading and the status are only looked at.
test("an order takes a note", async ({ page }) => {
  await page.goto("/orders/42");
  await page
    .getByRole("textbox", { name: "Note" })
    .fill("Leave it at the door");
  await page.getByRole("button", { name: "Save note" }).click();
  await expect(page.getByRole("heading", { name: "Order 42" })).toBeVisible();
  await expect(page.getByRole("status")).toHaveText("Saved");
});

// The page fetches its list from /api/orders: an endpoint the test calls,
// though the test names no endpoint. No test calls /api/orders/[id].
test("the orders list comes from the API", async ({ page }) => {
  await page.goto("/orders");
  await expect(page.getByRole("listitem")).toHaveText(["Order 42"]);
});
