import { printable } from "../guard/report.js";
import type {
  AppMap,
  MappedEndpoint,
  MappedPage,
  UnmappedFile,
} from "../map/app-router.js";
import { counted, leftOutLines, routeLine } from "../map/format.js";
import { routeKey, routeMatcher } from "../map/match.js";
import type { TestCalls, TestPages } from "./fingerprints.js";

/**
 * The coverage view: the app map joined with the test fingerprints
 * (DESIGN.md §8.2). It reports and judges nothing: a page no test visits
 * and an endpoint no test calls are listed, and the command still exits 0.
 */

/** One page of the map and the tests that visit it. */
export interface CoveredPage extends MappedPage {
  /** By `spec`, `test` and `project`, in code-unit order; empty when uncovered. */
  readonly tests: readonly TestPages[];
}

/** One test that calls an endpoint, and how. */
export interface EndpointCaller {
  readonly test: TestCalls;
  /** The methods it called the endpoint with, each once, in code-unit order. */
  readonly methods: readonly string[];
}

/** One API endpoint of the map and the tests whose pages call it. */
export interface CoveredEndpoint extends MappedEndpoint {
  /** By `spec`, `test` and `project`, in code-unit order; empty when uncovered. */
  readonly callers: readonly EndpointCaller[];
}

export interface CoverageView {
  readonly pages: readonly CoveredPage[];
  /** The API endpoints of the map, each with the tests that call it. */
  readonly endpoints: readonly CoveredEndpoint[];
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
 * and are given no visits: a test that opens `/api/health` in the browser
 * has not visited the page of a catch-all route beside it. So does the
 * route of a file the map does not list, such as a page in a parallel
 * route; where a listed page has the same route, the visit is the page's.
 *
 * A called path goes under the endpoint that serves it by the same choice:
 * `DELETE /api/orders/42` under `/api/orders/[id]`. A fingerprint lists the
 * request for every page the browser loaded among its endpoints; that one
 * is served by a page's route and is put under no endpoint. A visit alone
 * is not a call: only what the fingerprint lists as an endpoint counts.
 */
export function buildCoverage(
  map: AppMap,
  tests: readonly TestCalls[],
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
  const calls = callsByRoute(tests, serving);
  const endpoints = map.endpoints.map((endpoint) => ({
    ...endpoint,
    callers: callersOf(calls.get(routeKey(endpoint.route))),
  }));
  return {
    pages,
    endpoints,
    unmapped: [...map.unmapped],
    links: [...map.links],
    recorded: tests.length,
  };
}

/** For each route's key, the tests that called it and each one's methods. */
type Calls = Map<string, Map<TestCalls, Set<string>>>;

function callsByRoute(
  tests: readonly TestCalls[],
  serving: (path: string) => string | undefined,
): Calls {
  const calls: Calls = new Map();
  for (const test of tests) {
    for (const { method, path } of test.endpoints) {
      const route = serving(path);
      if (route === undefined) continue;
      const key = routeKey(route);
      const byTest = calls.get(key) ?? new Map<TestCalls, Set<string>>();
      const methods = byTest.get(test) ?? new Set<string>();
      methods.add(method);
      byTest.set(test, methods);
      calls.set(key, byTest);
    }
  }
  return calls;
}

function callersOf(
  byTest: ReadonlyMap<TestCalls, ReadonlySet<string>> | undefined,
): readonly EndpointCaller[] {
  return [...(byTest ?? [])]
    .map(([test, methods]) => ({
      test,
      methods: [...methods].sort(compareText),
    }))
    .sort((a, b) => compareTests(a.test, b.test));
}

/**
 * Human output: one block per page, one line per test; then the API
 * endpoints, each with one line per test that calls it.
 */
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
 * The endpoints, each with its callers below it. A caller's line starts
 * with the methods it used: the map reads no file, so it cannot say which
 * methods an endpoint answers, and the line says which a test tried. A
 * method is capital letters (`parseFingerprints`), so it needs no escaping.
 */
function endpointLines(
  endpoints: readonly CoveredEndpoint[],
): readonly string[] {
  if (endpoints.length === 0) return [];
  const called = endpoints.filter((one) => one.callers.length > 0).length;
  const verb = endpoints.length === 1 ? "is" : "are";
  return [
    "",
    `API endpoints: ${String(called)} of ${String(endpoints.length)} ${verb} called by a test`,
    ...endpoints.flatMap((endpoint) => [
      `  ${routeLine(endpoint)}`,
      ...(endpoint.callers.length === 0
        ? ["    uncovered: no test calls this endpoint"]
        : endpoint.callers.map(
            ({ test, methods }) =>
              `    ${methods.join(", ")}  ${printable(testLabel(test))}`,
          )),
    ]),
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
