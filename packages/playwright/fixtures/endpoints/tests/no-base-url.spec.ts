import process from "node:process";
import { expect, test } from "@jevyjs/playwright";

// Run by the project that sets no baseURL: nothing says which site is the
// app, so the requests to every site are kept.
const APP = process.env["JEVY_ENDPOINTS_URL"] ?? "";
const OTHER = process.env["JEVY_ENDPOINTS_OTHER_URL"] ?? "";

test("every site's requests", async ({ page, baseURL }) => {
  expect(baseURL).toBeUndefined();
  await page.goto(`${APP}/app`);
  const status = await page.evaluate(
    async (url) => (await fetch(url)).status,
    `${OTHER}/api/elsewhere`,
  );
  expect(status).toBe(200);
});
