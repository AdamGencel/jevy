import { ConfigError } from "../errors.js";
import {
  canMatchEmpty,
  collapseWhitespace,
  isRecord,
  withoutStateFlags,
} from "../guards.js";
import { normalisePlaceholders } from "../normalise.js";
import { findRedactionConflict, redactionCulprit } from "../redact.js";
import type { RedactionConflict, RedactRule } from "../redact.js";
import {
  DEFAULT_NORMALISE,
  resolveNormalise,
  type NormaliseBuiltin,
  type NormaliseOptions,
  type NormaliseReplacement,
} from "../snapshot.js";
import {
  readBoolean,
  readEnum,
  readPlainString,
  readStringList,
  rejectUnknown,
} from "./read.js";

/** Readers for `redact` and `normalise`, and the checks that the two can settle. */

const NORMALISE_BUILTINS: readonly NormaliseBuiltin[] = [
  "uuid",
  "timestamp",
  "relative-time",
  "long-digits",
];

/**
 * Read `redact`, and reject a rule set that could never settle. Redaction
 * fails closed when a second pass still changes the text, so a pattern that
 * matches an empty span, or matches `[REDACTED]` or a rule's replacement,
 * would make every snapshot fail at run time. Here it fails once, by name.
 */
export function readRedactRules(value: unknown): readonly RedactRule[] {
  if (value === undefined) return [];
  if (!Array.isArray(value)) throw new ConfigError("redact must be an array");
  const rules = value.map((rule, index) =>
    readRedactRule(rule, `redact[${String(index)}]`),
  );
  rules.forEach((rule, index) => {
    const pattern = rule instanceof RegExp ? rule : patternOf(rule);
    if (pattern !== undefined && canMatchEmpty(pattern)) {
      throw new ConfigError(
        `redact[${String(index)}] can match an empty string, so its replacement would be inserted between characters and redaction could never settle`,
      );
    }
  });
  const conflict = findRedactionConflict(rules);
  if (conflict !== undefined) throw new ConfigError(conflictMessage(conflict));
  return rules;
}

/**
 * Reject a redact rule that matches a placeholder normalisation writes, such
 * as `[time]`. The normalised tree is checked for secrets again, so such a
 * rule would fail every snapshot that shows a timestamp, an id or whatever
 * the placeholder stands for.
 */
export function assertPlaceholdersSettle(
  rules: readonly RedactRule[],
  normalise: NormaliseOptions,
): void {
  for (const { placeholder, source } of normalisePlaceholders(normalise)) {
    // Normalisation collapses whitespace after it replaces.
    const token = collapseWhitespace(placeholder);
    const culprit = redactionCulprit(token, rules);
    if (culprit === undefined) continue;
    const who =
      typeof culprit === "number"
        ? `redact[${String(culprit)}]`
        : `The built-in "${culprit}" redaction pattern`;
    const writer =
      typeof source === "number"
        ? `the placeholder set by normalise.replace[${String(source)}]`
        : `the placeholder the built-in "${source}" normalisation writes (turn it off with normalise.disable)`;
    throw new ConfigError(
      `${who} matches ${JSON.stringify(token)}, ${writer}, so every snapshot that contains it would fail with RedactionError`,
    );
  }
}

function patternOf(rule: RedactRule): RegExp | undefined {
  return "pattern" in rule ? rule.pattern : undefined;
}

function conflictMessage(conflict: RedactionConflict): string {
  const culprit =
    typeof conflict.culprit === "number"
      ? `redact[${String(conflict.culprit)}]`
      : `The built-in "${conflict.culprit}" pattern`;
  const token = JSON.stringify(conflict.token);
  const what =
    conflict.source === undefined
      ? `${token}, the text redaction leaves behind`
      : conflict.source === conflict.culprit
        ? `its own replacement ${token}`
        : `${token}, the replacement set by redact[${String(conflict.source)}]`;
  return `${culprit} matches ${what}, so redaction could never settle and every snapshot it touched would fail with RedactionError`;
}

