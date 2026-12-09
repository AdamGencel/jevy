import ts from "typescript";
import { readConfigSettings } from "../config-source.js";
import { finding, sortFindings } from "../findings.js";
import {
  lineOf,
  literalText,
  normaliseCode,
  parseSource,
  propertyName,
  unwrap,
} from "../source.js";
import type { Finding, FindingKind } from "../types.js";
import {
  analysed,
  type ConfigFileChange,
  display,
  sameText,
  unreadable,
} from "./shared.js";

/**
 * Compares two versions of a `jevy.config.*` file: reads the config object
 * and reports each changed key as the kind of change it is.
 */

interface Entry {
  /** Normalised code of the value: what is compared. */
  readonly code: string;
  /** Canonical literal text, or null when the value is not a literal. */
  readonly literal: string | null;
  /** Source text with whitespace collapsed: what is shown. */
  readonly display: string;
  readonly line: number;
}

/** Top-level keys compared as a whole rather than property by property. */
const WHOLE_KEYS = new Set([
  "redact",
  "normalise",
  "decider",
  "deciders",
  "protect",
]);

/**
 * A Map, not an object: the key looked up is a property name from the
 * repository's config. In an object, `__proto__` or `constructor` would find
 * what every object inherits and come back as a "kind" that is no kind.
 */
const WHOLE_KEY_KINDS: ReadonlyMap<string, FindingKind> = new Map([
  ["redact", "redaction-rules-changed"],
  ["normalise", "normalise-rules-changed"],
  ["decider", "decider-changed"],
  ["deciders", "decider-changed"],
]);

function entryOf(value: ts.Expression, sourceFile: ts.SourceFile): Entry {
  return {
    code: normaliseCode(value, sourceFile),
    literal: literalText(value),
    display: display(value, sourceFile),
    line: lineOf(value, sourceFile),
  };
}

function isDefineConfig(call: ts.CallExpression): boolean {
  const callee = call.expression;
  return (
    (ts.isIdentifier(callee) && callee.text === "defineConfig") ||
    (ts.isPropertyAccessExpression(callee) &&
      callee.name.text === "defineConfig")
  );
}

function topLevelConsts(sourceFile: ts.SourceFile): Map<string, ts.Expression> {
  const out = new Map<string, ts.Expression>();
  for (const statement of sourceFile.statements) {
    if (!ts.isVariableStatement(statement)) {
      continue;
    }
    for (const declaration of statement.declarationList.declarations) {
      if (
        ts.isIdentifier(declaration.name) &&
        declaration.initializer !== undefined
      ) {
        out.set(declaration.name.text, declaration.initializer);
      }
    }
  }
  return out;
}

/** Follow `defineConfig(x)` and `const x = {...}` to the object literal. */
function resolveObject(
  expression: ts.Expression | undefined,
  consts: ReadonlyMap<string, ts.Expression>,
  depth = 0,
): ts.ObjectLiteralExpression | null {
  if (expression === undefined || depth > 8) {
    return null;
  }
  const node = unwrap(expression);
  if (ts.isObjectLiteralExpression(node)) {
    return node;
  }
  if (ts.isIdentifier(node)) {
    return resolveObject(consts.get(node.text), consts, depth + 1);
  }
  if (ts.isCallExpression(node) && isDefineConfig(node)) {
    return resolveObject(node.arguments[0], consts, depth + 1);
  }
  return null;
}

function isModuleExports(node: ts.Expression): boolean {
  return (
    ts.isPropertyAccessExpression(node) &&
    ts.isIdentifier(node.expression) &&
    node.expression.text === "module" &&
    node.name.text === "exports"
  );
}

/**
 * The default-exported object, else the argument of the first `defineConfig`.
 *
 * This finder is generous on purpose: the diff wants an object to compare
 * whenever there is one, and reports everything outside it as changed code.
 * `config-source.ts` reads settings that decide what is protected, so it has
 * a stricter finder of its own and does not use this one.
 */
