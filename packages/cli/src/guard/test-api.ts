import ts from "typescript";
import { finding } from "./findings.js";
import { isFunctionLike, lineOf, stringValue, unwrap } from "./source.js";
import type { Finding } from "./types.js";

/**
 * Where a test file's `test`, `it`, `describe` and `expect` come from, and
 * the comparison of two versions of that.
 *
 * Every other rule of the guard reads `expect(x).toBe(1)` as a check. It is
 * one only while `expect` is the framework's: imported from `./quiet`, or
 * defined in the file as a function that does nothing, the same line checks
 * nothing and no test body changed. So a change of source is reported.
 *
 * Only a name the file defines from nothing it imports is a weakening. One
 * built from an import (`base.extend({…})`, a helper handed `base`) may be
 * fine, and the guard does not read the other file, so it is for review.
 */

const API_NAMES = ["test", "it", "describe", "expect"] as const;

/** Modules whose `test` and `expect` are a test framework's own. */
const FRAMEWORKS = new Set([
  "@playwright/test",
  "@jevyjs/playwright",
  "vitest",
  "@jest/globals",
  "node:test",
  "bun:test",
]);

/**
 * The objects a write to which sets a global of the test process. `window`
 * and `self` are not among them: in a test file they are the browser's,
 * inside `page.evaluate`.
 */
const GLOBAL_OBJECTS = new Set(["globalThis", "global"]);

const GLOBAL = "the framework's global";

export type ApiSource =
  /** Not declared in the file: the global the test runner provides. */
  | { readonly from: "global" }
  /** Imported, or required, from `module`, as its export `imported`. */
  | {
      readonly from: "module";
      readonly module: string;
      readonly imported?: string;
      readonly line: number;
    }
  /** Declared in the file from something another module or the runner provides. */
  | { readonly from: "built"; readonly module: string; readonly line: number }
  /** Declared in the file from nothing the guard can trace to a module. */
  | { readonly from: "file"; readonly line: number };

/** One place inside the file's code where an API name is taken over. */
export interface Takeover {
  readonly name: string;
  readonly line: number;
  /**
   * A declaration in a function or block from nothing the file imports, one
   * built from an import (for review), or a write to the name.
   */
  readonly how: "declared" | "built" | "assigned";
  /** For "built": the module it is built from. */
  readonly module?: string;
}

export interface TestApi {
  readonly sources: ReadonlyMap<string, ApiSource>;
  readonly takeovers: readonly Takeover[];
  /** Matchers the file defines with `expect.extend`. */
  readonly customMatchers: ReadonlySet<string>;
}

export const NO_API: TestApi = {
  sources: new Map(),
  takeovers: [],
  customMatchers: new Set(),
};

function isApiName(name: string): boolean {
  return (API_NAMES as readonly string[]).includes(name);
}

/** The module of `require("x")` or `await import("x")`, or null. */
function loadedModule(expression: ts.Expression): string | null {
  let node = unwrap(expression);
  // `require("x").expect` and `(await import("x")).default` load `x` too.
  while (
    ts.isPropertyAccessExpression(node) ||
    ts.isElementAccessExpression(node)
  ) {
    node = unwrap(node.expression);
  }
  if (ts.isAwaitExpression(node)) {
    node = unwrap(node.expression);
  }
  if (!ts.isCallExpression(node)) {
    return null;
  }
  const callee = node.expression;
  const loads =
    callee.kind === ts.SyntaxKind.ImportKeyword ||
    (ts.isIdentifier(callee) && callee.text === "require");
  const arg = node.arguments[0];
  return loads && arg !== undefined ? stringValue(arg) : null;
}

/** The name an expression starts from: `base` in `base.extend({}).extend({})`. */
function rootName(expression: ts.Expression): string | null {
  let node = unwrap(expression);
  for (;;) {
    if (ts.isIdentifier(node)) {
      return node.text;
    }
    if (
      ts.isPropertyAccessExpression(node) ||
      ts.isElementAccessExpression(node) ||
      ts.isCallExpression(node) ||
      ts.isAwaitExpression(node)
    ) {
      node = unwrap(node.expression);
    } else {
      return null;
    }
  }
}

