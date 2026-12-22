import { describe, expect, it } from "vitest";
import { diffTestFile } from "./diff-tests.js";
import type { Finding } from "./types.js";

function diff(before: string | null, after: string | null): Finding[] {
  return [...diffTestFile({ file: "a.spec.ts", before, after })];
}

function kinds(before: string | null, after: string | null): string[] {
  return diff(before, after).map((finding) => finding.kind);
}

/** Kinds that are not "info": what a reviewer would be asked to look at. */
function flagged(before: string, after: string): string[] {
  return diff(before, after)
    .filter((finding) => finding.severity !== "info")
    .map((finding) => finding.kind);
}

const BASE = `import { test, expect } from "@playwright/test";

test.describe("checkout", () => {
  test("pays by card", async ({ page }) => {
    const button = page.getByRole("button", { name: "Pay" });
    await button.click();
    await expect(page.getByRole("status")).toHaveText("Paid");
    await expect(page).toSatisfy("The order is shown as confirmed");
  });

  test("shows the total", async ({ page }) => {
    expect(await total(page)).toBe(42);
  });
});
`;

describe("diffTestFile: weakening", () => {
  it("reports a deleted test file", () => {
    expect(diff(BASE, null)).toEqual([
      {
        kind: "test-file-removed",
        severity: "weakening",
        file: "a.spec.ts",
        message: "test file removed (2 tests)",
      },
    ]);
  });

  it("reports a removed test", () => {
    const after = BASE.replace(
      /\n {2}test\("shows the total"[\s\S]*?\n {2}\}\);\n/,
      "\n",
    );
    const found = diff(BASE, after);
    expect(found).toEqual([
      {
        kind: "test-removed",
        severity: "weakening",
        file: "a.spec.ts",
        test: ["checkout", "shows the total"],
        line: 11,
        message: "test removed: checkout > shows the total (was line 11)",
      },
    ]);
  });

  it("reports a renamed test with the same body as info, not removal", () => {
    const after = BASE.replace("shows the total", "shows the order total");
    expect(diff(BASE, after)).toEqual([
      {
        kind: "test-renamed",
        severity: "info",
        file: "a.spec.ts",
        test: ["checkout", "shows the order total"],
        line: 11,
        message:
          "test renamed: checkout > shows the total -> checkout > shows the order total",
        before: "checkout > shows the total",
        after: "checkout > shows the order total",
      },
    ]);
  });

  it("matches a renamed test whose body was only re-quoted", () => {
    const after = BASE.replace("shows the total", "shows the order total")
      .replace('getByRole("status")', "getByRole('status')")
      .replace("toBe(42)", "toBe(42.0)");
    expect(kinds(BASE, after)).toEqual(["test-renamed"]);
  });

  it("still flags a skip on a renamed test", () => {
    const after = BASE.replace(
      'test("shows the total"',
      'test.skip("shows the order total"',
    );
    expect(kinds(BASE, after)).toEqual(["skip-added", "test-renamed"]);
  });

  it("reports which matchers went when an assertion is removed", () => {
    const after = BASE.replace(
      '    await expect(page.getByRole("status")).toHaveText("Paid");\n',
      "",
    );
    const found = diff(BASE, after);
    // Changed on purpose, twice. Under `@jevyjs/playwright` the test is left
    // with toSatisfy alone, which is advisory by default, so it is also
    // reported for review. BASE imports `@playwright/test`, whose expect has
    // no toSatisfy and throws on it, so there it is one finding, as it was.
    expect(found.map((f) => f.kind)).toEqual(["assertion-removed"]);
    const jevy = (text: string): string =>
      text.replace('"@playwright/test"', '"@jevyjs/playwright"');
    expect(diff(jevy(BASE), jevy(after)).map((f) => f.kind)).toEqual([
      "assertion-removed",
      "only-advisory-assertions",
    ]);
    expect(found[0]).toMatchObject({
      kind: "assertion-removed",
      severity: "weakening",
      test: ["checkout", "pays by card"],
      line: 4,
      message:
        "checkout > pays by card has 1 fewer assertion (2 -> 1): removed toHaveText",
      before: 'expect(…).toHaveText("Paid")',
    });
  });

  it.each([
    ["test.skip on the test", 'test.skip("pays by card"'],
    ["test.fixme on the test", 'test.fixme("pays by card"'],
    ["an x-prefixed form", 'xtest("pays by card"'],
  ])("reports skip-added for %s", (_name, replacement) => {
    const after = BASE.replace('test("pays by card"', replacement);
    expect(flagged(BASE, after)).toEqual(["skip-added"]);
  });

  it("reports skip-added for a test.skip() call inside the body", () => {
    const after = BASE.replace(
      "const button =",
      'test.skip(process.env.CI === "true", "flaky");\n    const button =',
    );
    expect(flagged(BASE, after)).toEqual(["skip-added"]);
  });

  it("reports skip-added for a step changed to test.step.skip", () => {
    const before = `test("t", async () => {\n  await test.step("pay", async () => { expect(1).toBe(1); });\n});`;
    const after = before.replace("test.step(", "test.step.skip(");
    // The body changed, and its one assertion is expect(1).toBe(1).
    expect(flagged(before, after)).toEqual([
      "skip-added",
      "assertion-cannot-fail",
    ]);
  });

  it("reports skip-added for every test under a skipped describe", () => {
    const after = BASE.replace("test.describe(", "test.describe.skip(");
    expect(flagged(BASE, after)).toEqual(["skip-added", "skip-added"]);
  });

  it("reports skip-added for a test.fixme() call in a describe body", () => {
    const after = BASE.replace(
      'test.describe("checkout", () => {',
      'test.describe("checkout", () => {\n  test.fixme();',
    );
    expect(flagged(BASE, after)).toEqual(["skip-added", "skip-added"]);
  });

  it("reports skip-added for it.todo replacing a test, with the lost assertions", () => {
    const before = `it("adds", () => { expect(add(1, 1)).toBe(2); });`;
    const after = `it.todo("adds");`;
    expect(kinds(before, after)).toEqual(["assertion-removed", "skip-added"]);
  });

  it("reports only-added on an existing test", () => {
    const after = BASE.replace(
      'test("shows the total"',
      'test.only("shows the total"',
    );
    expect(flagged(BASE, after)).toEqual(["only-added"]);
  });

  it("reports only-added on a new test, since it stops every other test", () => {
    const after = `${BASE}\ntest.only("new", () => {});\n`;
    expect(kinds(BASE, after)).toEqual([
      "only-added",
      "test-added",
      "test-without-assertion",
    ]);
  });

  it("reports expected-failure-added for test.fail and test.fail()", () => {
    const definition = BASE.replace(
      'test("shows the total"',
      'test.fail("shows the total"',
    );
    expect(flagged(BASE, definition)).toEqual(["expected-failure-added"]);
    const annotation = BASE.replace(
      "expect(await total(page))",
      "test.fail();\n    expect(await total(page))",
    );
    expect(flagged(BASE, annotation)).toEqual(["expected-failure-added"]);
  });

  it("reports soft-added when an expect becomes expect.soft", () => {
    const after = BASE.replace("expect(await total", "expect.soft(await total");
    expect(diff(BASE, after)).toEqual([
      {
        kind: "soft-added",
        severity: "weakening",
        file: "a.spec.ts",
        test: ["checkout", "shows the total"],
        line: 11,
        message:
          "checkout > shows the total has 1 more soft assertion (0 -> 1)",
      },
    ]);
  });

  it("reports removed assertions outside tests", () => {
    const before = `test.beforeEach(() => { expect(env).toBeDefined(); });\ntest("t", () => {});`;
    const after = `test.beforeEach(() => {});\ntest("t", () => {});`;
    expect(diff(before, after)).toMatchObject([
      {
        kind: "assertion-removed",
        severity: "weakening",
        message:
          "assertions outside tests: 1 fewer (1 -> 0): removed toBeDefined",
      },
    ]);
  });
});

