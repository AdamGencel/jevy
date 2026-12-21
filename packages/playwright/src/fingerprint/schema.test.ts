import { describe, expect, it } from "vitest";
import {
  FingerprintError,
  parseFingerprint,
  serialiseFingerprint,
  validateFingerprint,
} from "./schema.js";

const SAVE = { role: "button", name: "Save" };
const ORDERS = { method: "GET", path: "/api/orders" };

/** A fingerprint that is wrong only in its pages. */
function withPages(pages: unknown): unknown {
  return { pages, elements: [], endpoints: [] };
}

/** A fingerprint that is wrong only in its elements. */
function withElements(elements: unknown): unknown {
  return { pages: [], elements, endpoints: [] };
}

/** A fingerprint that is wrong only in its endpoints. */
function withEndpoints(endpoints: unknown): unknown {
  return { pages: [], elements: [], endpoints };
}

describe("a test fingerprint, as a worker attaches it", () => {
  it("round-trips", () => {
    const fingerprint = {
      pages: ["/", "/about"],
      elements: [SAVE],
      endpoints: [ORDERS],
    };
    const text = serialiseFingerprint(fingerprint);
    expect(text).toBe(
      '{"pages":["/","/about"],"elements":[{"role":"button","name":"Save"}],' +
        '"endpoints":[{"method":"GET","path":"/api/orders"}]}',
    );
    expect(parseFingerprint(text)).toEqual(fingerprint);
  });

  it("may hold no page", () => {
    expect(
      parseFingerprint('{"pages":[],"elements":[],"endpoints":[]}'),
    ).toEqual({ pages: [], elements: [], endpoints: [] });
  });

  it("refuses text that is not JSON, without echoing it", () => {
    expect(() => parseFingerprint("{secret-token")).toThrow(FingerprintError);
    expect(() => parseFingerprint("{secret-token")).not.toThrow(/secret/);
  });

  it.each([
    ["not an object", ["/"]],
    ["null", null],
    ["a missing key", {}],
    ["an unknown key", { pages: [], elements: [], endpoints: [], asserts: [] }],
    ["pages that are not a list", withPages("/")],
    ["a page that is not a string", withPages([1])],
    ["a page that is not a path", withPages(["about"])],
    ["a page with a query string", withPages(["/a?token=1"])],
    ["a page with a fragment", withPages(["/a#top"])],
    ["a page with a space", withPages(["/a b"])],
    ["a page with a line break", withPages(["/a\nb"])],
    ["a page listed twice", withPages(["/a", "/a"])],
    ["pages out of order", withPages(["/b", "/a"])],
  ])("refuses %s", (_what, value) => {
    expect(() => validateFingerprint(value)).toThrow(FingerprintError);
  });

  it("takes any path a browser can report, a doubled slash included", () => {
    // `${baseURL}/${path}` with a base that ends in a slash gives "//about".
    // Refusing it failed the test that visited it.
    const pages = ["//about", "/a//b/", "/caf%C3%A9", "/x/[REDACTED]"];
    const fingerprint = { pages, elements: [], endpoints: [] };
    expect(parseFingerprint(serialiseFingerprint(fingerprint))).toEqual(
      fingerprint,
    );
  });

  it("refuses to write what it would refuse to read", () => {
    expect(() =>
      serialiseFingerprint({
        pages: ["/b", "/a"],
        elements: [],
        endpoints: [],
      }),
    ).toThrow(FingerprintError);
  });

  it("returns a copy, so a caller's later change is not written", () => {
    const pages = ["/"];
    const fingerprint = validateFingerprint(withPages(pages));
    pages.push("/later");
    expect(fingerprint.pages).toEqual(["/"]);
  });
});

describe("the elements in a test fingerprint", () => {
  it("holds each element's role and name, and nothing else", () => {
    const elements = [
      { role: "button", name: "Save" },
      { role: "checkbox", name: "" },
      { role: "textbox", name: "Card number [REDACTED]" },
    ];
    expect(validateFingerprint(withElements(elements))).toEqual({
      pages: [],
      elements,
      endpoints: [],
    });
  });

  it.each([
    ["no elements key", { pages: [], endpoints: [] }],
    ["elements that are not a list", withElements({})],
    ["an element that is not an object", withElements(["button"])],
    ["an element that is a list", withElements([["button", "Save"]])],
    ["an element with no role", withElements([{ name: "Save" }])],
    ["an element with no name", withElements([{ role: "button" }])],
    [
      "an element with a value",
      withElements([{ role: "textbox", name: "Password", value: "hunter2" }]),
    ],
    ["a role that is not a string", withElements([{ role: 1, name: "" }])],
    ["an empty role", withElements([{ role: "", name: "Save" }])],
    ["a role of two words", withElements([{ role: "a b", name: "Save" }])],
    ["a role in capitals", withElements([{ role: "Button", name: "Save" }])],
    [
      "a name that is not a string",
      withElements([{ role: "button", name: 1 }]),
    ],
    [
      "a name with a line break",
      withElements([{ role: "button", name: "a\nb" }]),
    ],
    [
      "a name with a control character",
      withElements([{ role: "button", name: "a\u001b[2J" }]),
    ],
    [
      "a name with a doubled space",
      withElements([{ role: "button", name: "a  b" }]),
    ],
    [
      "a name with a space at its end",
      withElements([{ role: "button", name: "Save " }]),
    ],
    ["an element listed twice", withElements([SAVE, SAVE])],
    [
      "elements out of order by role",
      withElements([
        { role: "link", name: "A" },
        { role: "button", name: "B" },
      ]),
    ],
    [
      "elements out of order by name",
      withElements([
        { role: "button", name: "B" },
        { role: "button", name: "A" },
      ]),
    ],
  ])("refuses %s", (_what, value) => {
    expect(() => validateFingerprint(value)).toThrow(FingerprintError);
  });

  it("keeps two elements with one name and two roles", () => {
    const elements = [
      { role: "button", name: "Next" },
      { role: "link", name: "Next" },
    ];
    expect(validateFingerprint(withElements(elements)).elements).toEqual(
      elements,
    );
  });

  it("returns copies, so a caller's later change is not written", () => {
    const element = { role: "button", name: "Save" };
    const elements = [element];
    const fingerprint = validateFingerprint(withElements(elements));
    element.name = "Later";
    elements.push({ role: "link", name: "Later" });
    expect(fingerprint.elements).toEqual([SAVE]);
  });

  it("does not echo a name in what it refuses", () => {
    const bad = withElements([{ role: "button", name: "s3cret\nname" }]);
    let message = "";
    try {
      validateFingerprint(bad);
    } catch (error) {
      expect(error).toBeInstanceOf(FingerprintError);
      message = error instanceof Error ? error.message : "";
    }
    expect(message).toContain("name");
    expect(message).not.toContain("s3cret");
  });
});

