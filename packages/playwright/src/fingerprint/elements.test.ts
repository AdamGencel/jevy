import { REDACTED, RedactionError } from "@jevyjs/core";
import type { AccessibilityNode } from "@jevyjs/core";
import { describe, expect, it } from "vitest";
import { elementOf } from "./elements.js";
import { sortedElements, validateFingerprint } from "./schema.js";

describe("the element a locator names, from its accessibility tree", () => {
  it("is the tree's role and name", () => {
    expect(elementOf({ role: "button", name: "Save" })).toStrictEqual({
      role: "button",
      name: "Save",
    });
  });

  it("has an empty name when the element has none", () => {
    expect(elementOf({ role: "checkbox" })).toStrictEqual({
      role: "checkbox",
      name: "",
    });
  });

  it("never holds the value, the state or the children", () => {
    const field: AccessibilityNode = {
      role: "textbox",
      name: "Password",
      value: "hunter2",
      focused: true,
      children: [{ role: "text", name: "hunter2" }],
    };
    expect(elementOf(field)).toStrictEqual({
      role: "textbox",
      name: "Password",
    });
  });

  it.each<readonly [string, AccessibilityNode]>([
    // Several nodes, or none: the element has no role of its own.
    [
      "an element with several nodes in it",
      {
        role: "document",
        children: [
          { role: "button", name: "A" },
          { role: "button", name: "B" },
        ],
      },
    ],
    ["an element with nothing in it", { role: "document" }],
    ["an element that is only text", { role: "text", name: "Plain text" }],
  ])("is generic, with no name, for %s", (_what, tree) => {
    expect(elementOf(tree)).toStrictEqual({ role: "generic", name: "" });
  });

  // The name of a row or a cell is the table's data, not a label.
  it.each(["row", "cell", "gridcell"])("has no name for a %s", (role) => {
    expect(elementOf({ role, name: "Jane Doe Card 4111" })).toStrictEqual({
      role,
      name: "",
    });
  });

  it("keeps the name of an option", () => {
    expect(elementOf({ role: "option", name: "Team plan" })).toStrictEqual({
      role: "option",
      name: "Team plan",
    });
  });

  it("passes the name through the built-in redaction rules", () => {
    const { name } = elementOf({
      role: "button",
      name: "Sign out jane.doe@example.com",
    });
    expect(name).toBe(`Sign out ${REDACTED}`);
  });

  it("writes the name on one line, with single spaces", () => {
    const { name } = elementOf({
      role: "button",
      name: "  Save\n\tthe\u001b[2J   order\u0000 ",
    });
    expect(name).toBe("Save the [2J order");
  });

  it("redacts the whole name when redaction cannot vouch for it", () => {
    const refuse = (): string => {
      throw new RedactionError("cannot vouch");
    };
    expect(elementOf({ role: "button", name: "Save" }, refuse)).toStrictEqual({
      role: "button",
      name: REDACTED,
    });
  });

  it("lets another error of the redaction through", () => {
    const broken = (): string => {
      throw new TypeError("a bug");
    };
    expect(() => elementOf({ role: "button", name: "Save" }, broken)).toThrow(
      TypeError,
    );
  });

  it("is unknown for a role the fingerprint could not hold", () => {
    expect(elementOf({ role: "Not A Role", name: "Save" })).toStrictEqual({
      role: "unknown",
      name: "Save",
    });
  });

  it.each<readonly [string, AccessibilityNode]>([
    ["a plain element", { role: "button", name: "Save" }],
    ["an odd role", { role: "", name: "x" }],
    ["an odd name", { role: "link", name: " a  b\u0085" }],
    ["no name", { role: "document" }],
  ])("always gives what a fingerprint accepts: %s", (_what, tree) => {
    const elements = [elementOf(tree)];
    expect(
      validateFingerprint({ pages: [], elements, endpoints: [] }).elements,
    ).toEqual(elements);
  });
});

describe("the elements a test used, as its fingerprint lists them", () => {
  it("lists each once, by role and then by name, in code-unit order", () => {
    const save = { role: "button", name: "Save" };
    expect(
      sortedElements([
        { role: "textbox", name: "Note" },
        save,
        { role: "button", name: "Zoom" },
        { role: "button", name: "save" },
        { ...save },
        { role: "button", name: "" },
        { role: "link", name: "Save" },
      ]),
    ).toEqual([
      { role: "button", name: "" },
      save,
      { role: "button", name: "Zoom" },
      { role: "button", name: "save" },
      { role: "link", name: "Save" },
      { role: "textbox", name: "Note" },
    ]);
  });

  it("gives what a fingerprint accepts", () => {
    const elements = sortedElements([
      { role: "link", name: "b" },
      { role: "link", name: "a" },
      { role: "link", name: "a" },
    ]);
    expect(
      validateFingerprint({ pages: [], elements, endpoints: [] }).elements,
    ).toEqual(elements);
  });
});
