# Coding standards

Read this when writing or reviewing code. The compiler and the linter enforce the first two rules. A reviewer checks the rest.

## TypeScript

- TypeScript runs at its strictest settings and ESLint at `strictTypeChecked`. Fix the code until both pass: no `any`, no `eslint-disable`, no `ts-ignore`.
- Write small functions. ESLint caps a source function's length and complexity at the worst values already in the tree (`eslint.config.js`). When a function goes over, split it: never raise a limit or add a file to the exceptions.
- Write pure functions and `readonly` types.
- Throw the errors defined in `packages/core/src/errors.ts`.
- Write JSDoc that explains why.
- Use British spelling where the code already uses it (`normalise`).

## Tests

- A test sits next to its source as `*.test.ts` and runs under Vitest.
- Tests make no network calls and no model calls. Use an in-memory fake decider.
- When `golden-hash.test.ts` fails, the comment at the top of that file says what to do. [CONTRIBUTING.md](../../CONTRIBUTING.md) has the same rule under "Golden hashes".

## Invariants every change keeps

- `@jevyjs/cli` does not depend on `@jevyjs/core`. The guard parses files and never imports or runs code from the repo it checks.
- Redaction fails closed: if it cannot prove text is clean, it throws, and nothing is hashed, sent or written.
- Screenshots are never sent to a model and never committed.

## Dependencies

Add a dependency only after stating the reason to the maintainer.
