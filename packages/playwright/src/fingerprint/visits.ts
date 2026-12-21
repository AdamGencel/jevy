import { REDACTED, RedactionError, redactText } from "@jevyjs/core";
import type { BrowserContext, Page } from "@playwright/test";

/**
 * The pages a test visits, recorded as it runs.
 *
 * A visit is a navigation of a page's main frame: a `goto`, a click on a
 * link, a redirect's destination, or a client-side route change. The address
 * is noted when the browser reports it, and reduced to a page when the test
 * ends (`pagesOf`).
 */

/**
 * The addresses the running test has visited; undefined between tests. One
 * slot serves the worker, because a worker runs one test at a time. A
 * context made in `beforeAll` outlives its test, and with one slot its later
 * navigations count for the test that is running when they happen. A page
 * that navigates by itself after its test has ended is so counted for the
 * next test; nothing here can tell that from the next test's own doing.
 */
let visiting: Set<string> | undefined;

/** Contexts already watched, so each navigation is noted once. */
const watched = new WeakSet<BrowserContext>();

/**
 * Contexts first seen while no test was running: those a `beforeAll` hook
 * opens for the tests after it to share. A navigation in the hook itself
 * belongs to no test, so each test is instead taken to visit the page such
 * a context shows when the test begins. A context a test opens and leaves
 * open is not one of these: the next test did not put its page there.
 */
const shared = new Set<BrowserContext>();

/** Called by the automatic fixture before the test body. */
export function beginVisits(): void {
  const urls = new Set<string>();
  for (const context of shared) {
    for (const page of context.pages()) urls.add(page.url());
  }
  visiting = urls;
}

/** Called by the automatic fixture after the test body: what was visited. */
export function endVisits(): readonly string[] {
  const urls = [...(visiting ?? [])];
  visiting = undefined;
  return urls;
}

/**
 * Note every main-frame navigation of every page of `context`, those it
 * has now and those it opens later, a popup or a new tab included. Frames
 * inside a page are left out: an embedded widget is not a page of the app.
 */
export function watchContext(context: BrowserContext): void {
  if (watched.has(context)) return;
  watched.add(context);
  if (visiting === undefined) {
    shared.add(context);
    context.on("close", () => shared.delete(context));
  }
  const watchPage = (page: Page): void => {
    // Where the page is now counts too. A popup starts loading before
    // Playwright announces it, so its first navigation can be reported
    // before the listener below exists; a new blank page adds nothing.
    visiting?.add(page.url());
    page.on("framenavigated", (frame) => {
      if (frame === page.mainFrame()) visiting?.add(frame.url());
    });
  };
  for (const page of context.pages()) watchPage(page);
  context.on("page", watchPage);
}

/**
 * The pages among the addresses a test visited: each one's path, once, in
 * code-unit order.
 *
 * - **A path, not an address.** The host and port differ between a laptop,
 *   CI and a preview deployment, and a fingerprint must not (DESIGN.md
 *   §8.2). The query string and the fragment are dropped: they select what a
 *   page shows, and a query string is where a token usually is.
 * - **The app is the origin of the test's `baseURL`.** A visit to another
 *   site, a sign-in provider for example, is not a page of the app. With no
 *   `baseURL` nothing says which site is the app, so every site's pages are
 *   kept.
 * - **Only `http` and `https`.** `about:blank`, a `data:` URL and the
 *   browser's own error page are not pages of a site.
 * - **Redacted.** A path can hold a reset token or an email address, so it
 *   goes through core's built-in rules before it is written (`redactPath`).
 *   The project's own `redact` rules are not applied: a fingerprint is
 *   recorded for a suite with no `jevy.config.*` too.
 *
 * It never throws for an address a browser can report: a fingerprint is
 * recorded for every test, and recording must not fail the test.
 */
export function pagesOf(
  urls: readonly string[],
  baseURL: string | undefined,
): readonly string[] {
  const app = originOf(baseURL);
  const pages = new Set<string>();
  for (const url of urls) {
    const page = appPath(url, app);
    if (page !== undefined) pages.add(page);
  }
  return [...pages].sort(compareText);
}

/**
 * The redacted path of an address of the app, by the rules of `pagesOf`;
 * undefined for an address of another site, or of no site. `app` is the
 * app's origin as `originOf` gives it. The endpoints a test calls are read
 * with the same rules (`endpointsOf`), so that a page and a request are
 * the app's, or not, together.
 */
export function appPath(
  url: string,
  app: string | undefined,
  redact: (text: string) => string = redactText,
): string | undefined {
  const address = parse(url);
  if (address === undefined || !isSite(address)) return undefined;
  if (app !== undefined && address.origin !== app) return undefined;
  return redactPath(address.pathname, redact);
}

/**
 * A path with secrets and personal data removed, by core's built-in rules.
 *
 * The rules read text, and a browser reports a path percent-encoded: an
 * email address arrives as `jane%40example.com`, which no rule knows. So the
 * path is checked twice. Once as written, where a match is replaced in
 * place. Then segment by segment, decoded: a segment whose decoded text a
 * rule would change is replaced whole, since a partly redacted segment could
 * not be written back in the browser's spelling. A segment that does not
 * decode is kept; the first pass has read it.
 *
 * Redaction fails closed (DESIGN.md §5.4): when it cannot vouch for its own
 * result it throws, and then no part of the path is written. The visit is
 * still recorded, as `/[REDACTED]`.
 *
 * So is a path longer than {@link MAX_PATH}. The rules' cost grows with the
 * square of a part's length: a path of 120,000 characters held the end of
 * its test for half a minute. A path that long holds data, not a route.
 */
export function redactPath(
  pathname: string,
  redact: (text: string) => string = redactText,
): string {
  if (pathname.length > MAX_PATH) return `/${REDACTED}`;
  try {
    return redact(pathname)
      .split("/")
      .map((segment) => {
        const decoded = decodeSegment(segment);
        const clean =
          decoded === segment || redact(decoded) === collapse(decoded);
        return clean ? segment : REDACTED;
      })
      .join("/");
  } catch (error) {
    if (error instanceof RedactionError) return `/${REDACTED}`;
    throw error;
  }
}

/**
 * The longest path that is read, in characters: what a browser's address
 * bar and most servers take for a whole address. Redacting one takes a few
 * milliseconds.
 */
const MAX_PATH = 2_048;

function decodeSegment(segment: string): string {
  try {
    return decodeURIComponent(segment);
  } catch {
    return segment;
  }
}

/**
 * What `redactText` does to text that holds nothing to redact: Unicode form
 * NFKC, whitespace collapsed and trimmed. If core's rule and this one drift
 * apart, a clean segment reads as changed and is redacted, which is the
 * safe way to be wrong.
 */
function collapse(text: string): string {
  return text.normalize("NFKC").replace(/\s+/g, " ").trim();
}

function parse(url: string | undefined): URL | undefined {
  if (url === undefined || !URL.canParse(url)) return undefined;
  return new URL(url);
}

function isSite(url: URL): boolean {
  return url.protocol === "http:" || url.protocol === "https:";
}

/** The base URL's origin, or undefined when there is none to go by. */
export function originOf(baseURL: string | undefined): string | undefined {
  const base = parse(baseURL);
  return base !== undefined && isSite(base) ? base.origin : undefined;
}

/** Code-unit order: `localeCompare` depends on the machine's locale. */
function compareText(a: string, b: string): number {
  if (a < b) return -1;
  if (a > b) return 1;
  return 0;
}
