import { JevyError } from "@jevyjs/core";

/**
 * Test fingerprints, v1: what a worker attaches for one test, and the file
 * the reporter writes for a run.
 *
 * A fingerprint is recorded in a worker and read in the runner process, and
 * the file is read again by `jevy coverage`, which shares no code with this
 * package. This file is the contract, so the parser accepts exactly the
 * documented shape: a typo or a new field on one side fails loudly.
 *
 * So far a fingerprint holds the pages a test visited, the elements it used
 * and the endpoints it called. What it asserted and the client code it ran
 * are planned (DESIGN.md §8.2).
 */

/** The name of the attachment that carries one test's fingerprint. */
export const FINGERPRINT_ATTACHMENT_NAME = "jevy-fingerprint";
export const FINGERPRINT_ATTACHMENT_CONTENT_TYPE = "application/json";
export const FINGERPRINTS_VERSION = 1;
export const FINGERPRINTS_TOOL = "jevy-fingerprints";
/** The file's name. It is written in the directory `report.json` is in. */
export const FINGERPRINTS_FILE = "fingerprints.json";

/** A fingerprint, its attachment or the fingerprints file is malformed. */
export class FingerprintError extends JevyError {}

/**
 * An element a test used, as a person would name it: "the Save button". It
 * holds no value: what a test typed into a field is not part of what the
 * test covers, and may be a secret.
 */
export interface UsedElement {
  /** The element's ARIA role, as Playwright reads it: `button`, `textbox`. */
  readonly role: string;
  /** Its accessible name, redacted, on one line; "" when it has none. */
  readonly name: string;
}

/**
 * An endpoint a test called: a request one of its pages made to the app
 * (see `endpoints.ts`). It holds no query string, header or body: those are
 * what was sent, not which endpoint was called, and are where a token is.
 */
export interface CalledEndpoint {
  /** The request's method in capitals: `GET`, `POST`. */
  readonly method: string;
  /** The path asked for, redacted, with no host, query string or fragment. */
  readonly path: string;
}

/** What one test did in one run. */
export interface TestFingerprint {
  /**
   * The path of every page the test visited: each once, in code-unit order,
   * with no host, query string or fragment (see `pagesOf`).
   */
  readonly pages: readonly string[];
  /**
   * Every element the test acted on (see `elements.ts`): each once, by role
   * and then by name, in code-unit order.
   */
  readonly elements: readonly UsedElement[];
  /**
   * Every endpoint the test's pages called (see `endpoints.ts`): each
   * method and path once, by path and then by method, in code-unit order.
   */
  readonly endpoints: readonly CalledEndpoint[];
}

/** One test in `fingerprints.json`: who it is, then its fingerprint. */
export interface FingerprintedTest extends TestFingerprint {
  /** The test file relative to the Jevy root, with forward slashes. */
  readonly spec: string;
  /** The Playwright project, "" when unnamed. */
  readonly project: string;
  /** Describe titles, then the test title. */
  readonly test: readonly string[];
}

/** `fingerprints.json`. */
export interface JevyFingerprints {
  readonly v: typeof FINGERPRINTS_VERSION;
  readonly tool: typeof FINGERPRINTS_TOOL;
  readonly tests: readonly FingerprintedTest[];
}

/**
 * Parse one attached fingerprint. Throws `FingerprintError` on text that is
 * not JSON, an unknown or missing key, a page list `pagesOf` could not have
 * produced, an element list `sortedElements` could not have, or an endpoint
 * list `sortedEndpoints` could not have.
 */
export function parseFingerprint(text: string): TestFingerprint {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    // The text may hold an address, so it is not echoed.
    throw new FingerprintError("A fingerprint is not valid JSON");
  }
  return validateFingerprint(value);
}

/**
 * Check a fingerprint and write it as compact JSON. The fixture uses this
 * for the attachment body, so a bad fingerprint fails in the test that made
 * it rather than later in the reporter.
 */
export function serialiseFingerprint(fingerprint: TestFingerprint): string {
  return JSON.stringify(validateFingerprint(fingerprint));
}

/** The same checks as `parseFingerprint`, on a value already parsed. */
export function validateFingerprint(value: unknown): TestFingerprint {
  const fields = exactObject(value, FINGERPRINT_KEYS, "A fingerprint");
  return {
    pages: validatePages(fields["pages"]),
    elements: validateElements(fields["elements"]),
    endpoints: validateEndpoints(fields["endpoints"]),
  };
}

const FINGERPRINT_KEYS = ["pages", "elements", "endpoints"];
const ELEMENT_KEYS = ["role", "name"];
const ENDPOINT_KEYS = ["method", "path"];

/**
 * An object with exactly `keys`. The unknown key is named, the value never:
 * an element with a `value` key is refused without repeating what it held.
 */
function exactObject(
  value: unknown,
  keys: readonly string[],
  what: string,
): Readonly<Record<string, unknown>> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    fail(`${what} must be an object`);
  }
  const unknown = Object.keys(value).find((key) => !keys.includes(key));
  if (unknown !== undefined) fail(`unknown key ${unknown}`);
  const missing = keys.find((key) => !Object.hasOwn(value, key));
  if (missing !== undefined) fail(`missing key ${missing}`);
  return value as Readonly<Record<string, unknown>>;
}

/**
 * A path as `URL.pathname` writes it: it starts with a slash and holds no
 * `?` or `#`. No whitespace or control character either, so a page is one
 * word on one line wherever it is printed. Nothing else is asked of it: a
 * browser reports `//about` and `/a//b` as they were visited, and a rule
 * here that a real address breaks would fail the test that visited it.
 */
