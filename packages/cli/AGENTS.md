# @jevyjs/cli

The `jevy` command: the guard, protected paths, the agent hooks and the skill file. Its design and its traps are in [docs/design/cli.md](../../docs/design/cli.md).

It does not depend on `@jevyjs/core`. The guard parses files and never imports or runs code from the repo it checks. The repo-wide rules are in the root [AGENTS.md](../../AGENTS.md).
