# Jevy — Design

Status: sections 5, 6 and 7 describe code that is in the tree and tested; each package's part is its own file under `design/`. Section 8 describes what is planned; its TypeScript is a sketch and will change. The order of work is in [ROADMAP.md](ROADMAP.md), and what is undecided is in [OPEN-QUESTIONS.md](OPEN-QUESTIONS.md). Facts about third-party tools come from the project research notes (`RESEARCH.md` and `QA-APPROACHES.md`, 27 Oct 2026), except the comparison in section 12, which follows those projects' public docs and packages as reviewed in November 2026. Anything marked _(estimate)_ is a guess.

## 1. What Jevy is for

Coding agents now write much of the code and many of the tests. A written test is no longer the scarce thing. A result you can trust is. Jevy is a test framework for teams whose code and tests are mostly written by coding agents. It runs on Playwright and does six jobs:

1. **Knows your app.** An app map of routes, pages and endpoints, and a fingerprint of what each test touches (planned, §8.2).
2. **Creates tests worth having.** A planner and a generator, and an admission check every new test must pass (planned, §8.3 and §8.4).
3. **Runs them cheaply and honestly.** Exact checks in code; judgement checks answered by a model once, stored in git, and replayed with no model call; three verdicts (built: the decision layer and the generic LLM decider, §5; `toSatisfy` and `report.json`, §6).
4. **Protects them.** The guard, agent hooks and protected paths (built, §7), a healer that only proposes (§8.4), and checks on stored verdicts and approvals (§8.7).
5. **Shows what happened.** A report page, test history and a proof file per pull request (planned, §8.5 and §8.6).
6. **Measures itself.** `eval` scores a model on labelled cases before its answers are trusted (planned, §8.8).

Web3 is built on the same six jobs (§8.9). Section 3 shows how the jobs connect.

The framework is designed around six properties:

1. **Agent-operable.** An agent can install, run and read Jevy without a person: non-interactive commands, stable exit codes, a versioned machine-readable report, and a reason on every result that is not a pass.
2. **Tamper-evident.** The agent that writes the code also edits the tests. Jevy flags a weakened test, checks that a new cached verdict really came from a model, and does not let an agent approve its own `needs-review`.
3. **Cheap and repeatable in the loop.** A verdict is cached in git and replayed with no model call. A relevant change is a miss, not a guess.
4. **Honest about doubt.** Three verdicts. A weak or cut-off answer is `needs-review`, never a guessed pass or fail.
5. **Measured.** `eval` reports how often each decider is right on labelled cases before anyone trusts it.
6. **Earned and inspectable.** A test joins the suite only if it covers something real and new, and a person can see what every test does and how it has behaved.

Principles that follow:

- **The developer's agent drives.** Jevy runs no model loop of its own. Its planner, generator and healer are definitions and tools that run inside whatever coding agent the developer uses.
- **A test has to earn its place.** A new test must trace to a plan a person approved, add coverage or catch a planted bug nothing else catches, and not duplicate an existing test.
- **It runs inside the existing runner.** Playwright is the first one. Jevy plugs into `@playwright/test` and does not add a runner or a test file format.
- **Plain code first.** Locators and exact assertions run as written. A decider is asked only at defined decision points: judging a semantic check, choosing among candidates the code built, classifying a wallet prompt, and later ranking properties.
- **Nothing is weakened silently.** A broken test is never healed quietly. A fix is proposed as a diff, a person approves it, and the guard reports a weakened test.
- **Decisions are cached and re-checked.** A record is bound to the redacted state, the decider and the model, and passes the gate again on every replay.
- **Numbers in code.** Amounts, balances, dates, gas and chain state are checked with code, never judged by a model.
- **Any model.** One `Decider` interface. The generic LLM adapter comes first and is where the docs start, because everyone can run it. Config has no built-in decider: nothing is sent to any model until a project names one. A local model keeps page content on the machine.
- **Web3 is first class.** A wallet prompt is a state, its classification is a cached decision, the signing policy is code, and the policy file is watched by the guard.
- **Product only.** The repo ships the packages. Users install them and configure Jevy for their own app. Demos are recorded videos, not code in the repo.

## 2. Non-goals

- **No new test runner.** Jevy builds on `@playwright/test`. Other runners may follow; mobile is not planned.
- **No model loop of its own, and no recorder.** Jevy does not call a model to drive the browser toward a goal. Planning, writing and repairing tests are done by the developer's coding agent, using Jevy's agent definitions and tools (§8.4).
- **No quiet healing.** The research found silent heals hide regressions, and Playwright's own healer can loosen assertions or add `test.fixme()`. Jevy's healer proposes a diff and a person approves it.
- **No model judgement of numbers, amounts, balances, dates, gas or chain state.** Jev's own docs say it is weak at maths, counting and date comparison ("keep the arithmetic in code").
- **No natural-language tests at run time.** A statement in `toSatisfy` is an assertion inside a code test. What runs in CI is code plus recorded decisions.
- **No autonomous exploratory testing as a merge gate.** The evidence rates it "promising, not a merge gate": the best of 15 agents found and fixed 59.0% of bugs on SWEeper-Bench. If it comes, it is advisory.
- **No hosted service is required, and there is no vendor test format.** The report page is a static page a project opens locally or publishes itself, and history goes to a store the project chooses. A hosted Jevy dashboard may come later as a separate, optional product (§8.6).
- **No bundled example apps or site-specific code.** Package tests use small fixtures inside each package.
- **Not an AI auditor, and no replacement for human review or audits.**

## 3. How it fits together

```mermaid
flowchart TD
  Agent["Developer's coding agent"]
  Person["A person approves"]

  subgraph J1["1. Knows your app"]
    Map["App map<br/>routes, pages, endpoints"]
    FP["Test fingerprints<br/>what each test touches"]
  end

  subgraph J2["2. Creates tests worth having"]
    Planner["Planner"] --> Plan["Plan"]
    Plan --> Generator["Generator"]
    Generator --> Admit{"Admission check<br/>new, not a duplicate,<br/>catches a planted bug"}
  end

  subgraph J3["3. Runs them cheaply and honestly"]
    Test["Playwright test"] -->|"exact checks"| Code["Checked in code"]
    Test -->|"toSatisfy"| Cache{"Stored verdict<br/>for this state?"}
    Cache -->|"yes"| Gate{"Gate"}
    Cache -->|"no"| Decider["Model, asked once"]
    Decider --> Gate
    Gate --> Verdict["pass / fail / needs-review"]
  end

  subgraph J4["4. Protects them"]
    Hooks["Agent hooks and<br/>protected paths"]
    Guard["jevy guard"]
    Healer["Healer<br/>proposes a diff"]
    Verify["Cache verify"]
  end

  subgraph J5["5. Shows what happened"]
    Page["Report page"]
    History[("History store")]
    Bundle["Proof file per pull request"]
  end

  subgraph J6["6. Measures itself"]
    Eval["jevy eval"]
  end

  Agent --> Planner
  Map --> Planner
  FP --> Planner
  FP --> Admit
  Plan --> Person
  Admit -->|"admitted"| Test
  Agent --> Hooks
  Healer --> Person
  Verdict --> Page
  Verdict --> Bundle
  Guard --> Bundle
  History --> Page
  Eval -->|"thresholds"| Gate
```

