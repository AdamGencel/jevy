# The agents run inside the developer's coding agent

Decided 23 Nov 2026 (open question 9).

Jevy's planner, generator and healer are agent definitions and a tool server. They run inside the developer's coding agent, as Playwright's do, and in that agent's headless mode in CI. In CI they only propose.

The checks that gate a merge need no agent and no model: tests in replay, the guard and the admission check. Repairing a locator needs a single decider question. An agent's output never decides whether a merge is allowed.

A built-in runner for teams with no coding agent in CI is a later option. The agents are definitions and a tool server, so it can be added without changing them.
