import { describe, expect, it } from "vitest";
import { buildFingerprints, serialiseFingerprints } from "./build.js";
import type { FingerprintAttempt } from "./build.js";
import { FingerprintError } from "./schema.js";

function attempt(
  overrides: Partial<FingerprintAttempt> = {},
): FingerprintAttempt {
  return {
    testId: "t1",
    retry: 0,
    test: { spec: "tests/a.spec.ts", project: "chromium", test: ["a test"] },
    fingerprint: { pages: ["/"], elements: [], endpoints: [] },
    ...overrides,
  };
}

function named(
  testId: string,
  spec: string,
  project: string,
  test: readonly string[],
): FingerprintAttempt {
  return attempt({ testId, test: { spec, project, test } });
}

describe("fingerprints.json", () => {
  it("holds each test's identity and its pages", () => {
    expect(buildFingerprints([attempt()])).toEqual({
      v: 1,
      tool: "jevy-fingerprints",
      tests: [
        {
          spec: "tests/a.spec.ts",
          project: "chromium",
          test: ["a test"],
          pages: ["/"],
          elements: [],
          endpoints: [],
        },
      ],
    });
  });

  it("is two-space JSON with a final newline, keys in a fixed order", () => {
    const text = serialiseFingerprints(
      buildFingerprints([
        attempt({
          // Written in another order than the file's.
          test: {
            test: ["a test"],
            project: "chromium",
            spec: "tests/a.spec.ts",
          },
        }),
      ]),
    );
    expect(text).toBe(
      [
        "{",
        '  "v": 1,',
        '  "tool": "jevy-fingerprints",',
        '  "tests": [',
        "    {",
        '      "spec": "tests/a.spec.ts",',
        '      "project": "chromium",',
        '      "test": [',
        '        "a test"',
        "      ],",
        '      "pages": [',
        '        "/"',
        "      ],",
        '      "elements": [],',
        '      "endpoints": []',
        "    }",
        "  ]",
        "}",
        "",
      ].join("\n"),
    );
  });

  it("is the same whatever order the attempts arrive in", () => {
    const attempts = [
      named("1", "tests/b.spec.ts", "chromium", ["x"]),
      named("2", "tests/a.spec.ts", "firefox", ["x"]),
      named("3", "tests/a.spec.ts", "chromium", ["y"]),
      named("4", "tests/a.spec.ts", "chromium", ["group", "x"]),
      named("5", "tests/a.spec.ts", "chromium", ["group"]),
      named("6", "tests/a.spec.ts", "chromium", ["Z"]),
    ];
    const forwards = buildFingerprints(attempts);
    expect(buildFingerprints([...attempts].reverse())).toEqual(forwards);
    expect(
      forwards.tests.map((one) =>
        [one.spec, one.project, ...one.test].join(" "),
      ),
    ).toEqual([
      "tests/a.spec.ts chromium Z",
      "tests/a.spec.ts chromium group",
      "tests/a.spec.ts chromium group x",
      "tests/a.spec.ts chromium y",
      "tests/a.spec.ts firefox x",
      "tests/b.spec.ts chromium x",
    ]);
  });

  it("keeps only a test's last attempt", () => {
    const report = buildFingerprints([
      attempt({
        retry: 1,
        fingerprint: { pages: ["/", "/about"], elements: [], endpoints: [] },
      }),
      attempt({
        retry: 0,
        fingerprint: { pages: ["/"], elements: [], endpoints: [] },
      }),
    ]);
    expect(report.tests.map((one) => one.pages)).toEqual([["/", "/about"]]);
  });

  it("leaves out a test whose last attempt recorded nothing", () => {
    // Skipped, declared with Playwright's own test, or its worker died.
    const report = buildFingerprints([
      attempt({ retry: 0 }),
      attempt({ retry: 1, fingerprint: undefined }),
      named("other", "tests/b.spec.ts", "chromium", ["kept"]),
    ]);
    expect(report.tests.map((one) => one.spec)).toEqual(["tests/b.spec.ts"]);
  });

  it("keeps a test that visited no page", () => {
    const report = buildFingerprints([
      attempt({ fingerprint: { pages: [], elements: [], endpoints: [] } }),
    ]);
    expect(report.tests.map((one) => one.pages)).toEqual([[]]);
  });

  it("keeps the same test in two projects apart", () => {
    const report = buildFingerprints([
      named("1", "tests/a.spec.ts", "chromium", ["x"]),
      named("2", "tests/a.spec.ts", "firefox", ["x"]),
    ]);
    expect(report.tests.map((one) => one.project)).toEqual([
      "chromium",
      "firefox",
    ]);
  });

  it("refuses two attempts of one test with the same retry", () => {
    expect(() => buildFingerprints([attempt(), attempt()])).toThrow(
      FingerprintError,
    );
  });

  it("refuses a test file outside the Jevy root, and says what to set", () => {
    const outside = named("1", "../tests/a.spec.ts", "chromium", ["x"]);
    expect(() => buildFingerprints([outside])).toThrow(FingerprintError);
    expect(() => buildFingerprints([outside])).toThrow(/root/);
  });

  it("refuses a test with no title at all", () => {
    expect(() =>
      buildFingerprints([named("1", "tests/a.spec.ts", "chromium", [])]),
    ).toThrow(FingerprintError);
  });

  it("keeps a test whose title is empty, which Playwright allows", () => {
    // One oddly named test must not cost the run its fingerprints.
    const report = buildFingerprints([
      named("1", "tests/a.spec.ts", "chromium", ["group", ""]),
      named("2", "tests/a.spec.ts", "chromium", ["named"]),
    ]);
    expect(report.tests.map((one) => one.test)).toEqual([
      ["group", ""],
      ["named"],
    ]);
  });

  it("names the test file in what it refuses", () => {
    const bad = attempt({
      test: { spec: "tests/odd.spec.ts", project: "chromium", test: [] },
    });
    expect(() => buildFingerprints([bad])).toThrow(/tests\/odd\.spec\.ts/);
  });

  it("lists once a test that ran several times, with every page it visited", () => {
    // --repeat-each gives each repeat its own id and the same identity.
    const report = buildFingerprints([
      attempt({
        testId: "r0",
        fingerprint: { pages: ["/", "/b"], elements: [], endpoints: [] },
      }),
      attempt({
        testId: "r1",
        fingerprint: { pages: ["/a", "/b"], elements: [], endpoints: [] },
      }),
      attempt({ testId: "r2", fingerprint: undefined }),
    ]);
    expect(report.tests).toEqual([
      {
        spec: "tests/a.spec.ts",
        project: "chromium",
        test: ["a test"],
        pages: ["/", "/a", "/b"],
        elements: [],
        endpoints: [],
      },
    ]);
  });

  it("refuses a fingerprint a worker could not have attached", () => {
    expect(() =>
      buildFingerprints([
        attempt({
          fingerprint: { pages: ["/b", "/a"], elements: [], endpoints: [] },
        }),
      ]),
    ).toThrow(FingerprintError);
  });
});

