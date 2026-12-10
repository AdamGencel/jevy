import { describe, expect, it } from "vitest";
import { CoverageError } from "./errors.js";
import { parseFingerprints } from "./fingerprints.js";

const TEST = {
  spec: "tests/a.spec.ts",
  project: "chromium",
  test: ["group", "a test"],
  pages: ["/", "/about"],
};

function file(tests: readonly unknown[], extra: object = {}): string {
  return JSON.stringify({ v: 1, tool: "jevy-fingerprints", tests, ...extra });
}

describe("fingerprints.json, as jevy coverage reads it", () => {
  it("gives each test's identity and pages", () => {
    expect(parseFingerprints(file([TEST]))).toEqual([TEST]);
  });

  it("may list no test, and a test may have no project or page", () => {
    expect(parseFingerprints(file([]))).toEqual([]);
    const bare = { ...TEST, project: "", pages: [] };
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
    ["a test with an unknown key", file([{ ...TEST, elements: [] }])],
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

  it("says which test is wrong", () => {
    expect(() =>
      parseFingerprints(file([TEST, { ...TEST, pages: ["about"] }])),
    ).toThrow(/tests\[1\]/);
  });
});
