---
"@jevyjs/cli": patch
"@jevyjs/playwright": patch
---

Record the endpoints each test's pages call in its fingerprint, and list those tests under the API endpoints in `jevy coverage` (roadmap step 5).

- **Endpoints in `fingerprints.json`.** Every test declared with Jevy's `test` now records each request its pages make to the app with `fetch`, `XMLHttpRequest`, `EventSource` or `sendBeacon`, and each request for a document, in the test and in its `beforeEach` and `afterEach` hooks. Each test's entry gains `endpoints`, a list of `{ method, path }`, each pair once, sorted by path and then by method, so two runs of an unchanged test write the same bytes. Scripts, style sheets, images, fonts and media are not listed.
- **Method and path, nothing else.** The query string and the fragment are dropped whole, so a token in one never reaches the file. No header and no body is read. The path has no host, and passes through the built-in redaction rules as a page's path does. The method is written in capitals; one that is not a single word of letters is written `OTHER`.
- **Nothing changes in your tests or in Playwright's reports.** Jevy listens to the browser's own report of each request. No method of Playwright is replaced for this, and no step is added.
- **`jevy coverage` lists the tests that call each API endpoint.** A called path goes under the endpoint that serves it: `DELETE /api/orders/42` under `/api/orders/[id]`. Each test's line starts with the methods its pages used. An endpoint no test calls reads `uncovered: no test calls this endpoint`, and the section's first line counts the endpoints a test calls. The line "the tests that call it are not recorded yet" is gone.
- **Every loaded page is in `endpoints` too,** as a `GET` of its path, because an endpoint can answer a navigation: a form posted without a script, a download, a sign-out link. `jevy coverage` puts such a request under an endpoint only when an endpoint serves its path.
- **Known limits.** A request the test sends itself, with Playwright's `request` fixture or `page.request`, is not recorded. A request the test answers itself with `page.route` is recorded like any other, so an endpoint that only a mock answered can read as covered. A request in `beforeAll` or `afterAll` belongs to no test. A page a test opens itself and leaves open has its later requests counted for the tests after it in the same worker.
- **`jevy coverage` reads the new shape** and refuses a fingerprints file without `endpoints`, with a message that says to run the tests again. The file's version is still `1`, since no package has been published with the older shape.
- **A path longer than 2,048 characters is written `/[REDACTED]`,** for a visited page too. Redacting a very long path could hold the end of a test for many seconds.
- **New exports:** the type `CalledEndpoint` from `@jevyjs/playwright`; the types `CalledEndpoint`, `TestCalls`, `CoveredEndpoint` and `EndpointCaller` from `@jevyjs/cli`. `CoverageView.endpoints` now holds `CoveredEndpoint[]`, each with its `callers`, and `buildCoverage` takes tests with their `endpoints`.
- **Not built in this slice:** requests to other origins; a path that holds still when it has a new id in it on each load; and a request a page starts at a moment the test does not wait for, such as a prefetch, which is recorded only if it started before the test ended.
