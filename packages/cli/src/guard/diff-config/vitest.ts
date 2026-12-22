import ts from "typescript";
import { finding, sortFindings } from "../findings.js";
import {
  lineOf,
  literalText,
  normaliseCode,
  parseSource,
  propertyName,
  unwrap,
} from "../source.js";
import type { Finding } from "../types.js";
import {
  analysed,
  collectSettings,
  type ConfigFileChange,
  configObjects,
  diffSettings,
  diffSpreads,
  display,
  sameText,
  unreadable,
} from "./shared.js";

/**
 * Compares two versions of a `vitest.config.*` file: the settings that
 * decide which tests run and whether a run with none passes, and raised
 * retries. Like the Playwright comparison it reads the settings wherever
 * they stand in the file, so an `include` under `coverage` is compared too.
 */

/** Vitest settings that decide which tests run, or let a run pass with fewer checks. */
const REVIEW_KEYS = [
  "include",
  "exclude",
  "dir",
  "testNamePattern",
  "passWithNoTests",
  "allowOnly",
  "bail",
  "thresholds",
  "root",
  "projects",
  "setupFiles",
  "globalSetup",
  "runner",
  "alias",
] as const;

/** The config objects, and the `test` block inside each. */
function settingObjects(source: ts.SourceFile): ts.ObjectLiteralExpression[] {
  const configs = configObjects(source);
  const blocks = configs.flatMap((config) =>
    config.properties.flatMap((property) => {
      const value =
        ts.isPropertyAssignment(property) &&
        propertyName(property.name) === "test"
          ? unwrap(property.initializer)
          : undefined;
      return value !== undefined && ts.isObjectLiteralExpression(value)
        ? [value]
        : [];
    }),
  );
  return [...configs, ...blocks];
}

function retryNumber(code: string | null): number | null {
  const value = code === null ? Number.NaN : Number(code);
  return Number.isFinite(value) ? value : null;
}

/** `retry` raised: a flaky test then passes on a later attempt. */
function diffRetry(
  file: string,
  change: { readonly before: string; readonly after: string },
): Finding[] {
  const before = parseSource(change.before, file);
  const after = parseSource(change.after, file);
  if (!before.ok || !after.ok) {
    return [];
  }
  const names = new Set(["retry"]);
  const was = collectSettings(before.sourceFile, names);
  const now = collectSettings(after.sourceFile, names);
  const code = (
    settings: typeof was,
    source: typeof before.sourceFile,
  ): string => settings.map((s) => normaliseCode(s.value, source)).join("\n");
  const first = now[0];
  if (
    first === undefined ||
    code(was, before.sourceFile) === code(now, after.sourceFile)
  ) {
    return [];
  }
  const numbers = (settings: typeof was): (number | null)[] =>
    settings.map((s) => retryNumber(literalText(s.value)));
  const [b, a] = [numbers(was), numbers(now)];
  const line = lineOf(first.value, after.sourceFile);
  if (b.includes(null) || a.includes(null)) {
    return [
      finding({
        file,
        line,
        kind: "config-changed",
        message: "retry changed and is not a literal number",
        after: display(first.value, after.sourceFile),
      }),
    ];
  }
  // The smallest before and the largest after, so a raise is never hidden.
  // No setting before is Vitest's default of 0.
  const old = Math.min(...(b.length === 0 ? [0] : (b as number[])));
  const raised = Math.max(...(a as number[]));
  return raised > old
    ? [
        finding({
          file,
          line,
          kind: "retries-raised",
          message: `retry raised from ${String(old)} to ${String(raised)}`,
          before: String(old),
          after: String(raised),
        }),
      ]
    : [];
}

/** Findings for one `vitest.config.*` file. Never throws (see `analysed`). */
export function diffVitestConfig(change: ConfigFileChange): readonly Finding[] {
  return analysed(change.file, () => compareVitestConfig(change));
}

function compareVitestConfig(change: ConfigFileChange): readonly Finding[] {
  const { file } = change;
  if (sameText(change)) {
    return [];
  }
  if (change.after === null) {
    return [
      finding({
        file,
        kind: "config-changed",
        message: "vitest config removed",
      }),
    ];
  }
  const before = parseSource(change.before ?? "", file);
  const after = parseSource(change.after, file);
  if (!after.ok) {
    return [unreadable(file, "head", `could not be parsed (${after.error})`)];
  }
  if (!before.ok) {
    return [unreadable(file, "base", `could not be parsed (${before.error})`)];
  }
  return sortFindings([
    ...diffSettings(file, before.sourceFile, after.sourceFile, REVIEW_KEYS),
    ...diffSpreads(file, before.sourceFile, after.sourceFile, settingObjects),
    ...diffRetry(file, { before: change.before ?? "", after: change.after }),
  ]);
}