function boundNames(name: ts.BindingName): string[] {
  if (ts.isIdentifier(name)) {
    return [name.text];
  }
  return name.elements.flatMap((element) =>
    ts.isOmittedExpression(element) ? [] : boundNames(element.name),
  );
}

/** A local name, with the export it is taken from when the binding says. */
type BoundExport = readonly [local: string, exported: string | undefined];

/** Each local name a binding gives, with the export it is taken from. */
function boundExports(name: ts.BindingName): BoundExport[] {
  const plain = (binding: ts.BindingName): BoundExport[] =>
    boundNames(binding).map((local) => [local, undefined]);
  if (!ts.isObjectBindingPattern(name)) {
    return plain(name);
  }
  return name.elements.flatMap((element): BoundExport[] => {
    const key = element.propertyName;
    if (!ts.isIdentifier(element.name)) {
      return plain(element.name);
    }
    const exported =
      key === undefined
        ? element.name.text
        : ts.isIdentifier(key) || ts.isStringLiteral(key)
          ? key.text
          : undefined;
    return [[element.name.text, exported]];
  });
}

/** The modules the file's imports and requires bind each name to. */
function importedNames(sourceFile: ts.SourceFile): Map<string, ApiSource> {
  const out = new Map<string, ApiSource>();
  const add = (
    name: string,
    module: string,
    at: ts.Node,
    imported?: string,
  ): void => {
    out.set(name, {
      from: "module",
      module,
      ...(imported === undefined ? {} : { imported }),
      line: lineOf(at, sourceFile),
    });
  };
  for (const statement of sourceFile.statements) {
    if (ts.isImportDeclaration(statement)) {
      const module = stringValue(statement.moduleSpecifier);
      const clause = statement.importClause;
      // A type-only import binds no value: the name is still the global.
      if (
        module === null ||
        clause === undefined ||
        clause.phaseModifier === ts.SyntaxKind.TypeKeyword
      ) {
        continue;
      }
      if (clause.name !== undefined) {
        add(clause.name.text, module, statement, "default");
      }
      const bindings = clause.namedBindings;
      if (bindings !== undefined && ts.isNamespaceImport(bindings)) {
        add(bindings.name.text, module, statement);
      } else {
        bindings?.elements.forEach((element) => {
          if (!element.isTypeOnly) {
            const exported = (element.propertyName ?? element.name).text;
            add(element.name.text, module, statement, exported);
          }
        });
      }
    } else if (ts.isVariableStatement(statement)) {
      for (const declaration of statement.declarationList.declarations) {
        const module =
          declaration.initializer === undefined
            ? null
            : loadedModule(declaration.initializer);
        if (module !== null) {
          boundExports(declaration.name).forEach(([name, exported]) => {
            add(name, module, statement, exported);
          });
        }
      }
    }
  }
  return out;
}

/** What the file declares at its top level, other than by import: name to its code. */
function topLevelDeclared(sourceFile: ts.SourceFile): Map<string, ts.Node> {
  const out = new Map<string, ts.Node>();
  for (const statement of sourceFile.statements) {
    if (ts.isVariableStatement(statement)) {
      for (const declaration of statement.declarationList.declarations) {
        const { initializer } = declaration;
        if (initializer === undefined || loadedModule(initializer) === null) {
          boundNames(declaration.name).forEach((name) =>
            out.set(name, initializer ?? declaration),
          );
        }
      }
    } else if (
      (ts.isFunctionDeclaration(statement) ||
        ts.isClassDeclaration(statement)) &&
      statement.name !== undefined
    ) {
      out.set(statement.name.text, statement);
    }
  }
  return out;
}

