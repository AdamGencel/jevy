# `toSatisfy` is advisory by default

Decided 23 Nov 2026.

A `toSatisfy` assertion reports its verdict and does not fail the test until a project sets `toSatisfy.blocking: true`. Model-judged checks are not yet reliable enough to block a merge: research oracles for user interfaces reach 50 to 72% precision. A project switches blocking on after the accuracy of its decider has been measured (roadmap step 4).

## Consequences

- A test that only an advisory `toSatisfy` can fail cannot fail the build. The guard reports it for review as `only-advisory-assertions`.
- Switching blocking off again is a weakening, reported as `blocking-switched-off`.