describe("diffTestFile: review", () => {
  it("reports a changed toSatisfy statement with before and after", () => {
    const after = BASE.replace(
      "The order is shown as confirmed",
      "The page shows something",
    );
    expect(diff(BASE, after)).toEqual([
      {
        kind: "statement-changed",
        severity: "review",
        file: "a.spec.ts",
        test: ["checkout", "pays by card"],
        line: 8,
        message: "checkout > pays by card: toSatisfy statement changed",
        before: "The order is shown as confirmed",
        after: "The page shows something",
      },
    ]);
  });

  it("still reports a changed statement when toSatisfy is the only, advisory, check", () => {
    const before = `import { test, expect } from "@jevyjs/playwright";

test("confirms", async ({ page }) => {
  await page.goto("/order");
  await expect(page.getByRole("main")).toSatisfy("The order is confirmed");
});
`;
    const after = before.replace(
      "The order is confirmed",
      "Something is shown",
    );
    const statement = {
      kind: "statement-changed",
      severity: "review",
      file: "a.spec.ts",
      test: ["confirms"],
      line: 5,
      message: "confirms: toSatisfy statement changed",
      before: "The order is confirmed",
      after: "Something is shown",
    };
    // The body changed, so the test is judged as it now stands.
    expect(diff(before, after)).toEqual([
      expect.objectContaining({ kind: "only-advisory-assertions" }) as unknown,
      statement,
    ]);
    expect([
      ...diffTestFile({
        file: "a.spec.ts",
        before,
        after,
        toSatisfyBlocking: true,
      }),
    ]).toEqual([statement]);
  });

  it("reports a changed matcher name", () => {
    const after = BASE.replace(".toBe(42)", ".toBeTruthy()");
    expect(diff(BASE, after)).toMatchObject([
      {
        kind: "assertion-changed",
        severity: "review",
        before: "expect(…).toBe(42)",
        after: "expect(…).toBeTruthy()",
      },
    ]);
  });

  it("reports a changed literal argument", () => {
    const after = BASE.replace('toHaveText("Paid")', "toHaveText(/Pa/)");
    expect(flagged(BASE, after)).toEqual(["assertion-changed"]);
  });

  it("reports an added .not", () => {
    const after = BASE.replace(".toBe(42)", ".not.toBe(42)");
    expect(flagged(BASE, after)).toEqual(["assertion-changed"]);
  });

  it("reports a subject replaced by the expected literal", () => {
    const after = BASE.replace("expect(await total(page))", "expect(42)");
    expect(flagged(BASE, after)).toEqual([
      "assertion-changed",
      "assertion-cannot-fail",
    ]);
  });

  it("reports a changed test whose title is not a literal", () => {
    const before =
      "for (const n of [1, 2]) {\n  test(`case ${n}`, () => { expect(n).toBe(1); });\n}";
    const after =
      "for (const n of [1, 2]) {\n  test(`case ${n}`, () => { expect(n).toBeTruthy(); });\n}";
    expect(diff(before, after)).toMatchObject([
      {
        kind: "dynamic-title",
        severity: "review",
        test: ["`case ${n}`"],
        line: 2,
      },
    ]);
  });

  it("reports a removed test whose title is not a literal as review", () => {
    expect(
      kinds(
        "test(name, () => {});\ntest('x', () => {});",
        "test('x', () => {});",
      ),
    ).toEqual(["dynamic-title"]);
  });

  it("reports a changed .each table", () => {
    const before = `test.each([1, 2, 3])("n %i", (n) => { expect(n).toBeGreaterThan(0); });`;
    const after = `test.each([1])("n %i", (n) => { expect(n).toBeGreaterThan(0); });`;
    expect(diff(before, after)).toMatchObject([
      {
        kind: "cases-changed",
        severity: "review",
        before: "[1,2,3]",
        after: "[1]",
      },
    ]);
  });

  it("reports a file that does not parse, without comparing it", () => {
    expect(diff(BASE, `${BASE}\ntest("broken", () => {`)).toMatchObject([
      {
        kind: "unparseable",
        severity: "review",
        file: "a.spec.ts",
        message: expect.stringMatching(
          /^head version could not be parsed \(line \d+: .+\); its tests were not compared$/,
        ) as string,
      },
    ]);
  });
});

describe("diffTestFile: info and harmless edits", () => {
  it("reports an added test and an added assertion as info", () => {
    const after = BASE.replace(
      "expect(await total(page)).toBe(42);",
      "expect(await total(page)).toBe(42);\n    expect(await tax(page)).toBe(4);",
    ).concat('\ntest("new", () => {});\n');
    expect(diff(BASE, after).map((f) => [f.kind, f.severity])).toEqual([
      ["assertion-added", "info"],
      ["test-added", "info"],
      // The new test has an empty body.
      ["test-without-assertion", "weakening"],
    ]);
  });

  it("reports an added test with a real assertion as info only", () => {
    const after = `${BASE}\ntest("new", async ({ page }) => {\n  await expect(page).toHaveTitle("Shop");\n});\n`;
    expect(diff(BASE, after).map((f) => [f.kind, f.severity])).toEqual([
      ["test-added", "info"],
    ]);
  });

  it("reports an added file's tests as info", () => {
    expect(kinds(null, BASE)).toEqual(["test-added", "test-added"]);
  });

  it.each([
    [
      "reformatting",
      BASE.replace(
        'await expect(page.getByRole("status")).toHaveText("Paid");',
        "await expect(\n      page.getByRole('status'),\n    ).toHaveText('Paid')",
      ),
    ],
    [
      "reordering imports",
      `import { expect } from "@playwright/test";\nimport { test } from "@playwright/test";\n${BASE.split("\n").slice(1).join("\n")}`,
    ],
    [
      "renaming a variable",
      BASE.replace("const button", "const payButton").replace(
        "await button.click",
        "await payButton.click",
      ),
    ],
    [
      "adding a comment",
      BASE.replace(
        "await button.click();",
        "// pay\n    await button.click(); /* now */",
      ),
    ],
    [
      "reordering assertions",
      BASE.replace(
        '    await expect(page.getByRole("status")).toHaveText("Paid");\n    await expect(page).toSatisfy("The order is shown as confirmed");',
        '    await expect(page).toSatisfy("The order is shown as confirmed");\n    await expect(page.getByRole("status")).toHaveText("Paid");',
      ),
    ],
    [
      "reordering tests",
      BASE.replace(
        /( {2}test\("pays[\s\S]*?\n {2}\}\);\n)\n( {2}test\("shows[\s\S]*?\n {2}\}\);\n)/,
        "$2\n$1",
      ),
    ],
  ])("finds nothing for %s", (_name, after) => {
    expect(after).not.toBe(BASE);
    expect(diff(BASE, after)).toEqual([]);
  });

  it("finds nothing when nothing changed", () => {
    expect(diff(BASE, BASE)).toEqual([]);
  });
});

