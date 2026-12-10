import { printable } from "../guard/report.js";
import type { AppMap, MappedPage } from "../map/app-router.js";
import type { TestPages } from "./fingerprints.js";

/**
 * The coverage view: the app map joined with the test fingerprints
 * (DESIGN.md §8.2). It reports and judges nothing: a page no test visits is
 * listed, and the command still exits 0.
 */

/** One page of the map and the tests that visit it. */
export interface CoveredPage extends MappedPage {
  /** By `spec`, `test` and `project`, in code-unit order; empty when uncovered. */
  readonly tests: readonly TestPages[];
}

export interface CoverageView {
  readonly pages: readonly CoveredPage[];
  /** Page files the map could not give a route (see `AppMap.unmapped`). */
  readonly unmapped: readonly string[];
  /** Linked directories the map did not walk into (see `AppMap.links`). */
  readonly links: readonly string[];
  /**
   * How many tests the fingerprints hold. The view cannot tell a test that
   * visits nothing from one that did not run, so it says how many it read:
   * after a run of one file, every other file's pages read as uncovered.
   */
  readonly recorded: number;
}

/**
 * Join the map with the fingerprints. Pure: the same map and the same tests
 * in any order give the same view, so two runs print the same bytes.
 */
export function buildCoverage(
  map: AppMap,
  tests: readonly TestPages[],
): CoverageView {
  const visitors = new Map<string, Set<TestPages>>();
  for (const test of tests) {
    for (const page of test.pages) {
      const key = pageKey(page);
      const seen = visitors.get(key) ?? new Set<TestPages>();
      seen.add(test);
      visitors.set(key, seen);
    }
  }
  const pages = map.pages.map((page) => ({
    ...page,
    tests: [...(visitors.get(pageKey(page.route)) ?? [])].sort(compareTests),
  }));
  return {
    pages,
    unmapped: [...map.unmapped],
    links: [...map.links],
    recorded: tests.length,
  };
}

/**
 * One spelling for a route and for a visited path, so they can be compared.
 * A route is a folder name as the disk has it; a visited path is what the
 * browser wrote. They differ in three ways that do not make them different
 * pages: a trailing slash, percent-encoding (`/caf%C3%A9` for `/café`), and
 * the Unicode form of an accented letter (macOS may store `é` as two code
 * points).
 *
 * Each segment is decoded on its own. A segment that does not decode, or
 * decodes to something with a slash in it (`a%2Fb`), is kept as written:
 * an encoded slash is part of a name, not a step into a folder.
 */
function pageKey(path: string): string {
  const trimmed = path.replace(/\/+$/, "");
  return trimmed
    .split("/")
    .map((segment) => decodeSegment(segment).normalize("NFC"))
    .join("/");
}

function decodeSegment(segment: string): string {
  try {
    const decoded = decodeURIComponent(segment);
    return decoded.includes("/") ? segment : decoded;
  } catch {
    return segment;
  }
}

/** Human output: one block per page, one line per test. */
export function formatCoverage(view: CoverageView): string {
  const lines = [`jevy coverage: ${headline(view)}`];
  for (const page of view.pages) {
    lines.push(
      "",
      `${printable(page.route)}  (${printable(page.file)})`,
      ...(page.tests.length === 0
        ? ["  uncovered: no test visits this page"]
        : page.tests.map((test) => `  ${printable(testLabel(test))}`)),
    );
  }
  if (view.unmapped.length > 0) {
    lines.push(
      "",
      `Not mapped yet: ${count(view.unmapped.length)} under a dynamic segment, a route group or a parallel route`,
      ...view.unmapped.map((file) => `  ${printable(file)}`),
    );
  }
  if (view.links.length > 0) {
    const links = view.links.length === 1 ? "link" : "links";
    lines.push(
      "",
      `Not followed: ${String(view.links.length)} symbolic ${links} to a directory, whose pages are not listed`,
      ...view.links.map((link) => `  ${printable(link)}`),
    );
  }
  return `${lines.join("\n")}\n`;
}

function headline(view: CoverageView): string {
  const { pages } = view;
  if (pages.length === 0) return "no page found";
  const covered = pages.filter((page) => page.tests.length > 0).length;
  const verb = pages.length === 1 ? "is" : "are";
  const tests = `${String(view.recorded)} ${view.recorded === 1 ? "test" : "tests"}`;
  return `${String(covered)} of ${count(pages.length)} ${verb} visited by a test (the last run recorded ${tests})`;
}

function count(pages: number): string {
  return `${String(pages)} ${pages === 1 ? "page" : "pages"}`;
}

/** `spec › describe › title [project]`, the project left off when unnamed. */
function testLabel(test: TestPages): string {
  const name = [test.spec, ...test.test].join(" › ");
  return test.project === "" ? name : `${name} [${test.project}]`;
}

function compareTests(a: TestPages, b: TestPages): number {
  return (
    compareText(a.spec, b.spec) ||
    compareTitles(a.test, b.test) ||
    compareText(a.project, b.project)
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