const PAGE = /^\/[^\s?#\p{Cc}]*$/u;

/**
 * Each page once and in code-unit order. An order the writer chose freely
 * would make two runs of one test differ in bytes.
 */
function validatePages(value: unknown): readonly string[] {
  if (!Array.isArray(value)) fail("pages must be an array");
  const pages: string[] = [];
  for (const page of value as readonly unknown[]) {
    if (typeof page !== "string" || !PAGE.test(page)) {
      fail(
        "a page must be a path that starts with a slash, with no query string, fragment or whitespace",
      );
    }
    const previous = pages.at(-1);
    if (previous !== undefined && previous >= page) {
      fail("pages must be listed once each, in code-unit order");
    }
    pages.push(page);
  }
  return pages;
}

/**
 * A role as Playwright prints one: lower-case letters, digits and hyphens
 * (`button`, `doc-abstract`). Jevy's own `generic` and `unknown` fit too.
 */
export const ELEMENT_ROLE = /^[a-z][a-z0-9-]*$/;

/**
 * A name on one line: words with single spaces between them, and no control
 * character, so it cannot break a line or send a terminal a command. It may
 * be empty. Invisible characters that are not control characters, such as a
 * zero-width joiner or a direction override, are allowed: an emoji can need
 * one. Whoever prints a name escapes them.
 */
export const ELEMENT_NAME = /^(?:[^\s\p{Cc}]+(?: [^\s\p{Cc}]+)*)?$/u;

/**
 * Each element once and in order, as for pages. Messages name the rule and
 * never the name: a name is page text.
 */
function validateElements(value: unknown): readonly UsedElement[] {
  if (!Array.isArray(value)) fail("elements must be an array");
  const elements: UsedElement[] = [];
  for (const one of value as readonly unknown[]) {
    const element = validateElement(one);
    const previous = elements.at(-1);
    if (previous !== undefined && compareElements(previous, element) >= 0) {
      fail(
        "elements must be listed once each, by role and then by name, in code-unit order",
      );
    }
    elements.push(element);
  }
  return elements;
}

function validateElement(value: unknown): UsedElement {
  const { role, name } = exactObject(value, ELEMENT_KEYS, "An element");
  if (typeof role !== "string" || !ELEMENT_ROLE.test(role)) {
    fail(
      "an element's role must be one word of lower-case letters, digits and hyphens",
    );
  }
  if (typeof name !== "string" || !ELEMENT_NAME.test(name)) {
    fail(
      "an element's name must be text on one line, with single spaces and no control character",
    );
  }
  return { role, name };
}

/**
 * Each element once, by role and then by name: the order `fingerprints.json`
 * and a test's attachment list them in. An order the recorder chose freely,
 * the order of use for example, would make a test that fills two fields in
 * another order a different test to compare.
 */
export function sortedElements(
  elements: readonly UsedElement[],
): readonly UsedElement[] {
  const once = new Map<string, UsedElement>();
  for (const { role, name } of elements) {
    once.set(JSON.stringify([role, name]), { role, name });
  }
  return [...once.values()].sort(compareElements);
}

/** By role, then by name, each compared by code unit. */
function compareElements(a: UsedElement, b: UsedElement): number {
  return compareText(a.role, b.role) || compareText(a.name, b.name);
}

/**
 * A method as it is recorded: one word of capital letters. Every method a
 * browser sends by itself is one; `endpoints.ts` says what becomes of one
 * that is not.
 */
export const ENDPOINT_METHOD = /^[A-Z]+$/;

/**
 * Each endpoint once and in order, as for pages. A path keeps the rule a
 * page has ({@link PAGE}), so no query string can be written. Messages name
 * the rule and never the path: a path is what the page asked for.
 */
function validateEndpoints(value: unknown): readonly CalledEndpoint[] {
  if (!Array.isArray(value)) fail("endpoints must be an array");
  const endpoints: CalledEndpoint[] = [];
  for (const one of value as readonly unknown[]) {
    const endpoint = validateEndpoint(one);
    const previous = endpoints.at(-1);
    if (previous !== undefined && compareEndpoints(previous, endpoint) >= 0) {
      fail(
        "endpoints must be listed once each, by path and then by method, in code-unit order",
      );
    }
    endpoints.push(endpoint);
  }
  return endpoints;
}

function validateEndpoint(value: unknown): CalledEndpoint {
  const { method, path } = exactObject(value, ENDPOINT_KEYS, "An endpoint");
  if (typeof method !== "string" || !ENDPOINT_METHOD.test(method)) {
    fail("an endpoint's method must be one word of capital letters");
  }
  if (typeof path !== "string" || !PAGE.test(path)) {
    fail(
      "an endpoint's path must start with a slash, with no query string, fragment or whitespace",
    );
  }
  return { method, path };
}

/**
 * Each endpoint once, by path and then by method: the order
 * `fingerprints.json` and a test's attachment list them in. The order the
 * requests were made in depends on timing: two calls a page starts together
 * are reported in either order.
 */
export function sortedEndpoints(
  endpoints: readonly CalledEndpoint[],
): readonly CalledEndpoint[] {
  const once = new Map<string, CalledEndpoint>();
  for (const { method, path } of endpoints) {
    once.set(JSON.stringify([path, method]), { method, path });
  }
  return [...once.values()].sort(compareEndpoints);
}

/** By path, then by method, each compared by code unit. */
function compareEndpoints(a: CalledEndpoint, b: CalledEndpoint): number {
  return compareText(a.path, b.path) || compareText(a.method, b.method);
}

/** Code-unit order: `localeCompare` depends on the machine's locale. */
function compareText(a: string, b: string): number {
  if (a < b) return -1;
  if (a > b) return 1;
  return 0;
}

function fail(message: string): never {
  throw new FingerprintError(`Invalid fingerprint: ${message}`);
}
