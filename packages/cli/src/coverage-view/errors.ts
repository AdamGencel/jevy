/**
 * Errors raised by `jevy coverage`. Both map to exit code 2: the command
 * could not show the coverage view, which is different from showing one
 * with uncovered pages (exit 0).
 *
 * `@jevyjs/cli` does not depend on `@jevyjs/core`, so these do not extend
 * `JevyError`; they follow the same pattern.
 */
export class CoverageError extends Error {
  public constructor(message: string) {
    super(message);
    this.name = new.target.name;
  }
}

/** The command line is wrong: an unknown flag, or a flag with no value. */
export class CoverageUsageError extends CoverageError {}
