# Jevy

The words Jevy uses for its own ideas: asking a model about a page, keeping the answer, and stopping an agent from weakening a repo's checks. One word per idea. The words under _Avoid_ are in use somewhere and mean the same thing.

## Language

### Asking

**Decider**:
The thing that answers questions about a state. A model sits behind it; the rest of Jevy sees only the decider.
_Avoid_: judge, model (the model is what a decider calls)

**Adapter**:
The user's own object that calls a model for the generic LLM decider.
_Avoid_: adapter for a whole decider package (that is a decider)

**Question**:
What a decider is asked: yes or no, a choice among options, or a score on a scale.

**Statement**:
The sentence a test author gives `toSatisfy`. It is asked as a yes-or-no question.
_Avoid_: prompt, assertion text

**State**:
What a decider is shown: a snapshot, and optionally the URL, a goal and a wallet request.

**Snapshot**:
A page, or one region of it, as a tree of roles, names, values and states.
_Avoid_: accessibility tree, aria snapshot (Playwright's text form, which a snapshot is read from)

**Answer**:
What a decider returns: a value and how confident it is.
_Avoid_: verdict, result

**Abstention**:
An answer that says the decider could not decide from the state it was given.

**Verdict**:
`pass`, `fail` or `needs-review`: what Jevy makes of an answer.
_Avoid_: result, outcome

**Needs-review**:
The verdict for doubt: a weak or abstained answer, a "no" about a cut-off snapshot, or a miss in replay. A person settles it.
_Avoid_: inconclusive, unknown

**Gate**:
The rule that turns an answer into a verdict by comparing its confidence with the thresholds.
_Avoid_: gate for a check that decides a merge

**Thresholds**:
The two confidence levels the gate compares an answer with.

**Decision**:
One question asked about one state, with the answer and the verdict it led to.

### Keeping

**Decision cache**:
The decisions a repo keeps in git, so that a later run replays them and calls no model.
_Avoid_: verdict cache, store (a store is where a cache keeps its records)

**Decision record**:
One stored decision: the question, the answer, hashes and metadata, and never the page.
_Avoid_: stored verdict, cached verdict (the answer is stored; the verdict is gated again on every replay)

**Cache key**:
What a decision is stored under: the spec, the question, the snapshot hash, the decider and the model.
_Avoid_: decision key

**Snapshot hash**:
The hash of a redacted, normalised snapshot. Two pages with one hash are the same page to the cache.
_Avoid_: state hash

**Redaction**:
Removing secrets and personal data before anything is hashed, sent to a model or written.
_Avoid_: blanking, masking, scrubbing

**Normalisation**:
Dropping text that changes without the page changing, such as timestamps and ids, so the snapshot hash holds still.

**Pruning**:
Removing nodes from a snapshot so it fits what the decider can read. A pruned snapshot is **cut off**.
_Avoid_: truncation; pruning for removing tests or records

**Mode**:
Whether a run may call the decider: `replay` never does, `record` always does, `replay-or-query` does on a miss.

**Hit**, **Miss**:
A hit is a record found for the cache key. A miss is none; in `replay` it is `needs-review`, with the reason.

**Run memo**:
The answers drawn in the current run, so that a retry reuses the first answer.

**Review**:
A person's verdict on a decision record. It replays in place of the gate.
_Avoid_: review for a guard severity or for reading a pull request

### In a test

**Spec**:
A Playwright test file, named by its path from the Jevy root. The cache keeps one file of records per spec.

**Advisory**, **Blocking**:
An advisory `toSatisfy` reports its verdict and cannot fail its test. A blocking one can.

**Report**:
The file a test run writes: every `toSatisfy` call with its verdict, where the verdict came from, and what it did to the test.
_Avoid_: report for the guard's output or for the report page

### Guarding

**Guard**:
The comparison of two versions of a repo that lists every change that could weaken its checks. It calls no model.

**Finding**:
One change the guard reports, with a kind and a severity.

**Severity**:
How far a finding counts: `weakening` fails the guard, `review` asks a person to look, `info` only tells. `review` here has nothing to do with `needs-review`.

**Weakening**:
A change that makes a repo's checks easier to pass while the code is no better: a removed assertion, an added skip, a lowered threshold, a changed protected path.
_Avoid_: tampering, test gaming, loosening

**Protected path**:
A file an agent must not change without a person.
_Avoid_: protected file

**Agent hook**:
A command the coding agent's own hook system runs: before an edit, before the agent may finish, and when a session starts.
_Avoid_: hook alone, where a git hook or a test hook could be meant

**Checks**:
The project's own commands, such as lint, typecheck and tests, that the stop hook runs before an agent may finish.

**Check script**:
A `package.json` script that runs one of the checks, such as `test`, `lint` or `typecheck`. The guard compares these scripts and no others.

**Approval**:
A person's sign-off that Jevy honours: on a decision record today; on a plan line and a healer's fix later.

### Planned

**App map**:
The pages and API endpoints of an app, each with its route, read from its code.

**Route**:
The path a page or an API endpoint is served at, written as its folders: `/orders/[id]`. One route can serve many addresses.
_Avoid_: route for a `route.*` file, which is an API endpoint

**API endpoint**:
A path of the app that answers a request with data instead of a page. In the Next.js App Router, a `route.*` file.

**Test fingerprint**:
What one test did in a real run: the pages it visited, the elements it used, what it asserted, the endpoints it called and the client code it ran.
_Avoid_: fingerprint alone

**Used element**:
An element a test acted on through a locator: clicked, filled, checked, chosen from or pressed a key on. An action on something inside a control, such as the text in a button, uses the control. A test fingerprint lists a used element by its role and its accessible name, never by its value. A row or a cell of a table is listed with no name, because its name is the table's data.
_Avoid_: used element for one the test only read or asserted on

**Called endpoint**:
A request one of a test's pages made to the app, as a test fingerprint lists it: its method and its path, never its query string, headers or body. The request for a page is one too. The coverage view puts it under the API endpoint that serves its path.
_Avoid_: called endpoint for a request the test sends itself with Playwright's `request` fixture, which is not recorded

**Coverage view**:
The app map joined with the test fingerprints: which parts of the app are covered, by which tests, and which are not.
_Avoid_: coverage alone, where code coverage could be meant

**Admission check**:
The check between "a test was proposed" and "the test joins the suite".

**Plan line**:
One line of a plan a person approves, saying what a test protects and why. Every admitted test traces to one.
_Avoid_: test plan for a single line

**Planted bug**:
A small bug put into changed code to see whether a test catches it.
_Avoid_: mutant, seeded bug

**Planner**, **Generator**, **Healer**:
Jevy's three agents, run by the developer's coding agent: one proposes plan lines, one writes a test from a plan line, one proposes a fix for a broken test.

**Report page**:
A static page a run generates, showing a person what each test protects and what it did.

**Proof bundle**:
One signed file per pull request with what ran, the results and the guard's findings.
_Avoid_: proof file

**Eval**:
Scoring a decider on labelled cases before its answers are trusted.

### Building Jevy

**Roadmap step**:
One numbered stage of the roadmap, with what it delivers and how we know it is done.
_Avoid_: step alone (a test's steps and a decision's step are other things), milestone, phase

**Slice**:
The thinnest change that runs end to end and that a person can watch work. A roadmap step is cut into slices, one ticket each.
_Avoid_: work package, task
