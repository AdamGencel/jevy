import { printable } from "../guard/report.js";
import { CoverageError } from "./errors.js";

/**
 * `fingerprints.json`, as `@jevyjs/playwright`'s reporter writes it beside
 * `report.json`. The two packages share no code, so the shape is written
 * twice: there in `fingerprint/schema.ts`, here as a reader. The reader
 * accepts exactly version 1 and nothing more, so a file from a newer
 * reporter stops the command instead of being half-read.
 */

/** One test and the pages it visited. */
export interface TestPages {
  /** The test file relative to the Jevy root, with forward slashes. */
  readonly spec: string;
  /** The Playwright project, "" when unnamed. */
  readonly project: string;
  /** Describe titles, then the test title. */
  readonly test: readonly string[];
  /** The path of each page the test visited. */
  readonly pages: readonly string[];
}

const VERSION = 1;
const TOOL = "jevy-fingerprints";
const FILE_KEYS = ["v", "tool", "tests"];
const TEST_KEYS = ["spec", "project", "test", "pages"];

type Fields = Readonly<Record<string, unknown>>;

/** Parse the file's text. Throws `CoverageError` on anything but v1. */
export function parseFingerprints(text: string): readonly TestPages[] {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    // The text is not echoed: a file at this path may be anything.
    throw new CoverageError("the fingerprints file is not valid JSON");
  }
  const file = exactObject(value, FILE_KEYS, "the fingerprints file");
  if (file["tool"] !== TOOL) {
    fail(`tool must be "${TOOL}": this is not a fingerprints file`);
  }
  if (file["v"] !== VERSION) {
    fail(
      `v must be ${String(VERSION)}: the file was written by another version of @jevyjs/playwright than this jevy reads`,
    );
  }
  const tests = file["tests"];
  if (!Array.isArray(tests)) fail("tests must be an array");
  return (tests as readonly unknown[]).map((one, index) =>
    testPages(one, `tests[${String(index)}]`),
  );
}

function testPages(value: unknown, where: string): TestPages {
  const fields = exactObject(value, TEST_KEYS, where);
  const { spec, project } = fields;
  if (typeof spec !== "string" || spec === "") {
    fail(`${where}.spec must be a non-empty string`);
  }
  if (typeof project !== "string") {
    fail(`${where}.project must be a string`);
  }
  return {
    spec,
    project,
    test: titles(fields["test"], `${where}.test`),
    pages: pages(fields["pages"], `${where}.pages`),
  };
}

function titles(value: unknown, where: string): readonly string[] {
  const list = strings(value, where);
  // A title may be empty: Playwright runs `test("", …)`.
  if (list.length === 0) {
    fail(`${where} must not be empty`);
  }
  return list;
}

function pages(value: unknown, where: string): readonly string[] {
  const list = strings(value, where);
  if (!list.every((page) => page.startsWith("/"))) {
    fail(`${where} must hold paths that start with a slash`);
  }
  return list;
}

function strings(value: unknown, where: string): readonly string[] {
  if (
    !Array.isArray(value) ||
    !value.every((one): one is string => typeof one === "string")
  ) {
    fail(`${where} must be an array of strings`);
  }
  return [...value];
}

function exactObject(
  value: unknown,
  keys: readonly string[],
  where: string,
): Fields {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    fail(`${where} must be an object`);
  }
  for (const key of Object.keys(value)) {
    // The key is the file's own text: it must not reach a terminal raw.
    if (!keys.includes(key)) fail(`unknown key ${printable(key)} in ${where}`);
  }
  for (const key of keys) {
    if (!Object.hasOwn(value, key)) fail(`missing key ${key} in ${where}`);
  }
  return value as Fields;
}

function fail(message: string): never {
  throw new CoverageError(`invalid fingerprints file: ${message}`);
}
