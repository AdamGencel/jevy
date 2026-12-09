# @jevyjs/deciders-llm

The generic LLM decider, and the fake decider that tests use. Its design and its traps are in [docs/design/deciders-llm.md](../../docs/design/deciders-llm.md).

It depends only on `@jevyjs/core` and on no model provider: the user supplies the adapter. The repo-wide rules are in the root [AGENTS.md](../../AGENTS.md).
