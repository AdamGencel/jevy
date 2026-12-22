/**
 * Compares two versions of `jevy.config.*`, `playwright.config.*` and
 * `vitest.config.*` as
 * source text. Configs are TypeScript, so loading them would mean running
 * the repository's code; the guard reads the object literal instead and
 * treats anything it cannot read as literal as a change for review.
 */

export {
  diffJevyConfig,
  diffLoadedBlocking,
  type LoadedConfigFile,
} from "./diff-config/jevy.js";
export { diffPlaywrightConfig } from "./diff-config/playwright.js";
export type { ConfigFileChange } from "./diff-config/shared.js";
export { diffVitestConfig } from "./diff-config/vitest.js";