describe("fingerprints.json: the elements a test used", () => {
  const SAVE = { role: "button", name: "Save" };
  const NOTE = { role: "textbox", name: "Note" };
  const NEXT = { role: "link", name: "Next" };

  it("holds each test's elements after its pages, each as a role and a name", () => {
    const text = serialiseFingerprints(
      buildFingerprints([
        attempt({
          fingerprint: { pages: ["/"], elements: [SAVE, NOTE], endpoints: [] },
        }),
      ]),
    );
    expect(text).toContain(
      [
        '      "pages": [',
        '        "/"',
        "      ],",
        '      "elements": [',
        "        {",
        '          "role": "button",',
        '          "name": "Save"',
        "        },",
        "        {",
        '          "role": "textbox",',
        '          "name": "Note"',
        "        }",
        "      ],",
        '      "endpoints": []',
        "    }",
      ].join("\n"),
    );
  });

  it("writes an element's keys in a fixed order", () => {
    const backwards = { name: "Save", role: "button" };
    const [one] = buildFingerprints([
      attempt({
        fingerprint: { pages: [], elements: [backwards], endpoints: [] },
      }),
    ]).tests;
    expect(JSON.stringify(one?.elements)).toBe(
      '[{"role":"button","name":"Save"}]',
    );
  });

  it("keeps the elements of a test's last attempt only", () => {
    const report = buildFingerprints([
      attempt({
        retry: 0,
        fingerprint: { pages: [], elements: [SAVE], endpoints: [] },
      }),
      attempt({
        retry: 1,
        fingerprint: { pages: [], elements: [NEXT], endpoints: [] },
      }),
    ]);
    expect(report.tests.map((one) => one.elements)).toEqual([[NEXT]]);
  });

  it("lists once a test that ran several times, with every element any run used", () => {
    const report = buildFingerprints([
      attempt({
        testId: "r0",
        fingerprint: { pages: [], elements: [SAVE, NOTE], endpoints: [] },
      }),
      attempt({
        testId: "r1",
        fingerprint: { pages: [], elements: [SAVE, NEXT], endpoints: [] },
      }),
    ]);
    expect(report.tests.map((one) => one.elements)).toEqual([
      [SAVE, NEXT, NOTE],
    ]);
  });

  it("refuses elements a worker could not have attached", () => {
    expect(() =>
      buildFingerprints([
        attempt({
          fingerprint: { pages: [], elements: [NOTE, SAVE], endpoints: [] },
        }),
      ]),
    ).toThrow(FingerprintError);
  });
});