The planner, generator and healer run inside the developer's coding agent. Everything in jobs 3 to 5 that decides whether a merge is allowed runs with no agent and no model.

| Piece                                     | Package                             | State              |
| ----------------------------------------- | ----------------------------------- | ------------------ |
| Decider contract, verdict gate            | `@jevyjs/core`                      | Built (§5.1, §5.2) |
| Snapshot validation, hash, pruning        | `@jevyjs/core`                      | Built (§5.3)       |
| Redaction                                 | `@jevyjs/core`                      | Built (§5.4)       |
| Decision cache and replay                 | `@jevyjs/core`                      | Built (§5.5)       |
| Config loader                             | `@jevyjs/core`                      | Built (§5.6)       |
| Generic LLM decider                       | `@jevyjs/deciders-llm`              | Built (§5.7)       |
| Page snapshot from Playwright             | `@jevyjs/playwright`                | Built (§6.1)       |
| `toSatisfy` and `report.json`             | `@jevyjs/playwright`                | Built (§6.2, §6.3) |
| Guard, protected paths, hooks, skill file | `@jevyjs/cli`                       | Built (§7)         |
| Deciders: Kev, Jev                        | `@jevyjs/deciders-*`                | Planned (§8.1)     |
| App map and test fingerprints             | `@jevyjs/cli`, `@jevyjs/playwright` | Started (§8.2)     |
| Admission check and mutation gate         | `@jevyjs/cli`                       | Planned (§8.3)     |
| Planner, generator, healer, `init`        | `@jevyjs/cli`                       | Planned (§8.4)     |
| Report page and proof bundle              | `@jevyjs/cli`, `@jevyjs/playwright` | Planned (§8.5)     |
| Test history and its store interface      | `@jevyjs/core`, `@jevyjs/cli`       | Planned (§8.6)     |
| Cache verification and approvals          | `@jevyjs/cli`                       | Planned (§8.7)     |
| Eval                                      | `@jevyjs/cli`                       | Planned (§8.8)     |
| Wallet pack                               | `@jevyjs/web3`                      | Planned (§8.9)     |
| Properties and invariants                 | to be decided                       | Planned (§8.10)    |

## 4. Packages

```
packages/
  core/            @jevyjs/core           decider contract, verdicts, snapshot hash, redaction, pruning, cache, config
  playwright/      @jevyjs/playwright     page snapshots, toSatisfy, the report.json reporter and the pages in a test fingerprint; later the rest of the fingerprint and the report page
  cli/             @jevyjs/cli (bin jevy) guard, hooks, coverage and map; later critical areas, admission, the agents, cache, eval and init
  deciders-llm/    @jevyjs/deciders-llm   generic adapter for any LLM, and a fake decider for tests
  deciders-kev/    @jevyjs/deciders-kev   Kev adapter, local (stub)
  deciders-jev/    @jevyjs/deciders-jev   TypeSafe AI Jev adapter, hosted (stub)
  web3/            @jevyjs/web3           wallet pack (stub)
docs/              design, roadmap, open questions, spikes
```

**Naming.** Every package publishes under the `@jevyjs/*` scope. The CLI is `@jevyjs/cli` and installs a `jevy` command. (`@jevy` belongs to an unrelated npm user, and npm blocks the unscoped `jevy` as too similar to `jest` and `levn`; see OPEN-QUESTIONS.) The source lives at github.com/AdamGencel/jevy. Code is MIT.

**Dependency rules.**

- `core` has no model SDK and makes no network calls.
- No hard dependency on any LLM provider. `deciders-llm` takes a user-supplied adapter and depends only on `core`.
- Each decider is a separate package, so users install only what they use.
- `playwright` depends on `core` and `deciders-llm`, with `@playwright/test` as a peer dependency. `web3` will depend on `core`, with viem as a peer.
- `cli` does not depend on `core`. The guard parses files; it never imports or runs code from the repo it checks.

**Test fixtures** (small static pages, and later a tiny dApp page for the wallet pack) live inside each package's tests and are not published as examples.

## 5. Built: the decision layer (`@jevyjs/core`, `@jevyjs/deciders-llm`)

Sections 5.1 to 5.6 are in [design/core.md](design/core.md): the decider contract, verdicts and the gate, snapshots, redaction, the decision cache and config. Section 5.7, the generic LLM decider, is in [design/deciders-llm.md](design/deciders-llm.md).

## 6. Built: Playwright (`@jevyjs/playwright`)

Sections 6.1 to 6.3 are in [design/playwright.md](design/playwright.md): the snapshot bridge, `toSatisfy` and `report.json`.

## 7. Built: the guard, protected paths and agent hooks (`@jevyjs/cli`)

Sections 7.1 to 7.5 are in [design/cli.md](design/cli.md): the guard, protected paths, weak new tests, the agent hooks and the skill file.

## 8. Planned

Nothing in this section exists yet, except where a subsection says what is built so far. The step numbers refer to ROADMAP.md, which also says why the steps are in this order.

### 8.1 Kev and Jev deciders (step 11)

The generic LLM decider is built (§5.7). Kev and Jev get adapters of their own, as optional packages.

**Kev (step 11, local).** HTTP to a local base URL the user sets. Kev is served by its own Python server (installed from source with `uv`; it is not on npm or PyPI), and the adapter only talks HTTP to that server.

