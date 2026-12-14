import { REDACTED, RedactionError, redactText } from "@jevyjs/core";
import type { AccessibilityNode } from "@jevyjs/core";
import type { BrowserContext, Locator, Page } from "@playwright/test";
import { snapshotWithin } from "../snapshot.js";
import { ELEMENT_NAME, ELEMENT_ROLE, sortedElements } from "./schema.js";
import type { UsedElement } from "./schema.js";

/**
 * The elements a test uses, recorded as it runs.
 *
 * A test uses an element when it acts on it through a locator: a click, a
 * fill, a check, a choice in a list, a key press ({@link ACTIONS}). An
 * element the test only reads or asserts on is not used. Before the action,
 * Jevy reads the element's role and accessible name, as Playwright itself
 * gives them, with the rule that blanks secret fields in snapshots
 * (`snapshotWithin`). It reads them before, not after, because a click can
 * leave the page or remove the element.
 *
 * To see the action, the methods of Playwright's `Locator` class are
 * replaced in this worker, once, and put back when the worker ends. The
 * rule the replacement keeps is that the action ends as it would without
 * Jevy: at the same moment and with the same result. So Jevy waits for the
 * element with Playwright's own `waitFor`, under the action's own timeout,
 * and never with a clock of its own ({@link recordThenAct}).
 *
 * What a test author can see of it, in Playwright 1.63: each recorded
 * action is preceded by three steps in Playwright's reports, the wait and
 * two `Evaluate` (the reads of the secret fields; the aria snapshot between
 * them shows no step); the step of the action is located in this file,
 * since this file is what called Playwright; and when the element never
 * appears, the error is the one of Jevy's wait, `locator.waitFor: …`.
 *
 * What it costs: three more round trips per action and two walks of the
 * document for secret fields. A few milliseconds on an ordinary page; on
 * one of 20,000 elements a click took 139 ms instead of 46 ms.
 */

/**
 * The `Locator` methods that act on an element, each with the position of
 * its options argument, which may hold the action's `timeout`. `hover`,
 * `focus`, `dragTo`, `setInputFiles` and `dispatchEvent` are left out: the
 * first slice records the five kinds of action a form is used with.
 */
const ACTIONS: Readonly<Record<string, number>> = {
  click: 0,
  dblclick: 0,
  tap: 0,
  check: 0,
  uncheck: 0,
  setChecked: 1,
  fill: 1,
  clear: 0,
  type: 1,
  pressSequentially: 1,
  press: 1,
  selectOption: 1,
};

/** One of {@link ACTIONS}, as it is found on the prototype. */
type Action = (this: Locator, ...args: readonly unknown[]) => Promise<unknown>;

/**
 * How long one read of an attached element may wait, in milliseconds. The
 * element is there when the read starts, so this only matters when it goes
 * away meanwhile: the read then gives up, nothing is recorded, and the
 * action is not kept waiting by more than this.
 */
const READ_TIMEOUT_MS = 1_000;

/**
 * The control an element is part of, else the element itself, as an XPath
 * from the element. `getByText("Save")` names the `<span>` inside a button,
 * and a locator can name the icon inside one; what the test acts on is the
 * button. The list only chooses which element to read. Its role and name
 * are still Playwright's. A `role` of `presentation` or `none` says the
 * element is nothing by itself, so it does not make a control.
 */
const CONTROL =
  "self::button or self::a[@href] or self::input or self::select or " +
  "self::textarea or self::summary or self::option or " +
  "(@role and not(@role='presentation') and not(@role='none'))";
const CONTROL_OR_SELF = `xpath=ancestor-or-self::*[${CONTROL}][1] | self::*[not(ancestor-or-self::*[${CONTROL}])]`;

/**
 * The running test's elements; undefined between tests. One slot serves the
 * worker, because a worker runs one test at a time. An action in
 * `beforeAll` or `afterAll` finds no test and is not recorded.
 */
let recording: UsedElement[] | undefined;

/**
 * True while a recorded action is being called. Some actions are built from
 * others (`setChecked` calls `check`, `clear` calls `fill`), and the inner
 * one must not be read a second time. If a later Playwright calls the inner
 * action after an `await`, it is read twice and recorded once.
 */