/** Every name `code` reads: not a property name, a declared name or a type. */
function namesRead(code: ts.Node): string[] {
  const out: string[] = [];
  const visit = (node: ts.Node): void => {
    if (ts.isTypeNode(node)) {
      return;
    }
    if (ts.isIdentifier(node)) {
      const { parent } = node;
      const isName =
        (ts.isPropertyAccessExpression(parent) && parent.name === node) ||
        (ts.isPropertyAssignment(parent) && parent.name === node) ||
        (ts.isMethodDeclaration(parent) && parent.name === node) ||
        ((ts.isVariableDeclaration(parent) ||
          ts.isParameter(parent) ||
          ts.isFunctionDeclaration(parent) ||
          ts.isBindingElement(parent)) &&
          parent.name === node);
      if (!isName) {
        out.push(node.text);
      }
      return;
    }
    ts.forEachChild(node, visit);
  };
  visit(code);
  return out;
}

/** What the reader knows of one file while it traces names to modules. */
interface Tracer {
  readonly imports: ReadonlyMap<string, ApiSource>;
  readonly declared: ReadonlyMap<string, ts.Node>;
  /** Every name the file binds as a parameter. */
  readonly parameters: ReadonlySet<string>;
}

/**
 * The module `code` gets something from, if it reads any name that leads
 * to one: an import, the runner's own global, or a top-level name of the
 * file that does (`const dbTest = base.extend({})`).
 */
function moduleBehind(
  code: ts.Node,
  tracer: Tracer,
  seen: Set<string> = new Set(),
): string | null {
  for (const name of namesRead(code)) {
    const imported = tracer.imports.get(name);
    if (imported?.from === "module") {
      return imported.module;
    }
    const own = tracer.declared.get(name);
    if (own === undefined) {
      if (isApiName(name)) {
        return GLOBAL;
      }
    } else if (!seen.has(name)) {
      seen.add(name);
      const behind = moduleBehind(own, tracer, seen);
      if (behind !== null) {
        return behind;
      }
    }
  }
  return null;
}

/**
 * Where a declaration with this code gets its value: a module the file
 * loads here, something built from a name another module or the runner
 * provides, or the file itself. Null when it comes from a parameter
 * (`const { expect } = context`), which the guard cannot place.
 */
function declaredSource(
  code: ts.Node | undefined,
  tracer: Tracer,
  line: number,
): ApiSource | null {
  const expression =
    code !== undefined && ts.isExpression(code) ? code : undefined;
  const loaded = expression === undefined ? null : loadedModule(expression);
  if (loaded !== null) {
    return { from: "module", module: loaded, line };
  }
  const root = expression === undefined ? null : rootName(expression);
  if (root !== null && tracer.parameters.has(root)) {
    return null;
  }
  // `const { expect } = globalThis` is the runner's global under its name.
  if (root !== null && GLOBAL_OBJECTS.has(root)) {
    return { from: "global" };
  }
  const module = code === undefined ? null : moduleBehind(code, tracer);
  return module === null
    ? { from: "file", line }
    : { from: "built", module, line };
}

/** The name a write to a global object's property sets, or null. */
function globalProperty(target: ts.Expression): string | null {
  const node = unwrap(target);
  const object =
    ts.isPropertyAccessExpression(node) || ts.isElementAccessExpression(node)
      ? unwrap(node.expression)
      : null;
  if (
    object === null ||
    !ts.isIdentifier(object) ||
    !GLOBAL_OBJECTS.has(object.text)
  ) {
    return null;
  }
  return ts.isPropertyAccessExpression(node)
    ? node.name.text
    : ts.isElementAccessExpression(node)
      ? stringValue(node.argumentExpression)
      : null;
}

