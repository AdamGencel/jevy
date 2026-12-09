import { dirname } from "node:path";
import { fileURLToPath } from "node:url";
import eslint from "@eslint/js";
import eslintConfigPrettier from "eslint-config-prettier";
import tseslint from "typescript-eslint";

const tsconfigRootDir = dirname(fileURLToPath(import.meta.url));

/** The longest a function may be, counting neither blank lines nor comments. */
const functionLines = (max) => [
  "error",
  { max, skipBlankLines: true, skipComments: true },
];

export default tseslint.config(
  {
    ignores: ["**/dist/**", "**/coverage/**", ".claude/**"],
  },
  eslint.configs.recommended,
  ...tseslint.configs.strictTypeChecked,
  {
    languageOptions: {
      parserOptions: {
        projectService: {
          allowDefaultProject: ["*.js"],
        },
        tsconfigRootDir,
      },
    },
  },
  {
    files: ["**/*.js"],
    extends: [tseslint.configs.disableTypeChecked],
  },
  // "Write small functions", as a check on the source. Each limit is a
  // ratchet: it sits at the worst value in the tree on the day it was set, so
  // no function may grow past today's worst. Lower a number when the code
  // under it shrinks. Never raise one, and never add a file to the exceptions.
  // Tests are left out: a `describe` callback is long by nature.
  {
    files: ["packages/*/src/**/*.ts"],
    ignores: ["**/*.test.ts"],
    rules: {
      complexity: ["error", 34],
      "max-lines-per-function": functionLines(107),
    },
  },
  // The two functions already over the line limit, each held at its own
  // length. `rememberPasswordFields` runs in the browser and cannot call
  // anything outside its own body, so it is likely to stay long.
  {
    files: ["packages/playwright/src/snapshot.ts"],
    rules: { "max-lines-per-function": functionLines(248) },
  },
  {
    files: ["packages/cli/src/guard/weak-tests/body.ts"],
    rules: { "max-lines-per-function": functionLines(204) },
  },
  eslintConfigPrettier,
);
