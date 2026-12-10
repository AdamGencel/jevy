import { describe, expect, it } from "vitest";
import {
  FingerprintError,
  parseFingerprint,
  serialiseFingerprint,
  validateFingerprint,
} from "./schema.js";

describe("a test fingerprint, as a worker attaches it", () => {
  it("round-trips", () => {
    const text = serialiseFingerprint({ pages: ["/", "/about"] });
    expect(text).toBe('{"pages":["/","/about"]}');
    expect(parseFingerprint(text)).toEqual({ pages: ["/", "/about"] });
  });

  it("may hold no page", () => {
    expect(parseFingerprint('{"pages":[]}')).toEqual({ pages: [] });
  });

  it("refuses text that is not JSON, without echoing it", () => {
    expect(() => parseFingerprint("{secret-token")).toThrow(FingerprintError);
    expect(() => parseFingerprint("{secret-token")).not.toThrow(/secret/);
  });

  it.each([
    ["not an object", ["/"]],
    ["null", null],
    ["a missing key", {}],
    ["an unknown key", { pages: [], elements: [] }],
    ["pages that are not a list", { pages: "/" }],
    ["a page that is not a string", { pages: [1] }],
    ["a page that is not a path", { pages: ["about"] }],
    ["a page with a query string", { pages: ["/a?token=1"] }],
    ["a page with a fragment", { pages: ["/a#top"] }],
    ["a page with a space", { pages: ["/a b"] }],
    ["a page with a line break", { pages: ["/a\nb"] }],
    ["a page listed twice", { pages: ["/a", "/a"] }],
    ["pages out of order", { pages: ["/b", "/a"] }],
  ])("refuses %s", (_what, value) => {
    expect(() => validateFingerprint(value)).toThrow(FingerprintError);
  });

  it("takes any path a browser can report, a doubled slash included", () => {
    // `${baseURL}/${path}` with a base that ends in a slash gives "//about".
    // Refusing it failed the test that visited it.
    const pages = ["//about", "/a//b/", "/caf%C3%A9", "/x/[REDACTED]"];
    expect(parseFingerprint(serialiseFingerprint({ pages }))).toEqual({
      pages,
    });
  });

  it("refuses to write what it would refuse to read", () => {
    expect(() => serialiseFingerprint({ pages: ["/b", "/a"] })).toThrow(
      FingerprintError,
    );
  });

  it("returns a copy, so a caller's later change is not written", () => {
    const pages = ["/"];
    const fingerprint = validateFingerprint({ pages });
    pages.push("/later");
    expect(fingerprint.pages).toEqual(["/"]);
  });
});