describe("fingerprints.json: the endpoints a test called", () => {
  const LIST = { method: "GET", path: "/api/orders" };
  const ADD = { method: "POST", path: "/api/orders" };
  const CART = { method: "GET", path: "/api/cart" };

  function calling(
    endpoints: readonly { readonly method: string; readonly path: string }[],
    overrides: Partial<FingerprintAttempt> = {},
  ): FingerprintAttempt {
    return attempt({
      fingerprint: { pages: [], elements: [], endpoints },
      ...overrides,
    });
  }

  it("holds each test's endpoints after its elements, each as a method and a path", () => {
    const text = serialiseFingerprints(
      buildFingerprints([calling([LIST, ADD])]),
    );
    expect(text).toContain(
      [
        '      "elements": [],',
        '      "endpoints": [',
        "        {",
        '          "method": "GET",',
        '          "path": "/api/orders"',
        "        },",
        "        {",
        '          "method": "POST",',
        '          "path": "/api/orders"',
        "        }",
        "      ]",
        "    }",
      ].join("\n"),
    );
  });

  it("writes an endpoint's keys in a fixed order", () => {
    const backwards = { path: "/api/orders", method: "GET" };
    const [one] = buildFingerprints([calling([backwards])]).tests;
    expect(JSON.stringify(one?.endpoints)).toBe(
      '[{"method":"GET","path":"/api/orders"}]',
    );
  });

  it("keeps the endpoints of a test's last attempt only", () => {
    const report = buildFingerprints([
      calling([LIST], { retry: 0 }),
      calling([CART], { retry: 1 }),
    ]);
    expect(report.tests.map((one) => one.endpoints)).toEqual([[CART]]);
  });

  it("lists once a test that ran several times, with every endpoint any run called", () => {
    const report = buildFingerprints([
      calling([LIST, ADD], { testId: "r0" }),
      calling([CART, LIST], { testId: "r1" }),
    ]);
    expect(report.tests.map((one) => one.endpoints)).toEqual([
      [CART, LIST, ADD],
    ]);
  });

  it("is the same whatever order the repeats arrive in", () => {
    const repeats = [
      calling([LIST, ADD], { testId: "r0" }),
      calling([CART, LIST], { testId: "r1" }),
    ];
    expect(serialiseFingerprints(buildFingerprints(repeats))).toBe(
      serialiseFingerprints(buildFingerprints([...repeats].reverse())),
    );
  });

  it("refuses endpoints a worker could not have attached", () => {
    expect(() => buildFingerprints([calling([ADD, LIST])])).toThrow(
      FingerprintError,
    );
  });
});