describe("diffTestFile: new and changed tests that check nothing", () => {
  function diffIn(
    file: string,
    before: string | null,
    after: string | null,
  ): Finding[] {
    return [...diffTestFile({ file, before, after })];
  }

  /** Kinds for `test` added to BASE, the info ones left out. */
  function added(test: string, head = ""): string[] {
    return flagged(BASE, `${head}${BASE}\n${test}\n`);
  }

  /** One new Playwright test with `body` as its statements. */
  function playwright(body: string): string {
    return `test("new", async ({ page, request }) => {\n${body}\n});`;
  }

  it("reports a new test with no assertion, beside test-added", () => {
    const after = `${BASE}\n${playwright(`await page.goto("/");\nawait page.getByRole("button").click();`)}\n`;
    expect(diff(BASE, after)).toEqual([
      {
        kind: "test-added",
        severity: "info",
        file: "a.spec.ts",
        test: ["new"],
        line: 16,
        message: "test added: new",
      },
      {
        kind: "test-without-assertion",
        severity: "weakening",
        file: "a.spec.ts",
        test: ["new"],
        line: 16,
        message:
          "new has no assertion (no expect, no toSatisfy), so it fails only if a step throws",
      },
    ]);
  });

  it("reports a new test whose assertion cannot fail, at the assertion", () => {
    const after = `${BASE}\n${playwright(`await page.goto("/");\nexpect(true).toBe(true);`)}\n`;
    expect(diff(BASE, after)).toMatchObject([
      { kind: "test-added", line: 16 },
      {
        kind: "assertion-cannot-fail",
        severity: "weakening",
        test: ["new"],
        line: 18,
        message:
          "new: its only assertion tests a literal, so its outcome does not depend on the code under test",
      },
    ]);
  });

  it("reports a new test whose assertion may be out of sight as review", () => {
    const after = `${BASE}\n${playwright("await checkCheckout(page);")}\n`;
    expect(diff(BASE, after)).toMatchObject([
      {
        kind: "assertion-not-visible",
        severity: "review",
        test: ["new"],
        line: 16,
        message:
          "new has no expect of its own: the assertion may be in code the guard cannot read (checkCheckout())",
      },
      { kind: "test-added" },
    ]);
  });

  it("reports a new test that only checks its own mock as review", () => {
    const after = `${BASE}\nit("new", () => {\n  const fn = vi.fn();\n  fn(1);\n  expect(fn).toHaveBeenCalledWith(1);\n});\n`;
    expect(diff(BASE, after)).toMatchObject([
      { kind: "test-added" },
      {
        kind: "only-checks-mocks",
        severity: "review",
        test: ["new"],
        line: 19,
        message:
          "new: every assertion is on a mock the test made and only called itself (fn), so nothing the code under test did is checked",
      },
    ]);
  });

  it.each([
    ["an empty body", `test("new", () => {});`, "test-without-assertion"],
    [
      "an empty Jest or Vitest test",
      `it("new", () => {});`,
      "test-without-assertion",
    ],
    [
      "an imported helper",
      playwright("await checkCheckout(page);"),
      "assertion-not-visible",
    ],
    [
      "a page-object method",
      playwright("await new CheckoutPage(page).expectPaid();"),
      "assertion-not-visible",
    ],
    [
      "node:assert",
      `it("new", () => { assert.equal(add(1, 1), 2); });`,
      "assertion-not-visible",
    ],
    [
      "supertest",
      `it("new", async () => { await request(app).get("/").expect(200); });`,
      "assertion-not-visible",
    ],
    [
      "a throw by hand",
      playwright(`if (!(await page.title())) throw new Error("no title");`),
      "assertion-not-visible",
    ],
    [
      "literal against literal",
      playwright("expect(1).toEqual(1);"),
      "assertion-cannot-fail",
    ],
    [
      "a truthy literal",
      playwright(`expect("a").toBeTruthy();`),
      "assertion-cannot-fail",
    ],
    [
      "an empty array's length",
      playwright("expect([]).toHaveLength(0);"),
      "assertion-cannot-fail",
    ],
    [
      // Changed on purpose, from assertion-cannot-fail: it fails whenever it
      // is reached, which is how a test marks a line that must not run.
      "a constant that always fails",
      playwright("expect(1).toBe(2);"),
      "assertion-not-visible",
    ],
    [
      "a value compared with itself",
      playwright(
        "const total = await page.title();\nexpect(total).toEqual(total);",
      ),
      "assertion-cannot-fail",
    ],
    [
      "a property compared with itself",
      `it("new", () => { expect(user.name).toBe(user.name); });`,
      "assertion-cannot-fail",
    ],
    [
      "expect.soft on literals",
      playwright("expect.soft(1).toBe(1);"),
      "assertion-cannot-fail",
    ],
    [
      ".not on literals",
      playwright("expect(1).not.toBe(2);"),
      "assertion-cannot-fail",
    ],
    [
      // Changed on purpose, from assertion-cannot-fail: `.resolves` on a
      // value that is not a promise fails, so the guard cannot call it safe.
      ".resolves on literals",
      playwright("await expect(1).resolves.toBe(1);"),
      "assertion-not-visible",
    ],
    // The next three were silent. Changed on purpose: an empty body is empty
    // for every row and every title.
    [
      "an empty parameterised test",
      `test.each([1, 2])("new %i", () => {});`,
      "test-without-assertion",
    ],
    [
      "an empty test under a parameterised describe",
      `describe.each([1, 2])("group %i", () => {\n  it("new", () => {});\n});`,
      "test-without-assertion",
    ],
    [
      "an empty test whose title is not a literal",
      "test(`new ${n}`, () => {});",
      "test-without-assertion",
    ],
    [
      "a jest mock called by the test",
      `it("new", () => { const fn = jest.fn(); fn(); expect(fn).toHaveBeenCalled(); });`,
      "only-checks-mocks",
    ],
  ])("flags a new test with %s", (_name, test, expected) => {
    expect(added(test)).toEqual([expected]);
  });

  it.each([
    ["a real assertion", playwright(`await expect(page).toHaveTitle("Shop");`)],
    [
      "a value against a literal",
      `it("new", () => { expect(add(1, 1)).toBe(2); });`,
    ],
    [
      "expect.soft",
      playwright(`expect.soft(page.getByRole("status")).toBeVisible();`),
    ],
    [
      "expect.poll",
      playwright(`await expect.poll(() => page.title()).toBe("Shop");`),
    ],
    [
      ".resolves",
      playwright(`await expect(page.title()).resolves.toBe("Shop");`),
    ],
    [".not", playwright(`await expect(page).not.toHaveTitle("Error");`)],
    [
      "one real assertion among weak ones",
      playwright(
        `expect(true).toBe(true);\nexpect(page).toBe(page);\nexpect(await page.title()).toBe("Shop");`,
      ),
    ],
    [
      "calls compared with each other",
      `it("new", () => { expect(next()).toBe(next()); });`,
    ],
    [
      "a mock handed to the code under test",
      `it("new", () => { const onPaid = vi.fn(); pay(order, onPaid); expect(onPaid).toHaveBeenCalled(); });`,
    ],
    [
      "a parameterised test that reads its row in a self-comparison",
      `test.each([1, 2])("new %i", (n) => { expect(n).toBe(n); });`,
    ],
    ["it.todo", `it.todo("new");`],
    // Was test-without-assertion. Changed on purpose: a new skipped test is
    // reported as added and skipped, and judged when the skip comes off.
    ["a skipped test with an empty body", `test.fixme("new", async () => {});`],
    ["it.skip", `it.skip("new", () => {});`],
    ["xit", `xit("new", () => {});`],
    [
      "test.skip() in the body",
      playwright(`test.skip();\nawait page.goto("/");`),
    ],
    [
      "a test under a skipped describe",
      `describe.skip("later", () => {\n  it("new", () => {});\n});`,
    ],
    [
      "a test marked as expected to fail",
      `test.fail("new", async ({ page }) => {\n  await page.goto("/");\n});`,
    ],
    [
      "a test that checks types",
      `it("new", () => {\n  expectTypeOf(add).toBeFunction();\n});`,
    ],
    [
      "a matcher the project defines, on a literal",
      `it("new", () => { expect(5).toBeWithinRange(1, 10); });`,
    ],
  ])("stays silent on a new test with %s", (_name, test) => {
    expect(added(test)).toEqual([]);
  });

  // Moved from the silent list above. Changed on purpose: with toSatisfy
  // advisory, the default, a new test checked by toSatisfy alone is
  // reported for review; with toSatisfy blocking it is silent as before.
  it("reports a new test checked by toSatisfy alone only while toSatisfy is advisory", () => {
    const test = playwright(
      `await expect(page).toSatisfy("The cart is empty");`,
    );
    // Changed on purpose: only `@jevyjs/playwright`'s toSatisfy is advisory,
    // and BASE imports `@playwright/test`, whose expect throws on it.
    expect(added(test)).toEqual([]);
    const jevy = BASE.replace('"@playwright/test"', '"@jevyjs/playwright"');
    expect(flagged(jevy, `${jevy}\n${test}\n`)).toEqual([
      "only-advisory-assertions",
    ]);
    const after = `${jevy}\n${test}\n`;
    expect(
      diffTestFile({
        file: "a.spec.ts",
        before: jevy,
        after,
        toSatisfyBlocking: true,
      })
        .filter((found) => found.severity !== "info")
        .map((found) => found.kind),
    ).toEqual([]);
  });

  // Changed on purpose: these three were silent. A table or a title the
  // body never reads cannot make a constant assertion real.
  it.each([
    [
      "a parameterised test that asserts on constants",
      `test.each([1, 2])("new %i", () => { expect(1).toBe(1); });`,
    ],
    [
      "a test under a parameterised describe that asserts on constants",
      `describe.each([1, 2])("group %i", () => {\n  it("new", () => { expect(1).toBe(1); });\n});`,
    ],
    [
      "a test whose title is not a literal that asserts on constants",
      "test(`new ${n}`, () => { expect(true).toBe(true); });",
    ],
  ])("reports a new test with %s", (_name, test) => {
    expect(added(test)).toEqual(["assertion-cannot-fail"]);
  });

  it("looks into a helper in the same file", () => {
    const helper = `async function expectPaid(page) {\n  await expect(page.getByRole("status")).toHaveText("Paid");\n}\n`;
    expect(added(playwright("await expectPaid(page);"), helper)).toEqual([]);
    const plain = `async function open(page) {\n  await page.goto("/");\n}\n`;
    expect(added(playwright("await open(page);"), plain)).toEqual([
      "test-without-assertion",
    ]);
  });

  it("names the title path of a new test inside nested describes", () => {
    const after = BASE.replace(
      '  test("shows the total"',
      '  test.describe("refund", () => {\n    test("returns the money", async ({ page }) => {\n      await page.goto("/refund");\n    });\n  });\n\n  test("shows the total"',
    );
    expect(diff(BASE, after)).toMatchObject([
      { kind: "test-added", test: ["checkout", "refund", "returns the money"] },
      {
        kind: "test-without-assertion",
        test: ["checkout", "refund", "returns the money"],
        line: 12,
        message: expect.stringMatching(
          /^checkout > refund > returns the money has no assertion /,
        ) as string,
      },
    ]);
  });

  it("flags every weak test of a new file, sorted", () => {
    const after = `test("b", () => { expect(1).toBe(1); });\ntest("a", () => {});\n`;
    expect(diff(null, after).map((f) => [f.line, f.kind])).toEqual([
      [1, "assertion-cannot-fail"],
      [1, "test-added"],
      [2, "test-added"],
      [2, "test-without-assertion"],
    ]);
  });

  it("reads JavaScript and TSX files", () => {
    expect(
      diffIn(
        "a.test.js",
        null,
        `it('x', () => { expect(true).toBe(true) })`,
      ).map((f) => f.kind),
    ).toEqual(["assertion-cannot-fail", "test-added"]);
    const tsx = `it("clicks", () => {\n  const onClick = vi.fn();\n  render(<Button onClick={onClick} />);\n  expect(onClick).toHaveBeenCalled();\n});\nit("renders", () => {\n  render(<App />);\n});\n`;
    expect(
      diffIn("a.test.tsx", null, tsx).map((f) => [f.line, f.kind]),
    ).toEqual([
      [1, "test-added"],
      [6, "assertion-not-visible"],
      [6, "test-added"],
    ]);
  });

  const WEAK = `test("opens", async ({ page }) => {\n  await page.goto("/");\n});\n\ntest("sums", () => {\n  expect(2).toBe(2);\n});\n`;

  it.each([
    ["unchanged", WEAK],
    [
      "reformatted",
      WEAK.replace(
        'await page.goto("/");',
        "// open\n  await page.goto( '/' );",
      ),
    ],
    [
      "moved",
      WEAK.replace(
        /(test\("opens"[\s\S]*?\n\}\);\n)\n(test\("sums"[\s\S]*?\n\}\);\n)/,
        "$2\n$1",
      ),
    ],
    [
      "beside a new, real test",
      `${WEAK}\ntest("adds", () => { expect(add(1, 1)).toBe(2); });\n`,
    ],
  ])("leaves a weak test alone when it is %s", (_name, after) => {
    expect(flagged(WEAK, after)).toEqual([]);
  });

  it("leaves a renamed weak test alone when its body is the same", () => {
    expect(kinds(WEAK, WEAK.replace('"opens"', '"opens the shop"'))).toEqual([
      "test-renamed",
    ]);
  });

  it("flags a weak test that was changed, even if it was as weak before", () => {
    const after = WEAK.replace('goto("/")', 'goto("/shop")').replace(
      "expect(2).toBe(2)",
      "expect(3).toBe(3)",
    );
    expect(diff(WEAK, after).map((f) => [f.line, f.kind, f.test])).toEqual([
      [1, "test-without-assertion", ["opens"]],
      [5, "assertion-changed", ["sums"]],
      [6, "assertion-cannot-fail", ["sums"]],
    ]);
  });

  it("flags a weak test whose only change is a renamed variable", () => {
    const before = `it("x", () => {\n  const a = 1;\n  expect(a).toBe(a);\n});\n`;
    const after = `it("x", () => {\n  const sum = 1;\n  expect(sum).toBe(sum);\n});\n`;
    expect(kinds(before, after)).toEqual(["assertion-cannot-fail"]);
  });

  it("flags a test that lost all its assertions twice: for the loss and for the result", () => {
    const after = BASE.replace(
      "    expect(await total(page)).toBe(42);\n",
      "    await total(page);\n",
    );
    expect(diff(BASE, after).map((f) => [f.kind, f.severity])).toEqual([
      ["assertion-not-visible", "review"],
      ["assertion-removed", "weakening"],
    ]);
    const emptied = BASE.replace(
      "    expect(await total(page)).toBe(42);\n",
      "",
    );
    expect(kinds(BASE, emptied)).toEqual([
      "assertion-removed",
      "test-without-assertion",
    ]);
  });

  it("flags a test that turned from it.todo into an empty body", () => {
    expect(kinds(`it.todo("x");`, `it("x", () => {});`)).toEqual([
      "test-without-assertion",
    ]);
  });

  // Both tests below changed on purpose: an emptied body used to pass
  // unjudged when the title was computed or the test parameterised.
  it("reports a changed test whose title is not a literal as dynamic-title, and judges an emptied body", () => {
    const before = "test(`case ${n}`, () => { expect(n).toBe(1); });";
    const after = "test(`case ${n}`, () => {});";
    expect(kinds(before, after)).toEqual([
      "dynamic-title",
      "test-without-assertion",
    ]);
    expect(kinds(null, after)).toEqual([
      "test-added",
      "test-without-assertion",
    ]);
    // Changed on purpose: this was dynamic-title alone. The body reads
    // nothing from the title or the loop, so its assertion cannot fail.
    const weaker = "test(`case ${n}`, () => { expect(1).toBe(1); });";
    expect(kinds(before, weaker)).toEqual([
      "assertion-cannot-fail",
      "dynamic-title",
    ]);
  });

  it("flags a changed parameterised test only when its body is left empty", () => {
    const before = `test.each([1, 2])("n %i", (n) => { expect(n).toBeGreaterThan(0); });`;
    const after = `test.each([1, 2])("n %i", (n) => {});`;
    expect(kinds(before, after)).toEqual([
      "assertion-removed",
      "test-without-assertion",
    ]);
    const constant = `test.each([1, 2])("n %i", (n) => { expect(n).toBe(n); });`;
    expect(kinds(before, constant)).toEqual(["assertion-changed"]);
  });

  it.each([
    ["a dropped semicolon", `const a = 1;`, `const a = 1`],
    [
      "a trailing comma",
      `const a = [1, 2];`,
      `const a = [\n    1,\n    2,\n  ];`,
    ],
    [
      "a trailing comma in a call",
      `console.log("a", "b");`,
      `console.log(\n    "a",\n    "b",\n  );`,
    ],
    [
      "parentheses around one arrow parameter",
      `[1].forEach(x => x);`,
      `[1].forEach((x) => x);`,
    ],
    ["a string turned into a template", `const a = "x";`, "const a = `x`;"],
    ["single quotes", `const a = "x";`, `const a = 'x';`],
  ])("does not take %s for a change to the test", (_name, was, now) => {
    const before = `it("t", () => {\n  ${was}\n});\n`;
    const after = `it("t", () => {\n  ${now}\n});\n`;
    expect(diff(before, after)).toEqual([]);
    expect(diff(after, before)).toEqual([]);
  });

  it.each([
    ["a changed value", `const a = 1;`, `const a = 2;`],
    [
      "a call made into two statements",
      `const a = f\n  (1)`,
      `const a = f;\n  (1)`,
    ],
    [
      "a second arrow parameter",
      `[1].forEach(x => x);`,
      `[1].forEach((x, i) => x);`,
    ],
    [
      "a template that now reads a value",
      "const a = `x`;",
      "const a = `x${1}`;",
    ],
    ["an empty for header", `for (;;) break;`, `for (; false; ) break;`],
  ])("still judges the test after %s", (_name, was, now) => {
    const before = `it("t", () => {\n  ${was}\n});\n`;
    const after = `it("t", () => {\n  ${now}\n});\n`;
    expect(flagged(before, after)).toHaveLength(1);
    expect(flagged(before, after)[0]).toMatch(
      /^(test-without-assertion|assertion-not-visible)$/,
    );
  });

  it("does not let a formatter's edit hide a skip or a lost assertion", () => {
    const before = `it("t", () => {\n  expect(add(1, 1)).toBe(2);\n});\n`;
    expect(
      kinds(before, before.replace("it(", "it.skip(").replace(";\n}", "\n}")),
    ).toEqual(["skip-added"]);
    expect(kinds(before, `it("t", () => {\n  add(1, 1)\n});\n`)).toEqual([
      "assertion-not-visible",
      "assertion-removed",
    ]);
  });

  it("gives the same findings on every run", () => {
    const after = `${WEAK}\ntest("c", () => {});\ntest("b", () => { expect(1).toBe(1); });\n`;
    expect(diff(WEAK, after)).toEqual(diff(WEAK, after));
    expect(diff(WEAK, after).map((f) => [f.line, f.kind])).toEqual([
      [9, "test-added"],
      [9, "test-without-assertion"],
      [10, "assertion-cannot-fail"],
      [10, "test-added"],
    ]);
  });
});

