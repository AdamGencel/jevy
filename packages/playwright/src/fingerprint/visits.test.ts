import { describe, expect, it } from "vitest";
import { RedactionError } from "@jevyjs/core";
import { serialiseFingerprint } from "./schema.js";
import { pagesOf, redactPath } from "./visits.js";

const APP = "http://127.0.0.1:3000";

describe("the pages a test visited", () => {
  it("is each address's path, once, in code-unit order", () => {
    expect(
      pagesOf(
        [`${APP}/pricing`, `${APP}/`, `${APP}/about`, `${APP}/`, `${APP}/Z`],
        APP,
      ),
    ).toEqual(["/", "/Z", "/about", "/pricing"]);
  });

  it("drops the query string and the fragment", () => {
    expect(
      pagesOf([`${APP}/reset?token=abc123#form`, `${APP}/reset#done`], APP),
    ).toEqual(["/reset"]);
  });

  it("does not depend on the app's host or port", () => {
    expect(
      pagesOf(["http://localhost:4173/a"], "http://localhost:4173"),
    ).toEqual(
      pagesOf(["https://staging.example.com/a"], "https://staging.example.com"),
    );
  });

  it("leaves out other sites when the test has a base URL", () => {
    expect(
      pagesOf(
        [
          `${APP}/login`,
          "https://accounts.example.com/login",
          "http://127.0.0.1:3001/other-port",
          "https://127.0.0.1:3000/other-scheme",
        ],
        APP,
      ),
    ).toEqual(["/login"]);
  });

  it("takes the app to be the base URL's origin, whatever its path", () => {
    // Playwright resolves goto("/about") against the origin, not the path.
    expect(pagesOf([`${APP}/about`], `${APP}/app/`)).toEqual(["/about"]);
  });

  it("keeps every site's pages when the test has no base URL", () => {
    expect(
      pagesOf(["http://localhost:3000/a", "https://example.com/b"], undefined),
    ).toEqual(["/a", "/b"]);
  });

  it("treats a base URL it cannot read as none", () => {
    expect(pagesOf(["http://localhost:3000/a"], "not a url")).toEqual(["/a"]);
  });

  it.each([
    "about:blank",
    "data:text/html,<h1>Hi</h1>",
    "file:///etc/hosts",
    "chrome-error://chromewebdata/",
    "blob:http://127.0.0.1:3000/1b9d6bcd",
    "",
    "not a url",
  ])("leaves out %s, which is not a page of a site", (url) => {
    expect(pagesOf([url], undefined)).toEqual([]);
    expect(pagesOf([url], APP)).toEqual([]);
  });

  it("keeps the path as the browser wrote it, percent-encoded", () => {
    expect(pagesOf([`${APP}/caf%C3%A9/a%20b`, `${APP}/café`], APP)).toEqual([
      "/caf%C3%A9",
      "/caf%C3%A9/a%20b",
    ]);
  });

  it("removes a secret or an address from a path", () => {
    const token = "a".repeat(64);
    const pages = pagesOf(
      [`${APP}/reset/${token}`, `${APP}/users/ada@example.com/edit`],
      APP,
    );
    expect(pages).toEqual(["/reset/[REDACTED]", "/users/[REDACTED]/edit"]);
  });

  it.each([
    ["an email address", "/unsubscribe/jane.doe%40example.com"],
    ["a phone number", "/call/%2B48123456789"],
    ["a key and its value", "/cb/access_token%3Dabcdef123456"],
    ["a bearer token", "/x/Bearer%20abc.def.ghi"],
    ["an email address in mixed-case hex", "/u/jane%2edoe%40example%2Ecom"],
  ])("removes %s that the path holds percent-encoded", (_what, path) => {
    // The rules read text; the browser reports the path encoded.
    const [page] = pagesOf([`${APP}${path}`], APP);
    expect(page).toBe(`${path.slice(0, path.lastIndexOf("/"))}/[REDACTED]`);
  });

  it("keeps a harmless encoded segment as the browser wrote it", () => {
    expect(pagesOf([`${APP}/caf%C3%A9/a%20b/100%25`], APP)).toEqual([
      "/caf%C3%A9/a%20b/100%25",
    ]);
  });

  it("keeps a segment whose encoding does not decode", () => {
    expect(pagesOf([`${APP}/a/%E0%A4%A/b`], APP)).toEqual(["/a/%E0%A4%A/b"]);
  });

  it("keeps a doubled slash: it is the path the test visited", () => {
    expect(pagesOf([`${APP}//about`, `${APP}/a//b/`], APP)).toEqual([
      "//about",
      "/a//b/",
    ]);
  });

  it("writes no part of a path redaction cannot vouch for", () => {
    const failing = (): string => {
      throw new RedactionError("still matched");
    };
    expect(redactPath("/reset/abc", failing)).toBe("/[REDACTED]");
  });

  it("writes no part of a path too long to be a route", () => {
    // Redaction's cost grows with the square of a part's length: 60,000
    // dotted letters took half a minute, at the end of the test that asked.
    const long = `/files/${"a.".repeat(30_000)}`;
    const started = Date.now();
    expect(redactPath(long)).toBe("/[REDACTED]");
    expect(Date.now() - started).toBeLessThan(1_000);
  });

  it("keeps a path of the longest length it reads", () => {
    const path = `/${"a".repeat(2_047)}`;
    expect(redactPath(path)).toBe(path);
    expect(redactPath(`${path}b`)).toBe("/[REDACTED]");
  });

  it("lets an error that is not redaction's through", () => {
    const broken = (): string => {
      throw new TypeError("a defect");
    };
    expect(() => redactPath("/a", broken)).toThrow(TypeError);
  });

  it("gives pages a fingerprint can hold, whatever the address", () => {
    // Recording must never fail the test it records.
    const urls = [
      `${APP}//`,
      `${APP}///a///`,
      `${APP}/a b\tc`,
      `${APP}/a\\b`,
      `${APP}/%00%0A%1B[2J`,
      `${APP}/%20%20`,
      `${APP}/%3F%23`,
      `${APP}/\u202e\u2028\ufb01`,
      `${APP}/password=hunter22/secret=abcdef`,
      `${APP}/+48 123 456 789`,
      `${APP}/${"a".repeat(5000)}`,
      `${APP}/..%2F..%2Fetc`,
      `${APP}/[REDACTED]`,
      `${APP}/a@b.co/c@d.io`,
    ];
    expect(() =>
      serialiseFingerprint({
        pages: pagesOf(urls, APP),
        elements: [],
        endpoints: [],
      }),
    ).not.toThrow();
    expect(pagesOf(urls, APP).length).toBeGreaterThan(10);
  });

  it("lists once two addresses that redact to the same path", () => {
    expect(
      pagesOf(
        [`${APP}/reset/${"a".repeat(64)}`, `${APP}/reset/${"b".repeat(64)}`],
        APP,
      ),
    ).toEqual(["/reset/[REDACTED]"]);
  });
});
