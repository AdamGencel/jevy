# The guard reads the repository as text and runs none of it

The guard and the hooks parse test files and configs with the TypeScript parser and never import or run them. The change under review was written by the agent being checked, and a config is TypeScript, so loading it would run that agent's code inside the check.

## Consequences

- `@jevyjs/cli` does not depend on `@jevyjs/core`, whose loader imports the config. The guard reads its settings from the config's text, and from the base version of it.
- A few rules are written twice, once in each package: the glob rules for `protect`, and the default for `ci.needsReview.pr`. A change to one side must be made on the other.
- A value the parser cannot read as a literal is reported for review, never guessed.
- The check commands in the config's `checks` list are the one thing the hooks run from the repository. The config is a protected path.
