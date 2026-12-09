# An answer is saved only when its test passes

Decided 26 Nov 2026.

A decider's answer becomes a record only when the test it belongs to passes. An answer that a later check in the same test contradicted would otherwise be replayed as if it were true.

The exception: with `toSatisfy.blocking: true`, the "no" that alone failed its test is kept, so a replay in CI fails the same way until a person reviews it.
