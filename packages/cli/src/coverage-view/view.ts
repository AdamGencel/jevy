import { printable } from "../guard/report.js";
import type {
  AppMap,
  MappedEndpoint,
  MappedPage,
  UnmappedFile,
} from "../map/app-router.js";
import { counted, leftOutLines, routeLine } from "../map/format.js";
import { routeKey, routeMatcher } from "../map/match.js";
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
  /**
   * The API endpoints of the map. They carry no tests: a fingerprint does
   * not record the endpoints a test calls yet.
   */
  readonly endpoints: readonly MappedEndpoint[];
  /** Files the map could not give a route (see `AppMap.unmapped`). */
  readonly unmapped: readonly UnmappedFile[];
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
 *
 * A visited path goes under the one route that serves it (`routeMatcher`):
 * `/orders/42` under `/orders/[id]`. The endpoints take part in that choice
 * and are given no tests: a test that opens `/api/health` in the browser
 * has not visited the page of a catch-all route beside it. So does the
 * route of a file the map does not list, such as a page in a parallel
 * route; where a listed page has the same route, the visit is the page's.
 */
export function buildCoverage(
  map: AppMap,
  tests: readonly TestPages[],
): CoverageView {
  const serving = routeMatcher([
    ...map.pages.map((page) => page.route),
    ...map.endpoints.map((endpoint) => endpoint.route),
    ...map.unmapped.flatMap(({ route }) =>
      route === undefined ? [] : [route],
    ),
  ]);
  const visitors = new Map<string, Set<TestPages>>();
  for (const test of tests) {
    for (const page of test.pages) {
      const route = serving(page);
      if (route === undefined) continue;
      const key = routeKey(route);
      const seen = visitors.get(key) ?? new Set<TestPages>();
      seen.add(test);
      visitors.set(key, seen);
    }
  }
  // By key, so two folders a browser cannot tell apart share their visits.
  const pages = map.pages.map((page) => ({
    ...page,
    tests: [...(visitors.get(routeKey(page.route)) ?? [])].sort(compareTests),
  }));
  return {
    pages,
    endpoints: [...map.endpoints],
    unmapped: [...map.unmapped],
    links: [...map.links],
    recorded: tests.length,
  };
}

/** Human output: one block per page, one line per test. */
export function formatCoverage(view: CoverageView): string {
  const lines = [`jevy coverage: ${headline(view)}`];
  for (const page of view.pages) {
    lines.push(
      "",
      routeLine(page),
      ...(page.tests.length === 0
        ? ["  uncovered: no test visits this page"]
        : page.tests.map((test) => `  ${printable(testLabel(test))}`)),
    );
  }
  lines.push(...endpointLines(view.endpoints), ...leftOutLines(view));
  return `${lines.join("\n")}\n`;
}

/**
 * The endpoints are listed so the view shows the whole map. They are not
 * called covered or uncovered: nothing records which tests call them yet.
 */
function endpointLines(
  endpoints: readonly MappedEndpoint[],
): readonly string[] {
  if (endpoints.length === 0) return [];
  const callers =
    endpoints.length === 1
      ? "the tests that call it are"
      : "the tests that call them are";
  return [
    "",
    `API endpoints: ${String(endpoints.length)}, and ${callers} not recorded yet`,
    ...endpoints.map((endpoint) => `  ${routeLine(endpoint)}`),
  ];
}

function headline(view: CoverageView): string {
  const { pages } = view;
  if (pages.length === 0) return "no page found";
  const covered = pages.filter((page) => page.tests.length > 0).length;
  const verb = pages.length === 1 ? "is" : "are";
  const tests = counted(view.recorded, "test");
  return `${String(covered)} of ${counted(pages.length, "page")} ${verb} visited by a test (the last run recorded ${tests})`;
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
