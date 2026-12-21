import { assertSpecPath } from "@jevyjs/core";
import {
  FINGERPRINTS_TOOL,
  FINGERPRINTS_VERSION,
  FingerprintError,
  sortedElements,
  sortedEndpoints,
  validateFingerprint,
} from "./schema.js";
import type {
  FingerprintedTest,
  JevyFingerprints,
  TestFingerprint,
} from "./schema.js";

/** Who a test is, as the reporter derives it from Playwright's `TestCase`. */
export interface FingerprintIdentity {
  /** The test file relative to the Jevy root, with forward slashes. */
  readonly spec: string;
  readonly project: string;
  /** Describe titles, then the test title. */
  readonly test: readonly string[];
}

/**
 * One run of one test, as the reporter saw it. `testId` is Playwright's
 * `TestCase.id`, which differs per project. `fingerprint` is undefined when
 * the attempt attached none: the test was skipped, was declared with
 * Playwright's own `test`, or its worker died before the test ended.
 */
export interface FingerprintAttempt {
  readonly testId: string;
  readonly retry: number;
  readonly test: FingerprintIdentity;
  readonly fingerprint: TestFingerprint | undefined;
}

/**
 * Build `fingerprints.json` from every attempt of a run. Pure: the same
 * attempts in any order give the same file, so two runs of unchanged tests
 * write the same bytes.
 *
 * Only each test's last attempt is kept, as in `report.json`: a retry
 * replaces the attempt before it. A test whose last attempt recorded
 * nothing is left out, since nothing is known about what it did. A test
 * that ran several times under one name (`--repeat-each`) is listed once,
 * with every page any of its runs visited, every element any of them used
 * and every endpoint any of them called.
 */
export function buildFingerprints(
  attempts: readonly FingerprintAttempt[],
): JevyFingerprints {
  const byName = new Map<string, FingerprintedTest>();
  for (const one of lastAttempts(attempts).flatMap(fingerprinted)) {
    const name = JSON.stringify([one.spec, one.project, one.test]);
    const other = byName.get(name);
    byName.set(name, other === undefined ? one : merged(other, one));
  }
  const tests = [...byName.values()].sort(compareTests);
  return { v: FINGERPRINTS_VERSION, tool: FINGERPRINTS_TOOL, tests };
}

/**
 * One entry for two runs of one test: the pages, the elements and the
 * endpoints of both, each once and in order.
 */
function merged(a: FingerprintedTest, b: FingerprintedTest): FingerprintedTest {
  const pages = [...new Set([...a.pages, ...b.pages])].sort(compareText);
  const elements = sortedElements([...a.elements, ...b.elements]);
  const endpoints = sortedEndpoints([...a.endpoints, ...b.endpoints]);
  return { ...a, pages, elements, endpoints };
}

/** Two-space JSON with a final newline: diffable, and stable byte for byte. */
export function serialiseFingerprints(fingerprints: JevyFingerprints): string {
  return `${JSON.stringify(fingerprints, null, 2)}\n`;
}

function lastAttempts(
  attempts: readonly FingerprintAttempt[],
): readonly FingerprintAttempt[] {
  const last = new Map<string, FingerprintAttempt>();
  const seen = new Set<string>();
  for (const one of attempts) {
    const attempt = `${String(one.retry)} ${one.testId}`;
    if (seen.has(attempt)) {
      throw new FingerprintError(
        `Two attempts of one test have the same retry ${String(one.retry)}`,
      );
    }
    seen.add(attempt);
    const other = last.get(one.testId);
    if (other === undefined || one.retry > other.retry) {
      last.set(one.testId, one);
    }
  }
  return [...last.values()];
}

/**
 * The rebuilt object has its keys in the documented order. What it refuses
 * names the test's file: one bad test costs the run its fingerprints, so
 * the message has to say where to look.
 */
function fingerprinted(
  attempt: FingerprintAttempt,
): readonly FingerprintedTest[] {
  if (attempt.fingerprint === undefined) return [];
  const { spec, project, test } = attempt.test;
  const checked = checkedSpec(spec);
  if (typeof project !== "string") {
    throw new FingerprintError(`${checked}: a test's project must be a string`);
  }
  try {
    const fingerprint = validateFingerprint(attempt.fingerprint);
    const titles = checkedTitles(test);
    return [{ spec: checked, project, test: titles, ...fingerprint }];
  } catch (error) {
    if (!(error instanceof FingerprintError)) throw error;
    throw new FingerprintError(`${checked}: ${error.message}`);
  }
}

/**
 * The rule `report.json` and the decision cache have for a spec (core's
 * `assertSpecPath`): relative, forward slashes, no `..`. A test file outside
 * the Jevy root has no such path, and a path that climbs out would name a
 * different file on every machine.
 */
function checkedSpec(spec: string): string {
  try {
    assertSpecPath(spec);
  } catch {
    throw new FingerprintError(
      `A test file is outside the Jevy root (${spec}). The root is the directory of the Playwright config; set the reporter's root option to a directory that holds the tests`,
    );
  }
  return spec;
}

/**
 * Describe titles, then the test's. An empty title is kept: Playwright runs
 * `test("", …)`, and refusing it would cost every other test of the run its
 * fingerprint.
 */
function checkedTitles(titles: readonly string[]): readonly string[] {
  if (
    !Array.isArray(titles) ||
    titles.length === 0 ||
    !titles.every((title) => typeof title === "string")
  ) {
    throw new FingerprintError(
      "a test's titles must be a non-empty list of strings",
    );
  }
  return [...(titles as readonly string[])];
}

/** By `spec`, `project` and `test`, each compared by code unit. */
function compareTests(a: FingerprintedTest, b: FingerprintedTest): number {
  return (
    compareText(a.spec, b.spec) ||
    compareText(a.project, b.project) ||
    compareTitles(a.test, b.test)
  );
}

function compareTitles(a: readonly string[], b: readonly string[]): number {
  const shared = Math.min(a.length, b.length);
  for (let i = 0; i < shared; i += 1) {
    const order = compareText(a[i] ?? "", b[i] ?? "");
    if (order !== 0) return order;
  }
  return a.length - b.length;
}

/** Code-unit order: `localeCompare` depends on the machine's locale. */
function compareText(a: string, b: string): number {
  if (a < b) return -1;
  if (a > b) return 1;
  return 0;
}
