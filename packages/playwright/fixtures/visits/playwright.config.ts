import { existsSync } from "node:fs";
import { join } from "node:path";
import process from "node:process";
import { defineConfig } from "@playwright/test";

// The project src/fingerprint/visits.runs.test.ts runs to check, in a real
// browser, which pages a test's fingerprint holds. The test serves the pages
// on 127.0.0.1 and names the app in JEVY_VISITS_URL and another site in
// JEVY_VISITS_OTHER_URL. Everything a run writes goes under JEVY_VISITS_DIR,
// never into the repo. One worker, so the tests share it and one test's
// pages could leak into the next if the recorder let them.
const dir = process.env["JEVY_VISITS_DIR"];
const baseURL = process.env["JEVY_VISITS_URL"];
if (dir === undefined || dir === "" || baseURL === undefined) {
  throw new Error("JEVY_VISITS_DIR and JEVY_VISITS_URL must be set");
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
