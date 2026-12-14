/**
 * The flags of a command whose every flag takes one value: `--app web`, or
 * `--app=web`. `jevy coverage` and `jevy map` read their arguments with it.
 */

/** The flag an argument names (`--app` for `--app=web`) and its inline value. */
function splitArg(arg: string): { flag: string; inline: string | undefined } {
  const eq = arg.indexOf("=");
  return arg.startsWith("--") && eq > 0
    ? { flag: arg.slice(0, eq), inline: arg.slice(eq + 1) }
    : { flag: arg, inline: undefined };
}

/**
 * A flag's value, or what is wrong with it. One that starts with `-` is
 * almost always the next option, taken as the value because the real one
 * was left out; a name that does start with `-` can be written `./-name`.
 * An empty one would silently mean "here".
 */
function fault(flag: string, value: string | undefined): string | undefined {
  if (value === undefined || value === "") return `${flag} needs a value`;
  if (value.startsWith("-")) return `${flag} must not start with '-': ${value}`;
  return undefined;
}

/**
 * Read `argv` as a list of `flags`, each with a value, or return "help" for
 * `--help` or `-h`. Anything else is a usage error, which `usageError` makes
 * from the message, so each command throws its own kind.
 */
export function parseFlags<Flag extends string>(
  argv: readonly string[],
  flags: readonly Flag[],
  usageError: (message: string) => Error,
): ReadonlyMap<Flag, string> | "help" {
  const isFlag = (value: string): value is Flag =>
    (flags as readonly string[]).includes(value);
  const values = new Map<Flag, string>();
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index] ?? "";
    if (arg === "--help" || arg === "-h") return "help";
    const { flag, inline } = splitArg(arg);
    if (!isFlag(flag)) {
      throw usageError(
        arg.startsWith("-")
          ? `unknown option '${arg}'`
          : `unexpected argument '${arg}'`,
      );
    }
    if (inline === undefined) index += 1;
    const value = inline ?? argv[index];
    const wrong = fault(flag, value);
    if (wrong !== undefined || value === undefined) {
      throw usageError(wrong ?? `${flag} needs a value`);
    }
    if (values.has(flag)) throw usageError(`${flag} given twice`);
    values.set(flag, value);
  }
  return values;
}
