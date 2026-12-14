import { stat } from "node:fs/promises";
import { relative, resolve, sep } from "node:path";
import { mapApp, readAppDir, type AppMap } from "./app-router.js";
import { MapError } from "./errors.js";

/** Finding the app directory and reading its map, for the commands that print one. */

/** Where Next.js looks for the App Router, in its order. */
const APP_DIRS = ["app", "src/app"] as const;

async function isDirectory(path: string): Promise<boolean> {
  try {
    return (await stat(path)).isDirectory();
  } catch {
    return false;
  }
}

/**
 * The app directory: `app` when given (a command's `--app`), else the first
 * of `app` and `src/app` that exists under `cwd`. Throws `MapError`.
 */
export async function findAppDir(
  cwd: string,
  app: string | undefined,
): Promise<string> {
  if (app !== undefined) {
    const dir = resolve(cwd, app);
    if (!(await isDirectory(dir))) {
      throw new MapError(`--app ${app} is not a directory`);
    }
    return dir;
  }
  for (const name of APP_DIRS) {
    const dir = resolve(cwd, name);
    if (await isDirectory(dir)) {
      return dir;
    }
  }
  throw new MapError(
    `no app directory: looked for ${APP_DIRS.join(" and ")} in ${cwd}. Pass --app <dir>. Only the Next.js App Router is read so far`,
  );
}

/**
 * `dir` as a command shows it: relative to the directory the command runs
 * in, with forward slashes, so the output is the same on every machine. A
 * directory outside it starts with `..`; an absolute path would name the
 * machine. (On Windows a directory on another drive has no relative path
 * and is shown in full.)
 */
function shownDir(cwd: string, dir: string): string {
  return relative(cwd, dir).split(sep).join("/");
}

/** The map of the app in `dir`, its files named from where the command runs. */
export async function readAppMap(cwd: string, dir: string): Promise<AppMap> {
  const shown = shownDir(cwd, dir);
  const named = (file: string): string =>
    shown === "" ? file : `${shown}/${file}`;
  const { files, links } = await readAppDir(dir);
  const map = mapApp(files, links);
  return {
    pages: map.pages.map((page) => ({ ...page, file: named(page.file) })),
    endpoints: map.endpoints.map((one) => ({ ...one, file: named(one.file) })),
    unmapped: map.unmapped.map((one) => ({ ...one, file: named(one.file) })),
    links: map.links.map(named),
  };
}