function readRedactRule(value: unknown, path: string): RedactRule {
  if (value instanceof RegExp) return value;
  if (!isRecord(value)) {
    throw new ConfigError(
      `${path} must be a RegExp, { pattern }, or { role, name? }`,
    );
  }
  const patternRule = Object.hasOwn(value, "pattern");
  const roleRule = Object.hasOwn(value, "role");
  if (patternRule === roleRule) {
    throw new ConfigError(
      `${path} must set either pattern or role, not both and not neither`,
    );
  }
  if (patternRule) {
    rejectUnknown(value, ["pattern", "replacement"], path);
    if (!(value["pattern"] instanceof RegExp)) {
      throw new ConfigError(`${path}.pattern must be a RegExp`);
    }
    const replacement =
      value["replacement"] === undefined
        ? undefined
        : readPlainString(value["replacement"], `${path}.replacement`);
    return replacement === undefined
      ? { pattern: value["pattern"] }
      : { pattern: value["pattern"], replacement };
  }
  rejectUnknown(value, ["role", "name", "replacement"], path);
  const role = readPlainString(value["role"], `${path}.role`);
  const name = readRuleName(value["name"], `${path}.name`);
  const replacement =
    value["replacement"] === undefined
      ? undefined
      : readPlainString(value["replacement"], `${path}.replacement`);
  return {
    role,
    ...(name !== undefined ? { name } : {}),
    ...(replacement !== undefined ? { replacement } : {}),
  };
}

function readRuleName(
  value: unknown,
  path: string,
): string | RegExp | undefined {
  if (value === undefined) return undefined;
  if (value instanceof RegExp) return value;
  if (typeof value === "string" && value.length > 0) return value;
  throw new ConfigError(`${path} must be a string or a RegExp`);
}

export function readNormalise(value: unknown): NormaliseOptions {
  if (value === undefined) return resolveNormalise(undefined);
  if (!isRecord(value)) throw new ConfigError("normalise must be an object");
  rejectUnknown(
    value,
    ["disable", "replace", "dropRoles", "unwrapUnnamedGeneric"],
    "normalise",
  );
  const disable =
    value["disable"] === undefined
      ? DEFAULT_NORMALISE.disable
      : readBuiltinList(value["disable"]);
  const replace =
    value["replace"] === undefined ? [] : readReplacements(value["replace"]);
  const dropRoles =
    value["dropRoles"] === undefined
      ? []
      : readStringList(value["dropRoles"], "normalise.dropRoles");
  const unwrapUnnamedGeneric =
    value["unwrapUnnamedGeneric"] === undefined
      ? DEFAULT_NORMALISE.unwrapUnnamedGeneric
      : readBoolean(
          value["unwrapUnnamedGeneric"],
          "normalise.unwrapUnnamedGeneric",
        );
  return resolveNormalise({
    disable,
    replace,
    dropRoles,
    unwrapUnnamedGeneric,
  });
}

function readBuiltinList(value: unknown): readonly NormaliseBuiltin[] {
  if (!Array.isArray(value)) {
    throw new ConfigError("normalise.disable must be an array");
  }
  return value.map((entry) =>
    readEnum(entry, NORMALISE_BUILTINS, "normalise.disable"),
  );
}

function readReplacements(value: unknown): readonly NormaliseReplacement[] {
  if (!Array.isArray(value)) {
    throw new ConfigError("normalise.replace must be an array");
  }
  return value.map((entry, index) => {
    const path = `normalise.replace[${String(index)}]`;
    if (!isRecord(entry)) throw new ConfigError(`${path} must be an object`);
    rejectUnknown(entry, ["pattern", "placeholder"], path);
    if (!(entry["pattern"] instanceof RegExp)) {
      throw new ConfigError(`${path}.pattern must be a RegExp`);
    }
    const pattern = entry["pattern"];
    const placeholder = readPlainString(
      entry["placeholder"],
      `${path}.placeholder`,
    );
    // An empty match inserts the placeholder between characters, and a
    // placeholder the pattern matches would be replaced again when the
    // normalised text is normalised a second time.
    if (canMatchEmpty(pattern)) {
      throw new ConfigError(`${path}.pattern can match an empty string`);
    }
    if (withoutStateFlags(pattern).test(placeholder)) {
      throw new ConfigError(
        `${path}.pattern matches its own placeholder ${JSON.stringify(placeholder)}, so normalising the text again would change it`,
      );
    }
    return { pattern, placeholder };
  });
}
