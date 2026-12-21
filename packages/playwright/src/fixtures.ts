import { test as base } from "@playwright/test";
import type { Browser, BrowserContext, TestInfo } from "@playwright/test";
import {
  beginElements,
  endElements,
  recordElementsIn,
  stopRecordingElements,
} from "./fingerprint/elements.js";
import {
  beginEndpoints,
  endEndpoints,
  endpointsOf,
  recordEndpointsIn,
} from "./fingerprint/endpoints.js";
import type { SeenRequest } from "./fingerprint/endpoints.js";
import {
  FINGERPRINT_ATTACHMENT_CONTENT_TYPE,
  FINGERPRINT_ATTACHMENT_NAME,
  serialiseFingerprint,
} from "./fingerprint/schema.js";
import type { UsedElement } from "./fingerprint/schema.js";
import {
  beginVisits,
  endVisits,
  pagesOf,
  watchContext,
} from "./fingerprint/visits.js";
import { beginTest, beginWorker, endTest } from "./runtime.js";
import type { DeciderOption } from "./runtime.js";
import { rememberPasswordFields } from "./snapshot.js";

/** The option a spec file sets with `test.use({ decider })`. */
export interface JevyTestOptions {
  /**
   * The decider for this file or describe: `"llm"`, `"kev"` or `"jev"`,
   * passed to core's `selectDecider` as an override, or a `Decider` used as
   * it is. Unset, the project's `decider` from `jevy.config.*` applies.
   */
  readonly decider: DeciderOption | undefined;
}

interface JevyInternalFixtures {
  readonly _jevyTest: undefined;
}

interface JevyWorkerFixtures {
  readonly _jevyWorker: undefined;
}

/** Contexts that already have the init script, so it is added once. */
const remembering = new WeakSet<BrowserContext>();

/**
 * What Jevy does to every context a test can reach: watch its pages, its
 * requests and the actions on its locators for the test fingerprint, and
 * add the init script. The watching comes first and awaits nothing, so no
 * navigation, no request and no action can happen before it.
 */
async function rememberOn(context: BrowserContext): Promise<void> {
  watchContext(context);
  recordEndpointsIn(context);
  recordElementsIn(context);
  if (remembering.has(context)) return;
  remembering.add(context);
  await context.addInitScript(rememberPasswordFields);
}

/**
 * Attach the test's fingerprint: the pages it visited, the elements it
 * used and the endpoints its pages called. Every test declared with Jevy's
 * `test` gets one, a test that visited, used and called nothing included,
 * so the reporter can tell "visited no page" from "nothing was recorded".
 */
async function attachFingerprint(
  testInfo: TestInfo,
  visited: readonly string[],
  baseURL: string | undefined,
  elements: readonly UsedElement[],
  requests: readonly SeenRequest[],
): Promise<void> {
  const pages = pagesOf(visited, baseURL);
  const endpoints = endpointsOf(requests, baseURL);
  await testInfo.attach(FINGERPRINT_ATTACHMENT_NAME, {
    body: serialiseFingerprint({ pages, elements, endpoints }),
    contentType: FINGERPRINT_ATTACHMENT_CONTENT_TYPE,
  });
}

/**
 * Give every context the worker's browser creates the init script before
 * the caller can open a page in it: `browser.newContext()`, and
 * `browser.newPage()`, which calls it (Playwright 1.63). The methods are
 * replaced on this browser object only, and put back when the worker ends.
 *
 * Playwright's `context` event would also see every context, but its
 * listener runs after `newContext` has returned, so a page opened at once
 * could load before the script is added.
 */
function rememberOnNewContexts(browser: Browser): () => void {
  const newContext = browser.newContext.bind(browser);
  const newPage = browser.newPage.bind(browser);
  browser.newContext = async (options) => {
    const context = await newContext(options);
    await rememberOn(context);
    return context;
  };
  // Where newPage does not go through newContext, the script is added to its
  // context afterwards, and applies from the page's next navigation.
  browser.newPage = async (options) => {
    const page = await newPage(options);
    await rememberOn(page.context());
    return page;
  };
  return () => {
    Reflect.deleteProperty(browser, "newContext");
    Reflect.deleteProperty(browser, "newPage");
  };
}

/**
 * Playwright's `test`, extended for `toSatisfy`.
 *
 * - `decider`: an option fixture, so `test.use({ decider })` works per file.
 * - `context` and `browser`: Playwright's, with the pages of the test's
 *   context, and of every context the browser creates for the test or a
 *   hook, watched for the test fingerprint, and with `rememberPasswordFields`
 *   installed on them, so a password field a "show password"
 *   button switches to text is still blanked in the snapshot. The script
 *   adds one non-enumerable own property, `jevy.passwordFields`, to the
 *   page's `location`, and its own mutation observer and event listeners;
 *   it changes no element. A browser launched by hand
 *   (`chromium.launch()`), or a context from `launchPersistentContext`, is
 *   not covered.
 * - `_jevyWorker`: automatic, per worker. It runs before any hook, so a
 *   `toSatisfy` in `beforeAll` or `afterAll` is told it is in a hook.
 * - `_jevyTest`: automatic. It opens the test's decision state before the
 *   body and, in its teardown, writes the held records that `keysToKeep`
 *   keeps: all of them when the test passed, the answers up to a blocking
 *   "no" when that alone failed it, and none otherwise, so an answer that a
 *   later check contradicted never becomes a replayable record.
 *   `testInfo.status` and `testInfo.errors` are final there, after a soft
 *   failure too (checked on Playwright 1.63). It also records the pages the
 *   test visits, the elements it uses and the endpoints its pages call,
 *   hooks included, and attaches them as the test's fingerprint when the
 *   test ends, whatever its outcome. It is set up before the test's context
 *   and torn down after it, so every navigation and every request has been
 *   reported by then.
 *
 * To record the elements, the action methods of Playwright's `Locator`
 * class are replaced in the worker (see `fingerprint/elements.ts`), and put
 * back when the worker ends.
 */
export const test = base.extend<
  JevyTestOptions & JevyInternalFixtures,
  JevyWorkerFixtures
>({
  decider: [undefined, { option: true }],
  context: async ({ context }, use) => {
    await rememberOn(context);
    await use(context);
  },
  browser: [
    async ({ browser }, use) => {
      const restore = rememberOnNewContexts(browser);
      try {
        await use(browser);
      } finally {
        restore();
      }
    },
    { scope: "worker" },
  ],
  _jevyWorker: [
    async ({ browserName }, use) => {
      beginWorker(browserName);
      try {
        await use(undefined);
      } finally {
        stopRecordingElements();
      }
    },
    { scope: "worker", auto: true },
  ],
  _jevyTest: [
    async ({ decider, baseURL }, use, testInfo) => {
      const run = beginTest(testInfo, decider);
      beginVisits();
      beginEndpoints();
      beginElements();
      try {
        await use(undefined);
      } finally {
        endTest(testInfo);
      }
      const visited = endVisits();
      const used = endElements();
      const requests = endEndpoints();
      await run.finish({
        status: testInfo.status,
        expectedStatus: testInfo.expectedStatus,
        errors: testInfo.errors,
      });
      await attachFingerprint(testInfo, visited, baseURL, used, requests);
    },
    { auto: true },
  ],
});