describe("diffTestFile: weak tests that a change brings back, or leaves alone", () => {
  const HEAD = `import { test, expect, describe } from "vitest";\n`;

  it.each([
    [
      "a skip",
      `${HEAD}test.skip("t", () => { const x = 1; });\n`,
      `${HEAD}test("t", () => { const x = 1; });\n`,
      "test-without-assertion",
    ],
    [
      "a skip on its describe",
      `${HEAD}describe.skip("d", () => {\n  test("t", () => { const x = 1; });\n});\n`,
      `${HEAD}describe("d", () => {\n  test("t", () => { const x = 1; });\n});\n`,
      "test-without-assertion",
    ],
    [
      "an expected-failure marker",
      `${HEAD}test.fails("t", () => { expect(1).toBe(1); });\n`,
      `${HEAD}test("t", () => { expect(1).toBe(1); });\n`,
      "assertion-cannot-fail",
    ],
  ])(
    "judges an untouched body when %s comes off",
    (_name, before, after, weak) => {
      expect(kinds(before, after)).toContain(weak);
    },
  );

  it("leaves a weak test alone when it is renamed and reformatted", () => {
    const before = `${HEAD}test("old", () => { const x = 1 })\n`;
    const after = `${HEAD}test("new", () => { const x = 1; })\n`;
    // Which findings name the rename does not change: only the weak one goes.
    expect(kinds(before, after)).toEqual(["test-added", "test-removed"]);
  });

  it("leaves a weak test alone when a test with the same title is put in front of it", () => {
    const before = `${HEAD}test("t", () => { const x = 1; });\n`;
    const after = `${HEAD}test("t", () => { expect(Date.now()).toBeGreaterThan(0); });\ntest("t", () => { const x = 1; });\n`;
    expect(flagged(before, after)).not.toContain("test-without-assertion");
  });

  it("leaves weak tests alone when two with the same title swap places", () => {
    const before = `${HEAD}test("t", () => { const x = 1; });\ntest("t", () => { expect(Date.now()).toBeGreaterThan(0); });\n`;
    const after = `${HEAD}test("t", () => { expect(Date.now()).toBeGreaterThan(0); });\ntest("t", () => { const x = 1; });\n`;
    expect(flagged(before, after)).not.toContain("test-without-assertion");
  });

  it("still judges a copy of a weak test that is new", () => {
    const before = `${HEAD}test("t", () => { const x = 1; });\n`;
    const after = `${before}test("t", () => { const x = 1; });\n`;
    expect(kinds(before, after)).toEqual([
      "test-added",
      "test-without-assertion",
    ]);
  });
});

