---
"@jevyjs/core": patch
"@jevyjs/deciders-llm": patch
"@jevyjs/playwright": patch
"@jevyjs/cli": patch
---

Add the first end-to-end slice (roadmap step 3): a test author writes `await expect(locator).toSatisfy("…")` and gets a verdict, a committed decision, a replay with no model call, and a report an agent can read.

- **`toSatisfy` in Playwright.** `@jevyjs/playwright` exports `test` and `expect` extended with `toSatisfy(statement, { criteria? })`. It asks one yes/no question about an accessibility snapshot of the target and answers `pass`, `fail` or `needs-review`. It is advisory by default: a `fail` does not fail the test. `toSatisfy: { blocking: true }` in the config makes a `fail` fail the test, and `needs-review` then follows `ci.needsReview`. Answers are saved to the decision cache only when the test passes, except a "no" that alone failed a blocking check, which is kept so CI fails the same way until a person reviews it. `.not.toSatisfy` throws.
- **`report.json`.** The reporter at `@jevyjs/playwright/reporter` writes `jevy-report/report.json`, listing every `toSatisfy` call with its spec, line, statement, verdict, source, effect, decider and model, plus `run.status` and the tests cut short. It holds no page text and no timestamps.
- **`llmDecider` in `@jevyjs/deciders-llm`.** It takes any model through a user-supplied `LlmAdapter` (`complete(prompt, jsonSchema)`) and adds no provider dependency. A bad reply or a failed call is never a pass or a fail and is never cached. `fakeDecider` answers from a script for tests.
- **Breaking: every cached decision is a miss.** The cache key now includes the spec file, so the same question in two specs is two records, and a renamed spec starts over. Records from the old format are read and skipped.
- **Breaking: snapshot hashes change.** A link's URL is now part of the snapshot, reduced to scheme, host and path; credentials, query and fragment are dropped. `SNAPSHOT_RULES_VERSION` is 3.
- **The guard.** A new or changed test whose only checks that can fail are advisory `toSatisfy` calls is flagged for review (`only-advisory-assertions`). Switching `toSatisfy.blocking` off is weakening (`blocking-switched-off`).
- `@jevyjs/core` loads a `jevy.config.ts` that Playwright compiled to CommonJS, accepts `toSatisfy.blocking`, and exports `renderSnapshot`, `quoteForPrompt`, `reduceUrl`, `redactUrl`, `isSecretFieldName` and `DeciderError`.
