import type ts from "typescript";
import { finding } from "../findings.js";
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
