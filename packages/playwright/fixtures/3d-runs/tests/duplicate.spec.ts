import { readdirSync, writeFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import process from "node:process";
import { expect, test } from "@jevyjs/playwright";

const NAMES = ["one", "two", "three", "four"];

/**
 * Wait until every test has arrived, so the four workers are alive and ask
 * at once. Without it a worker whose browser starts late on a slow machine
 * can reach `toSatisfy` after the others have finished and exited, and so
 * start a run directory of its own (see joinRun in src/memo.ts). Gives up
 * after 20 seconds so that a run with fewer workers fails rather than hangs.
 */
async function allArrived(name: string): Promise<void> {
  const dir = join(process.env["JEVY_RUNS_DIR"] ?? "", "arrived");
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, name), "");
  const deadline = Date.now() + 20_000;
  while (readdirSync(dir).length < NAMES.length && Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
}

// Four tests ask one question of one page, in four workers at once: one
// decider call, one record.
for (const name of NAMES) {
  test(`the same question ${name}`, async ({ page }) => {
    await page.setContent("<main><h1>Nu</h1></main>");
    await allArrived(name);
    await expect(page.getByRole("main")).toSatisfy("Slow 300 Shows Nu");
  });
}
