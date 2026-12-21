import { describe, expect, it } from "vitest";
import { CoverageError } from "./errors.js";
import { parseFingerprints } from "./fingerprints.js";

const TEST = {
  spec: "tests/a.spec.ts",
  project: "chromium",
  test: ["group", "a test"],
  pages: ["/", "/about"],
  elements: [
    { role: "button", name: "Save" },
    { role: "textbox", name: "" },
  ],
  endpoints: [
    { method: "GET", path: "/api/orders" },
    { method: "POST", path: "/api/orders" },
  ],
};

/** `TEST` with other endpoints. */
function calling(...endpoints: readonly unknown[]): unknown {
  return { ...TEST, endpoints };
}

function file(tests: readonly unknown[], extra: object = {}): string {
  return JSON.stringify({ v: 1, tool: "jevy-fingerprints", tests, ...extra });
}

describe("fingerprints.json, as jevy coverage reads it", () => {
  it("gives each test's identity and pages", () => {
    // The elements each test used and the endpoints it called come with them.
    expect(parseFingerprints(file([TEST]))).toEqual([TEST]);
  });

  it("may list no test, and a test may have no project or page", () => {
    expect(parseFingerprints(file([]))).toEqual([]);
    const bare = {
      ...TEST,
      project: "",
      pages: [],
      elements: [],
      endpoints: [],
    };
    expect(parseFingerprints(file([bare]))).toEqual([bare]);
  });

  it("refuses text that is not JSON, without echoing it", () => {
    expect(() => parseFingerprints("{secret")).toThrow(CoverageError);
    expect(() => parseFingerprints("{secret")).not.toThrow(/secret/);
  });

  it.each([
    ["a list", "[]"],
    ["null", "null"],
    [
      "another version",
      JSON.stringify({ v: 2, tool: "jevy-fingerprints", tests: [] }),
    ],
    [
      "another tool's file",
      JSON.stringify({ v: 1, tool: "jevy-report", tests: [] }),
    ],
    [
      "a missing tests list",
      JSON.stringify({ v: 1, tool: "jevy-fingerprints" }),
    ],
    ["tests that are not a list", file([]).replace("[]", "{}")],
    ["an unknown key", file([], { extra: true })],
    ["a test that is not an object", file(["x"])],
    ["a test with an unknown key", file([{ ...TEST, asserts: [] }])],
    [
      "a test with a missing key",
      file([{ spec: "a", project: "", test: ["t"] }]),
    ],
    ["an empty spec", file([{ ...TEST, spec: "" }])],
    ["a project that is not a string", file([{ ...TEST, project: null }])],
    ["no title", file([{ ...TEST, test: [] }])],
    ["a title that is not a string", file([{ ...TEST, test: [1] }])],
    ["titles that are not a list", file([{ ...TEST, test: "a test" }])],
    ["pages that are not a list", file([{ ...TEST, pages: "/" }])],
    ["a page that is not a string", file([{ ...TEST, pages: [1] }])],
    ["a page that is not a path", file([{ ...TEST, pages: ["about"] }])],
    ["no elements", file([{ ...TEST, elements: undefined }])],
    ["elements that are not a list", file([{ ...TEST, elements: {} }])],
    ["an element that is not an object", file([{ ...TEST, elements: ["x"] }])],
    [
      "an element with an unknown key",
      file([
        { ...TEST, elements: [{ role: "textbox", name: "", value: "x" }] },
      ]),
    ],
    ["an element with no name", file([{ ...TEST, elements: [{ role: "x" }] }])],
    [
      "an element whose role is not a string",
      file([{ ...TEST, elements: [{ role: 1, name: "" }] }]),
    ],
    [
      "an element whose role is empty",
      file([{ ...TEST, elements: [{ role: "", name: "Save" }] }]),
    ],
    [
      "an element whose role is not one lower-case word",
      file([{ ...TEST, elements: [{ role: "Not A Role", name: "" }] }]),
    ],
    [
      "an element whose name has a line break",
      file([{ ...TEST, elements: [{ role: "button", name: "a\nb" }] }]),
    ],
    [
      "an element whose name has a control character",
      file([{ ...TEST, elements: [{ role: "button", name: "a\u001b[2J" }] }]),
    ],
    [
      "an element whose name has a doubled space",
      file([{ ...TEST, elements: [{ role: "button", name: "a  b" }] }]),
    ],
    [
      "an element listed twice",
      file([{ ...TEST, elements: [TEST.elements[0], TEST.elements[0]] }]),
    ],
    [
      "elements out of order",
      file([{ ...TEST, elements: [TEST.elements[1], TEST.elements[0]] }]),
    ],
    [
      "an element whose name is not a string",
      file([{ ...TEST, elements: [{ role: "button", name: null }] }]),
    ],
    ["no endpoints", file([{ ...TEST, endpoints: undefined }])],
    ["endpoints that are not a list", file([{ ...TEST, endpoints: {} }])],
    ["an endpoint that is not an object", file([calling("GET /api")])],
    [
      "an endpoint with an unknown key",
      file([calling({ method: "GET", path: "/api", query: "token=1" })]),
    ],
    ["an endpoint with no path", file([calling({ method: "GET" })])],
    ["an endpoint with no method", file([calling({ path: "/api" })])],
    [
      "an endpoint whose method is not a string",
      file([calling({ method: 1, path: "/api" })]),
    ],
    [
      "an endpoint whose method is empty",
      file([calling({ method: "", path: "/api" })]),
    ],
    [
      "an endpoint whose method is not one word of capitals",
      file([calling({ method: "get it", path: "/api" })]),
    ],
    [
      "an endpoint whose method has a control character",
      file([calling({ method: "GET\u001b", path: "/api" })]),
    ],
    [
      "an endpoint whose path is not a string",
      file([calling({ method: "GET", path: null })]),
    ],
    [
      "an endpoint whose path does not start with a slash",
      file([calling({ method: "GET", path: "api" })]),
    ],
    [
      "an endpoint whose path has a query string",
      file([calling({ method: "GET", path: "/api?token=1" })]),
    ],
    [
      "an endpoint whose path has a fragment",
      file([calling({ method: "GET", path: "/api#top" })]),
    ],
    [
      "an endpoint whose path has a line break",
      file([calling({ method: "GET", path: "/a\nb" })]),
    ],
    [
      "an endpoint whose path has a control character",
      file([calling({ method: "GET", path: "/a\u001b[2J" })]),
    ],
    [
      "an endpoint listed twice",
      file([calling(TEST.endpoints[0], TEST.endpoints[0])]),
    ],
    [
      "endpoints out of order",
      file([calling(TEST.endpoints[1], TEST.endpoints[0])]),
    ],
  ])("refuses %s", (_what, text) => {
    expect(() => parseFingerprints(text)).toThrow(CoverageError);
  });

  it("takes a test whose title is empty, which Playwright allows", () => {
    const untitled = { ...TEST, test: ["group", ""] };
    expect(parseFingerprints(file([untitled]))).toEqual([untitled]);
  });

  it("does not put a key's control characters into its message", () => {
    const key = "\u001b[2Jjevy coverage: 4 of 4 pages\nfake";
    let message = "";
    try {
      parseFingerprints(file([], { [key]: 1 }));
    } catch (error) {
      message = error instanceof Error ? error.message : "";
    }
    expect(message).toContain("unknown key");
    expect(message).not.toContain("\u001b");
    expect(message).not.toContain("\n");
  });

  it("says which element is wrong", () => {
    const elements = [{ role: "button", name: "Save" }, { role: "link" }];
    expect(() => parseFingerprints(file([{ ...TEST, elements }]))).toThrow(
      /tests\[0\]\.elements\[1\]/,
    );
  });

  it("says which endpoint is wrong, without echoing it", () => {
    const bad = { method: "GET", path: "/api/orders?token=s3cret" };
    const text = file([calling(TEST.endpoints[0], bad)]);
    expect(() => parseFingerprints(text)).toThrow(/tests\[0\]\.endpoints\[1\]/);
    expect(() => parseFingerprints(text)).not.toThrow(/s3cret/);
  });

  it.each(["elements", "endpoints"])(
    "says to run the tests again when a test has no %s, as an older reporter wrote it",
    (key) => {
      const old = Object.fromEntries(
        Object.entries(TEST).filter(([name]) => name !== key),
      );
      expect(() => parseFingerprints(file([old]))).toThrow(
        new RegExp(`missing key ${key} in tests\\[0\\].*run the tests again`),
      );
    },
  );

  it("says which test is wrong", () => {
    expect(() =>
      parseFingerprints(file([TEST, { ...TEST, pages: ["about"] }])),
    ).toThrow(/tests\[1\]/);
  });
});
