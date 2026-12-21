import { describe, expect, it } from "vitest";
import { RedactionError } from "@jevyjs/core";
import { endpointsOf, isCall } from "./endpoints.js";
import { serialiseFingerprint } from "./schema.js";

const APP = "http://127.0.0.1:3000";

function get(url: string): { readonly method: string; readonly url: string } {
  return { method: "GET", url };
}

describe("the endpoints a test called", () => {
  it("is each request's method and path, once, by path and then by method", () => {
    expect(
      endpointsOf(
        [
          { method: "POST", url: `${APP}/api/orders` },
          get(`${APP}/api/orders`),
          get(`${APP}/api/cart`),
          get(`${APP}/api/orders`),
          { method: "DELETE", url: `${APP}/api/orders/42` },
        ],
        APP,
      ),
    ).toEqual([
      { method: "GET", path: "/api/cart" },
      { method: "GET", path: "/api/orders" },
      { method: "POST", path: "/api/orders" },
      { method: "DELETE", path: "/api/orders/42" },
    ]);
  });

  it("drops the query string and the fragment", () => {
    expect(
      endpointsOf(
        [
          get(`${APP}/api/orders?token=abc123&page=2#top`),
          get(`${APP}/api/orders?page=3`),
        ],
        APP,
      ),
    ).toEqual([{ method: "GET", path: "/api/orders" }]);
  });

  it("holds nothing of a query string, whatever it carries", () => {
    const text = JSON.stringify(
      endpointsOf(
        [get(`${APP}/api/session?token=s3cret-value&email=jane@example.com`)],
        APP,
      ),
    );
    expect(text).toBe('[{"method":"GET","path":"/api/session"}]');
  });

  it("does not depend on the app's host or port", () => {
    expect(
      endpointsOf(
        [get("http://localhost:4173/api/a")],
        "http://localhost:4173",
      ),
    ).toEqual(
      endpointsOf(
        [get("https://staging.example.com/api/a")],
        "https://staging.example.com",
      ),
    );
  });

  it("leaves out requests to other origins when the test has a base URL", () => {
    expect(
      endpointsOf(
        [
          get(`${APP}/api/orders`),
          get("https://analytics.example.com/collect"),
          get("http://127.0.0.1:3001/api/other-port"),
          get("https://127.0.0.1:3000/api/other-scheme"),
        ],
        APP,
      ),
    ).toEqual([{ method: "GET", path: "/api/orders" }]);
  });

  it("takes the app to be the base URL's origin, whatever its path", () => {
    expect(endpointsOf([get(`${APP}/api/orders`)], `${APP}/app/`)).toEqual([
      { method: "GET", path: "/api/orders" },
    ]);
  });

  it("keeps every site's requests when the test has no base URL", () => {
    expect(
      endpointsOf(
        [get("http://localhost:3000/api/a"), get("https://example.com/api/b")],
        undefined,
      ),
    ).toEqual([
      { method: "GET", path: "/api/a" },
      { method: "GET", path: "/api/b" },
    ]);
  });

  it("leaves out what is not a request to a site", () => {
    expect(
      endpointsOf(
        [
          get("data:text/plain,hello"),
          get("blob:http://127.0.0.1:3000/1b9d6bcd"),
          get("about:blank"),
          get("not a url"),
        ],
        undefined,
      ),
    ).toEqual([]);
  });

  it("writes a method in capitals", () => {
    // fetch sends a method it does not know as it was written.
    expect(
      endpointsOf([{ method: "patch", url: `${APP}/api/orders/42` }], APP),
    ).toEqual([{ method: "PATCH", path: "/api/orders/42" }]);
  });

  it.each(["", "GET /admin", "M-SEARCH", "G\u001b[2JET", "ÉTAT", "GET\n"])(
    "writes a method that is not one word of letters as OTHER (%j)",
    (method) => {
      expect(endpointsOf([{ method, url: `${APP}/api/x` }], APP)).toEqual([
        { method: "OTHER", path: "/api/x" },
      ]);
    },
  );

  it("redacts personal data in a path, as for a page", () => {
    expect(
      endpointsOf([get(`${APP}/api/users/jane.doe%40example.com/orders`)], APP),
    ).toEqual([{ method: "GET", path: "/api/users/[REDACTED]/orders" }]);
  });

  it("records the call with no path when redaction cannot vouch for it", () => {
    const failing = (): string => {
      throw new RedactionError("cannot vouch");
    };
    expect(endpointsOf([get(`${APP}/api/orders`)], APP, failing)).toEqual([
      { method: "GET", path: "/[REDACTED]" },
    ]);
  });

  it("records a call to a path too long to be a route with no path", () => {
    const long = `${APP}/api/files/${"a.".repeat(30_000)}`;
    expect(endpointsOf([{ method: "PUT", url: long }], APP)).toEqual([
      { method: "PUT", path: "/[REDACTED]" },
    ]);
  });

  it("always gives what the fingerprint schema accepts", () => {
    const endpoints = endpointsOf(
      [
        { method: "post", url: `${APP}//doubled//path/` },
        { method: "GET /x", url: `${APP}/caf%C3%A9/a%20b` },
        get(`${APP}/a%0Ab`),
        get(APP),
      ],
      APP,
    );
    expect(() =>
      serialiseFingerprint({ pages: [], elements: [], endpoints }),
    ).not.toThrow();
    expect(endpoints).toHaveLength(4);
  });
});

describe("which requests are calls", () => {
  // Chromium calls a beacon `ping`. Another engine may call it `beacon`.
  it.each(["document", "fetch", "xhr", "eventsource", "ping", "beacon"])(
    "counts a request of type %s",
    (type) => {
      expect(isCall(type)).toBe(true);
    },
  );

  // The files a page is made of. Their names change with every build.
  it.each([
    "script",
    "stylesheet",
    "image",
    "font",
    "media",
    "texttrack",
    "manifest",
    "websocket",
    "other",
    "",
  ])("leaves out a request of type %s", (type) => {
    expect(isCall(type)).toBe(false);
  });
});
