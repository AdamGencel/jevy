---
"@jevyjs/cli": patch
"@jevyjs/playwright": patch
---

Add the first slice of the app map and test fingerprints (roadmap step 5): `jevy coverage` lists each static page of a Next.js app with the tests that visit it, and the pages no test visits.

- **`jevy coverage` in `@jevyjs/cli`.** It reads the pages from file paths in an App Router directory (`app`, else `src/app`, or `--app <dir>`) and joins them with the fingerprints of the last test run (`jevy-report/fingerprints.json`, or `--fingerprints <file>`). Nothing in the app is run and no model is involved. The output is sorted and holds no timestamps or machine paths, so two runs print the same bytes. It exits `0` whenever it prints the view, and `2` on a usage error, a missing app directory or a missing or malformed fingerprints file.
- **Test fingerprints in `@jevyjs/playwright`.** Every test declared with Jevy's `test` records the pages it visits: each navigation of a page's main frame, in the test and its `beforeEach` and `afterEach` hooks, and where a page shared from `beforeAll` is when the test begins. The reporter writes them to `fingerprints.json` beside `report.json`. A page is its path, with no host, query string or fragment, passed through the built-in redaction rules.
- **The reporter refuses an `outputFile` named `fingerprints.json`,** since it writes that file itself.
- **Not built in this slice:** dynamic routes, route groups, API endpoints and `jevy map`, which the next changeset adds; and critical areas and the other parts of a fingerprint, which are not built yet.