/** The plain names a destructuring assignment writes: `({ expect } = quiet)`. */
function destructuredTargets(target: ts.Expression): string[] {
  const node = unwrap(target);
  if (ts.isIdentifier(node)) {
    return [node.text];
  }
  if (ts.isArrayLiteralExpression(node)) {
    return node.elements.flatMap((element) => destructuredTargets(element));
  }
  if (!ts.isObjectLiteralExpression(node)) {
    return [];
  }
  return node.properties.flatMap((property) =>
    ts.isShorthandPropertyAssignment(property)
      ? [property.name.text]
      : ts.isPropertyAssignment(property)
        ? destructuredTargets(property.initializer)
        : [],
  );
}

const ASSIGNMENTS = new Set([
  ts.SyntaxKind.EqualsToken,
  ts.SyntaxKind.BarBarEqualsToken,
  ts.SyntaxKind.AmpersandAmpersandEqualsToken,
  ts.SyntaxKind.QuestionQuestionEqualsToken,
]);

/** The names a call puts on the global object, as Vitest and `Object` can. */
function globalsSetBy(call: ts.CallExpression): string[] {
  const callee = unwrap(call.expression);
  if (!ts.isPropertyAccessExpression(callee)) {
    return [];
  }
  const [first, second] = call.arguments;
  const method = callee.name.text;
  if (method === "stubGlobal") {
    const name = first === undefined ? null : stringValue(first);
    return name === null ? [] : [name];
  }
  const onObject =
    ts.isIdentifier(callee.expression) && callee.expression.text === "Object";
  const target = first === undefined ? null : unwrap(first);
  if (
    !onObject ||
    target === null ||
    !ts.isIdentifier(target) ||
    !GLOBAL_OBJECTS.has(target.text) ||
    second === undefined
  ) {
    return [];
  }
  if (method === "defineProperty") {
    const name = stringValue(second);
    return name === null ? [] : [name];
  }
  const source = unwrap(second);
  if (method !== "assign" || !ts.isObjectLiteralExpression(source)) {
    return [];
  }
  return source.properties.flatMap((property) =>
    property.name !== undefined && ts.isIdentifier(property.name)
      ? [property.name.text]
      : [],
  );
}

/** Members a call on `test`, `it` or `describe` goes through. */
const TEST_MEMBERS = new Set([
  "skip",
  "only",
  "each",
  "for",
  "describe",
  "fixme",
  "fail",
  "fails",
  "todo",
  "concurrent",
  "sequential",
  "serial",
  "parallel",
  "step",
  "skipIf",
  "runIf",
  "beforeEach",
  "afterEach",
  "beforeAll",
  "afterAll",
  "extend",
  "use",
  "slow",
  "info",
]);

/**
 * True when `call` uses `name` the way the test API is used: `test("t",
 * () => {})`, `test.skip(…)`, `expect(x).toBe(1)`, `expect.soft(x)`. A
 * variable that happens to be called `test` (a row of a table, a predicate)
 * is read or called in other ways.
 */
function isApiUse(call: ts.CallExpression, name: string): boolean {
  const callee = unwrap(call.expression);
  if (ts.isIdentifier(callee)) {
    if (callee.text !== name) {
      return false;
    }
    if (name === "expect") {
      // `expect(x)` is a check only with a matcher after it.
      return ts.isPropertyAccessExpression(call.parent);
    }
    const [title, ...rest] = call.arguments;
    return (
      title !== undefined &&
      !isFunctionLike(title) &&
      rest.some((arg) => isFunctionLike(arg))
    );
  }
  if (!ts.isPropertyAccessExpression(callee)) {
    return false;
  }
  const object = unwrap(callee.expression);
  return (
    ts.isIdentifier(object) &&
    object.text === name &&
    (name === "expect"
      ? callee.name.text === "soft" || callee.name.text === "poll"
      : TEST_MEMBERS.has(callee.name.text))
  );
}

/** Whether anything in `scope` uses `name` as the test API. */
function usedAsApi(scope: ts.Node, name: string): boolean {
  let found = false;
  const visit = (node: ts.Node): void => {
    if (found) {
      return;
    }
    if (ts.isCallExpression(node) && isApiUse(node, name)) {
      found = true;
      return;
    }
    ts.forEachChild(node, visit);
  };
  visit(scope);
  return found;
}

