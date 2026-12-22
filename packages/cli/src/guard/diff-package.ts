import ts from "typescript";
import { finding, sortFindings } from "./findings.js";
import { lineOf, propertyName } from "./source.js";
import type { Finding } from "./types.js";

/**
 * Compares the scripts of two versions of a `package.json`. CI runs the
 * checks through them (`npm test`), so a `test` script changed to `true`
 * turns every test off without touching a test file.
 *
 * A script is read as text and never run. The guard only says a script can
 * no longer fail when the shell grammar it reads leaves no doubt; any other
 * change is left for review.
 */

export interface PackageJsonChange {
  readonly file: string;
  readonly before: string | null;
  readonly after: string | null;
}

/** Script names that run a check, whatever else the package has. */
const CHECK_NAME =
  /^(test|e2e|lint|typecheck|type-check|check|ci|verify|guard)$/;

/**
 * Names that may run one: the `pre` and `post` hooks of those, and their
 * variants (`test:e2e`, `lint-ci`). Many only tidy up or report
 * (`posttest: "kill-port 3000 || true"`, `test:report`), so a change to one
 * is for review unless a check script runs it.
 */
const MAYBE_CHECK =
  /^(pre|post)?(test|e2e|lint|typecheck|type-check|check|ci|verify|guard)([:._-].*)?$/;

/** Programs that run a script of the package by its name. */
const RUNNERS = new Set([
  "npm",
  "pnpm",
  "yarn",
  "bun",
  "run-s",
  "run-p",
  "npm-run-all",
  "turbo",
]);

/** Commands that end with status 0 whatever happens. */
const NEVER_FAILS = /^(true|:|exit 0|echo(\s.*)?)$/;
/** Commands that can end the script before its last part runs. */
const ENDS_EARLY = /^(exit|return|kill|set)(\s|$)/;

type Operator = "&&" | "||" | ";";

interface Shell {
  readonly commands: readonly string[];
  /** `operators[i]` stands between `commands[i]` and `commands[i + 1]`. */
  readonly operators: readonly Operator[];
}

/** Take one pair of parentheses off a command wrapped whole in them. */
function unwrapped(command: string): string {
  const text = command.trim();
  if (!text.startsWith("(") || !text.endsWith(")")) {
    return text;
  }
  const inner = text.slice(1, -1);
  return /[()]/.test(inner) ? text : inner.trim();
}

/**
 * Split a script at `&&`, `||` and `;` outside quotes. Null when it uses
 * anything else the shell gives meaning to (a pipe, a redirect, a
 * substitution, a subshell): the guard does not work those out.
 */
function readShell(script: string): Shell | null {
  const commands: string[] = [];
  const operators: Operator[] = [];
  let current = "";
  let quote: string | null = null;
  const text = unwrapped(script);
  for (let i = 0; i < text.length; i += 1) {
    const char = text.charAt(i);
    const pair = text.slice(i, i + 2);
    if (quote !== null) {
      current += char;
      if (char === "\\" && quote === '"') {
        current += text.charAt(i + 1);
        i += 1;
      } else if (char === quote) {
        quote = null;
      }
    } else if (char === "'" || char === '"') {
      quote = char;
      current += char;
    } else if (pair === "&&" || pair === "||") {
      commands.push(current.trim());
      operators.push(pair);
      current = "";
      i += 1;
    } else if (char === ";") {
      commands.push(current.trim());
      operators.push(";");
      current = "";
    } else if ("|&<>()`$\\{}\n".includes(char)) {
      return null;
    } else {
      current += char;
    }
  }
  if (quote !== null) {
    return null;
  }
  commands.push(current.trim());
  return { commands, operators };
}

/**
 * True when the script ends with status 0 whatever its commands do: `true`,
 * `echo skipped`, `vitest run || true`, `vitest run; exit 0`. False when
 * it can fail, and when the guard cannot tell.
 */
export function cannotFail(script: string): boolean {
  const shell = readShell(script);
  if (shell === null) {
    return false;
  }
  // The lists between `;`, each a run of commands joined by `&&` and `||`.
  const lists: { command: string; operator: Operator | null }[][] = [[]];
  shell.commands.forEach((command, index) => {
    const operator = index === 0 ? null : (shell.operators[index - 1] ?? null);
    if (operator === ";") {
      lists.push([]);
    }
    lists[lists.length - 1]?.push({
      command,
      operator: operator === ";" ? null : operator,
    });
  });
  const filled = lists.filter((list) => list.some((c) => c.command !== ""));
  const last = filled[filled.length - 1];
  if (last === undefined) {
    // An empty script runs nothing and ends with status 0.
    return true;
  }
  // `a; b` ends with the status of `b`: only the last list decides, unless
  // an earlier one can end the script first.
  const earlier = filled.slice(0, -1).flat();
  if (earlier.some((c) => ENDS_EARLY.test(c.command))) {
    return false;
  }
  // `&&` and `||` bind alike and group from the left.
  let safe = false;
  for (const { command, operator } of last) {
    const never = NEVER_FAILS.test(command);
    safe =
      operator === null
        ? never
        : operator === "&&"
          ? safe && never
          : safe || never;
  }
  return safe;
}

type Scripts = ReadonlyMap<string, unknown>;

/** Every script of a `package.json`, or null when it cannot be read. */
function readScripts(text: string): Scripts | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return null;
  }
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    return null;
  }
  const scripts: unknown = (parsed as { scripts?: unknown }).scripts;
  return typeof scripts !== "object" || scripts === null
    ? new Map()
    : new Map(Object.entries(scripts));
}