describe("the endpoints in a test fingerprint", () => {
  it("holds each endpoint's method and path, and nothing else", () => {
    const endpoints = [
      { method: "GET", path: "/" },
      { method: "GET", path: "/api/orders" },
      { method: "POST", path: "/api/orders" },
      { method: "DELETE", path: "/api/orders/42" },
      { method: "OTHER", path: "/api/users/[REDACTED]" },
    ];
    expect(validateFingerprint(withEndpoints(endpoints))).toEqual({
      pages: [],
      elements: [],
      endpoints,
    });
  });

  it.each([
    ["no endpoints key", { pages: [], elements: [] }],
    ["endpoints that are not a list", withEndpoints({})],
    ["an endpoint that is not an object", withEndpoints(["GET /api"])],
    ["an endpoint that is a list", withEndpoints([["GET", "/api"]])],
    ["an endpoint with no method", withEndpoints([{ path: "/api" }])],
    ["an endpoint with no path", withEndpoints([{ method: "GET" }])],
    [
      "an endpoint with a query",
      withEndpoints([{ method: "GET", path: "/api", query: "token=abc" }]),
    ],
    [
      "an endpoint with a body",
      withEndpoints([{ method: "POST", path: "/api", body: "{}" }]),
    ],
    [
      "a method that is not a string",
      withEndpoints([{ method: 1, path: "/" }]),
    ],
    ["an empty method", withEndpoints([{ method: "", path: "/api" }])],
    [
      "a method in small letters",
      withEndpoints([{ method: "get", path: "/" }]),
    ],
    [
      "a method of two words",
      withEndpoints([{ method: "GET POST", path: "/api" }]),
    ],
    [
      "a method with a control character",
      withEndpoints([{ method: "GET\u001b", path: "/api" }]),
    ],
    [
      "a path that is not a string",
      withEndpoints([{ method: "GET", path: 1 }]),
    ],
    [
      "a path that does not start with a slash",
      withEndpoints([{ method: "GET", path: "api/orders" }]),
    ],
    [
      "a whole address for a path",
      withEndpoints([{ method: "GET", path: "http://127.0.0.1:3000/api" }]),
    ],
    [
      "a path with a query string",
      withEndpoints([{ method: "GET", path: "/api?token=abc" }]),
    ],
    [
      "a path with a fragment",
      withEndpoints([{ method: "GET", path: "/api#top" }]),
    ],
    ["a path with a space", withEndpoints([{ method: "GET", path: "/a b" }])],
    [
      "a path with a line break",
      withEndpoints([{ method: "GET", path: "/a\nb" }]),
    ],
    ["an endpoint listed twice", withEndpoints([ORDERS, ORDERS])],
    [
      "endpoints out of order by path",
      withEndpoints([
        { method: "GET", path: "/b" },
        { method: "GET", path: "/a" },
      ]),
    ],
    [
      "endpoints out of order by method",
      withEndpoints([
        { method: "POST", path: "/a" },
        { method: "GET", path: "/a" },
      ]),
    ],
  ])("refuses %s", (_what, value) => {
    expect(() => validateFingerprint(value)).toThrow(FingerprintError);
  });

  it("returns copies, so a caller's later change is not written", () => {
    const endpoint = { method: "GET", path: "/api/orders" };
    const endpoints = [endpoint];
    const fingerprint = validateFingerprint(withEndpoints(endpoints));
    endpoint.path = "/later";
    endpoints.push({ method: "GET", path: "/z" });
    expect(fingerprint.endpoints).toEqual([ORDERS]);
  });

  it("does not echo a path in what it refuses", () => {
    const bad = withEndpoints([{ method: "GET", path: "/api?token=s3cret" }]);
    let message = "";
    try {
      validateFingerprint(bad);
    } catch (error) {
      expect(error).toBeInstanceOf(FingerprintError);
      message = error instanceof Error ? error.message : "";
    }
    expect(message).toContain("path");
    expect(message).not.toContain("s3cret");
  });
});
