import ts from "typescript";
import { isFunctionLike, stringValue, unwrap } from "./source.js";

/**
 * Finds a skip, fixme or expected-failure call that is not written
 * `test.skip()`: one made through Playwright's `testInfo`, Vitest's test
 * context, `test.info()`, a name the function was copied to, `.call`,
 * `.apply` or `Reflect.apply`. The parser reads `test.skip()` itself.
 *
 * Names are read as the code scopes them, function by function, so a
 * `reader.skip(2)` or a `skip` the file defines for something else is never
 * taken for one: a `skip-added` finding blocks, so it must be right.
 */

export type AnnotationMarker = "skip" | "fail";

/** The methods that mark a test from inside it, on `test` and on `testInfo`. */
export const ANNOTATIONS: ReadonlyMap<string, AnnotationMarker> = new Map([
  ["skip", "skip"],
  ["fixme", "skip"],
  ["fail", "fail"],
]);

/**
 * What a name holds: `test` itself, Playwright's `testInfo` (which also has
 * `fixme()` and `fail()`), or Vitest's test context, whose `skip()` is the
 * only method that marks the test. Jest hands a test `done`, and
 * `done.fail(error)` fails it, so a first parameter counts for `skip` alone.
 */
type HolderKind = "test" | "info" | "context";

/** The names a piece of code can skip a test through. */
export interface AnnotationNames {
  /** Names that hold something whose `skip()` marks the test. */
  readonly holders: ReadonlyMap<string, HolderKind>;
  /** Names that hold `skip`, `fixme` or `fail` itself. */
  readonly aliases: ReadonlyMap<string, AnnotationMarker>;
}

/** At the top of a file `test` and `it` are the only holders. */
export const FILE_NAMES: AnnotationNames = {
  holders: new Map([
    ["test", "test"],
    ["it", "test"],
  ]),
  aliases: new Map(),
};

/**
 * Set for a function a test or a hook runs. Its second parameter is
 * Playwright's `testInfo`. Its first is Vitest's context when it is one
 * name; written as `{ skip }` it could also be a Playwright fixture of that
 * name, so it counts only where `destructured` says the file is Vitest's.
 */
export interface Callback {
  readonly destructured: boolean;
}

function memberName(node: ts.Expression): string | null {
  if (ts.isPropertyAccessExpression(node)) {
    return node.name.text;
  }
  if (ts.isElementAccessExpression(node)) {
    return stringValue(node.argumentExpression);
  }
  return null;
}

function isAccess(
  node: ts.Expression,
): node is ts.PropertyAccessExpression | ts.ElementAccessExpression {
  return (
    ts.isPropertyAccessExpression(node) || ts.isElementAccessExpression(node)
  );
}

/** What `expression` holds: a name in `holders`, or `test.info()`. */
function holderKind(
  expression: ts.Expression,
  names: AnnotationNames,
): HolderKind | null {
  const node = unwrap(expression);
  if (ts.isIdentifier(node)) {
    return names.holders.get(node.text) ?? null;
  }
  if (!ts.isCallExpression(node) || node.arguments.length > 0) {
    return null;
  }
  const callee = unwrap(node.expression);
  return isAccess(callee) &&
    memberName(callee) === "info" &&
    holderKind(callee.expression, names) === "test"
    ? "info"
    : null;
}

/** The marker of the method `member` of a holder, or null when it has none. */
function methodMarker(
  kind: HolderKind,
  member: string | null,
): AnnotationMarker | null {
  const marker = ANNOTATIONS.get(member ?? "") ?? null;
  return kind === "context" && member !== "skip" ? null : marker;
}

/** The marker of an expression that is `skip`, `fixme` or `fail` itself. */
function annotationOf(
  expression: ts.Expression,
  names: AnnotationNames,
): AnnotationMarker | null {
  const node = unwrap(expression);
  if (ts.isIdentifier(node)) {
    return names.aliases.get(node.text) ?? null;
  }
  // `(0, test.skip)` is `test.skip`.
  if (
    ts.isBinaryExpression(node) &&
    node.operatorToken.kind === ts.SyntaxKind.CommaToken
  ) {
    return annotationOf(node.right, names);
  }
  if (!isAccess(node)) {
    return null;
  }
  const kind = holderKind(node.expression, names);
  return kind === null ? null : methodMarker(kind, memberName(node));
}

/**
 * The marker a call sets on the test or block around it, or null. A call
 * that is handed a function defines a test (`test.skip("t", () => {})`) and
 * is the parser's to read.
 */
export function annotationCall(
  call: ts.CallExpression,
  names: AnnotationNames,
): AnnotationMarker | null {
  if (call.arguments.some((arg) => isFunctionLike(arg))) {
    return null;
  }
  const callee = unwrap(call.expression);
  const direct = annotationOf(callee, names);
  if (direct !== null) {
    return direct;
  }
  if (!isAccess(callee)) {
    return null;
  }
  const member = memberName(callee);
  if (member !== "call" && member !== "apply") {
    return null;
  }
  // `test.skip.call(test)` and `test.skip.apply(test, [])`.
  const applied = annotationOf(callee.expression, names);
  if (applied !== null) {
    return applied;
  }
  // `Reflect.apply(test.skip, test, [])`.
  const target = unwrap(callee.expression);
  const first = call.arguments[0];
  return member === "apply" &&
    ts.isIdentifier(target) &&
    target.text === "Reflect" &&
    first !== undefined
    ? annotationOf(first, names)
    : null;
}