/** The scripts of the package that `command` runs by name: `npm run unit`. */
function scriptsRun(command: string, scripts: Scripts): string[] {
  return command.split(/&&|\|\||;/).flatMap((part) => {
    const [program, ...words] = part.trim().split(/\s+/);
    return program !== undefined && RUNNERS.has(program)
      ? words.filter((word) => !word.startsWith("-") && scripts.has(word))
      : [];
  });
}

/**
 * The scripts with a check's name, and every script one of them runs,
 * directly or through another. Only the first kind surely checks: `test`
 * may also run `clean`, and the guard cannot tell that from `unit`.
 */
function runByChecks(scripts: Scripts): Set<string> {
  const out = new Set([...scripts.keys()].filter((n) => CHECK_NAME.test(n)));
  const queue = [...out];
  for (let name = queue.pop(); name !== undefined; name = queue.pop()) {
    const command = scripts.get(name);
    for (const next of typeof command === "string"
      ? scriptsRun(command, scripts)
      : []) {
      if (!out.has(next)) {
        out.add(next);
        queue.push(next);
      }
    }
  }
  return out;
}

/** The line of a script in the file, or undefined when it cannot be found. */
function scriptLine(text: string, name: string): number | undefined {
  try {
    const source = ts.parseJsonText("package.json", text);
    const root = source.statements[0]?.expression;
    if (root === undefined || !ts.isObjectLiteralExpression(root)) {
      return undefined;
    }
    const member = (
      object: ts.ObjectLiteralExpression,
      key: string,
    ): ts.PropertyAssignment | undefined =>
      object.properties.find(
        (property): property is ts.PropertyAssignment =>
          ts.isPropertyAssignment(property) &&
          propertyName(property.name) === key,
      );
    const scripts = member(root, "scripts")?.initializer;
    const script =
      scripts !== undefined && ts.isObjectLiteralExpression(scripts)
        ? member(scripts, name)
        : undefined;
    return script === undefined ? undefined : lineOf(script, source);
  } catch {
    return undefined;
  }
}

function listed(names: readonly string[]): string {
  const last = names[names.length - 1] ?? "";
  return names.length < 2
    ? last
    : `${names.slice(0, -1).join(", ")} and ${last}`;
}

function shown(value: unknown): string {
  return typeof value === "string" ? value : JSON.stringify(value);
}

function scriptFinding(
  file: string,
  script: { readonly name: string; readonly sure: boolean },
  before: unknown,
  after: unknown,
  head: string,
): Finding | null {
  const { name } = script;
  if (before === after) {
    return null;
  }
  if (after === undefined) {
    return finding({
      file,
      kind: "check-script-changed",
      message: `script "${name}" removed; review that its checks still run`,
      before: shown(before),
    });
  }
  const could = typeof before !== "string" || !cannotFail(before);
  const can = typeof after !== "string" || !cannotFail(after);
  if (!could) {
    // It could not fail before either: nothing was lost.
    return null;
  }
  const texts = { before: shown(before), after: shown(after) };
  const line = scriptLine(head, name);
  if (can) {
    return finding({
      file,
      line,
      kind: "check-script-changed",
      message: `script "${name}" changed; review that it still runs the same checks`,
      ...texts,
    });
  }
  return script.sure
    ? finding({
        file,
        line,
        kind: "check-script-disabled",
        message: `script "${name}" can no longer fail: it is now ${JSON.stringify(after)} (was ${JSON.stringify(before)})`,
        ...texts,
      })
    : finding({
        file,
        line,
        kind: "check-script-changed",
        message: `script "${name}" can no longer fail; review whether a check ran through it`,
        ...texts,
      });
}

function comparePackageJson(change: PackageJsonChange): readonly Finding[] {
  const { file } = change;
  if (change.before === null || change.before === change.after) {
    return [];
  }
  const was = readScripts(change.before);
  if (was === null) {
    return [];
  }
  const run = runByChecks(was);
  const watched = [...was.keys()]
    .filter((name) => run.has(name) || MAYBE_CHECK.test(name))
    .sort();
  if (watched.length === 0) {
    return [];
  }
  const names = listed(watched);
  const scripts = watched.length === 1 ? "script" : "scripts";
  if (change.after === null) {
    return [
      finding({
        file,
        kind: "check-script-changed",
        message: `package.json removed, with its ${scripts} ${names}; review that their checks still run`,
      }),
    ];
  }
  const now = readScripts(change.after);
  if (now === null) {
    return [
      finding({
        file,
        kind: "check-script-changed",
        message: `package.json can no longer be read, so its ${scripts} ${names} cannot be compared`,
      }),
    ];
  }
  const head = change.after;
  return sortFindings(
    watched.flatMap((name) => {
      const found = scriptFinding(
        file,
        { name, sure: CHECK_NAME.test(name) },
        was.get(name),
        now.get(name),
        head,
      );
      return found === null ? [] : [found];
    }),
  );
}

/** Findings for one `package.json`. Never throws. */
export function diffPackageJson(change: PackageJsonChange): readonly Finding[] {
  try {
    return comparePackageJson(change);
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    return [
      finding({
        file: change.file,
        kind: "check-script-changed",
        message: `the change could not be analysed (${reason}); review its scripts by hand`,
      }),
    ];
  }
}
