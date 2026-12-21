import { existsSync } from "node:fs";
import { join } from "node:path";
import process from "node:process";
import { defineConfig } from "@playwright/test";

// The project src/fingerprint/endpoints.runs.test.ts runs to check, in a
// real browser, which endpoints a test's fingerprint holds. The test serves
// the app on 127.0.0.1 and names it in JEVY_ENDPOINTS_URL, and another site
// in JEVY_ENDPOINTS_OTHER_URL. Everything a run writes goes under
// JEVY_ENDPOINTS_DIR, never into the repo. One worker, so the tests share it
// and one test's requests could leak into the next if the recorder let them.
const dir = process.env["JEVY_ENDPOINTS_DIR"];
const baseURL = process.env["JEVY_ENDPOINTS_URL"];
if (dir === undefined || dir === "" || baseURL === undefined) {
  throw new Error("JEVY_ENDPOINTS_DIR and JEVY_ENDPOINTS_URL must be set");
}

const FALLBACK_CHROMIUM = "/opt/pw-browsers/chromium";

export default defineConfig({
  testDir: "tests",
  outputDir: join(dir, "out"),
  workers: 1,
  reporter: [
    ["list"],
    ["@jevyjs/playwright/reporter", { outputFile: join(dir, "report.json") }],
  ],
  use: existsSync(FALLBACK_CHROMIUM)
    ? { launchOptions: { executablePath: FALLBACK_CHROMIUM } }
    : {},
  projects: [
    {
      name: "chromium",
      testIgnore: "**/no-base-url.spec.ts",
      use: { browserName: "chromium", baseURL },
    },
    // The same browser with no baseURL, for the one file about that.
    {
      name: "bare",
      testMatch: "**/no-base-url.spec.ts",
      use: { browserName: "chromium" },
    },
  ],
});
