import { runCoverage, type CoverageDeps } from "./coverage-view/command.js";
import { runGuard, type GuardDeps } from "./guard/command.js";
import { hookCrash, runHook } from "./hook/command.js";
import { defaultHookDeps, type HookDeps } from "./hook/deps.js";
import { runMap, type MapDeps } from "./map/command.js";

export interface CliResult {
  readonly code: number;
  readonly stdout: string;
  readonly stderr: string;
}

export interface RunOptions {
  /** Replaces git and the file system for `guard`; tests use it. */
  readonly guard?: GuardDeps;
  /**
   * Replaces parts of what `hook` uses: stdin, the file system, the check
   * runner, the guard, git. What is left out is the real thing, except stdin,
   * which is empty unless given: the executable passes the process's stdin,
   * and a library caller is never made to wait on it.
   */
  readonly hook?: Partial<HookDeps>;
  /** Replaces the working directory for `coverage`; tests use it. */
  readonly coverage?: CoverageDeps;
  /** Replaces the working directory for `map`; tests use it. */
  readonly map?: MapDeps;
}

function help(version: string): string {
  return `jevy ${version}

Usage: jevy <command> [options]

Commands:
  guard     Report tests, config and cached decisions weakened since a base ref.
            Run \`jevy guard --help\` for its options.
  hook      Hooks for a coding agent: block it from finishing while the checks
            or the guard fail, and from editing a protected path.
            Run \`jevy hook --help\` for its subcommands.
  coverage  List each page of the app with the tests that visit it, and the
            pages no test visits. Run the Playwright tests first.
            Run \`jevy coverage --help\` for its options.
  map       List every page and API endpoint of the app, read from its file
            paths. No test run is needed.
            Run \`jevy map --help\` for its options.

Other Jevy commands are not implemented yet.
`;
}

/**
 * Handle `jevy` arguments. `guard`, `hook`, `coverage` and `map` are the
 * product commands so far; anything else other than help or version is an
 * unknown command.
 *
 * `hook` never rejects and never answers exit code 1, whatever goes wrong.
 * The other commands are as they were: an error nobody planned for rejects.
 */
export async function run(
  argv: readonly string[],
  version: string,
  options: RunOptions = {},
): Promise<CliResult> {
  const command = argv[0];

  if (command === undefined || command === "--help" || command === "-h") {
    return { code: 0, stdout: help(version), stderr: "" };
  }

  if (command === "--version" || command === "-v") {
    return { code: 0, stdout: `${version}\n`, stderr: "" };
  }

  if (command === "guard") {
    return options.guard === undefined
      ? runGuard(argv.slice(1))
      : runGuard(argv.slice(1), options.guard);
  }

  if (command === "coverage") {
    return options.coverage === undefined
      ? runCoverage(argv.slice(1))
      : runCoverage(argv.slice(1), options.coverage);
  }

  if (command === "map") {
    return options.map === undefined
      ? runMap(argv.slice(1))
      : runMap(argv.slice(1), options.map);
  }

  if (command === "hook") {
    const hookArgv = argv.slice(1);
    try {
      // `defaultHookDeps` asks for the working directory, which throws when
      // that directory has been deleted. Left to propagate, it would end the
      // process with exit code 1, and Claude Code would carry on unchecked.
      return await runHook(hookArgv, {
        ...defaultHookDeps(),
        ...options.hook,
      });
    } catch (error) {
      return hookCrash(hookArgv, error);
    }
  }

  return {
    code: 1,
    stdout: "",
    stderr: `jevy: unknown command '${command}'\n`,
  };
}
