import { redactText } from "@jevyjs/core";
import type { BrowserContext } from "@playwright/test";
import { ENDPOINT_METHOD, sortedEndpoints } from "./schema.js";
import type { CalledEndpoint } from "./schema.js";
import { appPath, originOf } from "./visits.js";

/**
 * The endpoints a test calls, recorded as it runs.
 *
 * A call is a request one of the test's pages makes: the browser reports
 * each to its context, and Jevy listens. Nothing of Playwright is replaced
 * and nothing is added to the page, so a test runs as it does without Jevy
 * and its reports show no extra step. The method and the address are noted
 * when the request starts, and reduced to an endpoint when the test ends
 * (`endpointsOf`).
 *
 * What is not a call:
 *
 * - **The files a page is made of**: scripts, style sheets, images, fonts
 *   and media ({@link isCall}). Their names change with every build of the
 *   app, and a fingerprint that listed them would change with them.
 * - **A request the test sends itself**, with Playwright's `request`
 *   fixture or `page.request`. It is not made by a page, and the browser
 *   does not report it.
 *
 * A request the test answers itself (`page.route` with `fulfill`) is a
 * call like any other: the page made it. Nothing the browser reports when
 * the request starts says the app will not see it.
 */

/** A request as the browser reported it. */
export interface SeenRequest {
  /** The method as it was sent. */
  readonly method: string;
  /** The whole address, query string included. It is never written. */
  readonly url: string;
}

/**
 * The kinds of request that are calls, by Playwright's `resourceType()`:
 * what a page's code asks for (`fetch`, `XMLHttpRequest`, `EventSource`,
 * and `sendBeacon`, which Chromium reports as `ping`; `beacon` is listed
 * for an engine that names it so, and was not seen in a run), and a
 * document. A document is one because an endpoint can answer a navigation:
 * a form posted without a script, a download, a sign-out link. So every
 * page the browser loads from the app is listed too, as a `GET` of its
 * path.
 */
const CALLS: ReadonlySet<string> = new Set([
  "document",
  "fetch",
  "xhr",
  "eventsource",
  "ping",
  "beacon",
]);

/** Whether a request of this resource type is a call. */
export function isCall(resourceType: string): boolean {
  return CALLS.has(resourceType);
}

/**
 * The requests of the running test, each method and address once;
 * undefined between tests. One slot serves the worker, because a worker
 * runs one test at a time. A request in `beforeAll` or `afterAll` finds no
 * test and is not recorded. A page that outlives its test (one opened in
 * `beforeAll`, or left open) has its later requests counted for the test
 * that is running when they start.
 */
let requests: Map<string, SeenRequest> | undefined;

/** Contexts already listened to, so each request is noted once. */
const listening = new WeakSet<BrowserContext>();

/** Called by the automatic fixture before the test body. */
export function beginEndpoints(): void {
  requests = new Map();
}

/** Called by the automatic fixture after the test body: what was asked for. */
export function endEndpoints(): readonly SeenRequest[] {
  const seen = [...(requests ?? new Map<string, SeenRequest>()).values()];
  requests = undefined;
  return seen;
}

/**
 * Note every call of every page of `context`: those it has now and those
 * it opens later, popups and the frames inside a page included. The
 * listener only reads what Playwright already holds about the request, so
 * it cannot fail the test or slow the request.
 */
export function recordEndpointsIn(context: BrowserContext): void {
  if (listening.has(context)) return;
  listening.add(context);
  context.on("request", (request) => {
    if (requests === undefined || !isCall(request.resourceType())) return;
    const seen = { method: request.method(), url: request.url() };
    requests.set(JSON.stringify([seen.method, seen.url]), seen);
  });
}

/**
 * The endpoints among the requests a test's pages made: each one's method
 * and path, once, by path and then by method.
 *
 * - **A path, by the rules a page has** (`pagesOf`): no host, so a laptop,
 *   CI and a preview deployment give the same fingerprint; only the app's
 *   own origin, which is the origin of the test's `baseURL`, and every
 *   site's with no `baseURL`; only `http` and `https`; redacted by core's
 *   built-in rules.
 * - **No query string and no fragment.** They say what was asked of the
 *   endpoint, not which endpoint, and a query string is where a token
 *   usually is. Nothing of one is kept, not even its names.
 * - **The method in capitals.** `fetch` sends a method it does not know as
 *   the page wrote it, so `patch` and `PATCH` are one. A method that is not
 *   one word of letters, which a page can make up, is written `OTHER`: it
 *   is the page's text, and no rule says what it may hold.
 *
 * It never throws for a request a browser can report: a fingerprint is
 * recorded for every test, and recording must not fail the test.
 */
export function endpointsOf(
  seen: readonly SeenRequest[],
  baseURL: string | undefined,
  redact: (text: string) => string = redactText,
): readonly CalledEndpoint[] {
  const app = originOf(baseURL);
  const endpoints: CalledEndpoint[] = [];
  for (const { method, url } of seen) {
    const path = appPath(url, app, redact);
    if (path !== undefined) endpoints.push({ method: methodOf(method), path });
  }
  return sortedEndpoints(endpoints);
}

function methodOf(method: string): string {
  const capitals = method.toUpperCase();
  return ENDPOINT_METHOD.test(capitals) ? capitals : "OTHER";
}