let calling = false;

/**
 * The contexts whose locators are recorded: those Jevy's `test` can reach.
 * The methods are replaced on the class, so without this a browser the test
 * launches itself would be recorded or not by what ran before it in the
 * worker.
 */
const watching = new WeakSet<BrowserContext>();

/** How to put back each method that was replaced. */
const restores: (() => void)[] = [];
const replaced = new WeakSet();

/** Called by the automatic fixture before the test body. */
export function beginElements(): void {
  recording = [];
}

/** Called by the automatic fixture after the test body: what was used. */
export function endElements(): readonly UsedElement[] {
  const elements = sortedElements(recording ?? []);
  recording = undefined;
  return elements;
}

/**
 * Record the actions on every locator of this context. The `Locator` class
 * is not exported by Playwright, so it is found through the first page of a
 * context a test can reach: no locator exists before a page does.
 */
export function recordElementsIn(context: BrowserContext): void {
  if (watching.has(context)) return;
  watching.add(context);
  const [page] = context.pages();
  if (page === undefined) context.once("page", replaceActions);
  else replaceActions(page);
}

/** Put Playwright's own methods back. Called when the worker ends. */
export function stopRecordingElements(): void {
  for (const restore of restores.splice(0)) restore();
}

function replaceActions(page: Page): void {
  const prototype: unknown = Object.getPrototypeOf(page.locator(":root"));
  if (typeof prototype !== "object" || prototype === null) return;
  if (replaced.has(prototype)) return;
  replaced.add(prototype);
  restores.push(() => replaced.delete(prototype));
  for (const [name, optionsAt] of Object.entries(ACTIONS)) {
    replaceAction(prototype, name, optionsAt);
  }
}

/**
 * A Playwright that lacks one of the methods keeps the others recorded.
 *
 * The replacement is not an `async` function: when nothing is recorded it
 * calls Playwright's method at once and returns its promise, so the call is
 * as it was but for one frame in its stack.
 */
function replaceAction(
  prototype: object,
  name: string,
  optionsAt: number,
): void {
  const original: unknown = Reflect.get(prototype, name);
  if (typeof original !== "function") return;
  const action = original as Action;
  const recorded: Action = function (...args) {
    const elements = recording;
    const options = args[optionsAt];
    if (elements === undefined || calling || !isRecorded(this, options)) {
      return callOnce(action, this, args);
    }
    return recordThenAct(elements, action, this, args, options);
  };
  Reflect.set(prototype, name, recorded);
  restores.push(() => Reflect.set(prototype, name, original));
}

/**
 * Not recorded: a locator of a context Jevy does not watch, and a trial
 * run. Playwright's `trial: true` waits for the element and checks it can
 * be acted on, and does not act: the test looked at the element.
 */
function isRecorded(locator: Locator, options: unknown): boolean {
  if (optionOf(options, "trial") === true) return false;
  try {
    return watching.has(locator.page().context());
  } catch {
    return false;
  }
}

/**
 * Wait for the element, read it, then act.
 *
 * - **The wait is Playwright's, under the action's timeout.** `waitFor`
 *   with the `timeout` of the call, or with none, which leaves the default
 *   the action has too (`actionTimeout`, `page.setDefaultTimeout`). Every
 *   action needs its element attached, so when this wait fails the action
 *   would have failed at the same moment, and its error is thrown as it is:
 *   Playwright's own, with the action's locator and timeout, named
 *   `locator.waitFor`. Calling the action after a failed wait would give
 *   the element twice the time, and a test that expects the action to be
 *   refused would see it done.
 * - **It is called at once,** before the first `await`, so the error of an
 *   element that never appears has the test's line in its stack even when
 *   the test does not await the action there.
 * - **The action's own timeout starts after the read.** An element that is
 *   attached but not yet ready for the action (a disabled button) can so be
 *   acted on later than without Jevy, by the time the wait took.
 * - **Waiting first is what keeps a slow page's fingerprint the same as a
 *   fast one's.** The name is read when the element is attached. A page
 *   that renames an element between then and the action (a "Loading" button
 *   that becomes "Save" when it is enabled) is read either way.
 */
