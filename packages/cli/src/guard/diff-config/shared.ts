import ts from "typescript";
import { finding } from "../findings.js";
import { lineOf, normaliseCode, propertyName, unwrap } from "../source.js";
import type { Finding } from "../types.js";

/** What the Jevy and the Playwright comparison both use. */

export interface ConfigFileChange {
  readonly file: string;
  readonly before: string | null;
  readonly after: string | null;
  /**
   * False when this file is not the one core's loader reads in its
   * directory in both versions. Its `toSatisfy.blocking` then decides
   * nothing on its own: `diffLoadedBlocking` compares the files the loader
   * does read. Absent is true.
   */
  readonly loaded?: boolean;
}

export function display(node: ts.Node, sourceFile: ts.SourceFile): string {
  return node.getText(sourceFile).replace(/\s+/g, " ");
}

export function unreadable(
  file: string,
  side: string,
  reason: string,
): Finding {
  return finding({
    file,
    kind: "config-changed",
    message: `${side} version ${reason}`,
  });
}

/**
 * Run one file's comparison, turning anything it throws into a finding.
 *
 * The TypeScript parser and the walks over its tree recurse, so a config
 * nested twenty thousand deep overflows the stack. That must not end the
 * guard: the other files would go unreported. Nothing is known about such a
 * file, so it is reported for review like any other the guard cannot read.
 */
export function analysed(
  file: string,
  compare: () => readonly Finding[],
): readonly Finding[] {
  try {
    return compare();
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    return [
      finding({
        file,
        kind: "config-changed",
        message: `the change could not be analysed (${reason}); review it by hand`,
      }),
    ];
  }
}

export function sameText(change: ConfigFileChange): boolean {
  return change.before === change.after;
}

/** One setting as written: `name: value`, or the shorthand `name`. */
export interface Setting {
  readonly name: string;
  readonly value: ts.Expression;
}

/**
 * Every property named in `names`, anywhere in the file. A shorthand
 * property counts with its name as its value: what it holds is set
 * elsewhere, but that it is there at all is a change.
 */
export function collectSettings(
  sourceFile: ts.SourceFile,
  names: ReadonlySet<string>,
): Setting[] {
  const out: Setting[] = [];
  const visit = (node: ts.Node): void => {
    if (ts.isPropertyAssignment(node)) {
      const name = propertyName(node.name);
      if (name !== null && names.has(name)) {
        out.push({ name, value: node.initializer });
      }
    } else if (
      ts.isShorthandPropertyAssignment(node) &&
      names.has(node.name.text)
    ) {
      out.push({ name: node.name.text, value: node.name });
    }
    ts.forEachChild(node, visit);
  };
  visit(sourceFile);
  return out;
}

/** A `config-changed` finding for each of `keys` whose code differs. */
export function diffSettings(
  file: string,
  before: ts.SourceFile,
  after: ts.SourceFile,
  keys: readonly string[],
): Finding[] {
  const names = new Set<string>(keys);
  const was = collectSettings(before, names);
  const now = collectSettings(after, names);
  const out: Finding[] = [];
  for (const name of keys) {
    const b = was.filter((s) => s.name === name);
    const a = now.filter((s) => s.name === name);
    const bCode = b.map((s) => normaliseCode(s.value, before)).join("\n");
    const aCode = a.map((s) => normaliseCode(s.value, after)).join("\n");
    if (bCode === aCode) {
      continue;
    }
    const first = a[0];
    const bText = b.map((s) => display(s.value, before)).join("; ");
    const aText = a.map((s) => display(s.value, after)).join("; ");
    out.push(
      finding({
        file,
        line: first === undefined ? undefined : lineOf(first.value, after),
        kind: "config-changed",
        message: `${name} changed`,
        before: bText === "" ? undefined : bText,
        after: aText === "" ? undefined : aText,
      }),
    );
  }
  return out;
}

/** The object a name at the top of the file is set to, when it is one. */
function topLevelObject(
  source: ts.SourceFile,
  name: string,
): ts.ObjectLiteralExpression | undefined {
  for (const statement of source.statements) {
    if (!ts.isVariableStatement(statement)) {
      continue;
    }
    for (const declaration of statement.declarationList.declarations) {
      const value =
        declaration.initializer === undefined
          ? undefined
          : unwrap(declaration.initializer);
      if (
        ts.isIdentifier(declaration.name) &&
        declaration.name.text === name &&
        value !== undefined &&
        ts.isObjectLiteralExpression(value)
      ) {
        return value;
      }
    }
  }
  return undefined;
}

/**
 * The objects a config file hands its test runner: what `defineConfig` is
 * given, what the file exports as its default, and `module.exports`. A
 * name is followed to the object the file sets it to.
 */
export function configObjects(
  source: ts.SourceFile,
): ts.ObjectLiteralExpression[] {
  const out = new Set<ts.ObjectLiteralExpression>();
  const add = (expression: ts.Expression | undefined): void => {
    const node = expression === undefined ? undefined : unwrap(expression);
    if (node === undefined) {
      return;
    }
    if (ts.isObjectLiteralExpression(node)) {
      out.add(node);
    } else if (ts.isIdentifier(node)) {
      const object = topLevelObject(source, node.text);
      if (object !== undefined) {
        out.add(object);
      }
    }
  };
  const visit = (node: ts.Node): void => {
    if (
      ts.isCallExpression(node) &&
      ts.isIdentifier(node.expression) &&
      node.expression.text === "defineConfig"
    ) {
      node.arguments.forEach(add);
    } else if (ts.isExportAssignment(node)) {
      add(node.expression);
    } else if (
      ts.isBinaryExpression(node) &&
      node.operatorToken.kind === ts.SyntaxKind.EqualsToken &&
      normaliseCode(node.left, source) === "module . exports"
    ) {
      add(node.right);
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return [...out];
}

/**
 * A spread among the settings (`...shared`) brings settings the guard
 * cannot read, so one that is added, removed or changed is left for
 * review. `objectsOf` names the objects whose properties are settings.
 */
export function diffSpreads(
  file: string,
  before: ts.SourceFile,
  after: ts.SourceFile,
  objectsOf: (source: ts.SourceFile) => readonly ts.ObjectLiteralExpression[],
): Finding[] {
  const spreads = (source: ts.SourceFile): ts.SpreadAssignment[] =>
    objectsOf(source).flatMap((object) =>
      object.properties.filter((property) => ts.isSpreadAssignment(property)),
    );
  const [was, now] = [spreads(before), spreads(after)];
  const codes = (list: ts.SpreadAssignment[], source: ts.SourceFile) =>
    list.map((spread) => normaliseCode(spread, source));
  const [b, a] = [codes(was, before), codes(now, after)];
  if ([...b].sort().join("\u0000") === [...a].sort().join("\u0000")) {
    return [];
  }
  const added = now.find((_, index) => !b.includes(a[index] ?? ""));
  const removed = was.find((_, index) => !a.includes(b[index] ?? ""));
  return [
    finding({
      file,
      line: added === undefined ? undefined : lineOf(added, after),
      kind: "config-changed",
      message:
        "a spread in the config changed; the settings it brings cannot be read, so review them",
      before: removed === undefined ? undefined : display(removed, before),
      after: added === undefined ? undefined : display(added, after),
    }),
  ];
}