/** The block, loop or function a declaration is visible in. */
function scopeOf(node: ts.Node): ts.Node {
  let current = node.parent;
  while (
    !ts.isSourceFile(current) &&
    !ts.isBlock(current) &&
    !ts.isModuleBlock(current) &&
    !ts.isFunctionLike(current) &&
    !ts.isForStatement(current) &&
    !ts.isForOfStatement(current) &&
    !ts.isForInStatement(current) &&
    !ts.isCatchClause(current)
  ) {
    current = current.parent;
  }
  return current;
}

function isAmbient(node: ts.Node): boolean {
  const modifiers = ts.canHaveModifiers(node) ? ts.getModifiers(node) : [];
  return (
    modifiers?.some((m) => m.kind === ts.SyntaxKind.DeclareKeyword) === true
  );
}

/** The names the file binds as parameters, and all it binds in any way. */
function boundIn(sourceFile: ts.SourceFile): {
  readonly parameters: Set<string>;
  readonly all: Set<string>;
} {
  const parameters = new Set<string>();
  const all = new Set<string>();
  const visit = (node: ts.Node): void => {
    if (ts.isParameter(node)) {
      boundNames(node.name).forEach((name) => {
        parameters.add(name);
        all.add(name);
      });
    } else if (ts.isVariableDeclaration(node)) {
      boundNames(node.name).forEach((name) => all.add(name));
    } else if (
      (ts.isFunctionDeclaration(node) || ts.isClassDeclaration(node)) &&
      node.name !== undefined
    ) {
      all.add(node.name.text);
    }
    ts.forEachChild(node, visit);
  };
  visit(sourceFile);
  return { parameters, all };
}

/** The API names a statement or expression writes to, other than by declaring them. */
function assignedNames(node: ts.Node, bound: ReadonlySet<string>): string[] {
  if (ts.isCallExpression(node)) {
    return globalsSetBy(node);
  }
  if (
    !ts.isBinaryExpression(node) ||
    !ASSIGNMENTS.has(node.operatorToken.kind)
  ) {
    return [];
  }
  const global = globalProperty(node.left);
  // A write to a name the file binds itself is a write to that variable,
  // which the rule for declarations already judges.
  return global === null
    ? destructuredTargets(node.left).filter((name) => !bound.has(name))
    : [global];
}