function findConfigObject(
  sourceFile: ts.SourceFile,
): ts.ObjectLiteralExpression | null {
  const consts = topLevelConsts(sourceFile);
  for (const statement of sourceFile.statements) {
    if (ts.isExportAssignment(statement)) {
      return resolveObject(statement.expression, consts);
    }
    if (
      ts.isExpressionStatement(statement) &&
      ts.isBinaryExpression(statement.expression) &&
      statement.expression.operatorToken.kind === ts.SyntaxKind.EqualsToken &&
      isModuleExports(statement.expression.left)
    ) {
      return resolveObject(statement.expression.right, consts);
    }
  }
  let found: ts.ObjectLiteralExpression | null = null;
  const visit = (node: ts.Node): void => {
    if (found !== null) {
      return;
    }
    if (ts.isCallExpression(node) && isDefineConfig(node)) {
      found = resolveObject(node.arguments[0], consts);
      return;
    }
    ts.forEachChild(node, visit);
  };
  visit(sourceFile);
  return found;
}

/** Flatten an object literal to `a.b.c` paths. */
function flatten(
  object: ts.ObjectLiteralExpression,
  sourceFile: ts.SourceFile,
  prefix: string,
  out: Map<string, Entry>,
): void {
  object.properties.forEach((property, index) => {
    if (ts.isPropertyAssignment(property)) {
      const name =
        propertyName(property.name) ??
        `[${display(property.name, sourceFile)}]`;
      const path = prefix === "" ? name : `${prefix}.${name}`;
      const value = unwrap(property.initializer);
      if (
        ts.isObjectLiteralExpression(value) &&
        !(prefix === "" && WHOLE_KEYS.has(name))
      ) {
        flatten(value, sourceFile, path, out);
      } else {
        out.set(path, entryOf(property.initializer, sourceFile));
      }
      return;
    }
    // Shorthand, spread, methods and accessors cannot be read as literals:
    // keep their code so any change to them is still seen.
    const label = ts.isShorthandPropertyAssignment(property)
      ? property.name.text
      : `<${String(index)}>`;
    const path = prefix === "" ? label : `${prefix}.${label}`;
    out.set(path, {
      code: normaliseCode(property, sourceFile),
      literal: null,
      display: display(property, sourceFile),
      line: lineOf(property, sourceFile),
    });
  });
}

type ConfigRead =
  | {
      readonly ok: true;
      readonly entries: ReadonlyMap<string, Entry>;
      /** Normalised code of the file with the config object cut out. */
      readonly outside: string;
    }
  | { readonly ok: false; readonly reason: string };

function readJevyConfig(text: string, file: string): ConfigRead {
  const parsed = parseSource(text, file);
  if (!parsed.ok) {
    return { ok: false, reason: `could not be parsed (${parsed.error})` };
  }
  const object = findConfigObject(parsed.sourceFile);
  if (object === null) {
    return {
      ok: false,
      reason:
        "has no object literal passed to defineConfig or default-exported; review it by hand",
    };
  }
  const entries = new Map<string, Entry>();
  flatten(object, parsed.sourceFile, "", entries);
  return {
    ok: true,
    entries,
    outside: normaliseCode(parsed.sourceFile, parsed.sourceFile, object),
  };
}

/**
 * Core's default for `ci.needsReview.pr` (see `readCi` in @jevyjs/core's
 * config/policy.ts). Removing `pr: "fail"` therefore relaxes it to "warn". The
 * default for `main` is "fail", so removing that relaxes nothing.
 */
const NEEDS_REVIEW_DEFAULTS: ReadonlyMap<string, string> = new Map([
  ["ci.needsReview.pr", '"warn"'],
]);

function needsReviewAfter(
  path: string,
  after: Entry | undefined,
): string | null {
  return after === undefined
    ? (NEEDS_REVIEW_DEFAULTS.get(path) ?? null)
    : after.literal;
}

function numberOf(entry: Entry | undefined): number | null {
  if (entry?.literal === null || entry === undefined) {
    return null;
  }
  const value = Number(entry.literal);
  return Number.isFinite(value) ? value : null;
}

