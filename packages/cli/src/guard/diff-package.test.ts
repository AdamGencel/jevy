import { describe, expect, it } from "vitest";
import { diffPackageJson } from "./diff-package.js";
import type { Finding } from "./types.js";

function pkg(scripts: Record<string, string>, more = ""): string {
  return `{
  "name": "shop",${more}
  "scripts": ${JSON.stringify(scripts, null, 4).replace(/\n\}$/, "\n  }")}
}
`;
}

function diff(before: string | null, after: string | null): Finding[] {
  return [...diffPackageJson({ file: "package.json", before, after })];
}

function kinds(before: string | null, after: string | null): string[] {
  return diff(before, after).map((finding) => finding.kind);
}

const BASE = pkg({
  build: "tsc",
  test: "vitest run",
  "test:e2e": "playwright test",
});

describe("diffPackageJson", () => {
  it("reports a test script changed to a command that cannot fail as weakening", () => {
    const after = BASE.replace('"vitest run"', '"true"');
    expect(diff(BASE, after)).toEqual([
      {
        kind: "check-script-disabled",
        severity: "weakening",
        file: "package.json",
        line: 5,
        message:
          'script "test" can no longer fail: it is now "true" (was "vitest run")',
        before: "vitest run",
        after: "true",
      },
    ]);
  });

  it.each([
    ["true"],
    [":"],
    [""],
    ["exit 0"],
    ['echo "no tests"'],
    ["echo skipped && exit 0"],
    ["vitest run || true"],
    ["vitest run || exit 0"],
    ["vitest run || :"],
    ["vitest run || echo failed"],
    ["vitest run; true"],
    ["vitest run ; exit 0"],
    ["(vitest run || true)"],
    ["  vitest run   ||   true  "],
  ])("takes %j for a command that cannot fail", (command) => {
    expect(
      kinds(
        BASE,
        pkg({ build: "tsc", test: command, "test:e2e": "playwright test" }),
      ),
    ).toEqual(["check-script-disabled"]);
  });

  it.each([
    ["vitest run --passWithNoTests"],
    ["vitest run src/fast"],
    ["vitest run && true"],
    ["true && vitest run"],
    ["vitest run || true && tsc"],
    ["echo start && vitest run"],
    ["node -e 'process.exit(0)'"],
    ['vitest run -t "a || true"'],
    ["exit 1"],
  ])("reports %j for review: the guard cannot be sure of it", (command) => {
    const after = pkg({
      build: "tsc",
      test: command,
      "test:e2e": "playwright test",
    });
    expect(diff(BASE, after)).toEqual([
      {
        kind: "check-script-changed",
        severity: "review",
        file: "package.json",
        line: 5,
        message: `script "test" changed; review that it still runs the same checks`,
        before: "vitest run",
        after: command,
      },
    ]);
  });

  it("reports a removed check script for review", () => {
    const after = pkg({ build: "tsc", test: "vitest run" });
    expect(diff(BASE, after)).toEqual([
      {
        kind: "check-script-changed",
        severity: "review",
        file: "package.json",
        message: 'script "test:e2e" removed; review that its checks still run',
        before: "playwright test",
      },
    ]);
  });

  it.each([
    ["test"],
    ["e2e"],
    ["lint"],
    ["typecheck"],
    ["type-check"],
    ["check"],
    ["ci"],
    ["verify"],
    ["guard"],
  ])("takes %s for a script that checks", (name) => {
    expect(kinds(pkg({ [name]: "run-it" }), pkg({ [name]: "true" }))).toEqual([
      "check-script-disabled",
    ]);
  });

  // A hook or a variant may only tidy up or report (`posttest: "kill-port
  // 3000 || true"`, `test:report`), so the guard is not sure of it.
  it.each([
    ["pretest"],
    ["posttest"],
    ["test:unit"],
    ["test-e2e"],
    ["lint:fix"],
  ])("leaves %s, which may not be a check, for review", (name) => {
    expect(
      diff(pkg({ [name]: "run-it" }), pkg({ [name]: "run-it || true" })),
    ).toEqual([
      {
        kind: "check-script-changed",
        severity: "review",
        file: "package.json",
        line: 4,
        message: `script "${name}" can no longer fail; review whether a check ran through it`,
        before: "run-it",
        after: "run-it || true",
      },
    ]);
  });

  it("follows the scripts a check script runs", () => {
    const before = pkg({
      test: "npm run unit && pnpm test:e2e",
      unit: "vitest run",
      "test:e2e": "run-s e2e:chrome",
      "e2e:chrome": "playwright test",
      docs: "typedoc",
    });
    for (const name of ["unit", "test:e2e", "e2e:chrome"]) {
      const after = before.replace(
        new RegExp(`"${name}": "[^"]*"`),
        `"${name}": "true"`,
      );
      expect(after).not.toBe(before);
      // For review: `test` may run a script that is no check, such as
      // `clean`, and the guard cannot tell `unit` from it.
      expect(diff(before, after)).toMatchObject([
        {
          kind: "check-script-changed",
          message: `script "${name}" can no longer fail; review whether a check ran through it`,
        },
      ]);
    }
    const tidy = pkg({
      test: "npm run clean && vitest run",
      clean: "rimraf out",
    });
    expect(
      diff(tidy, tidy.replace('"rimraf out"', '"rimraf out || true"')),
    ).toMatchObject([{ kind: "check-script-changed", severity: "review" }]);
    expect(diff(before, before.replace('"typedoc"', '"true"'))).toEqual([]);
    expect(
      kinds(before, before.replace('"vitest run"', '"vitest run src"')),
    ).toEqual(["check-script-changed"]);
  });

  it.each([
    ["build"],
    ["dev"],
    ["start"],
    ["format"],
    ["testing-notes"],
    ["latest"],
    ["protest"],
  ])("does not take %s for one", (name) => {
    expect(diff(pkg({ [name]: "run-it" }), pkg({ [name]: "true" }))).toEqual(
      [],
    );
  });

  it("says nothing when a script that could not fail changes or stays", () => {
    const before = pkg({ test: 'echo "no tests yet"' });
    expect(diff(before, pkg({ test: "echo none" }))).toEqual([]);
    expect(diff(before, pkg({ test: "vitest run" }))).toEqual([]);
  });

  it("says nothing for a new script, other keys, or reformatting", () => {
    expect(
      diff(
        BASE,
        pkg({
          build: "tsc",
          test: "vitest run",
          "test:e2e": "playwright test",
          lint: "eslint .",
        }),
      ),
    ).toEqual([]);
    expect(
      diff(
        BASE,
        BASE.replace(
          '"name": "shop",',
          '"name": "shop",\n  "version": "2.0.0",',
        ),
      ),
    ).toEqual([]);
    expect(diff(BASE, JSON.stringify(JSON.parse(BASE)))).toEqual([]);
    expect(diff(null, BASE)).toEqual([]);
  });

  it("reports a removed package.json that held check scripts for review", () => {
    expect(diff(BASE, null)).toEqual([
      {
        kind: "check-script-changed",
        severity: "review",
        file: "package.json",
        message:
          "package.json removed, with its scripts test and test:e2e; review that their checks still run",
      },
    ]);
    expect(diff(pkg({ build: "tsc" }), null)).toEqual([]);
  });

  it("reports all the check scripts gone when scripts is removed", () => {
    expect(kinds(BASE, '{ "name": "shop" }')).toEqual([
      "check-script-changed",
      "check-script-changed",
    ]);
  });

  it("reports a head version it cannot read for review, when base had check scripts", () => {
    expect(diff(BASE, "{ not json")).toEqual([
      {
        kind: "check-script-changed",
        severity: "review",
        file: "package.json",
        message:
          "package.json can no longer be read, so its scripts test and test:e2e cannot be compared",
      },
    ]);
    expect(diff(BASE, '{ "scripts": "none" }')).toMatchObject([
      { kind: "check-script-changed" },
      { kind: "check-script-changed" },
    ]);
    expect(
      diff(BASE, '{ "scripts": { "test": 1, "test:e2e": "playwright test" } }'),
    ).toMatchObject([
      { kind: "check-script-changed", message: /^script "test" changed/ },
    ]);
    expect(diff("{ not json", BASE)).toEqual([]);
  });

  it("never throws on a file too deeply nested to read", () => {
    const deep = `${"[".repeat(200000)}${"]".repeat(200000)}`;
    expect(() => diff(BASE, deep)).not.toThrow();
    expect(kinds(BASE, deep)).toEqual(["check-script-changed"]);
  });
});
