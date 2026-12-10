import { existsSync } from "node:fs";
import { join } from "node:path";
import process from "node:process";
import { defineConfig } from "@playwright/test";

// The fixture app for the app map and test fingerprints, run by
// src/coverage.integration.test.ts. app/ is a file tree in the Next.js App
// Router layout; no Next.js runs. The test serves the pages on 127.0.0.1 and
// names the server in JEVY_NEXT_APP_URL. Everything a run writes goes under
// JEVY_NEXT_APP_DIR, never into the repo.
const dir = process.env["JEVY_NEXT_APP_DIR"];
const baseURL = process.env["JEVY_NEXT_APP_URL"];
if (dir === undefined || dir === "" || baseURL === undefined) {
  throw new Error("JEVY_NEXT_APP_DIR and JEVY_NEXT_APP_URL must be set");
}

const FALLBACK_CHROMIUM = "/opt/pw-browsers/chromium";

export default defineConfig({
  testDir: "tests",
  outputDir: join(dir, "out"),
  workers: 2,
  fullyParallel: true,
  reporter: [
    ["list"],
    ["@jevyjs/playwright/reporter", { outputFile: join(dir, "report.json") }],
  ],
  use: {
    baseURL,
    ...(existsSync(FALLBACK_CHROMIUM)
      ? { launchOptions: { executablePath: FALLBACK_CHROMIUM } }
      : {}),
  },
  projects: [{ name: "chromium", use: { browserName: "chromium" } }],
});