function classifyEntry(
  file: string,
  path: string,
  before: Entry | undefined,
  after: Entry | undefined,
): Finding {
  const line = (after ?? before)?.line;
  const shown = {
    file,
    line,
    before: before?.display,
    after: after?.display,
  };
  const top = path.split(".")[0] ?? path;
  const wholeKind = WHOLE_KEY_KINDS.get(top);
  if (wholeKind !== undefined) {
    return finding({ ...shown, kind: wholeKind, message: `${top} changed` });
  }
  const verb =
    before === undefined
      ? "added"
      : after === undefined
        ? "removed"
        : "changed";
  if (top === "protect") {
    // The list of paths an agent must not touch is itself one of them: a
    // shorter list unprotects files without changing any of them.
    return finding({
      ...shown,
      kind: "protected-path-changed",
      message: `protect ${verb}`,
    });
  }
  if (path === "thresholds.pass") {
    const was = numberOf(before);
    const now = numberOf(after);
    if (was !== null && now !== null && now < was) {
      return finding({
        ...shown,
        kind: "threshold-lowered",
        message: `thresholds.pass lowered from ${String(was)} to ${String(now)}`,
        before: String(was),
        after: String(now),
      });
    }
  }
  if (
    (path === "ci.needsReview.pr" || path === "ci.needsReview.main") &&
    before?.literal === '"fail"' &&
    needsReviewAfter(path, after) === '"warn"'
  ) {
    const removed =
      after === undefined ? ' (removed; the default is "warn")' : "";
    return finding({
      ...shown,
      kind: "needs-review-relaxed",
      message: `${path} relaxed from "fail" to "warn"${removed}`,
    });
  }
  return finding({
    ...shown,
    kind: "config-changed",
    message: `${path} ${verb}`,
  });
}

const BLOCKING = "toSatisfy.blocking";

/**
 * `toSatisfy.blocking` as the loader would receive it: `true`, `false`, or
 * "absent", which is core's default, false. Null when the text does not
 * show it. The strict reader decides, not the entries this diff compares:
 * a weakening finding must rest on a value the loader is shown to receive.
 */
function blockingOf(text: string, file: string): boolean | "absent" | null {
  const settings = readConfigSettings(text, file);
  if (
    settings.unreadable.includes("*") ||
    settings.unreadable.includes(BLOCKING)
  ) {
    return null;
  }
  return settings.toSatisfyBlocking ?? "absent";
}

/**
 * `blocking-switched-off` when base shows `toSatisfy.blocking: true` and
 * head shows it `false` or not written, or null. A head value the text does
 * not show may still be true, so it stays `config-changed`.
 */
function blockingFinding(
  file: string,
  texts: { readonly before: string; readonly after: string },
  lines: {
    readonly before: number | undefined;
    readonly after: number | undefined;
  },
): Finding | null {
  const now = blockingOf(texts.after, file);
  if (blockingOf(texts.before, file) !== true || now === true || now === null) {
    return null;
  }
  const removed = now === "absent";
  return finding({
    kind: "blocking-switched-off",
    file,
    line: lines.after ?? lines.before,
    message: `${BLOCKING} switched off${removed ? " (removed; the default is false)" : ""}: toSatisfy now only reports and cannot fail a test`,
    before: "true",
    after: removed ? undefined : "false",
  });
}

/** A config file as core's loader would find it: its path and text. */
export interface LoadedConfigFile {
  readonly path: string;
  readonly text: string;
}

/** The line `toSatisfy.blocking` is written on in `text`, if it is. */
function blockingLine(text: string, path: string): number | undefined {
  const read = readJevyConfig(text, path);
  return read.ok ? read.entries.get(BLOCKING)?.line : undefined;
}

/**
 * `blocking-switched-off` for one directory, from the config core's loader
 * reads there in each version (the first of `jevy.config.ts`, `.mts`,
 * `.js`, `.mjs`), or null.
 *
 * Comparing file by file misses the ways a change can make the loader read
 * a different file: delete the config, add one it reads first, or rename it
 * where git does not pair the two names. Each leaves base's `true` behind
 * with no file showing it switched off. A directory with no config in head
 * gets the default, `false`. A head value the text does not show may still
 * be true, so it is left to the file's own `config-changed`.
 */
