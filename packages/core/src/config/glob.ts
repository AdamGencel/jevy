import type { ResolvedJevyConfig } from "../config.js";
import { ConfigError } from "../errors.js";
import { isRecord } from "../guards.js";
import { readStringList, rejectUnknown } from "./read.js";

/**
 * Readers for `protect` and `guard`: the lists of globs the guard and the
 * hooks match. The CLI holds the matching rule in `guard/glob.ts`.
 */

export function readGuard(value: unknown): ResolvedJevyConfig["guard"] {
  if (value === undefined) return { tests: null };
  if (!isRecord(value)) throw new ConfigError("guard must be an object");
  rejectUnknown(value, ["tests"], "guard");
  const tests = readGlobList(value["tests"], "guard.tests");
  // An empty list would compare no file as a test, which reads as "nothing
  // was weakened". Leaving the key out is how a project asks for the default.
  if (tests?.length === 0) {
    throw new ConfigError("guard.tests must list at least one glob");
  }
  return { tests };
}

/**
 * A list of globs, or null when the key is absent. The guard reads these
 * lists from the source text and matches them itself, so the loader only
 * refuses what that matcher cannot honour. A glob that silently matched
 * nothing would leave a path unprotected with no sign of it.
 */
export function readGlobList(
  value: unknown,
  path: string,
): readonly string[] | null {
  if (value === undefined) return null;
  const globs = readStringList(value, path);
  globs.forEach((glob, index) => {
    assertGlob(glob, `${path}[${String(index)}]`);
  });
  return globs;
}

/**
 * Upper bound on the patterns one glob may expand to. `{a,b}{c,d}...`
 * doubles with every group. The guard's matcher has the same bound.
 */
const MAX_GLOB_ALTERNATIVES = 256;

type GlobAlternatives =
  | { readonly ok: true; readonly alternatives: readonly string[] }
  | { readonly ok: false; readonly problem: string };

/**
 * Whether `text` starts or ends with whitespace. A space inside a name
 * (`my docs`) is a real name; `{a, b}` and `tests /x` are slips that name
 * no file, so the glob would match nothing.
 */
function hasEdgeSpace(text: string): boolean {
  return text !== text.trim();
}

/** Expand `{a,b}` groups into every plain pattern they stand for. */
function expandGlobBraces(glob: string): GlobAlternatives {
  let alternatives: readonly string[] = [""];
  let rest = glob;
  for (;;) {
    const open = rest.indexOf("{");
    const close = rest.indexOf("}");
    if (open === -1 && close === -1) {
      return { ok: true, alternatives: alternatives.map((a) => a + rest) };
    }
    if (open === -1 || close < open) {
      return { ok: false, problem: "has unbalanced braces" };
    }
    const body = rest.slice(open + 1, close);
    if (body.includes("{")) {
      return { ok: false, problem: "must not nest braces" };
    }
    const head = rest.slice(0, open);
    const options = body.split(",");
    if (options.some(hasEdgeSpace)) {
      return {
        ok: false,
        problem:
          "must not have whitespace at the start or end of a brace alternative",
      };
    }
    if (alternatives.length * options.length > MAX_GLOB_ALTERNATIVES) {
      return {
        ok: false,
        problem: `expands to more than ${String(MAX_GLOB_ALTERNATIVES)} alternatives`,
      };
    }
    alternatives = alternatives.flatMap((a) =>
      options.map((option) => a + head + option),
    );
    rest = rest.slice(close + 1);
  }
}

/**
 * What is wrong with one alternative of an expanded glob, or null. Where the
 * glob starts is judged on the first segment after expansion: `{!a,b}`,
 * `./!a` and `./C:x` each put a `!` or a drive letter first without the glob
 * itself starting with one.
 */
function globAlternativeProblem(alternative: string): string | null {
  const segments = alternative
    .split("/")
    .filter((segment) => segment !== "" && segment !== ".");
  const first = segments[0] ?? "";
  if (alternative.startsWith("/") || /^[A-Za-z]:/.test(first)) {
    return "must be relative to the config file";
  }
  if (first.startsWith("!")) {
    return "must not start with '!': negated globs are not supported";
  }
  if (segments.includes("..")) return "must stay inside the project";
  if (segments.some(hasEdgeSpace)) {
    return "must not have whitespace at the start or end of a path segment";
  }
  if (segments.some((segment) => segment !== "**" && segment.includes("**"))) {
    return "must use ** as a whole path segment";
  }
  return segments.length === 0 ? "names no path" : null;
}

/** What is wrong with `glob`, or null when the guard's matcher honours it. */
function globProblem(glob: string): string | null {
  if (glob !== glob.trim()) return "must not start or end with whitespace";
  if (glob.includes("\\")) return "must use forward slashes";
  if (glob.includes("[") || glob.includes("]")) {
    return "must not use a character class ([...]): use ? for one character";
  }
  if (/[@+?*!]\(/.test(glob)) {
    return "must not use an extended glob group such as @(a|b): use {a,b}";
  }
  if (glob.includes("|")) {
    return "must not contain '|': use {a,b} for alternatives";
  }
  const expanded = expandGlobBraces(glob);
  if (!expanded.ok) return expanded.problem;
  for (const alternative of expanded.alternatives) {
    const problem = globAlternativeProblem(alternative);
    if (problem !== null) return problem;
  }
  return null;
}

/**
 * Throws for a glob the guard could not honour.
 *
 * The guard's matcher is `checkGlob` in `@jevyjs/cli` (`guard/glob.ts`). The
 * CLI must not depend on core and core cannot import the CLI, so the rule is
 * written twice on purpose, here and there. The two must refuse exactly the
 * same globs: a glob accepted here and refused there would make the guard
 * and the hooks fail on a config that loads. The table of globs in
 * `config.test.ts` and in the CLI's `glob.test.ts` holds the two together.
 * Change one and you change the other.
 *
 * The matcher reads a glob as literal segments, `*` and `?` within a segment,
 * `**` as a whole segment, and `{a,b}`. Syntax another glob library gives a
 * meaning to (`[ab]`, `@(a|b)`, `!x`) is refused, because read as literal
 * text it would match nothing.
 */
function assertGlob(glob: string, path: string): void {
  const problem = globProblem(glob);
  if (problem !== null) throw new ConfigError(`${path} ${problem}`);
}
