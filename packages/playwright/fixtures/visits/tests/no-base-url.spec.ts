import process from "node:process";
import { expect, test } from "@jevyjs/playwright";

// Run by the project that sets no baseURL: nothing says which site is the
// app, so the pages of every site are kept.
const APP = process.env["JEVY_VISITS_URL"] ?? "";
const OTHER = process.env["JEVY_VISITS_OTHER_URL"] ?? "";

test("every site's pages", async ({ page, baseURL }) => {
  expect(baseURL).toBeUndefined();
  await page.goto(`${APP}/here`);
  await page.goto(`${OTHER}/elsewhere`);
});