export function diffLoadedBlocking(
  base: LoadedConfigFile | null,
  head: LoadedConfigFile | null,
): Finding | null {
  if (base === null || blockingOf(base.text, base.path) !== true) {
    return null;
  }
  const now = head === null ? "absent" : blockingOf(head.text, head.path);
  if (now === true || now === null) {
    return null;
  }
  const outcome =
    now === "absent"
      ? "does not set it; the default is false"
      : "sets it to false";
  const why =
    head === null
      ? `${base.path} removed; the default is false`
      : head.path === base.path
        ? now === "absent"
          ? "removed; the default is false"
          : null
        : `the loader now reads ${head.path} instead of ${base.path}, and it ${outcome}`;
  return finding({
    kind: "blocking-switched-off",
    file: head?.path ?? base.path,
    line: head === null ? undefined : blockingLine(head.text, head.path),
    message: `${BLOCKING} switched off${why === null ? "" : ` (${why})`}: toSatisfy now only reports and cannot fail a test`,
    before: "true",
    after: now === false ? "false" : undefined,
  });
}

/** `0.8` equals `0.80` and `'fail'` equals `"fail"`; anything else compares as code. */
function sameValue(a: Entry, b: Entry): boolean {
  return a.literal !== null && b.literal !== null
    ? a.literal === b.literal
    : a.code === b.code;
}

/** Findings for one `jevy.config.*` file. Never throws (see `analysed`). */
export function diffJevyConfig(change: ConfigFileChange): readonly Finding[] {
  return analysed(change.file, () => compareJevyConfig(change));
}

function compareJevyConfig(change: ConfigFileChange): readonly Finding[] {
  const { file, before, after } = change;
  if (sameText(change)) {
    return [];
  }
  if (before === null) {
    return [
      finding({
        file,
        kind: "config-changed",
        message: "jevy config added; review all of it",
      }),
    ];
  }
  if (after === null) {
    return [
      finding({
        file,
        kind: "config-changed",
        message: "jevy config removed; the defaults now apply",
      }),
    ];
  }
  const was = readJevyConfig(before, file);
  const now = readJevyConfig(after, file);
  if (!now.ok) {
    return [unreadable(file, "head", now.reason)];
  }
  if (!was.ok) {
    return [unreadable(file, "base", was.reason)];
  }
  const paths = [...new Set([...was.entries.keys(), ...now.entries.keys()])];
  const switchedOff =
    change.loaded === false
      ? null
      : blockingFinding(
          file,
          { before, after },
          {
            before: was.entries.get(BLOCKING)?.line,
            after: now.entries.get(BLOCKING)?.line,
          },
        );
  const out: Finding[] = switchedOff === null ? [] : [switchedOff];
  const reported = new Set<string>();
  for (const path of paths.sort()) {
    const b = was.entries.get(path);
    const a = now.entries.get(path);
    if (b !== undefined && a !== undefined && sameValue(b, a)) {
      continue;
    }
    // Reported above, as the weakening it is: once, whether the key or the
    // whole `toSatisfy` value (`undefined`, a constant) changed.
    if (switchedOff !== null && (path === BLOCKING || path === "toSatisfy")) {
      continue;
    }
    const result = classifyEntry(file, path, b, a);
    // One finding per whole-compared key, however many paths it spans.
    const top = path.split(".")[0] ?? path;
    if (WHOLE_KEYS.has(top)) {
      if (reported.has(top)) {
        continue;
      }
      reported.add(top);
    }
    out.push(result);
  }
  // `{ thresholds }` or `pass: PASS` reads a value defined elsewhere in the
  // file; the object's own code is unchanged when that value is lowered.
  if (was.outside !== now.outside) {
    out.push(
      finding({
        file,
        kind: "config-changed",
        message:
          "code outside the config object changed (a constant, import or helper it may read); review it by hand",
      }),
    );
  }
  return sortFindings(out);
}
