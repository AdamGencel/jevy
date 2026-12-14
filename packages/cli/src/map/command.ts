import { resolve } from "node:path";
import type { CliResult } from "../cli.js";
import { parseFlags } from "../flags.js";
import { printable } from "../guard/report.js";
import { MapError, MapUsageError } from "./errors.js";
import { formatMap } from "./format.js";
import { findAppDir, readAppMap } from "./read.js";

/** Argument parsing and exit codes for `jevy map`. */

export const MAP_USAGE = `Usage: jevy map [--app <dir>] [--cwd <dir>]

Lists every page and API endpoint of the app, each with its route and its
file. Nothing from the app is run or opened: the map is read from file paths,
and it is built again on every run. No file is written.

  --app <dir>  The Next.js App Router directory. Default: app, else src/app.
  --cwd <dir>  Run as if started in <dir>.

A page is a file named page.js, .jsx, .ts or .tsx, and an API endpoint a file
named route with one of those endings. The route is the file's folders: [id]
is a dynamic segment, [...slug] a catch-all segment and [[...slug]] an
optional one, and a route group such as (shop) is left out. A file under a
parallel route (@modal), an intercepting route ((..)photo) or a folder name
that cannot be read is listed as not mapped, with the reason. So are
page.md and page.mdx, and a second file that serves what another one serves.

Exit codes: 0 the map was printed; 2 usage error, or an app directory that is
missing or cannot be read.
`;

const FLAGS = ["--app", "--cwd"] as const;

export interface MapOptions {
  /** `--app`, or undefined when `app` or `src/app` is looked for. */
  readonly app: string | undefined;
  readonly cwd: string | undefined;
}

export interface MapDeps {
  /** Directory relative paths are resolved against. */
  readonly cwd: string;
}

function defaultDeps(): MapDeps {
  return { cwd: process.cwd() };
}

/** Parse `jevy map` arguments, or return "help". Throws `MapUsageError`. */
export function parseMapArgs(argv: readonly string[]): MapOptions | "help" {
  const values = parseFlags(
    argv,
    FLAGS,
    (message) => new MapUsageError(message),
  );
  if (values === "help") return "help";
  return { app: values.get("--app"), cwd: values.get("--cwd") };
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function failure(error: unknown): CliResult {
  const usage = error instanceof MapUsageError ? `\n${MAP_USAGE}` : "";
  return {
    code: 2,
    stdout: "",
    // A message can quote a path; on one line and with no control
    // character, it cannot pass for the command's own output.
    stderr: `jevy map: ${printable(messageOf(error))}\n${usage}`,
  };
}

/**
 * Run `jevy map`. Never throws: every failure is exit code 2.
 *
 * The map is built from the files that are there now and printed. It is not
 * stored (DESIGN.md §8.2): a kept copy could only go stale.
 */
export async function runMap(
  argv: readonly string[],
  deps: MapDeps = defaultDeps(),
): Promise<CliResult> {
  try {
    const options = parseMapArgs(argv);
    if (options === "help") {
      return { code: 0, stdout: MAP_USAGE, stderr: "" };
    }
    const cwd = resolve(deps.cwd, options.cwd ?? ".");
    const map = await readAppMap(cwd, await findAppDir(cwd, options.app));
    return { code: 0, stdout: formatMap(map), stderr: "" };
  } catch (error) {
    if (error instanceof MapError) {
      return failure(error);
    }
    return failure(new Error(`unexpected error: ${messageOf(error)}`));
  }
}
