# One `Decider` interface, and no built-in decider

There is one `Decider` interface, and config has no default decider: nothing is sent to any model until a project names one. The generic LLM adapter comes first and is where the docs start, because everyone can run it. Jev (hosted, pinned to `jev-1.14.0`) and Kev (local) are optional adapters, each in its own package. Which decider a project should use is settled by `eval` on its own cases.

No package has a hard dependency on a model provider. `deciders-llm` depends only on core's `LlmAdapter`; an adapter over the Vercel AI SDK or any other is a few lines of the user's own (decided 26 Nov 2026). Pull requests #3 and #5 were closed; their branches are kept for steps 10 and 11.
