import { readFile, stat } from "node:fs/promises";
import { relative, resolve, sep } from "node:path";
import type { CliResult } from "../cli.js";
import { printable } from "../guard/report.js";
import { mapPages, readAppDir, type AppMap } from "../map/app-router.js";
import { CoverageError, CoverageUsageError } from "./errors.js";
import { parseFingerprints, type TestPages } from "./fingerprints.js";
import { buildCoverage, formatCoverage } from "./view.js";

/** Argument parsing, file reading and exit codes for `jevy coverage`. */

export const COVERAGE_USAGE = `Usage: jevy coverage [--app <dir>] [--fingerprints <file>] [--cwd <dir>]

Lists each page of the app with the tests that visit it, and the pages no
test visits. Nothing from the app is run: its pages are read from file paths.

  --app <dir>            The Next.js App Router directory. Default: app, else
                         src/app.
  --fingerprints <file>  The test fingerprints of the last run. Default:
                         jevy-report/fingerprints.json, which the reporter
                         @jevyjs/playwright/reporter writes beside report.json.
  --cwd <dir>            Run as if started in <dir>.

Run the Playwright tests first: the fingerprints are what they recorded. A
page is a file named page.js, .jsx, .ts or .tsx, and its route is its folders.
Pages under a dynamic segment ([id]), a route group ((shop)) or a parallel
route (@modal) are listed as not mapped yet.

Exit codes: 0 the view was printed, with uncovered pages or without; 2 usage
error, or no app directory or fingerprints file to read.
`;

/** Where Next.js looks for the App Router, in its order. */
const APP_DIRS = ["app", "src/app"] as const;
const DEFAULT_FINGERPRINTS = "jevy-report/fingerprints.json";
const FLAGS = ["--app", "--fingerprints", "--cwd"] as const;
type Flag = (typeof FLAGS)[number];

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

function isFlag(value: string): value is Flag {
  return (FLAGS as readonly string[]).includes(value);
}

/** The flag an argument names (`--app` for `--app=web`) and its inline value. */
function splitArg(arg: string): { flag: string; inline: string | undefined } {
  const eq = arg.indexOf("=");
  return arg.startsWith("--") && eq > 0
    ? { flag: arg.slice(0, eq), inline: arg.slice(eq + 1) }
    : { flag: arg, inline: undefined };
}

/**
 * A flag's value. One that starts with `-` is almost always the next
 * option, taken as the value because the real one was left out; a name that
 * does start with `-` can be written `./-name`. An empty one would silently
 * mean "here".
 */
function checkValue(flag: Flag, value: string | undefined): string {
  if (value === undefined || value === "") {
    throw new CoverageUsageError(`${flag} needs a value`);
  }
  if (value.startsWith("-")) {
    throw new CoverageUsageError(`${flag} must not start with '-': ${value}`);
  }
  return value;
}

/** Parse `jevy coverage` arguments, or return "help". Throws `CoverageUsageError`. */
export function parseCoverageArgs(
  argv: readonly string[],
): CoverageOptions | "help" {
  const values = new Map<Flag, string>();
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index] ?? "";
    if (arg === "--help" || arg === "-h") {
      return "help";
    }
    const { flag, inline } = splitArg(arg);
    if (!isFlag(flag)) {
      throw new CoverageUsageError(
        arg.startsWith("-")
          ? `unknown option '${arg}'`
          : `unexpected argument '${arg}'`,
      );
    }
    if (inline === undefined) {
      index += 1;
    }
    const value = checkValue(flag, inline ?? argv[index]);
    if (values.has(flag)) {
      throw new CoverageUsageError(`${flag} given twice`);
    }
    values.set(flag, value);
  }
  return {
    app: values.get("--app"),
    fingerprints: values.get("--fingerprints"),
    cwd: values.get("--cwd"),
  };
}

async function isDirectory(path: string): Promise<boolean> {
  try {
    return (await stat(path)).isDirectory();
  } catch {
    return false;
  }
}

/** The app directory: `--app`, else the first of `app` and `src/app` that exists. */
async function findAppDir(
  cwd: string,
  app: string | undefined,
): Promise<string> {
  if (app !== undefined) {
    const dir = resolve(cwd, app);
    if (!(await isDirectory(dir))) {
      throw new CoverageError(`--app ${app} is not a directory`);
    }
    return dir;
  }
  for (const name of APP_DIRS) {
    const dir = resolve(cwd, name);
    if (await isDirectory(dir)) {
      return dir;
    }
  }
  throw new CoverageError(
    `no app directory: looked for ${APP_DIRS.join(" and ")} in ${cwd}. Pass --app <dir>. Only the Next.js App Router is read so far`,
  );
}

/**
 * `dir` as the view shows it: relative to the directory the command runs
 * in, with forward slashes, so the output is the same on every machine. A
 * directory outside it starts with `..`; an absolute path would name the
 * machine. (On Windows a directory on another drive has no relative path
 * and is shown in full.)
 */
function shownDir(cwd: string, dir: string): string {
  return relative(cwd, dir).split(sep).join("/");
}

/** The map of the app in `dir`, its files named from where the command runs. */
async function readAppMap(cwd: string, dir: string): Promise<AppMap> {
  const shown = shownDir(cwd, dir);
  const named = (file: string): string =>
    shown === "" ? file : `${shown}/${file}`;
  const { files, links } = await readAppDir(dir);
  const map = mapPages(files, links);
  return {
    pages: map.pages.map((page) => ({ ...page, file: named(page.file) })),
    unmapped: map.unmapped.map(named),
    links: map.links.map(named),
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
): Promise<readonly TestPages[]> {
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
    if (error instanceof CoverageError) {
      return failure(error);
    }
    return failure(new Error(`unexpected error: ${messageOf(error)}`));
  }
}
