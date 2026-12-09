---
name: cut-step
description: Cuts a roadmap step into vertical slices, one Linear ticket each. Use when starting a step from docs/ROADMAP.md, or when asked what to build next.
---

# Cut a roadmap step into slices

A **slice** is the thinnest change that runs end to end and that a person can watch work: a command, a matcher or a report doing one new thing on a fixture, with the test that proves it. A slice crosses every layer it needs. One layer alone, such as "the parser" or "the types", is half a slice: join it to the slice that first uses it.

1. **Read the step.** Its entry in [docs/ROADMAP.md](../../../docs/ROADMAP.md) with its "Done when", its part of section 8 of [docs/DESIGN.md](../../../docs/DESIGN.md), and every item in [docs/OPEN-QUESTIONS.md](../../../docs/OPEN-QUESTIONS.md) whose "Blocks" names it.
2. **Settle what the design leaves open.** List each choice the slices cannot be built without: which package, which file format, which input comes first. Ask the maintainer, and write each answer into section 8 before cutting. Done when no slice rests on an unanswered question.
3. **Cut the tracer first.** The first slice is the shortest path through every package the step touches, with the narrowest input that still proves the pieces connect.
4. **Widen it one behaviour at a time.** Each later slice adds one thing a person can see. If its "Shows working" line needs "and", cut it in two. Done when every clause of the step's "Done when" belongs to exactly one slice.
5. **End with the closing slice.** It is blocked by all the others; the `build-slice` skill says what it holds.
6. **Show the maintainer the list:** each slice's title, what it shows working and what blocks it. Wait for a yes.
7. **Create the tickets** in the Jevy project in Linear: one milestone named after the step, one ticket per slice in it, and a "blocked by" link for every dependency. Two slices with no link between them can be built side by side. With no Linear tool in the session, hand the list to the maintainer.

## A ticket

A ticket is the whole brief for a fresh session, written for a reader who has seen nothing else.

- **Title:** what a person can do once it is built.
- **Shows working:** the command or test to run and what it shows.
- **Done when:** the check that says it is finished, taken from the step's "Done when" where a clause applies.
- **Design:** the section it implements, such as §8.2.
- **Left for later:** what the next slices add, so this one stays thin.