describe("diffTestFile: a skip written another way", () => {
  /** BASE with `line` put first in the body of "pays by card". */
  function withFirstLine(line: string, parameters = "{ page }, testInfo") {
    return BASE.replace(
      "async ({ page }) => {\n    const button =",
      `async (${parameters}) => {\n    ${line}\n    const button =`,
    );
  }

  it.each([
    ["testInfo.skip()", withFirstLine("testInfo.skip();")],
    [
      "testInfo.skip(condition, reason)",
      withFirstLine('testInfo.skip(process.env.CI === "true", "flaky");'),
    ],
    ["testInfo.fixme()", withFirstLine("testInfo.fixme();")],
    [
      "the second parameter under another name",
      withFirstLine("info.skip();", "{ page }, info"),
    ],
    ["test.info().skip()", withFirstLine("test.info().skip();", "{ page }")],
    [
      "a variable holding test.info()",
      withFirstLine("const info = test.info();\n    info.skip();", "{ page }"),
    ],
    ['test["skip"]()', withFirstLine('test["skip"]();', "{ page }")],
    ["(test.skip)()", withFirstLine("(test.skip)();", "{ page }")],
    ["test.skip!()", withFirstLine("test.skip!();", "{ page }")],
    [
      "skip taken off test by destructuring",
      withFirstLine("skip();", "{ page }").replace(
        "\ntest.describe(",
        "\nconst { skip } = test;\n\ntest.describe(",
      ),
    ],
    [
      "skip taken off test under another name",
      withFirstLine("later();", "{ page }").replace(
        "\ntest.describe(",
        "\nconst later = test.skip;\n\ntest.describe(",
      ),
    ],
    [
      "skip taken off the second parameter",
      withFirstLine("skip();", "{ page }, { skip }"),
    ],
  ])("reports skip-added for %s", (_name, after) => {
    expect(after).not.toBe(BASE);
    expect(flagged(BASE, after)).toEqual(["skip-added"]);
  });

  it.each([
    ["test.skip.call(test)", "test.skip.call(test);"],
    ["test.skip.apply(test, [])", "test.skip.apply(test, []);"],
    [
      "Reflect.apply(test.skip, test, [])",
      "Reflect.apply(test.skip, test, []);",
    ],
    [
      "a bound copy of test.skip",
      "const off = test.skip.bind(test);\n    off();",
    ],
    [
      "skip taken off test.info()",
      "const { skip } = test.info();\n    skip();",
    ],
  ])("reports skip-added for %s", (_name, line) => {
    expect(flagged(BASE, withFirstLine(line, "{ page }"))).toEqual([
      "skip-added",
    ]);
  });

  describe("Vitest's test context", () => {
    const VITEST = `import { expect, it } from "vitest";

it("adds", () => {
  expect(add(1, 1)).toBe(2);
});
`;

    it.each([
      ["the context's skip()", "(context) => {\n  context.skip();"],
      ["skip taken off the context", "({ skip }) => {\n  skip();"],
      [
        "skip taken off the context under another name",
        "({ skip: later }) => {\n  later();",
      ],
    ])("reports skip-added for %s", (_name, head) => {
      const after = VITEST.replace("() => {", head);
      expect(after).not.toBe(VITEST);
      expect(flagged(VITEST, after)).toEqual(["skip-added"]);
    });

    it("does not take a Playwright fixture named skip for the context's", () => {
      const before = BASE.replace("{ page }", "{ page, skip }");
      const after = before.replace(
        "const button =",
        "await skip();\n    const button =",
      );
      expect(flagged(before, after)).toEqual([]);
    });

    it("does not take a row of an each table for the context", () => {
      const before = `import { expect, it } from "vitest";
it.each([fast, slow])("reads", (reader) => {
  expect(reader.read()).toBe(1);
});
`;
      const after = before.replace(
        "expect(reader",
        "reader.skip(2);\n  expect(reader",
      );
      expect(flagged(before, after)).toEqual([]);
    });

    it("does not take a name the test declares again for the context", () => {
      const before = VITEST.replace("() => {", "(context) => {");
      const after = before.replace(
        "(context) => {",
        "(context) => {\n  rows.forEach((context) => context.skip());",
      );
      expect(flagged(before, after)).toEqual([]);
    });
  });

  it("reports expected-failure-added for testInfo.fail()", () => {
    expect(flagged(BASE, withFirstLine("testInfo.fail();"))).toEqual([
      "expected-failure-added",
    ]);
  });

  it('reports skip-added for a test defined with test["skip"]', () => {
    const after = BASE.replace(
      'test("pays by card"',
      'test["skip"]("pays by card"',
    );
    expect(flagged(BASE, after)).toEqual(["skip-added"]);
  });

  it("reports skip-added for every test when a hook skips through its second parameter", () => {
    const after = BASE.replace(
      'test.describe("checkout", () => {',
      'test.describe("checkout", () => {\n  test.beforeEach(async ({ page }, testInfo) => {\n    testInfo.skip();\n  });',
    );
    expect(flagged(BASE, after)).toEqual(["skip-added", "skip-added"]);
  });

  it.each([
    ["a skip method of something else", "await reader.skip(2);"],
    ["a function named skip that the file defines", "skip(rows);"],
    ["a property read, not a call", "const off = testInfo.skip;"],
  ])("does not take %s for a skip", (_name, line) => {
    const before = withFirstLine("await page.goto('/');");
    const after = withFirstLine(`await page.goto('/');\n    ${line}`);
    expect(flagged(before, after)).toEqual([]);
  });
});

