---
name: build-slice
description: Builds one slice of a roadmap step from its Linear ticket, in a fresh session. Use when asked to build, start or continue a ticket.
---

# Build one slice

One ticket, one fresh session. The ticket and the design section it names are the brief.

1. **Read the ticket and the design section it names.** If a ticket that blocks it is still open, stop and tell the maintainer. Otherwise set the ticket to In Progress.
2. **Build it test-first, from the outside in.** The first failing test runs what the ticket's "Shows working" line names: the command, the matcher or the report. Build inward from there.
3. **Have an independent reviewer try to break it.** Give a subagent the ticket and the diff, and keep your reasoning to yourself. Fix every defect it finds, each with a test. Steps 1 to 3 were built this way and every reviewer found real defects.
4. **Run the four checks** from [AGENTS.md](../../../AGENTS.md). Done when all four pass and the ticket's "Done when" holds.
5. **Report** the files changed, the real results, and anything the ticket asked for that is not built. The maintainer closes the ticket.

## The closing slice

The last ticket of a step holds no new behaviour. It:

- adds a test that runs the step's pieces together and checks every clause of the step's "Done when";
- marks the step done, with the date, in [docs/ROADMAP.md](../../../docs/ROADMAP.md) and updates the status line;
- moves the step's part of section 8 of [docs/DESIGN.md](../../../docs/DESIGN.md) into the package's file under [docs/design/](../../../docs/design/), rewritten to describe what now exists. Keep the section numbers: other docs and code comments cite them;
- records what the step decided: a new term in [GLOSSARY.md](../../../GLOSSARY.md), a settled question moved to "Decided" in [docs/OPEN-QUESTIONS.md](../../../docs/OPEN-QUESTIONS.md), and an ADR in [docs/adr/](../../../docs/adr/) for a choice that is hard to reverse.

## Worktrees

Slices built side by side each get their own worktree under `.claude/worktrees/`. Git, ESLint and Prettier ignore that folder, so a worktree there stays out of the checks. Run `pnpm install` and `pnpm build` in a new worktree first: the stop hook needs the built CLI. Remove each worktree when its slice is merged.
