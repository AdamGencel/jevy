---
"@jevyjs/cli": patch
"@jevyjs/playwright": patch
---

Record the elements each test uses in its fingerprint (roadmap step 5).

- **Elements in `fingerprints.json`.** Every test declared with Jevy's `test` now records each element it acts on through a locator: `click`, `dblclick`, `tap`, `fill`, `clear`, `type`, `pressSequentially`, `press`, `check`, `uncheck`, `setChecked` and `selectOption`, in the test and in its `beforeEach` and `afterEach` hooks. Each test's entry gains `elements`, a list of `{ role, name }`, each element once, sorted by role and then by name, so two runs of an unchanged test write the same bytes. An element the test only reads or asserts on is not listed.
- **Role and name, not value.** A click on something inside a button or a link is recorded as the button or the link. Jevy does not record what a test types. The name passes through the built-in redaction rules, and the value of a secret field is blanked in it as in a snapshot. A row or a cell of a table is recorded with no name, since its name is the table's data. Any other name is text the page shows and is written as it is: a person's name in a link, for example.
- **What you will see in Playwright's own reports.** Jevy waits for the element with the action's own timeout and reads it just before the action. Each recorded action is so preceded by three steps, `Wait for selector` and two `Evaluate`, and the step of the action is located in Jevy's file instead of on the test's line. An action on an element that never appears fails when it would without Jevy, with the error of the wait: `locator.waitFor: Timeout …`, not `locator.click: …`. An action that fails later throws Playwright's own error for the action. The read costs a few milliseconds per action on an ordinary page and more on a very large one.
- **Only a browser Jevy's `test` gives you is recorded.** A browser the test launches itself is not.
- **`jevy coverage` reads the new shape** and refuses a fingerprints file without `elements`: run the tests again with this version of the reporter. It does not print the elements yet.
- **New exports:** the type `UsedElement` from `@jevyjs/playwright`, and the types `UsedElement` and `FingerprintedTest` from `@jevyjs/cli`; `parseFingerprints` returns `FingerprintedTest[]`.
- **Not built in this slice:** `page.click(selector)` and the other selector methods of a page or a frame, `page.keyboard`, `page.mouse`, element handles, `hover`, `focus`, `dragTo`, `setInputFiles` and `dispatchEvent`; and a name that holds still when it has a timestamp or an id in it, or when the page changes it before the action.
