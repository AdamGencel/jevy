# Design: Playwright (`@jevyjs/playwright`)

Section 6 of the Jevy design. It describes code that is in the tree and tested. Section numbers are shared by all the design files, so "§5.3" names the same section wherever it is written; [DESIGN.md](../DESIGN.md) is the overview and says which file holds each section.

## 6.1 The snapshot bridge

Current Playwright has no `page.accessibility`. What it offers is `locator.ariaSnapshot()`, which returns YAML. `parseAriaSnapshot(yaml)` turns that into core's tree, and `snapshotAccessibility(pageOrLocator)` is the supported way to take a snapshot. The evidence behind this section is in [spikes/snapshot-source.md](../spikes/snapshot-source.md).

- **What the source fills:** role, name, value (inputs and textareas only), checked, pressed, disabled, expanded and selected (true only), level, invalid and url (links only).
- **What it never fills:** description, required, readonly, modal, multiline, multiselectable, orientation, keyshortcuts, roledescription, haspopup, autocomplete, valuetext, valuemin and valuemax. A hash of a Playwright page cannot see a change to those.
- **Link URLs are in the tree.** Playwright prints a link's raw `href` as a `/url:` child line, unresolved and with its query string and fragment. `parseAriaSnapshot` keeps it as the node's `url`, reduced with core's `reduceUrl` (scheme, host and path; `javascript:` and other content schemes keep only the scheme), and drops an empty one. A link that points somewhere new changes the hash. Placeholders are still dropped: core has no field for them.
- **Secret fields.** The aria snapshot prints password and other secret field values in clear, and drops `type` and `autocomplete`, so core's autocomplete rule cannot fire for a Playwright page. `snapshotAccessibility` reads secret fields from the DOM in the same step and replaces their values with `[REDACTED]` wherever they appear in the tree, whatever the label says. A field is secret when it is a password input, has a secret autocomplete token (`SECRET_AUTOCOMPLETE_TOKENS`), has had `type="password"` since the page loaded, or is a free-text field (`text`, `search`, no `type`, or a textarea) whose `name` or `id` passes core's `isSecretFieldName`. The name rule skips other types, so `<input type="number" name="password_min_length" value="8">` does not blank every `8` on the page. If the values keep changing between the two reads, or the DOM read comes back malformed, it throws instead of returning.
- **Secrets in link URLs.** The bridge parses the raw `href` and removes secrets from the whole of it before reducing it, then scrubs the reduced URL again, so a password holding `#` or `?` is not cut in two by the reduction. Each secret is matched however the page wrote it into the URL: as is, percent-encoded in upper-, lower- or mixed-case hex, with `+` for a space, or any mix, character by character; malformed percent-encoding is read as literal text and never throws. If removing a secret would break the URL's scheme apart (`java` in `javascript:…`), the result is the scheme alone, scrubbed.
- **Show-password fields.** A "show password" button switches the field to `type="text"`. The `name` and `id` rule catches such a field wherever `snapshotAccessibility` runs. `rememberPasswordFields`, an init script, catches the rest: it records every input that has had `type="password"`, including one re-rendered with the same `id` or `name`. Jevy's `test` installs it on the test's context and on every context the worker's browser creates (`browser.newContext()` and `browser.newPage()`), not on a browser launched by hand or a context from `launchPersistentContext`. It changes no element and wraps no DOM method: it adds one non-enumerable, read-only property, `jevy.passwordFields`, to the page's `location`, plus its own mutation observer and event listeners. It keeps the `id` and `name` of at most 256 fields, forgetting first those no longer in the document, so its memory is bounded.
- **Pages that patch built-ins.** The bridge's own DOM read runs in the page's JavaScript, after the page's scripts, so a page that patches `getAttribute`, the `value` getter or `Symbol.for` can hide a field from it. The init script captures every built-in it uses before any page script runs, and its record, which the DOM read also asks, reads every field with those. It sits on `location`, whose own properties the page cannot redefine once the record is there. The two readings are joined, so the record can only add fields to blank; a record that throws or returns something malformed makes the snapshot fail.
- **Known gaps.** A switched field with a neutral name and id, on a page snapshotted without the init script, is not recognised. Without the init script, a page that patches built-ins can hide a field from the DOM read. With the script, a field is missed only if it was re-rendered with neither `id` nor `name`; if it was re-rendered after its old element left the document and 256 other password fields came and went; or if it sits in a shadow root attached after load and received no event before the switch. The script still relies on the browser calling the observer and event listeners it registered.
- **An attribute the parser does not know throws.** If a future Playwright prints a new state, snapshots fail loudly instead of hashing something unexpected.
- **Peer range** is `@playwright/test >= 1.49.0`, the first version with `ariaSnapshot()`. Only 1.63.0 has been run.

## 6.2 `toSatisfy`

```ts
import { test, expect } from "@jevyjs/playwright"; // @playwright/test, extended

await expect(page.getByRole("main")).toSatisfy("The order is shown as confirmed");
await expect(locator).toSatisfy(statement, { criteria: "…" });
test.use({ decider: "kev" }); // "llm", "kev", "jev" or a Decider, per file or describe
```