- **Laptop default (estimate):** `jaredpalmer/kev-4b@v1.0`. Kev's README recommends starting there and lists it as running on a 32 GB Apple Silicon Mac via MLX.
- **Smaller laptops (for example 16 GB):** the docs will point to `kev-0.8b@v1.0`, which runs on any Apple Silicon Mac but is clearly less accurate (0.648 vs 0.817 dev accuracy on new sources, per Kev's README).
- **Context:** both have a validated context of 8,192 tokens, so snapshot pruning targets that budget when Kev is selected.
- These sizes are estimates until our own `eval` confirms them on laptop hardware.

**Jev (step 11, hosted, opt-in).** Built on the Vercel AI SDK's decision API (`experimental_decide`) and TypeSafe's AI SDK provider (`@ai-sdk/typesafe-ai`). The pin is `jev-1.14.0`. Moving aliases (`jev-latest`, `jev-preview`) are rejected unless explicitly allowed, and the base URL must be on the allow-list; config already enforces both (§5.6). The key is read from `TYPESAFE_API_KEY`. The call goes from the user's machine or CI to that host. Jevy does not hold the key or stand between the user and TypeSafe.

**Probability and confidence.** When a provider returns both the model's weight for the chosen value and its own reported confidence, they stay separate signals: a missing confidence is 0, and a missing probability is not treated as 1. `Answer` has one `confidence` number today. How the second signal is carried is decided with the first adapter that has it.

### 8.2 The app map and test fingerprints (step 5)

Jevy cannot judge whether a test is worth having without knowing the app and what is already covered. Neither needs a model.

- **App map.** Routes, pages and API endpoints read from the codebase by parsing, never by running it, and written to a file a person can read.
- **The first source is the Next.js App Router.** A route for each `app/**/page.*` and an API endpoint for each `app/**/route.*`, read from file paths alone. Other routers follow as further sources.
- **Critical areas.** The project names them in config, each with globs over routes: `critical: { login: ["/login", "/auth/**"], payments: ["/checkout/**"] }`.
- **Test fingerprint.** Recorded from a real run of each test: the pages it visits, the elements it interacts with (role and name), what it asserts, the endpoints it calls, and the client code it executes (Chromium's JavaScript coverage, mapped back to source). Server-side code is not in the first version.
- **Deterministic.** The fingerprint of an unchanged test must be identical across runs, or it cannot be compared. Volatile parts are normalised the same way snapshots are (§5.3).
- **Coverage view.** Which parts of the map are covered, by which tests, and which critical areas no test touches. An uncovered critical area is reported and the command exits 0: a project that has just adopted Jevy starts with uncovered areas, and the admission check (§8.3) is the gate.
- **Nothing is committed.** `jevy map` builds the map on demand, and a test run writes its fingerprints next to `report.json`. Both are derived from the code and the run, so a committed copy could only go stale.

**Built so far.** The tracer, one thin path through both packages: `jevy coverage` lists each page with the tests that visit it. Then the whole map: `jevy map` lists every page and API endpoint, and a visit counts for the dynamic route that serves it. Then the elements a test uses, in its fingerprint. Then the endpoints a test's pages call, in its fingerprint and under the map's API endpoints in the view. The step's closing slice moves this into the package design files.

- **The map** (`packages/cli/src/map/`). `readAppDir` walks the app directory (`--app`, else `app`, else `src/app`). A file that is a symbolic link is listed, since only its path is read. A directory that is a symbolic link is not walked into, because it can point back at itself; it goes to `links`, which is printed under "Not followed". `mapApp` turns the paths into pages and API endpoints: a file named `page` or `route` with the ending `.js`, `.jsx`, `.ts` or `.tsx`, whose route is its folders. Nothing under a private folder (`_name`) is listed. A folder that cannot be read stops the map with exit code 2, named from the app directory.
- **A route from folder names** (`segments.ts`). `[id]` is a dynamic segment, `[...slug]` a catch-all and `[[...slug]]` an optional catch-all; a route group, `(shop)`, is left out of the route. A name is read only when its meaning is certain. A file under a parallel route (`@modal`), an intercepting route (`(..)photo`), a bracket or parenthesis form the reader does not know (`[[id]]`, `order-[id]`, `(shop`), or a catch-all that is not last goes to `unmapped` with the reason. So does `page.md` or `page.mdx`, a page only where `pageExtensions` says so, and the second file that serves what another file of its kind already serves (`[id]` beside `[slug]`, a page beside an optional catch-all), which Next.js refuses to build. `unmapped` is printed under "Not mapped", so no file is dropped unseen and no route is guessed. A page in a parallel route, and a Markdown page, keep the route they answer at (the slot's name is in no address), for the view below.
- **Which route serves a path** (`match.ts`). `routeMatcher` orders the routes as Next.js tries them, part by part: static, then dynamic, then catch-all, then optional catch-all, and a route before the routes below it. The first route that fits a visited path serves it. A dynamic or catch-all segment never fits an empty part. A path of the one part `[REDACTED]` is served by no route: that is how a path is written when its redaction could not be vouched for, so nothing is known of it. The comparison is a loop over the path's parts, not a pattern, so a path of many slashes costs no more than its length. Redirects, rewrites, `basePath`, locale prefixes, files in `public/` and metadata files such as `sitemap.ts` are not read, so a visit one of them answers can count for a dynamic route that fits it.
- **`jevy map`** (`command.ts`, `format.ts`). Prints the pages, then the API endpoints, each as its route and its file, then "Not mapped" and "Not followed". Sorted in code-unit order, with control characters in names escaped and paths relative to the working directory, so two runs print the same bytes. It writes no file. Exit code 0 when the map is printed; 2 for a usage error or a missing app directory. `jevy coverage` reads the map through the same code (`read.ts`).
- **The fingerprint** (`packages/playwright/src/fingerprint/`). Jevy's `test` watches every context a test can reach (its own `context`, and those the worker's `browser` creates) and notes each navigation of a page's main frame, and where a new page already is, since a popup starts loading before Playwright announces it. A context first seen while no test is running (one made in `beforeAll`) is shared: each test is credited the address its pages show when the test begins, and what they navigate to during it. A navigation in `afterAll` belongs to no test, and one a test does not wait for can land after the test's end, in no fingerprint or in the next test's. When the test ends, `pagesOf` reduces the addresses to pages and the fixture attaches them as a `jevy-fingerprint` attachment, whatever the outcome. A page is a path: the host and port differ between machines, and the query string and fragment are dropped. With a `baseURL`, only its origin's pages are kept; without one, every site's. Only `http` and `https` count. Each path passes through core's built-in redaction twice (`redactPath`): as written, then segment by segment after percent-decoding, so an encoded email address is caught too; a segment whose decoded form a rule matches becomes `[REDACTED]`, and a path whose redaction cannot be proven complete becomes `/[REDACTED]`. The project's own rules are not applied, because a fingerprint is recorded for a suite with no `jevy.config.*` too.
- **The elements in a fingerprint** (`fingerprint/elements.ts`). A test uses an element when it acts on it through a locator: `click`, `dblclick`, `tap`, `fill`, `clear`, `type`, `pressSequentially`, `press`, `check`, `uncheck`, `setChecked` or `selectOption`. An element it only reads or asserts on is not used.
  - **How an action is seen.** Jevy's `test` replaces those methods of Playwright's `Locator` class in the worker, from the first page a test can reach, and puts them back when the worker ends. The class is not exported, so it is found through a page. The methods pass straight through outside a test (`beforeAll`, `afterAll`, a test declared with Playwright's own `test`), for a trial run (`trial: true`), and for a locator of a context Jevy does not watch, such as one of a browser the test launched itself: the class is shared, so without that rule such a browser would be recorded or not by what ran earlier in the worker.
  - **What is read.** Just before the action, the element is read with the snapshot bridge (§6.1), so the value of a secret field is blanked wherever it appears, in a name too. What is read is the control the element is part of: the nearest of the element and its ancestors that is a `button`, a link, an `input`, a `select`, a `textarea`, a `summary`, an `option` or has a `role` attribute other than `presentation` or `none`, else the element itself. `getByText("Save")` names the `<span>` inside a button, and the test clicked the button. The list only chooses the element; its role and name are Playwright's. Only the role and the name are kept: never the value, the state or what the element contains. The name then passes through core's built-in redaction, with control characters turned to spaces, so it is one line. An element with no role of its own is `generic` with no name; if it holds exactly one node, it is recorded as that node. When redaction cannot vouch for a reading, the use is recorded as `unknown` with the name `[REDACTED]`.
  - **A name is page text.** Jevy never records what a test types. But an accessible name is built from what the page shows, so it holds whatever the page puts there: a person's name in a link, or the value of a plain field that sits inside another control's label. A `row`, a `cell` and a `gridcell` are recorded with no name: their name is their content, which is the table's data and not a label, and no redaction rule knows such text. The fingerprint then says that the test used a row, not which one. An `option` keeps its name. Beyond that, the secret-field rule and the built-in rules are the only filters.
  - **Before, not after.** A click can leave the page or remove the element, so the read comes first, and it first waits for the element, so a slow page gives the same fingerprint as a fast one.
  - **The action ends as it would without Jevy.** The wait is Playwright's own `locator.waitFor({ state: "attached" })`, called with the `timeout` of the action's call, or with none, which leaves Playwright the default the action has too (`actionTimeout`, `page.setDefaultTimeout`). Jevy keeps no clock of its own. Every action needs its element attached, so when the wait fails the action would have failed at the same moment, and the wait's error is thrown as it is, with the same locator and timeout, named `locator.waitFor`. The action is not tried after a failed wait: that would give the element twice the time, and a test that expects the action to be refused would see it done. The read that follows waits at most one second and never throws; when the element is gone by then, nothing is recorded. Then the action runs with the test's own arguments.
  - **What a test author sees** (Playwright 1.63). Each recorded action is preceded by three steps in Playwright's reports and traces: `Wait for selector` and two `Evaluate`. The step of the action itself is located in Jevy's file, not on the test's line, because Jevy's code is what calls Playwright. An action on an element that never appears, or on a locator that names two elements, fails with the wait's error (`locator.waitFor: …`), with the test's line in its stack. An action that fails after the read throws Playwright's own error for the action, and its stack has Jevy's frames above the line where the test awaits it, which is the line of the call unless the test keeps the promise and awaits it later.
  - **Where the outcome can still differ.** The action's own timeout starts after the read. An element that is attached late and not ready at once (a disabled button) can be acted on after the moment the action alone would have timed out, by at most the time the wait took. And the name is read when the element is attached: a page that renames the element before the action reaches it is recorded under either name, so two runs can differ.
  - **What it costs.** Three more round trips to the browser per action, and two walks of the document for secret fields. A few milliseconds on an ordinary page. Measured on a page of 20,000 elements: a click 139 ms instead of 46 ms, a key press on `<body>` 194 ms instead of 5 ms (an element with no role has its whole subtree walked), and about 0.5 s more when the page holds 5,000 filled fields, each of which is sent to Node for the secret rule.
  - **Not recorded.** `page.click(selector)` and the other selector methods of a page or a frame, `page.keyboard` and `page.mouse`, element handles, and `hover`, `focus`, `dragTo`, `setInputFiles` and `dispatchEvent`.
- **The endpoints in a fingerprint** (`fingerprint/endpoints.ts`). A test calls an endpoint when one of its pages makes a request to the app.
  - **How a request is seen.** Jevy's `test` listens to the `request` event of every context it watches. Nothing of Playwright is replaced and nothing is added to the page, so the test runs as it does without Jevy, and its reports and traces show no extra step. The listener reads the request's method, address and resource type, which Playwright already holds, and awaits nothing.
  - **What is a call.** A request of resource type `fetch`, `xhr`, `eventsource`, `ping` (`sendBeacon`) or `document`. The files a page is made of are left out: scripts, style sheets, images, fonts and media. Their names change with every build of the app, and a fingerprint that listed them would change with them. A document is a call because an endpoint can answer a navigation: a form posted without a script, a download, a sign-out link. So every page the browser loads from the app is also listed, as a `GET` of its path. A request that is redirected is listed at both addresses, and a request that fails or is answered 404 is listed too: the page made the call.
  - **What is kept** (`endpointsOf`). The method and the path. The path follows the rules a page has (`pagesOf`): no host, only the origin of the test's `baseURL` (every site's when there is none), only `http` and `https`, and core's built-in redaction, segment by segment. The query string and the fragment are dropped whole, names included: they say what was asked of the endpoint, not which endpoint, and a query string is where a token usually is. No header and no body is read. The method is written in capitals; one that is not a single word of letters, which a page can make up, is written `OTHER`.
  - **Which test a request belongs to.** The one running when the request starts, hooks included. A request in `beforeAll` or `afterAll` belongs to no test. Unlike a visit, nothing is credited to a test for what a shared page did before the test began. A worker has one slot, as for visits. So a page that outlives its test, one a test opens with `browser.newContext()` and does not close, has its later requests counted for whichever test runs next in that worker. Where the next test goes on using the page, that is right. Where the page polls by itself, a test is listed under an endpoint it did not call, and the fingerprint depends on which tests share a worker. The other rule, a request belongs to the test that opened its context, would drop every call from a page that a worker-scoped fixture or a serial suite shares, so it was not chosen.
  - **Not recorded.** A request the test sends itself with Playwright's `request` fixture or `page.request`: no page makes it, and the browser does not report it. A request to another origin. A WebSocket. A beacon a page sends while it unloads (`pagehide`, `visibilitychange`): the server gets it, and Playwright 1.63 reports no request for it.
  - **A path over 2,048 characters is written `/[REDACTED]`,** for a page too (`redactPath`). The cost of the redaction rules grows with the square of a part's length: a path of 120,000 dotted characters held the end of its test for half a minute. The view puts such a path under no route.
  - **Known limit.** A request the test answers itself (`page.route` with `fulfill`) is recorded like any other. The app never saw it, so the view can call an endpoint covered that only a mock answered. Nothing the browser reports when a request starts says who will answer it.
  - **What can still differ between two runs.** A request a page starts by itself at a moment the test does not wait for, such as a fetch in an effect, a prefetch of a link in view or a poll on a timer, is in the fingerprint only if it started before the test ended. Measured on a page that fetches 10 ms after it loads, under a test that only waits for a heading: the call was recorded in 4 to 7 of 40 runs. A path with a new id on each load differs each time. So does a built file that a page or a service worker asks for with `fetch`, whose name changes with each build. All three are for the slice that makes fingerprints hold still.
- **The file.** The reporter writes `fingerprints.json` in the directory `report.json` is in: `{ v: 1, tool: "jevy-fingerprints", tests: [{ spec, project, test, pages, elements, endpoints }] }`, each test's last attempt, sorted by `spec`, `project` and `test`, pages in code-unit order, `elements` as `{ role, name }` objects, each once, by role and then by name, and `endpoints` as `{ method, path }` objects, each once, by path and then by method. The order of use is not kept, so a test that fills two fields in another order has the same elements, and two requests a page starts together give the same endpoints whichever is reported first. Tests with one identity (`--repeat-each`) become one entry holding the union of their pages, of their elements and of their endpoints. `elements` and `endpoints` were added without a new version: no package has been published with the older shape. A title may be empty. A test that attached no fingerprint is left out. It is written like the report: through a temporary file, never through a symbolic link, with a stale file removed when it cannot be written. The two files fail apart. A test file outside the Jevy root fails the fingerprints file, with the reporter's `root` option named as the fix. So does a test with more than one `jevy-fingerprint` attachment or a malformed one, as a malformed decision attachment fails the report; a test can forge either, which waits for the integrity work of step 10. An `outputFile` named `fingerprints.json` is refused.
- **The view** (`packages/cli/src/coverage-view/`). `parseFingerprints` accepts exactly version 1; the shape is written twice, because `cli` and `playwright` share no code. It reads each test's elements and refuses what the writer refuses (a role that is not one lower-case word, a name with a line break, a control character or a doubled space, an element listed twice or out of order); the view does not print them yet. It reads each test's endpoints by the writer's rules too: a method of capital letters, a path with no query string, fragment, whitespace or control character, each pair once and in order. A test with no `elements` or no `endpoints` was written by an older reporter, and the message says to run the tests again. `buildCoverage` puts each visited path under the one route that serves it (`routeMatcher`, above), after putting both in one spelling: no trailing slash, each segment percent-decoded on its own (an encoded slash stays part of a name), Unicode form NFC. The API endpoints take part in the choice of route, so an address an endpoint answers is not counted for a catch-all page beside it. The routes of unmapped files take part the same way: `/dashboard/settings`, which only a parallel route's page answers, is not counted for `/dashboard/[id]`. Each called path goes under the endpoint that serves it by the same choice, `DELETE /api/orders/42` under `/api/orders/[id]`, with the methods the test used. The request for a page, which every fingerprint lists, is served by a page's route and goes under no endpoint. A visit alone is not a call: only what a fingerprint lists under `endpoints` counts. The endpoints are printed after the pages, under a line that counts how many are called by a test; each is followed by one line per test, which starts with the test's methods, or by "uncovered: no test calls this endpoint". The map reads no file, so it does not know which methods an endpoint answers; the methods say which a test tried. `formatCoverage` prints one block per page, with control characters in names escaped, and its first line counts the tests the fingerprints hold: the view cannot tell a test that visits nothing from one that did not run, so a partial run is told by that count. Paths are shown relative to the working directory, with `..` for an app directory outside it, never as an absolute path. An error message quoting the fingerprints file is escaped the same way. Exit code 0 whenever the view is printed; 2 for a usage error, a missing app directory or a missing or malformed fingerprints file.
- **Not built:** parallel and intercepting routes; routers other than the App Router; critical areas; the other parts of a fingerprint (what a test asserts, the client code it runs); requests to other origins, and requests a test sends itself; telling a mocked call from one the app answered; elements in the view; an element name or a request path that holds still when it has a timestamp or an id in it; JSON output; the project's own redaction rules on a path or a name.

### 8.3 Tests that earn their place (step 6)

An admission check between "a test was proposed" and "the test joins the suite". It applies to a test an agent writes and to one a person writes.

- **A plan a person approves.** Every test traces to one line in a short plan that says what the test protects and why. The plan is a protected path (§7). A person approves the plan, not each test. This is where intent comes from: an agent can write a check that describes whatever the code does today, bugs included, and a plan line a person approved is the counterweight.
- **No duplicates.** A proposed test whose fingerprint adds nothing to the suite is rejected, and the tests that already cover it are named.
- **No bloat.** A test is admitted only if it covers something uncovered, or catches a planted bug that no existing test catches.
- **A mutation gate, scoped to the change.** Small bugs (mutants) are planted in the changed code only. A new or changed test must fail on at least one. A decider discards mutants that change nothing observable; that judgement is a cached, gated decision like any other (§5.5). The mutation tool is not chosen; Stryker is a candidate _(not yet evaluated)_.
- **Pruning.** `jevy suite` lists existing tests that add no coverage and catch no planted bug, with what each one costs to run.
- **What it cannot do.** It cannot decide alone what is worth covering. A person names the critical areas and approves the plan; the check makes that review small.

### 8.4 Planner, generator and healer (step 7)

Playwright ships these three agents as short prompt files run by the developer's coding agent, with a tool server. Its planner is told to aim for comprehensive coverage and is not told to look at the existing tests or the codebase. Its healer may change assertions and expected values, and may mark a test as skipped. Jevy ships its own versions, built the same way (definitions plus a tool server, no model loop inside Jevy), with the rules built in.

- **Planner.** Reads the app map and the coverage view first (§8.2). It proposes plan lines only for what is missing, critical areas and changed code first, and says why each is not already covered.
- **Generator.** Writes a plain Playwright test from an approved plan line. Anything numeric becomes an exact assertion; an outcome that needs judgement becomes `toSatisfy`. Then the admission check runs (§8.3).
- **Healer.** No quiet healing. It proposes a fix as a unified diff, and the test keeps failing until a person approves it. Jevy builds the candidates for a broken locator from the snapshot (at most 255, the choice limit) and a decider picks one. A fix that only points a locator at the same element is marked low risk. A fix that changes what is checked, loosens a statement or adds a skip is reported by the guard as weakening.
- **Tools.** Run a check, read the report, explain a miss, read the app map and coverage, run the admission check, list locator candidates, propose a fix as a diff.
- **`jevy init --yes`.** Non-interactive setup of the hooks, the skill file, the agents and the config, with no hosted key required. An `llms.txt` indexes the docs.

**Where they run.** On a developer's machine, in the developer's coding agent. In CI, in the same agent's headless mode, with the same definitions and tools. Three rules keep that safe and sufficient:

- **In CI an agent only proposes:** a plan line, a new test as a pull request, a fix as a suggested diff. Its output never decides whether a merge is allowed.
- **The checks that gate a merge need no agent and no model:** tests in replay, the guard, the mechanical parts of the admission check, fingerprints and the report.
- **Single questions go to a decider, not an agent:** refreshing a verdict, `jevy cache verify`, discarding a planted bug that changes nothing, and choosing among locator candidates. So the common repair, a renamed or moved element, works in CI with a model key alone.

What this does not cover is a team with no coding agent in CI that still wants plans and new tests proposed there. A built-in runner can be added for that later without changing the agents, because they are definitions and a tool server. Quality will also differ between coding agents; `eval` (§8.8) is how that gets measured.

### 8.5 The report page and the proof bundle (step 8)

One set of facts, in a form for people and a form for machines.

- **Report page.** A static page generated by each run, opened locally or published from CI. Jevy hosts nothing. For each test it shows what the test protects (its plan line), each step in plain words with what it checks, a screenshot per step with the element highlighted, the pages and code it covers, the source of each verdict, and its history of passes, failures and flakes. Wallet steps appear like any other step.
- **Steps in plain words** are derived from the test's own code and its recorded run, not written by a model, so the page cannot say something the test does not do.
- **History** on the page is read from the history store (§8.6). Before that exists, the page shows the current run only.
- **Screenshots** stay out of git and are never sent to a model. Secret fields are masked before capture (§6.1). A screenshot can still show personal data, so the page is treated like any other CI artifact.
- **Proof bundle.** One signed file per pull request: the commit, what ran, the results, the guard's findings, the admission results and the mutation score. A reviewer reads it instead of re-running everything. The format is Jevy's own until a cross-vendor one exists.

### 8.6 Test history (step 9)

How each test has behaved over time: passes, failures, flakes, durations and verdict sources. A team must be able to keep it wherever it already keeps test results, so this is an interface first and a feature second.

- **A documented, versioned results format.** Every run writes the same facts the report page and `report.json` use, one event per test attempt, readable by any tool.
- **A store interface,** in the manner of `DecisionStore` (§5.5): append a run, read a test's history. Sketch:

```ts
interface HistoryStore {
  append(run: RunRecord): Promise<void>;
  forTest(testId: string, limit?: number): Promise<readonly TestAttempt[]>;
}
```

- **A built-in store that needs no service,** so history works out of the box. A git branch and the CI system's cache are the candidates.
- **A team's own store,** written against the interface.
- **Third-party results services.** Jevy runs on `@playwright/test`, so a team that uses a service such as Currents keeps that service's reporter for ordinary Playwright results. An exporter sends Jevy's own facts (plan line, verdict source, fingerprint) to tools that can take them. No such integration has been built or checked yet.
- **Flakiness** is derived from history, not stored: a test that both passed and failed on the same commit is flaky.
- **A Jevy dashboard, later.** A hosted product that ties the report page, history, proof bundles and guard findings together across a team's repos. It is optional and separate, the open-source framework never depends on it, and technically it is one more store behind this interface. It would receive results only and hold no model key.

### 8.7 Integrity (step 10)

- **`jevy cache verify`.** PR CI in `replay` trusts the records in the tree, and the key is computable from public inputs, so a record can be forged. In a trusted CI job, `verify` re-asks the decider about records added or changed in the pull request and fails on disagreement. Unchanged records still cost nothing.
- **Approvals an agent cannot grant itself.** There is one rule for every approval a person gives: a plan line (§8.3), a healer's fix (§8.4), and a `needs-review` verdict (`reviewedBy` in the cache). It is honoured only when the commit that adds it passes a project-defined check, for example CODEOWNERS. Until then the guard reports every added approval as weakening.
- **The guard and the admission check run in CI by default,** next to the tests.
- **Housekeeping.** `jevy cache ls`, `prune` (records are append-only, so superseded ones accumulate) and `stats`.

### 8.8 Eval (step 11)

**Command.** `jevy eval --cases eval/cases.jsonl --deciders llm,kev,jev [--repeat 3]`

**Case format.** One labelled decision per line: the state (or a path to a saved snapshot), the question, the expected answer and the source app. The same schema serves the user's own cases.

**Public seed dataset.**

- About 200 labelled cases, taken only from public apps (the Uniswap web app and other public sites).
- Published so anyone can rerun the benchmark on Jev, Kev or their own LLM: in this repo, or in a separate dataset repo if the licensing of site snapshots is a concern (OPEN-QUESTIONS).
- Snapshots are captured from public pages and run through redaction.
- Results are reported per decider with the exact model pin, for example `jev-1.14.0` or `kev-4b@v1.0`.
- Contributors without a Jev key can still rerun it on Kev or on their own LLM.

**Metrics.** Per decider and per question kind:

- Accuracy and TPR/TNR (the practitioner standard for binary judges).
- Precision on `fail` verdicts.
- Calibration (reliability table and Brier score).
- `needs-review` rate at the suggested thresholds.
- p50 and p95 latency, cost per 1,000 decisions, and run-to-run disagreement over `--repeat`.

**Output.** A markdown and JSON report plus recommended thresholds.

**Precision bar for advisory AI steps.** An advisory step, such as locator-repair suggestions, failure triage or a nightly exploratory run, stays switched on only if **at least 70% of its findings are accepted as real**.

- Acceptance is measured from review outcomes (`reviewedBy` and accept/reject) recorded in the decision cache.
- `jevy eval` and `jevy cache stats` report it per step.
- A step that falls below 70% over a configurable window is flagged for switching off.

**Why it's mandatory.** Red Hat's benchmark of Jev-1.13.0 (2 Oct 2026) found decision models "do not reliably outperform LLM-as-a-judge … in speed or accuracy" on guardrail tasks. That result is disputed on HN, and guardrail tasks aren't testing tasks, so a project should use whichever decider wins on its own cases.

### 8.9 Web3 wallet pack (step 12)

```ts
type WalletPromptKind =
  | "connect"
  | "sign-message"
  | "sign-typed-data"
  | "send-transaction"
  | "approve-token"
  | "switch-network"
  | "add-network"
  | "unknown";

type PolicyDecision = "approve" | "reject" | "stop";
type WalletPolicy = (p: {
  kind: WalletPromptKind;
  decoded: DecodedRequest;
}) => PolicyDecision;
```

- The decider classifies only the prompt's _kind_.
- `decoded` holds the chain ID, recipient, value and calldata. It is parsed in code (viem) from the EIP-1193 request, never read by AI from the UI.
- The default policy stops on `unknown` and on anything that moves value without an explicit allow rule.
- **Two drivers:**
  - **Mock provider (default):** an injected EIP-1193 provider, announced through EIP-6963 and `window.ethereum`. It holds a user-supplied test key and forwards reads to the user's RPC. Fast and CI-friendly.
  - **Real extension, Synpress-style:** realistic, but needs headed mode or xvfb in CI.
- **Network is user-configured.** Jevy ships no RPC URLs, keys or chain defaults. The user picks one of:
  - **Local fork:** Jevy starts Anvil, forking from the user's RPC URL. Deterministic, with funds set by cheatcodes. Best for CI.
  - **Public testnet:** the user's own RPC and a faucet-funded throwaway key, for example Ethereum Sepolia (11155111) or Unichain Sepolia (1301).
  - **Any other chain**, with the same rules.
- **Never mainnet signing by default.** The mock provider refuses to sign or send on known mainnet chain IDs unless `allowMainnetSigning: true` is set explicitly, and a warning is shown even then. The default policy also stops on any value-moving request without an allow rule.
- **Keys:**
  - Keys are read only from environment variables, for example `JEVY_TEST_PRIVATE_KEY`.
  - Keys are redacted from decision records and reports.
  - Use throwaway keys that never hold real funds.

**Demos** are recorded videos made outside the repo, on public web3 sites, with testnet funds only or with the signature rejected at the confirm screen. Never mainnet, and never a key that has held real funds. Each video states its date and Jevy version, and that Jevy is not affiliated with the site. A demo is a point-in-time recording and never gates CI.

### 8.10 Properties and invariants (step 13)

1. An LLM proposes properties in plain English from types, docs, NatSpec and audits.
2. They are translated into fast-check properties (TypeScript) or a Chimera-style shared suite (Foundry, Echidna, Medusa).
3. **Filter:** a property is kept only if it compiles, passes on the current code, and fails on at least one mutant or seeded bug. Seeds are stored for replay.
4. A decider may _rank_ surviving properties for human review. It never decides whether a property is correct.

Echidna, Medusa and Halmos are AGPL-3.0, so they are invoked as external binaries and never bundled. The first pilots are two public projects, so results can be shared: viem (TypeScript, with fast-check) and OpenZeppelin Contracts (Solidity, with Foundry, Echidna and Medusa). Surviving properties would be offered upstream only through each project's normal contribution process.

## 9. CI

| Mode                                | On a hit                                     | On a miss                                     | Intended use                                         |
| ----------------------------------- | -------------------------------------------- | --------------------------------------------- | ---------------------------------------------------- |
| `replay` (default when `CI` is set) | Re-gate the stored answer                    | `needs-review` with a reason; no decider call | Pull-request checks: no model calls, no API keys     |
| `replay-or-query`                   | Re-gate the stored answer                    | Ask the decider and hold a new record         | Scheduled or main-branch runs that refresh the cache |
| `record` (default otherwise)        | Ask the decider anyway and hold a new record | Ask the decider and hold a new record         | Local authoring                                      |

- Records are appended, never overwritten. The last record for a key wins.
- A changed page shows up as a miss with a reason. That is a reviewable signal, not a silent model call.
- `jevy guard --base origin/<target> --merge-base --head HEAD` runs next to the tests and needs no model (§7). It compares commits from a clean checkout, so it depends on nothing a coding agent controls on a developer's machine. The admission check will run there too (§8.3).
- A `toSatisfy` result is advisory until the project sets `toSatisfy.blocking: true` (§6.2). Then a `fail` fails the build, and `needs-review` follows `ci.needsReview`: by default it warns on pull requests and fails on the main branch. Exact assertions fail the build as usual.
- An agent reads `report.json` (§6.3) after a run: every non-pass entry carries a reason, whether or not it failed the build.
- A scheduled job in `replay-or-query` refreshes decisions and opens a pull request with the updated cache. Opening the pull request is the project's own CI step.
- `jevy cache verify` and approvals an agent cannot grant itself are planned (§8.7).
- **Cost.** At Jev's published $0.042 per million input tokens (output free), a refresh run is likely cheap. _(estimate; depends on page size and run count)_

## 10. Security and privacy

- **What leaves the machine.** A hosted decider receives the redacted, pruned snapshot, the redacted question, and the redacted URL, goal and wallet fields. `toSatisfy` sends only the snapshot of its target and the statement, not the page's URL. A link's URL is part of the snapshot, reduced to scheme, host and path (§5.3), so a token in a link's path reaches the model unless a redaction rule matches it. Jevy sends no screenshots: the state has no field for one. A local model (Kev) keeps all of it on the machine. No decider is used until a project selects one.
- **Jev specifically.** Jev is a closed, hosted model served from the US. TypeSafe states customer data is not used for training, but zero data retention is enterprise-only. Project policy: Jev is acceptable for staging and public apps; for anything more sensitive use a local model.
- **Redaction** runs before anything is hashed, sent or written, and fails closed (§5.4). It is a set of patterns, so it can miss a secret in a shape it does not know. Projects add rules for their own formats.
- **What is stored.** A decision record holds the question, the answer, hashes and metadata. It never holds the page. `report.json` and the matcher's attachments and annotations hold the same fields, redacted; the run memo under Playwright's output directory holds only answers. `fingerprints.json` and its attachments hold, for each test, the paths of the pages it visited, with no host, query string or fragment, the role and name of each element it used, and the method and path of each request its pages made to the app, with no host, query string, fragment, header or body. All three pass through the built-in redaction rules, and a name also has secret field values blanked as a snapshot does. What a test types is not recorded, and a table's row or cell is recorded with no name. Any other name is text the page shows and can hold anything the page puts in it (§8.2).
- **Screenshots.** Only the planned report page takes them (§8.5). They stay out of git, are never sent to a model, and have secret fields masked. They can still show personal data, so the page is handled like any other CI artifact.
- **Prompt injection.** Page content is untrusted input to the decider, and Jev's docs note it can be swayed by adversarial state. A decider can only answer within the options the code built. No decider output is ever executed as code. Wallet actions will go through the code policy, and an unknown prompt stops the run.
- **The agent as adversary.** The agent that edits the code can also edit tests, config and cache records. The guard reports those edits, and the hooks stop most of them inside the session (§7). The hooks are not a sandbox: an agent with a shell can edit a file without the pre-edit hook seeing it, or remove the hooks from its own settings. The guard in CI is the check it cannot reach. Checking that a record really came from a model, and that an approval came from a person, is planned (§8.7).
- **Look-alike Jev domains.** Third-party sites such as jevtypesafeai.com, aijev.app, madewithjev.com and jevlaya.cc proxy the API or sell "instant hosted keys". Config accepts only `https://api.typesafe.ai`, Vercel AI Gateway and OpenRouter as a Jev base URL. The docs link only to typesafe.ai and docs.typesafe.ai.
- **Keys.** API keys and wallet keys come from environment variables. Config holds the variable's name and rejects a value that looks like a secret. Keys are never written to the cache or a report. `.gitignore` covers `.env*`.
- **Wallets.** Throwaway keys only, on a network the user configures. Mainnet signing is refused unless `allowMainnetSigning: true` is set, and the default policy stops a value-moving request without an allow rule.
- **The guard never runs the code it checks.** It parses with the TypeScript compiler and calls git with argument arrays, no shell. The stop hook does run commands, but only the ones a project lists in `checks`, and that list sits in a protected file.
- **Supply chain.** Decider SDK versions will be pinned. AGPL tools stay external binaries.
- **Model drift.** Models are pinned, moving aliases are rejected by default, and a model change changes every cache key.

## 11. Known risks

- **Whole-page hashes may be too unstable.** In replay, a verdict is reused only when the page hashes the same, which makes it a snapshot test with a model as the approver. Prices, names and list contents change on real apps, and each change is a miss. Nothing has measured this yet. Roadmap step 4 does, and decides whether hashing must be scoped to the evidence the decider used. Until then `toSatisfy` is advisory by default.
- **Judge accuracy and calibration are unproven.** Calibration is disputed for Jev and unknown for LLM judges. The defaults 0.8 and 0.5 are placeholders until `eval` exists.
- **The guard is mechanical.** It misses weakening it cannot see in the syntax, such as a removed `await` or an assertion inside a helper. The README lists the limits.
- **Planting bugs is slow for browser tests.** Each planted bug means rebuilding the app and re-running tests. The mutation gate is scoped to changed code and to the tests whose fingerprint touches it; whether that is fast enough is unproven.
- **"The right things to test" is not fully mechanical.** The admission check can show that a test adds nothing. It cannot show that the plan itself is the right plan; a person still approves that.
- **Fingerprints must be stable.** If the fingerprint of an unchanged test differs between runs, duplicate detection and pruning give wrong answers.
- **The snapshot source is narrow.** Playwright's aria snapshot leaves out several states, such as `required`, `readonly` and `description` (§6.1), so some real changes do not change the hash.
- **Jev maturity and access.** It launched 15 Sep 2026 and is in early access; the HN thread reported that signups were closed. Many users and contributors will not have a key, so the project and its benchmark must work without Jev.
- **Wallet automation is brittle.** Synpress documents headless issues. The mock provider is the default, and a real-extension driver is for smoke tests only.
- **Evidence for generated properties is mostly from Python** (Hypothesis). Whether it works as well with TypeScript and fast-check is unproven.

## 12. How Jevy compares

Notes from public docs and packages as reviewed in November 2026. Each note is limited to what that project publishes.

- **[e2e](https://github.com/tester-army/e2e)** (TesterArmy, Apache-2.0) is its own runner. Tests are `*.e2e.ts` and import `test` and `expect` from `e2e`, not from `@playwright/test`. A test can mix Playwright-style locators with `agent.act`, `agent.assert`, `agent.waitFor` and `agent.extract`. It ships a TypeSafe Jev decision executor, [`@e2e-dev/decision`](https://www.npmjs.com/package/@e2e-dev/decision), and it replays verified action paths from a cache that is read-only in CI. The model is not part of that cache key. Assertions, waits and extracts run live; assertion verdicts are not cached. The objection to caching them is answered in [§5.5](design/core.md#why-a-cached-verdict-is-not-the-recording-checking-itself). Docs: [e2e.tester.army](https://e2e.tester.army/).
- **[Stagehand](https://github.com/browserbase/stagehand)** (Browserbase, MIT) is a browser-agent SDK rather than a test framework. It offers act, observe and extract. Its server-side cache is keyed by the instruction, the page content and the options, and the model is not part of that key. Docs: [docs.stagehand.dev](https://docs.stagehand.dev/).
- **[Midscene.js](https://midscenejs.com/)** (ByteDance web-infra) caches action planning and XPath locating. `aiAssert`, `aiQuery` and `aiBoolean` are not cached. Modes include read-only and write-only. See [midscenejs.com/caching](https://midscenejs.com/caching).

Those tools put a model in the loop to drive an app or to judge it. Jevy's subject is whether the result can be trusted when an agent wrote both the code and the test: verdicts are cached, bound to the state and the model, gated again on replay, and guarded against quiet weakening. Action replay with a read-only CI cache, and a Jev decision executor, already exist elsewhere and are not Jevy's claim.