/** Calls `visit` for each node of `fn`'s own code, not that of a function in it. */
function ownNodes(fn: ts.Node, visit: (node: ts.Node) => void): void {
  const walk = (node: ts.Node): void => {
    visit(node);
    if (!ts.isFunctionLike(node)) {
      ts.forEachChild(node, walk);
    }
  };
  ts.forEachChild(fn, walk);
}

function bound(name: ts.BindingName, out: Set<string>): void {
  if (ts.isIdentifier(name)) {
    out.add(name.text);
    return;
  }
  for (const element of name.elements) {
    if (!ts.isOmittedExpression(element)) {
      bound(element.name, out);
    }
  }
}

/** Every name `fn` declares itself: parameters, variables, functions, classes. */
function declaredIn(fn: ts.Node): Set<string> {
  const out = new Set<string>();
  if (ts.isFunctionLike(fn)) {
    fn.parameters.forEach((parameter) => {
      bound(parameter.name, out);
    });
  }
  ownNodes(fn, (node) => {
    if (ts.isVariableDeclaration(node)) {
      bound(node.name, out);
    } else if (
      (ts.isFunctionDeclaration(node) || ts.isClassDeclaration(node)) &&
      node.name !== undefined
    ) {
      out.add(node.name.text);
    } else if (ts.isImportDeclaration(node)) {
      const clause = node.importClause;
      const bindings = clause?.namedBindings;
      if (clause?.name !== undefined) {
        out.add(clause.name.text);
      }
      if (bindings !== undefined && ts.isNamespaceImport(bindings)) {
        out.add(bindings.name.text);
      } else {
        bindings?.elements.forEach((element) => out.add(element.name.text));
      }
    }
  });
  return out;
}

interface MutableNames {
  readonly holders: Map<string, HolderKind>;
  readonly aliases: Map<string, AnnotationMarker>;
}

/** Record that `name` is bound to a holder: itself, or the methods taken off it. */
function bindHolder(
  name: ts.BindingName,
  kind: HolderKind,
  names: MutableNames,
): void {
  if (ts.isIdentifier(name)) {
    names.holders.set(name.text, kind);
    return;
  }
  if (!ts.isObjectBindingPattern(name)) {
    return;
  }
  for (const element of name.elements) {
    const key = element.propertyName ?? element.name;
    const marker =
      ts.isIdentifier(key) || ts.isStringLiteral(key)
        ? methodMarker(kind, key.text)
        : null;
    if (
      marker !== null &&
      ts.isIdentifier(element.name) &&
      element.dotDotDotToken === undefined
    ) {
      names.aliases.set(element.name.text, marker);
    }
  }
}

/** `x.bind(…)` is `x` for what it does when called. */
function unbound(expression: ts.Expression): ts.Expression {
  const node = unwrap(expression);
  if (ts.isCallExpression(node)) {
    const callee = unwrap(node.expression);
    if (isAccess(callee) && memberName(callee) === "bind") {
      return callee.expression;
    }
  }
  return node;
}

function bindParameters(
  fn: ts.SignatureDeclaration,
  callback: Callback,
  names: MutableNames,
): void {
  const [first, second] = fn.parameters;
  if (
    first !== undefined &&
    first.dotDotDotToken === undefined &&
    (ts.isIdentifier(first.name) || callback.destructured)
  ) {
    bindHolder(first.name, "context", names);
  }
  if (second !== undefined && second.dotDotDotToken === undefined) {
    bindHolder(second.name, "info", names);
  }
}

/**
 * The names code inside `fn` can skip a test through, given those of the
 * code around it. A name `fn` declares for something else hides the outer
 * one of that name; at the top of a file there is no outer one to hide.
 */
export function namesWithin(
  fn: ts.Node,
  outer: AnnotationNames,
  callback: Callback | null,
): AnnotationNames {
  const declared = ts.isSourceFile(fn) ? new Set<string>() : declaredIn(fn);
  const names: MutableNames = {
    holders: new Map(
      [...outer.holders].filter(([name]) => !declared.has(name)),
    ),
    aliases: new Map(
      [...outer.aliases].filter(([name]) => !declared.has(name)),
    ),
  };
  if (ts.isFunctionLike(fn) && callback !== null) {
    bindParameters(fn, callback, names);
  }
  // In source order, so `const info = test.info(); const { skip } = info;`
  // is followed.
  ownNodes(fn, (node) => {
    if (!ts.isVariableDeclaration(node) || node.initializer === undefined) {
      return;
    }
    const kind = holderKind(node.initializer, names);
    if (kind !== null) {
      bindHolder(node.name, kind, names);
      return;
    }
    const marker = annotationOf(unbound(node.initializer), names);
    if (marker !== null && ts.isIdentifier(node.name)) {
      names.aliases.set(node.name.text, marker);
    }
  });
  return names;
}

/**
 * The marker a write to Playwright's `testInfo.expectedStatus` sets, or
 * null when `node` is not one. Any value but "passed" lets a failing test
 * pass: "failed" expects the failure, and `testInfo.status` expects
 * whatever happened.
 */
export function expectedStatusMarker(
  node: ts.BinaryExpression,
  names: AnnotationNames,
): AnnotationMarker | null {
  const target = unwrap(node.left);
  if (
    node.operatorToken.kind !== ts.SyntaxKind.EqualsToken ||
    !isAccess(target) ||
    memberName(target) !== "expectedStatus" ||
    holderKind(target.expression, names) !== "info"
  ) {
    return null;
  }
  const value = stringValue(node.right);
  return value === "passed" ? null : value === "skipped" ? "skip" : "fail";
}