- **One question about one snapshot.** The statement becomes `{ kind: "yesno", prompt: statement, criteria? }` about a snapshot of the target, taken when the call runs. There is no polling: each new snapshot could be a new key and a new model call. A test waits for the page with a web-first assertion first, and points `toSatisfy` at a locator rather than the whole page, since a smaller state is cheaper and changes less often (§11). `criteria` is the only option; any other key, such as a local `blocking: false`, is a `QuestionError`. `.not.toSatisfy` throws: with three verdicts, "not pass" is not "fail", so the author writes the statement expected to hold.
- **Identity.** The Jevy root is the directory of the Playwright config file, or `rootDir` when there is none. `jevy.config.*` and `cache.dir` resolve against it. `spec` is the test file relative to the root with forward slashes; a file outside the root is a `ConfigError`. `step` is the describe titles and the test title (anonymous describes left out) joined by ` › `, then `#n`, counting the test's `toSatisfy` calls from 1.
- **Loading.** Nothing is loaded until the first `toSatisfy` in a worker, so a suite that imports Jevy's `test` and never calls it needs no `jevy.config.*`. The worker then runs `loadConfig` from the root (§5.6) and opens the store. A failed load is kept, so every later call fails with the same error. When Jevy's reporter is not in the run, the worker warns once that no `report.json` will be written.
- **The decider.** `test.use({ decider })` passes an id to `selectDecider` as the override, or gives a `Decider` object that is checked and used as it is. `"llm"` builds `llmDecider` (§5.7) from the config's adapter, and only when the mode can call it: replay needs the id and model alone, so it runs with no key. Kev and Jev have no adapter until step 11, so they work only in replay; in another mode they are a `ConfigError`. The session's decider id is `llm:<model>` for the LLM. There is no per-assertion decider.
- **The decider's time is the test's time.** Each attempt gets three quarters of the test's remaining time, split across the attempts, at most the decider's 60-second default and at least 1 second. When three quarters of what is left cannot give each of the two attempts 1 second (about 2.7 seconds left), the model is not called and the result is a `DeciderError`. A slow model so ends as `needs-review` with a reason, not as a Playwright timeout that reports nothing. A test with no timeout gets the default.
- **Errors.** A `DeciderError` is reported as `needs-review`, source `none`, reason `decider-error`, and the key is still computed, so the entry names the decision a later run looks up. Every other error is thrown, because it is a fault to fix, not a verdict: `ConfigError`, `RedactionError`, `SnapshotError`, `CacheError`, `QuestionError`.
- **Advisory, the default.** `applyPolicy` is a pure function of the verdict, `toSatisfy.blocking`, `ci.needsReview`, `ci.mainBranch` and the environment, and returns the entry's `effect`: `none` on a pass, otherwise `reported` or `failed`. Advisory, every verdict passes the matcher and is reported three ways: a `jevy-assertion` attachment (`application/json`, the report entry) on every call; a `jevy` annotation on every non-pass, which Playwright's own reporters show; and `report.json` (§6.3). The exit code does not change. Model-judged checks on user interfaces are not yet reliable enough to gate a merge unmeasured (roadmap step 4, and `eval` in §8.8). Exact assertions in code fail as usual.
- **Blocking** (`toSatisfy.blocking: true`, the one switch, §5.6). A `fail` fails the assertion, with the statement, the answer, the source and the reason in the message. `needs-review` is only reported outside CI. In CI it takes the `ci.needsReview.main` action when the branch is `ci.mainBranch` and the run is not for a pull request, and the `pr` action otherwise, including when the branch is unknown. The branch comes from `JEVY_BRANCH`, then `GITHUB_REF_NAME`, then `CI_COMMIT_BRANCH`; a pull request from `GITHUB_EVENT_NAME` (`pull_request` or `pull_request_target`) or `CI_MERGE_REQUEST_IID`. CI is on as for `cache.mode`.
- **An answer is saved when its test passes.** One decision session per test. The automatic fixture's teardown, where `testInfo.status` is final, writes the held records it keeps (`keysToKeep`): all of them when the test passed. When the test was expected to pass and failed only on its own blocking `fail`s, it keeps those calls' records and those of the calls that finished before the first, so CI replays the same "no" until a person reviews it. Anything else (another failure, a timeout, a skip, an interruption, an expected failure) writes none, so an answer a later check contradicted never becomes a replayable record. In advisory mode a `fail` does not fail its test, so its record is written and replays as `fail`.
- **Hooks.** `toSatisfy` works in a test, `beforeEach` and `afterEach`. In `beforeAll` or `afterAll` it is a `ConfigError`: a hook belongs to no single test, so no test holds the record or fails on it. A test declared with Playwright's own `test` is a `ConfigError` too.
- **Workers share one run.** A retry runs in a new worker process, and parallel workers can ask the same question, so the workers of a run share a directory under `<project.outputDir>/.jevy/runs/<runner process id>/`. With `retries` above 0 it is one directory, `all`, per runner. Without, it is a numbered generation that a worker joins while another worker of it is alive, because UI mode, watch mode and the VS Code extension run many times in one runner and keep the output directory. It holds three things, each one file per key, created with the exclusive-create flag so the first writer wins:
  - **The run memo** (`createFileRunMemo`, core's `RunMemo`). A writer publishes its entry by hard link (or rename, where there are none), so a reader sees a whole entry or none. A retry in a new worker gets the first attempt's answer and writes its record when it passes. A write that fails is a warning, and the answer is kept in that worker.
  - **Claims.** One worker asks the decider for a key while the others wait for its answer, up to the time their own attempts could use. A claim left by a dead process is taken over. Nothing is claimed in replay.
  - **Record marks.** Each worker reads the decision files once, so it does not see another worker's new record; the mark lets one worker write each key's record per run.
- **Exports.** `.` and `./reporter` have an `import` and a `default` condition, so a CommonJS project, where Playwright loads the config with `require`, resolves both.

## 6.3 `report.json`

The reporter is the default export of `@jevyjs/playwright/reporter`. Entries travel from the workers as attachments, and the reporter, in the runner process, writes `jevy-report/report.json` under the Jevy root. Its options are `outputFile` (relative to the root unless absolute) and `root`. The directory is not meant to be committed.

```ts
interface JevyReport {
  v: 1;
  tool: "jevy-report";
  run: { status: "passed" | "failed" | "timedout" | "interrupted" }; // Playwright's FullResult.status
  summary: { pass: number; fail: number; needsReview: number; failedTest: number; incomplete: number };
  assertions: ReportAssertion[];
  incomplete: ReportIncomplete[];
}
interface ReportAssertion {
  spec: string; // as in the decision record
  project: string; // the Playwright project, "" when unnamed
  test: string[]; // describe titles, then the test title
  step: string; // as in the decision record
  line: number; // the test's line in `spec`
  statement: string; // the question as stored: redacted, whitespace collapsed
  target: "page" | "locator";
  verdict: "pass" | "fail" | "needs-review";
  source: "cache" | "review" | "decider" | "none";
  missReason: MissReason | null; // core's, also on a pass that followed a miss
  reason: Reason | null; // why it is not a pass; null on a pass
  truncated: boolean;
  answer: { value: string; confidence: number; abstained: boolean } | null;
  decider: string;
  model: string;
  key: string;
  snapshotHash: string;
  mode: "replay" | "replay-or-query" | "record";
  effect: "none" | "reported" | "failed"; // what the verdict did to its test
  retry: number; // the attempt this entry is from
}
interface ReportIncomplete {
  spec: string;
  project: string;
  test: string[];
  line: number;
  retry: number; // the last attempt
  status: "passed" | "failed" | "timedOut" | "skipped" | "interrupted";
  entries: number; // the last attempt's entries, which are in `assertions`
  entriesInEarlierAttempt: number; // the most any earlier attempt had
}
type Reason =
  | MissReason // a replay miss, or a hit re-gated below the threshold
  | "abstained" | "low-confidence" | "truncated" | "decider-error" // other needs-review
  | "answered-no" | "reviewed"; // fail: by the decider, or by a person
```

- **Nothing lost silently.** `run` says how the run ended, so a report whose assertions all pass cannot pass for a clean run. For each test only its last attempt's entries are kept. A test is listed in `incomplete` when its last attempt timed out or was interrupted, or has fewer entries than an earlier attempt. A test still running when Playwright stops the run (a global timeout) gets no `onTestEnd`; the reporter keeps what it attached and lists it as `interrupted`. `failedTest` counts the entries whose `effect` is `failed`.
- **Deterministic.** Keys in the order above. `assertions` sorted by `spec`, `project`, `test` and `step`, with the step's trailing `#n` compared as a number; `incomplete` by `spec`, `project`, `test` and `line`. No timestamps or durations, so two runs over the same state write the same bytes. Two-space JSON and a final newline.
- **Entries agree with core.** `parseReportEntry` accepts exactly the documented shape and refuses an entry `decide` could not produce: source `none` outside a replay miss or a decider error, `answered-no` without the answer `no`, a fail on a truncated snapshot, `replay` with source `decider`, `record` with `cache` or `review`, a spec core refuses, a statement that is not whitespace-collapsed.
- **No page text.** An entry holds what a decision record may hold. The matcher passes every text field (spec, project, test titles, step, answer, decider, model) through `redactText` before it attaches it, and the annotation and the failure message use only the entry's fields.
- **It only reports.** It never changes the run's status. A malformed entry fails the report, not the run: nothing is written, a stale report is removed, and the reason goes to stderr. The file is written to a temporary file and renamed over the target; a symbolic link or a non-file at the path is refused. It prints one summary line, with the path, to stderr, because stdout belongs to reporters such as `json`. Under `playwright test --list` it writes and prints nothing.

An agent can act on the file alone: each non-pass entry names its `spec`, `line`, `statement`, `reason` and `mode`, and each `incomplete` test its `spec` and `line`. The README maps each reason to a next action; `step-3.integration.test.ts` holds the same mapping as a function.