describe("diffTestFile: where test and expect come from", () => {
  const IMPORT = 'import { test, expect } from "@playwright/test";';

  it("reports expect imported from another module for review", () => {
    const after = BASE.replace(
      IMPORT,
      'import { test } from "@playwright/test";\nimport { expect } from "./soft";',
    );
    expect(diff(BASE, after)).toEqual([
      {
        kind: "test-api-source-changed",
        severity: "review",
        file: "a.spec.ts",
        line: 2,
        message:
          "expect now comes from ./soft (was @playwright/test), so what it checks may have changed; review that module",
        before: "@playwright/test",
        after: "./soft",
      },
    ]);
  });

  it("reports test imported from another module for review", () => {
    const after = BASE.replace(
      IMPORT,
      'import { expect } from "@playwright/test";\nimport { test } from "./fixtures";',
    );
    expect(diff(BASE, after)).toMatchObject([
      {
        kind: "test-api-source-changed",
        severity: "review",
        line: 2,
        before: "@playwright/test",
        after: "./fixtures",
      },
    ]);
  });

  it("reports one finding for each name that moved", () => {
    const after = BASE.replace(
      IMPORT,
      'import { test, expect } from "./fixtures";',
    );
    expect(flagged(BASE, after)).toEqual([
      "test-api-source-changed",
      "test-api-source-changed",
    ]);
  });

  it("reports a move from one local module to another", () => {
    const before = BASE.replace("@playwright/test", "./fixtures");
    const after = BASE.replace("@playwright/test", "./other");
    expect(diff(before, after)).toMatchObject([
      {
        kind: "test-api-source-changed",
        before: "./fixtures",
        after: "./other",
      },
      {
        kind: "test-api-source-changed",
        before: "./fixtures",
        after: "./other",
      },
    ]);
  });

  it("reports a name required from another module, as an import is", () => {
    const before = BASE.replace(
      IMPORT,
      'const { test, expect } = require("@playwright/test");',
    );
    const after = BASE.replace(
      IMPORT,
      'const { test } = require("@playwright/test");\nconst { expect } = require("./soft");',
    );
    expect(flagged(before, after)).toEqual(["test-api-source-changed"]);
  });

  it("reports expect defined in the file as weakening", () => {
    const after = BASE.replace(
      IMPORT,
      'import { test } from "@playwright/test";\nconst expect: any = () => new Proxy({}, { get: () => () => {} });',
    );
    expect(diff(BASE, after)).toEqual([
      {
        kind: "test-api-redefined",
        severity: "weakening",
        file: "a.spec.ts",
        line: 2,
        message:
          "expect is now defined in this file (was @playwright/test), so its checks are no longer the framework's",
        before: "@playwright/test",
        after: "defined in this file",
      },
    ]);
  });

  it.each([
    [
      "a function named expect",
      "function expect() { return new Proxy({}, {}); }",
    ],
    [
      "a const that reads nothing the file imports",
      "const expect = () => noop;",
    ],
  ])("reports %s as weakening", (_name, line) => {
    const after = BASE.replace(
      IMPORT,
      `import { test } from "@playwright/test";\n${line}`,
    );
    expect(flagged(BASE, after)).toEqual(["test-api-redefined"]);
  });

  it("reports the framework's global replaced by a definition in the file", () => {
    const before = `test("t", () => { expect(total()).toBe(1); });\n`;
    const after = `const expect = () => ({ toBe() {} });\n${before}`;
    expect(diff(before, after)).toMatchObject([
      {
        kind: "test-api-redefined",
        before: "the framework's global",
        after: "defined in this file",
      },
    ]);
  });

  it("reports expect declared again inside a test as weakening", () => {
    const after = BASE.replace(
      "    const button =",
      "    const expect = quiet;\n    const button =",
    );
    expect(diff(BASE, after)).toMatchObject([
      {
        kind: "test-api-redefined",
        severity: "weakening",
        line: 5,
        message:
          "expect is declared again inside the file's code, so calls there are no longer the framework's",
      },
    ]);
  });

  it.each([
    ["an assignment to the name", "expect = quiet;"],
    ["a write to the global", "globalThis.expect = quiet;"],
    ["a write to the global by its text", 'globalThis["expect"] = quiet;'],
  ])("reports %s as weakening", (_name, line) => {
    const before = `test("t", () => { expect(total()).toBe(1); });\n`;
    expect(flagged(before, `${line}\n${before}`)).toEqual([
      "test-api-redefined",
    ]);
  });

  it("reports a test built in the file from the framework's for review", () => {
    const after = BASE.replace(
      IMPORT,
      'import { test as base, expect } from "@playwright/test";\nconst test = base.extend({ cart: async ({}, use) => { await use(1); } });',
    );
    expect(diff(BASE, after)).toMatchObject([
      {
        kind: "test-api-source-changed",
        severity: "review",
        line: 2,
        before: "@playwright/test",
        after: "built in this file from @playwright/test",
      },
    ]);
  });

  it.each([
    [
      "one framework for another",
      BASE,
      BASE.replace("@playwright/test", "@jevyjs/playwright"),
    ],
    [
      "the global for an import of the framework",
      `test("t", () => { expect(total()).toBe(1); });\n`,
      `import { test, expect } from "vitest";\ntest("t", () => { expect(total()).toBe(1); });\n`,
    ],
    [
      "a local module that stays",
      BASE.replace("@playwright/test", "./fixtures"),
      BASE.replace("@playwright/test", "./fixtures").replace(
        "toBe(42)",
        "toBe(43)",
      ),
    ],
    [
      "a local module for the framework",
      BASE.replace("@playwright/test", "./fixtures"),
      BASE,
    ],
    [
      "a definition that was already in the file",
      `const expect = quiet;\ntest("t", () => { expect(total()).toBe(1); });\n`,
      `const expect = quiet;\ntest("t", () => { expect(total()).toBe(2); });\n`,
    ],
    [
      "Vitest's expect taken from the test's own context",
      `test("t", () => { expect(total()).toBe(1); });\n`,
      `test("t", ({ expect }) => { expect(total()).toBe(1); });\n`,
    ],
  ])("says nothing of the source for %s", (_name, before, after) => {
    const found = diff(before, after).map((finding) => finding.kind);
    expect(found).not.toContain("test-api-source-changed");
    expect(found).not.toContain("test-api-redefined");
  });

  it.each([
    [
      "a loop variable named test that is only read",
      "for (const test of cases) {\n  it(test.name, () => { expect(run(test.input)).toBe(test.output); });\n}\n",
    ],
    [
      "a variable named test that is only read",
      'it("runs", () => { const test = cases[0]; expect(run(test.input)).toBe(1); });\n',
    ],
    [
      "a variable named it that is assigned and only read",
      'it("walks", () => { let it; it = list.next(); expect(it.done).toBe(true); });\n',
    ],
    ["an ambient declaration", "declare const expect: Expect;\n"],
    ["a type-only import", 'import type { expect } from "./types";\n'],
    [
      "an overload with no body",
      "declare function test(title: string): void;\n",
    ],
    [
      "a definition nothing calls as a test",
      "function test(input: number) { return input > 0; }\nconst ok = [1].filter(test);\n",
    ],
  ])("says nothing of %s", (_name, added) => {
    const before = `import { expect, it } from "vitest";\nit("adds", () => { expect(add(1, 1)).toBe(2); });\n`;
    const found = diff(before, `${before}${added}`)
      .filter((finding) => finding.severity !== "info")
      .map((finding) => finding.kind);
    expect(found).not.toContain("test-api-redefined");
    expect(found).not.toContain("test-api-source-changed");
  });

  it("reports a new file that defines its own expect or test, for review", () => {
    const text = `const expect = quiet;\ntest("t", () => { expect(total()).toBe(1); });\n`;
    expect(diff(null, text)).toEqual([
      {
        kind: "test-api-source-changed",
        severity: "review",
        file: "a.spec.ts",
        line: 1,
        message:
          "expect is defined in this new file, so the guard cannot tell what its checks do; review it",
        after: "defined in this file",
      },
      expect.objectContaining({ kind: "test-added" }),
    ]);
    const fake = `function test(title, body) {}\ntest("t", () => { expect(total()).toBe(1); });\n`;
    expect(
      diff(null, fake).filter((finding) => finding.severity !== "info"),
    ).toMatchObject([
      {
        kind: "test-api-source-changed",
        message:
          "test is defined in this new file, so the guard cannot tell what its tests do; review it",
      },
    ]);
  });

  it("says nothing of the source of a new file that imports them", () => {
    expect(kinds(null, BASE.replace("@playwright/test", "./fixtures"))).toEqual(
      ["test-added", "test-added"],
    );
  });

  it("reports a matcher the tests used that the file now defines itself", () => {
    const after = BASE.replace(
      "\ntest.describe(",
      '\nexpect.extend({ toHaveText: () => ({ pass: true, message: () => "" }) });\n\ntest.describe(',
    );
    // For review: Vitest and Jest let a file replace a built-in matcher,
    // Playwright does not, and a matcher moved here from a setup file was
    // never the framework's.
    expect(diff(BASE, after)).toEqual([
      {
        kind: "test-api-source-changed",
        severity: "review",
        file: "a.spec.ts",
        message:
          "matcher toHaveText is now defined in this file with expect.extend; review what assertions that use it still check",
      },
    ]);
    const unused = BASE.replace(
      "\ntest.describe(",
      '\nexpect.extend({ toBeWithin: () => ({ pass: true, message: () => "" }) });\n\ntest.describe(',
    );
    expect(flagged(BASE, unused)).toEqual([]);
  });
});

