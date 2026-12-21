import { printable } from "../guard/report.js";
import { CoverageError } from "./errors.js";

/**
 * `fingerprints.json`, as `@jevyjs/playwright`'s reporter writes it beside
 * `report.json`. The two packages share no code, so the shape is written
 * twice: there in `fingerprint/schema.ts`, here as a reader. The reader
 * accepts exactly version 1 and nothing more, so a file from a newer
 * reporter stops the command instead of being half-read.
 */

/** An element a test used: its ARIA role and its accessible name. */
export interface UsedElement {
  readonly role: string;
  /** "" for an element with no name. */
  readonly name: string;
}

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

/** An endpoint a test's pages called: the request's method and its path. */
export interface CalledEndpoint {
  /** In capitals: `GET`, `POST`. */
  readonly method: string;
  /** With no host, query string or fragment. */
  readonly path: string;
}

/** One test, the pages it visited and the endpoints its pages called. */
export interface TestCalls extends TestPages {
  /** Each method and path once, by path and then by method. */
  readonly endpoints: readonly CalledEndpoint[];
}

/** One test of the file: its pages, its endpoints, and the elements it used. */
export interface FingerprintedTest extends TestCalls {
  /** The view does not print them yet; they are read so the file is checked whole. */
  readonly elements: readonly UsedElement[];
}

const VERSION = 1;
const TOOL = "jevy-fingerprints";
const FILE_KEYS = ["v", "tool", "tests"];
const TEST_KEYS = ["spec", "project", "test", "pages", "elements", "endpoints"];
const ELEMENT_KEYS = ["role", "name"];
const ENDPOINT_KEYS = ["method", "path"];

type Fields = Readonly<Record<string, unknown>>;

/** Parse the file's text. Throws `CoverageError` on anything but v1. */
export function parseFingerprints(text: string): readonly FingerprintedTest[] {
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

/**
 * The parts of a fingerprint that were added without a new version of the
 * file. A test that lacks one was written by an older reporter, and the
 * message says what to do about it.
 */
const ADDED_KEYS = ["elements", "endpoints"];

function testPages(value: unknown, where: string): FingerprintedTest {
  if (typeof value === "object" && value !== null) {
    const added = ADDED_KEYS.find((key) => !Object.hasOwn(value, key));
    if (added !== undefined) {
      fail(
        `missing key ${added} in ${where}: the file was written by an older @jevyjs/playwright than this jevy reads; run the tests again`,
      );
    }
  }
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
    elements: elements(fields["elements"], `${where}.elements`),
    endpoints: endpoints(fields["endpoints"], `${where}.endpoints`),
  };
}

/**
 * The writer's rules for an endpoint, written again: a method is one word
 * of capital letters, a path starts with a slash and holds no query string,
 * fragment, whitespace or control character, and the endpoints are listed
 * once each, by path and then by method. Both are printed, so neither may
 * hold what could pass for another line of the view.
 */
const METHOD = /^[A-Z]+$/;
const PATH = /^\/[^\s?#\p{Cc}]*$/u;

function endpoints(value: unknown, where: string): readonly CalledEndpoint[] {
  if (!Array.isArray(value)) fail(`${where} must be an array`);
  const list = (value as readonly unknown[]).map((one, index) =>
    endpoint(one, `${where}[${String(index)}]`),
  );
  list.forEach((one, index) => {
    const previous = list[index - 1];
    if (previous !== undefined && !isCalledBefore(previous, one)) {
      fail(
        `${where} must list each endpoint once, by path and then by method, in code-unit order`,
      );
    }
  });
  return list;
}

function isCalledBefore(a: CalledEndpoint, b: CalledEndpoint): boolean {
  return a.path < b.path || (a.path === b.path && a.method < b.method);
}

/** The message names the place and the rule, never the path: it may hold anything. */
function endpoint(value: unknown, where: string): CalledEndpoint {
  const { method, path } = exactObject(value, ENDPOINT_KEYS, where);
  if (typeof method !== "string" || !METHOD.test(method)) {
    fail(`${where}.method must be one word of capital letters`);
  }
  if (typeof path !== "string" || !PATH.test(path)) {
    fail(
      `${where}.path must start with a slash, with no query string, fragment or whitespace`,
    );
  }
  return { method, path };
}

/**
 * The writer's rules, written again: a role is one lower-case word, a name
 * is on one line with single spaces and no control character, and the
 * elements are listed once each, by role and then by name. A file that
 * breaks one was not written by the reporter.
 */
const ROLE = /^[a-z][a-z0-9-]*$/;
const NAME = /^(?:[^\s\p{Cc}]+(?: [^\s\p{Cc}]+)*)?$/u;

function elements(value: unknown, where: string): readonly UsedElement[] {
  if (!Array.isArray(value)) fail(`${where} must be an array`);
  const list = (value as readonly unknown[]).map((one, index) =>
    element(one, `${where}[${String(index)}]`),
  );
  list.forEach((one, index) => {
    const previous = list[index - 1];
    if (previous !== undefined && !isBefore(previous, one)) {
      fail(
        `${where} must list each element once, by role and then by name, in code-unit order`,
      );
    }
  });
  return list;
}

function isBefore(a: UsedElement, b: UsedElement): boolean {
  return a.role < b.role || (a.role === b.role && a.name < b.name);
}

function element(value: unknown, where: string): UsedElement {
  const { role, name } = exactObject(value, ELEMENT_KEYS, where);
  if (typeof role !== "string" || !ROLE.test(role)) {
    fail(
      `${where}.role must be one word of lower-case letters, digits and hyphens`,
    );
  }
  // A name may be empty: not every element has one.
  if (typeof name !== "string" || !NAME.test(name)) {
    fail(
      `${where}.name must be text on one line, with single spaces and no control character`,
    );
  }
  return { role, name };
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
