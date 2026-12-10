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
 * So far a fingerprint holds the pages a test visited. The elements it
 * used, what it asserted, the endpoints it called and the client code it ran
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

/** What one test did in one run. */
export interface TestFingerprint {
  /**
   * The path of every page the test visited: each once, in code-unit order,
   * with no host, query string or fragment (see `pagesOf`).
   */
  readonly pages: readonly string[];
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
 * not JSON, an unknown or missing key, or a page list `pagesOf` could not
 * have produced.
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
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    fail("A fingerprint must be an object");
  }
  const keys = Object.keys(value);
  const unknown = keys.find((key) => key !== "pages");
  if (unknown !== undefined) fail(`unknown key ${unknown}`);
  if (!keys.includes("pages")) fail("missing key pages");
  return { pages: validatePages((value as { pages: unknown }).pages) };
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

function fail(message: string): never {
  throw new FingerprintError(`Invalid fingerprint: ${message}`);
}