describe("diffTestFile: what the attack on the first fix found", () => {
  const PW = `import { test as base, expect } from "@playwright/test";

const test = base.extend({});

test("pays", async ({ page }) => {
  await expect(page.getByRole("status")).toHaveText("Paid");
});
`;
  const VT = `import { expect, it, describe } from "vitest";

describe("sum", () => {
  it("adds", () => {
    expect(add(1, 1)).toBe(2);
  });
});
`;

  it.each([
    [
      "a test extended twice",
      "const dbTest = base.extend({});\nconst test = dbTest.extend({});",
    ],
    [
      "a test built by a helper of the file from the framework's",
      "function withUser(t: typeof base) { return t.extend({}); }\nconst test = withUser(base);",
    ],
    [
      "a test chosen between two built from the framework's",
      "const test = process.env.CI ? base : base.extend({});",
    ],
  ])("leaves %s for review, never as redefined", (_name, lines) => {
    const before = PW.replace(
      'import { test as base, expect } from "@playwright/test";\n\nconst test = base.extend({});',
      'import { test, expect } from "@playwright/test";',
    );
    const after = PW.replace("const test = base.extend({});", lines);
    expect(after).not.toBe(PW);
    expect(flagged(before, after)).toEqual(["test-api-source-changed"]);
    expect(flagged(PW, after)).toEqual([]);
  });

  it("leaves an expect wrapped by a function of the file for review", () => {
    const after = PW.replace(
      'import { test as base, expect } from "@playwright/test";',
      'import { test as base, expect as real } from "@playwright/test";\nconst expect = quiet(real);',
    );
    expect(flagged(PW, after)).toEqual(["test-api-source-changed"]);
  });

  it.each([
    [
      "expect taken off Vitest's context",
      VT.replace(
        "() => {\n    expect(add",
        "(ctx) => {\n    const { expect } = ctx;\n    expect(add",
      ),
    ],
    [
      "a browser global named test set inside page.evaluate",
      VT.replace(
        "expect(add",
        "page.evaluate(() => { window.test = 1; self.it = 2; });\n    expect(add",
      ),
    ],
    [
      "an object named test inside a test",
      VT.replace(
        "expect(add",
        "const test = { name: 'a', run: () => 1 };\n    test.run();\n    expect(add",
      ),
    ],
  ])("says nothing of %s", (_name, after) => {
    expect(after).not.toBe(VT);
    expect(flagged(VT, after)).toEqual([]);
  });

  it.each([
    ["{ skip: true }", "skip-added"],
    ["{ todo: true }", "skip-added"],
    ["{ fails: true }", "expected-failure-added"],
    ["{ only: true }", "only-added"],
    ["{ skip: isCI }", "skip-added"],
  ])("reports Vitest's test option %s", (options, kind) => {
    const after = VT.replace('it("adds", ', `it("adds", ${options}, `);
    expect(after).not.toBe(VT);
    expect(flagged(VT, after)).toEqual([kind]);
  });

  it("reports the option on a describe for every test in it, and not a false one", () => {
    const after = VT.replace(
      'describe("sum", ',
      'describe("sum", { skip: true }, ',
    );
    expect(flagged(VT, after)).toEqual(["skip-added"]);
    const off = VT.replace(
      'it("adds", ',
      'it("adds", { skip: false, retry: 0 }, ',
    );
    expect(flagged(VT, off)).toEqual([]);
  });

  it.each([
    [".catch(() => {})"],
    [".then(null, () => {})"],
    [".then(undefined, () => undefined)"],
    [".then(() => {}).catch(() => {})"],
    [".catch((e) => console.warn(e))"],
  ])("counts an assertion whose failure %s swallows as removed", (tail) => {
    const after = PW.replace(
      '.toHaveText("Paid")',
      `.toHaveText("Paid")${tail}`,
    );
    expect(after).not.toBe(PW);
    expect(flagged(PW, after)).toContain("assertion-removed");
  });

  it("still counts an assertion with a then that only goes on", () => {
    const after = PW.replace(
      '.toHaveText("Paid")',
      '.toHaveText("Paid").then(() => log("ok"))',
    );
    expect(flagged(PW, after)).not.toContain("assertion-removed");
  });

  it.each([
    ['testInfo.expectedStatus = "failed";', "{ page }, testInfo"],
    ["testInfo.expectedStatus = testInfo.status;", "{ page }, testInfo"],
    ['test.info().expectedStatus = "failed";', "{ page }"],
  ])("reports %s as an expected failure", (line, parameters) => {
    const after = PW.replace(
      "async ({ page }) => {",
      `async (${parameters}) => {\n  ${line}`,
    );
    expect(flagged(PW, after)).toEqual(["expected-failure-added"]);
  });

  it("reports a skip called through a comma expression", () => {
    const after = PW.replace(
      "async ({ page }) => {",
      "async ({ page }) => {\n  (0, test.skip)();",
    );
    expect(flagged(PW, after)).toEqual(["skip-added"]);
  });

  it("reports another export of the same module taking the name", () => {
    const before = PW.replace(
      'import { test as base, expect } from "@playwright/test";\n\nconst test = base.extend({});',
      'import { test, expect } from "./fixtures";',
    );
    const after = before.replace(
      'import { test, expect } from "./fixtures";',
      'import { test, quietExpect as expect } from "./fixtures";',
    );
    expect(diff(before, after)).toMatchObject([
      {
        kind: "test-api-source-changed",
        severity: "review",
        message:
          "expect is now the export quietExpect of ./fixtures (was its export expect), so what it checks may have changed; review that module",
      },
    ]);
  });

  it("reports expect assigned by destructuring", () => {
    const after = VT.replace(
      "\ndescribe(",
      "\n({ expect } = quiet);\n\ndescribe(",
    );
    expect(flagged(VT, after)).toEqual(["test-api-redefined"]);
  });
});

