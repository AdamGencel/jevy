import { readFile, stat } from "node:fs/promises";
import { resolve } from "node:path";
import type { CliResult } from "../cli.js";
import { parseFlags } from "../flags.js";
import { printable } from "../guard/report.js";
import { MapError } from "../map/errors.js";
import { findAppDir, readAppMap } from "../map/read.js";
import { CoverageError, CoverageUsageError } from "./errors.js";
import { parseFingerprints, type TestCalls } from "./fingerprints.js";
import { buildCoverage, formatCoverage } from "./view.js";

/** Argument parsing, file reading and exit codes for `jevy coverage`. */

export const COVERAGE_USAGE = `Usage: jevy coverage [--app <dir>] [--fingerprints <file>] [--cwd <dir>]

Lists each page of the app with the tests that visit it, and each API
endpoint with the tests whose pages call it. A page no test visits and an
endpoint no test calls are listed as uncovered. Nothing from the app is run:
its pages and endpoints are read from file paths. \`jevy map\` prints the map
alone, with no test run needed.

  --app <dir>            The Next.js App Router directory. Default: app, else
                         src/app.
  --fingerprints <file>  The test fingerprints of the last run. Default:
                         jevy-report/fingerprints.json, which the reporter
                         @jevyjs/playwright/reporter writes beside report.json.
  --cwd <dir>            Run as if started in <dir>.

Run the Playwright tests first: the fingerprints are what they recorded. A
page is a file named page.js, .jsx, .ts or .tsx, and its route is its folders.
A visited address goes under the route that serves it: /orders/42 under
/orders/[id]. An API endpoint is a file named route.js, .jsx, .ts or .tsx. A
test calls it when one of its pages asks the app for an address the endpoint
serves, by fetch, XMLHttpRequest, a form or a link; the line of the test
starts with the methods it used. A request the test sends itself, with
Playwright's request fixture, is not recorded. A file under a parallel route
(@modal) or an intercepting route ((..)photo) is listed as not mapped.

Exit codes: 0 the view was printed, with uncovered pages or without; 2 usage
error, or an app directory or fingerprints file that is missing or cannot be
read.
`;

const DEFAULT_FINGERPRINTS = "jevy-report/fingerprints.json";
const FLAGS = ["--app", "--fingerprints", "--cwd"] as const;

export interface CoverageOptions {
  /** `--app`, or undefined when `app` or `src/app` is looked for. */
  readonly app: string | undefined;
  readonly fingerprints: string | undefined;
  readonly cwd: string | undefined;
}

export interface CoverageDeps {
  /** Directory relative paths are resolved against. */
  readonly cwd: string;
}

function defaultDeps(): CoverageDeps {
  return { cwd: process.cwd() };
}

/** Parse `jevy coverage` arguments, or return "help". Throws `CoverageUsageError`. */
export function parseCoverageArgs(
  argv: readonly string[],
): CoverageOptions | "help" {
  const values = parseFlags(
    argv,
    FLAGS,
    (message) => new CoverageUsageError(message),
  );
  if (values === "help") return "help";
  return {
    app: values.get("--app"),
    fingerprints: values.get("--fingerprints"),
    cwd: values.get("--cwd"),
  };
}

/**
 * The fingerprints of the last test run. A missing file stops the command:
 * read as "no test visited anything", it would list every page as uncovered
 * when the tests have simply not been run.
 */
async function readFingerprints(
  cwd: string,
  file: string | undefined,
): Promise<readonly TestCalls[]> {
  const path = resolve(cwd, file ?? DEFAULT_FINGERPRINTS);
  const stats = await stat(path).catch(() => undefined);
  if (stats === undefined) {
    throw new CoverageError(
      `no fingerprints at ${path}. Run the Playwright tests first, with @jevyjs/playwright/reporter in the reporter list, or pass --fingerprints <file>`,
    );
  }
  if (!stats.isFile()) {
    throw new CoverageError(`${path} is not a file`);
  }
  return parseFingerprints(await readFile(path, "utf8"));
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function failure(error: unknown): CliResult {
  const usage =
    error instanceof CoverageUsageError ? `\n${COVERAGE_USAGE}` : "";
  return {
    code: 2,
    stdout: "",
    // A message can quote a path or a file's own text; on one line and with
    // no control character, it cannot pass for the command's own output.
    stderr: `jevy coverage: ${printable(messageOf(error))}\n${usage}`,
  };
}

/**
 * Run `jevy coverage`. Never throws: every failure is exit code 2.
 *
 * Exit code 0 whenever the view was printed, uncovered pages included. A
 * project that has just adopted Jevy starts with uncovered pages; the
 * admission check (DESIGN.md §8.3) is the gate, not this command.
 */
export async function runCoverage(
  argv: readonly string[],
  deps: CoverageDeps = defaultDeps(),
): Promise<CliResult> {
  try {
    const options = parseCoverageArgs(argv);
    if (options === "help") {
      return { code: 0, stdout: COVERAGE_USAGE, stderr: "" };
    }
    const cwd = resolve(deps.cwd, options.cwd ?? ".");
    const map = await readAppMap(cwd, await findAppDir(cwd, options.app));
    const tests = await readFingerprints(cwd, options.fingerprints);
    return {
      code: 0,
      stdout: formatCoverage(buildCoverage(map, tests)),
      stderr: "",
    };
  } catch (error) {
    // `MapError`: the app directory could not be found or read.
    if (error instanceof CoverageError || error instanceof MapError) {
      return failure(error);
    }
    return failure(new Error(`unexpected error: ${messageOf(error)}`));
  }
}
