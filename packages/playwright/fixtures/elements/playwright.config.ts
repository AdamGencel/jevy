import { existsSync } from "node:fs";
import { join } from "node:path";
import process from "node:process";
import { defineConfig } from "@playwright/test";

// The project src/fingerprint/elements.runs.test.ts runs to check, in a real
// browser, which elements a test's fingerprint holds. The test serves the
// pages on 127.0.0.1 and names the server in JEVY_ELEMENTS_URL. Everything a
// run writes goes under JEVY_ELEMENTS_DIR, never into the repo. One worker,
// so the tests share it and one test's elements could leak into the next if
// the recorder let them.
const dir = process.env["JEVY_ELEMENTS_DIR"];
const baseURL = process.env["JEVY_ELEMENTS_URL"];
if (dir === undefined || dir === "" || baseURL === undefined) {
  throw new Error("JEVY_ELEMENTS_DIR and JEVY_ELEMENTS_URL must be set");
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
  use: {
    baseURL,
    ...(existsSync(FALLBACK_CHROMIUM)
      ? { launchOptions: { executablePath: FALLBACK_CHROMIUM } }
      : {}),
  },
  projects: [{ name: "chromium", use: { browserName: "chromium" } }],
});