async function recordThenAct(
  elements: UsedElement[],
  action: Action,
  locator: Locator,
  args: readonly unknown[],
  options: unknown,
): Promise<unknown> {
  const timeout = optionOf(options, "timeout");
  await locator.waitFor({
    state: "attached",
    ...(typeof timeout === "number" ? { timeout } : {}),
  });
  await note(elements, locator);
  return await callOnce(action, locator, args);
}

/**
 * Start the action with {@link calling} set while it starts.
 *
 * The action is bound, not called with `apply` or `call`: Playwright's test
 * runner names an action in its errors and steps from the stack, and there
 * a method called through `apply` is named `locator.apply`, not
 * `locator.click` (Playwright 1.63).
 */
function callOnce(
  action: Action,
  locator: Locator,
  args: readonly unknown[],
): Promise<unknown> {
  const outer = calling;
  calling = true;
  try {
    return action.bind(locator)(...args);
  } finally {
    calling = outer;
  }
}

/**
 * Read the element and add it to the test's list. It never throws: a
 * fingerprint is recorded for every test, and recording must not fail the
 * test. When the element cannot be read (it went away, the page closed),
 * nothing is added. When redaction cannot vouch for what was read
 * (DESIGN.md §5.4), the use is still recorded, with nothing of the element
 * in it.
 */
async function note(elements: UsedElement[], locator: Locator): Promise<void> {
  try {
    const control = locator.locator(CONTROL_OR_SELF);
    elements.push(elementOf(await snapshotWithin(control, READ_TIMEOUT_MS)));
  } catch (error) {
    if (error instanceof RedactionError) elements.push(UNREADABLE);
  }
}

const GENERIC: UsedElement = { role: "generic", name: "" };
const UNREADABLE: UsedElement = { role: "unknown", name: REDACTED };

/** The roles recorded with no name: a table's row and its cell, in a grid too. */
const UNNAMED: ReadonlySet<string> = new Set(["row", "cell", "gridcell"]);

/**
 * The role and the name of an element, from its accessibility tree. Never
 * its value, its state or what it contains.
 *
 * - **An element with no role of its own is `generic`.** Playwright's
 *   snapshot leaves such an element out and prints what it contains. A
 *   `<div>` that holds only text, several nodes or nothing reads as text or
 *   as a list, and is recorded as `generic` with no name. One that holds
 *   exactly one node reads as that node: a `<div>` around one button is
 *   recorded as the button.
 * - **A row or a cell has no name.** Its accessible name is its content,
 *   which is the table's data: a person, an amount, a card number. No
 *   redaction rule knows such text, so it is left out, and the fingerprint
 *   says only that the test used a row or a cell. The name of a button, a
 *   link or an option is a label and is kept.
 * - **Redacted.** The tree comes with secret field values already blanked.
 *   The name then goes through core's built-in rules, for an email address
 *   or a key in a name. The project's own `redact` rules are not applied: a
 *   fingerprint is recorded for a suite with no `jevy.config.*` too.
 * - **One line.** Control characters become spaces before the rules
 *   collapse whitespace, so the name can be printed anywhere.
 *
 * It always returns what the fingerprint schema accepts.
 */
export function elementOf(
  tree: AccessibilityNode,
  redact: (text: string) => string = redactText,
): UsedElement {
  // "document" is the parser's root for no node or several, "text" its node
  // for bare text.
  if (tree.role === "document" || tree.role === "text") return GENERIC;
  if (UNNAMED.has(tree.role)) return { role: tree.role, name: "" };
  return {
    role: ELEMENT_ROLE.test(tree.role) ? tree.role : "unknown",
    name: nameOf(tree.name ?? "", redact),
  };
}

/** Redaction fails closed: a name it cannot vouch for is not written. */
function nameOf(name: string, redact: (text: string) => string): string {
  try {
    const clean = redact(name.replace(/\p{Cc}+/gu, " "));
    return ELEMENT_NAME.test(clean) ? clean : REDACTED;
  } catch (error) {
    if (error instanceof RedactionError) return REDACTED;
    throw error;
  }
}

function optionOf(options: unknown, name: string): unknown {
  if (typeof options !== "object" || options === null) return undefined;
  return Reflect.get(options, name);
}
