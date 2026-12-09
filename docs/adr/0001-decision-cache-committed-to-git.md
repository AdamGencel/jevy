# The decision cache is committed to git

A decider's answer is stored as a record in the repository: by default under `.jevy/decisions/`, one JSON Lines file per spec. CI replays the records and calls no model, so a run costs nothing and gives the same result every time, and a change that matters is a miss, never a guess.

## Consequences

- Records are public to everyone who can read the repo, so secrets and personal data are redacted before anything is written.
- A new or changed record shows up in a pull request as a diff, which is what lets the guard compare records between two commits.
- A project that wants its records elsewhere implements `DecisionStore`.