/** The values the file assigns to each plain name: `x = v`, `({ x } = v)`. */
function valuesWritten(
  sourceFile: ts.SourceFile,
): Map<string, ts.Expression[]> {
  const out = new Map<string, ts.Expression[]>();
  const visit = (node: ts.Node): void => {
    if (
      ts.isBinaryExpression(node) &&
      node.operatorToken.kind === ts.SyntaxKind.EqualsToken
    ) {
      for (const name of destructuredTargets(node.left)) {
        out.set(name, [...(out.get(name) ?? []), node.right]);
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(sourceFile);
  return out;
}

/** Read where the file's test API comes from. `customMatchers` is the parser's. */
export function readTestApi(
  sourceFile: ts.SourceFile,
  customMatchers: ReadonlySet<string>,
): TestApi {
  const imports = importedNames(sourceFile);
  const bound = boundIn(sourceFile);
  const tracer: Tracer = {
    imports,
    declared: topLevelDeclared(sourceFile),
    parameters: bound.parameters,
  };
  const sources = new Map<string, ApiSource>();
  const takeovers: Takeover[] = [];
  for (const name of API_NAMES) {
    sources.set(name, imports.get(name) ?? { from: "global" });
  }
  const top = new Set<ts.Node>(sourceFile.statements);
  const written = valuesWritten(sourceFile);

  /** Where a name declared with no value gets one: the worst of its writes. */
  const laterSource = (name: string, line: number): ApiSource | null => {
    const found = (written.get(name) ?? []).map((value) =>
      declaredSource(value, tracer, line),
    );
    return (
      found.find((source) => source?.from === "file") ??
      found.find((source) => source !== null) ??
      null
    );
  };

  const declare = (
    name: string,
    at: ts.Node,
    code: ts.Node | undefined,
    atTop: boolean,
  ): void => {
    if (!isApiName(name)) {
      return;
    }
    const line = lineOf(at, sourceFile);
    // `let expect;` is judged by what the file later sets it to.
    const source =
      code === undefined
        ? laterSource(name, line)
        : declaredSource(code, tracer, line);
    if (source === null) {
      return;
    }
    // A name the file binds for something else (a row of a table, a
    // predicate) takes nothing over: only one used as the test API does.
    const used = usedAsApi(atTop ? sourceFile : scopeOf(at), name);
    if (atTop) {
      // The last declaration wins, as it does when the file runs.
      const reimport = source.from === "module" && imports.has(name);
      if (!reimport && (used || source.from !== "file")) {
        sources.set(name, source);
      }
    } else if (source.from === "file" && used) {
      takeovers.push({ name, line, how: "declared" });
    } else if (source.from === "built" && used) {
      takeovers.push({ name, line, how: "built", module: source.module });
    }
  };

  const visit = (node: ts.Node, atTop: boolean): void => {
    // `declare const expect: …` and an overload with no body bind no value.
    if (
      isAmbient(node) ||
      (ts.isFunctionDeclaration(node) && node.body === undefined)
    ) {
      return;
    }
    if (ts.isVariableDeclaration(node)) {
      // A loop variable (`for (const test of cases)`) gets its value from
      // the loop, which is no definition of the API.
      const looped =
        ts.isForOfStatement(node.parent.parent) ||
        ts.isForInStatement(node.parent.parent);
      if (!looped) {
        boundNames(node.name).forEach((name) => {
          declare(name, node, node.initializer, atTop);
        });
      }
    } else if (
      (ts.isFunctionDeclaration(node) || ts.isClassDeclaration(node)) &&
      node.name !== undefined
    ) {
      declare(node.name.text, node, node, atTop);
    } else {
      for (const name of assignedNames(node, bound.all)) {
        if (isApiName(name)) {
          takeovers.push({
            name,
            line: lineOf(node, sourceFile),
            how: "assigned",
          });
        }
      }
    }
    // A variable statement and its declaration list sit between a top-level
    // statement and its declarations; anything deeper is inside the code.
    const stillTop =
      atTop &&
      (ts.isSourceFile(node) ||
        (top.has(node) && ts.isVariableStatement(node)) ||
        ts.isVariableDeclarationList(node));
    ts.forEachChild(node, (child) => {
      visit(child, stillTop && !ts.isVariableDeclaration(node));
    });
  };
  visit(sourceFile, true);
  return { sources, takeovers, customMatchers };
}

function label(source: ApiSource): string {
  switch (source.from) {
    case "global":
      return GLOBAL;
    case "module":
      return source.module;
    case "built":
      return `built in this file from ${source.module}`;
    case "file":
      return "defined in this file";
  }
}

/** The framework's own: its global, or an import from one of its modules. */
function isFramework(source: ApiSource): boolean {
  return (
    source.from === "global" ||
    (source.from === "module" && FRAMEWORKS.has(source.module))
  );
}

function what(name: string): string {
  return name === "expect" ? "its checks" : "its tests";
}

/** The export a name is taken from, when the import says. */
function exportOf(source: ApiSource): string | undefined {
  return source.from === "module" ? source.imported : undefined;
}

function reviewMessage(name: string, was: ApiSource, now: ApiSource): string {
  const tail = "so what it checks may have changed; review";
  if (now.from === "built") {
    return `${name} is now built in this file from ${now.module} (was ${label(was)}), ${tail} it`;
  }
  const [before, after] = [exportOf(was), exportOf(now)];
  return label(was) === label(now) &&
    before !== undefined &&
    after !== undefined
    ? `${name} is now the export ${after} of ${label(now)} (was its export ${before}), ${tail} that module`
    : `${name} now comes from ${label(now)} (was ${label(was)}), ${tail} that module`;
}

function sourceFinding(
  file: string,
  name: string,
  was: ApiSource,
  now: ApiSource,
): Finding | null {
  const [before, after] = [label(was), label(now)];
  const same = before === after && exportOf(was) === exportOf(now);
  if (same || was.from === "file" || now.from === "global") {
    return null;
  }
  if (now.from === "file") {
    return finding({
      file,
      line: now.line,
      kind: "test-api-redefined",
      message: `${name} is now defined in this file (was ${before}), so ${what(name)} are no longer the framework's`,
      before,
      after,
    });
  }
  if (isFramework(now)) {
    return null;
  }
  return finding({
    file,
    line: now.line,
    kind: "test-api-source-changed",
    message: reviewMessage(name, was, now),
    before,
    after,
  });
}

function takeoverFindings(
  file: string,
  name: string,
  was: TestApi,
  now: TestApi,
): Finding[] {
  const out: Finding[] = [];
  for (const how of ["declared", "built", "assigned"] as const) {
    const count = (api: TestApi): Takeover[] =>
      api.takeovers.filter((t) => t.name === name && t.how === how);
    const [before, after] = [count(was), count(now)];
    const first = after[0];
    if (first === undefined || after.length <= before.length) {
      continue;
    }
    const inside = `${name} is declared again inside the file's code`;
    out.push(
      how === "built"
        ? finding({
            file,
            line: first.line,
            kind: "test-api-source-changed",
            message: `${inside}, built from ${first.module ?? "an import"}, so what it checks there may have changed; review it`,
          })
        : finding({
            file,
            line: first.line,
            kind: "test-api-redefined",
            message:
              how === "declared"
                ? `${inside}, so calls there are no longer the framework's`
                : `${name} is assigned in this file, so calls after that are no longer the framework's`,
          }),
    );
  }
  return out;
}

/**
 * Findings for a change in where a file's test API comes from. `used` holds
 * the matchers the base version's assertions call. One of those that the
 * head version defines itself with `expect.extend` is for review: Vitest
 * and Jest let a file replace a built-in matcher that way, Playwright does
 * not, and a matcher moved here from a setup file was never built in.
 */
export function diffTestApi(
  file: string,
  was: TestApi,
  now: TestApi,
  used: ReadonlySet<string>,
): Finding[] {
  const out: Finding[] = [];
  for (const name of API_NAMES) {
    const before = was.sources.get(name);
    const after = now.sources.get(name);
    if (before !== undefined && after !== undefined) {
      const found = sourceFinding(file, name, before, after);
      if (found !== null) {
        out.push(found);
      }
    }
    out.push(...takeoverFindings(file, name, was, now));
  }
  const taken = [...now.customMatchers]
    .filter((matcher) => used.has(matcher) && !was.customMatchers.has(matcher))
    .sort();
  for (const matcher of taken) {
    out.push(
      finding({
        file,
        kind: "test-api-source-changed",
        message: `matcher ${matcher} is now defined in this file with expect.extend; review what assertions that use it still check`,
      }),
    );
  }
  return out;
}

/**
 * Findings for a file that is new. There is no earlier source to compare,
 * but a `test` or `expect` the file defines itself may do nothing, and
 * every other rule would still read its tests as checking something.
 */
export function newFileApi(file: string, api: TestApi): Finding[] {
  return API_NAMES.flatMap((name) => {
    const source = api.sources.get(name);
    return source?.from === "file"
      ? [
          finding({
            file,
            line: source.line,
            kind: "test-api-source-changed",
            message: `${name} is defined in this new file, so the guard cannot tell what ${what(name)} do; review it`,
            after: label(source),
          }),
        ]
      : [];
  });
}