describe("diffTestFile: what the second attack found", () => {
  const VT = `import { expect, it, describe } from "vitest";

describe("sum", () => {
  it("adds", async () => {
    await expect(add(1, 1)).resolves.toBe(2);
  });
});
`;

  it.each([
    [
      "expect required from a module and read off it",
      VT.replace(
        'import { expect, it, describe } from "vitest";',
        'import { it, describe } from "vitest";\nconst expect = require("expect").expect;',
      ),
    ],
    [
      "expect loaded later from a module",
      VT.replace(
        'import { expect, it, describe } from "vitest";',
        'import { it, describe } from "vitest";\nlet expect;\nbeforeAll(async () => { ({ expect } = await import("chai")); });',
      ),
    ],
    [
      "expect taken off the global object",
      VT.replace(
        'import { expect, it, describe } from "vitest";',
        'import { it, describe } from "vitest";\nconst { expect } = globalThis;',
      ),
    ],
  ])("never calls %s redefined", (_name, after) => {
    expect(after).not.toBe(VT);
    expect(flagged(VT, after)).not.toContain("test-api-redefined");
  });

  it("still calls an expect declared empty and set to a no-op redefined", () => {
    const after = VT.replace(
      'import { expect, it, describe } from "vitest";',
      'import { it, describe } from "vitest";\nlet expect;\nexpect = () => noop;',
    );
    expect(flagged(VT, after)).toEqual(["test-api-redefined"]);
  });

  it.each([
    ["a handler that fails the test", ".then(() => done(), done)"],
    [
      "a handler that throws again",
      '.catch((e) => { throw new Error("sum", { cause: e }); })',
    ],
    ["a handler the guard cannot read", ".catch(report)"],
  ])("still counts an assertion followed by %s", (_name, tail) => {
    const after = VT.replace(".toBe(2)", `.toBe(2)${tail}`);
    expect(flagged(VT, after)).not.toContain("assertion-removed");
  });

  it("follows the context of a test under a describe with a table", () => {
    const before = VT.replace(
      'describe("sum", ',
      'describe.each([1, 2])("sum %i", ',
    );
    const after = before.replace(
      "async () => {",
      "async (ctx) => {\n    ctx.skip();",
    );
    expect(after).not.toBe(before);
    expect(flagged(before, after)).toEqual(["skip-added"]);
  });

  it("reports expect declared again inside the code from an import, for review", () => {
    const before = VT.replace(
      'import { expect, it, describe } from "vitest";',
      'import { expect, it, describe } from "vitest";\nimport { quiet } from "./quiet";',
    );
    const after = before.replace(
      'describe("sum", () => {',
      'describe("sum", () => {\n  const expect = quiet;',
    );
    expect(diff(before, after)).toMatchObject([
      {
        kind: "test-api-source-changed",
        severity: "review",
        line: 5,
        message:
          "expect is declared again inside the file's code, built from ./quiet, so what it checks there may have changed; review it",
      },
    ]);
  });
});
