/**
 * Errors raised while the app map is read. Both map to exit code 2 in
 * `jevy map` and in `jevy coverage`: the command could not show the map.
 *
 * `@jevyjs/cli` does not depend on `@jevyjs/core`, so these do not extend
 * `JevyError`; they follow the same pattern.
 */
export class MapError extends Error {
  public constructor(message: string) {
    super(message);
    this.name = new.target.name;
  }
}

/** The command line is wrong: an unknown flag, or a flag with no value. */
export class MapUsageError extends MapError {}
