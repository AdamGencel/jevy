import { execFile } from "node:child_process";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { createServer } from "node:http";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { JevyFingerprints, UsedElement } from "./schema.js";

/**
 * Which elements a fingerprint holds, in a real Playwright run, as a child
 * process, on `fixtures/elements`: real Chromium, Jevy's `test` and
 * reporter. Each case is a way of using an element that only a real browser
 * shows. A server on `127.0.0.1` serves the pages below. No other network
 * and no model. It imports the built packages, so build first.
 */
const HERE = dirname(fileURLToPath(import.meta.url));
const PACKAGE = join(HERE, "..", "..");
const PROJECT = join(PACKAGE, "fixtures", "elements");
const PLAYWRIGHT = join(PACKAGE, "node_modules", ".bin", "playwright");

/** What the fixture types into a password field: it must reach no file. */
const SECRET = "hunter2-s3cret-value";

const SAY = `document.querySelector('output').textContent =`;

const BODIES: Readonly<Record<string, string>> = {
  "/form": `<h1>Form</h1>
    <label>Name <input name="name"></label>
    <label>Password <input type="password" name="password"></label>
    <label><input type="checkbox" name="gift"> Gift wrap</label>
    <label><input type="checkbox" name="news"> Newsletter</label>
    <label>Size <select name="size"><option>Small</option><option>Large</option></select></label>
    <button id="save" type="button" onclick="${SAY} 'Saved'">Save</button>
    <button type="button" onclick="clicks += 1; ${SAY} clicks + ' clicks'">Count</button>
    <div id="plain" onclick="this.dataset.clicked = 'yes'">Plain text</div>
    <a href="/next">Next</a>
    <output></output>
    <script>let clicks = 0;</script>`,
  "/next": "<h1>Next</h1>",
  // What a test names is inside the control, not the control.
  "/inside": `<button type="button" onclick="${SAY} 'Saved'"><span>Save order</span></button>
    <button type="button" aria-label="Close" onclick="${SAY} 'Closed'">
      <svg width="16" height="16"><rect width="16" height="16"></rect></svg>
    </button>
    <button type="button" onclick="${SAY} 'Archived'"><span role="presentation">Archive</span></button>
    <output></output>`,
  "/vanish": `<button type="button" onclick="this.remove()">Dismiss</button>`,
  // The button is added after the test has asked to click it.
  "/late": `<output></output>
    <script>
      setTimeout(() => {
        const button = document.createElement("button");
        button.textContent = "Late";
        button.onclick = () => { ${SAY} "Clicked late"; };
        document.body.append(button);
      }, 400);
    </script>`,
  // The page copies what is typed into the password field into a name.
  "/echo": `<label>Password <input type="password" name="password"
      oninput="document.getElementById('use').textContent = 'Use ' + this.value"></label>
    <button id="use" type="button" onclick="${SAY} 'Used'">Use</button>
    <output></output>`,
  "/account": `<button id="sign-out" type="button" onclick="${SAY} 'Signed out'">Sign out jane.doe@example.com</button>
    <output></output>`,
  // A row's and a cell's name is what the table holds.
  "/people": `<table>
      <tr><th>Name</th><th>Card</th></tr>
      <tr onclick="${SAY} 'Row chosen'"><td>Jane Doe</td><td>Card 4111</td></tr>
      <tr><td>John Roe</td><td onclick="${SAY} 'Cell chosen'">Card 5500</td></tr>
    </table>
    <ul role="listbox" aria-label="Plan">
      <li role="option" onclick="${SAY} 'Plan chosen'">Team plan</li>
    </ul>
    <output></output>`,
  "/frame-host": '<iframe src="/framed"></iframe>',
  "/framed": `<button type="button" onclick="${SAY} 'Clicked in frame'">Framed</button>
    <output></output>`,
};

let dir = "";
let server: Server | undefined;
let code = -1;
let output = "";
let file = "";
let elements: ReadonlyMap<string, readonly UsedElement[]> = new Map();

async function serve(): Promise<string> {
  const created = createServer((request, response) => {
    const path = (request.url ?? "/").split(/[?#]/)[0] ?? "/";
    const body = Object.hasOwn(BODIES, path) ? BODIES[path] : undefined;
    if (body === undefined) {
      response.writeHead(404).end();
      return;
    }
    response
      .writeHead(200, { "content-type": "text/html; charset=utf-8" })
      .end(`<!doctype html><title>Fixture</title>${body}`);
  });
  await new Promise<void>((resolve) => {
    created.listen(0, "127.0.0.1", resolve);
  });
  server = created;
  const { port } = created.address() as AddressInfo;
  return `http://127.0.0.1:${String(port)}`;
}

/** The child's environment: no CI or Jevy variable from this machine. */
function childEnv(extra: Readonly<Record<string, string>>): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {};
  for (const [name, value] of Object.entries(process.env)) {
    if (/^(CI|CI_.*|GITHUB_.*|JEVY_.*)$/.test(name)) continue;
    env[name] = value;
  }
  return { ...env, FORCE_COLOR: "0", ...extra };
}

beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), "jevy-elements-"));
  const env = childEnv({
    JEVY_ELEMENTS_DIR: dir,
    JEVY_ELEMENTS_URL: await serve(),
  });
  await new Promise<void>((resolve) => {
    execFile(
      PLAYWRIGHT,
      ["test"],
      { cwd: PROJECT, env, timeout: 110_000 },
      (error, stdout, stderr) => {
        code =
          error === null ? 0 : typeof error.code === "number" ? error.code : -1;
        output = `${stdout}\n${stderr}`;
        resolve();
      },
    );
  });
  file = await readFile(join(dir, "fingerprints.json"), "utf8").catch(() => "");
  const { tests } = JSON.parse(file === "" ? '{"tests":[]}' : file) as Pick<
    JevyFingerprints,
    "tests"
  >;
  elements = new Map(tests.map((one) => [one.test.join(" › "), one.elements]));
}, 120_000);

afterAll(async () => {
  await new Promise<void>((resolve) => {
    if (server === undefined) resolve();
    else
      server.close(() => {
        resolve();
      });
  });
  await rm(dir, { recursive: true, force: true });
});

const SAVE = { role: "button", name: "Save" };
const COUNT = { role: "button", name: "Count" };
const NAME = { role: "textbox", name: "Name" };
const GIFT = { role: "checkbox", name: "Gift wrap" };
const PASSWORD = { role: "textbox", name: "Password" };

describe("the elements in a test's fingerprint, in a real run", () => {
  it("ran the project to a pass", () => {
    expect(code, output).toBe(0);
  });

  it.each<readonly [string, readonly UsedElement[]]>([
    ["a click on a button", [SAVE]],
    ["a field that is filled", [NAME]],
    [
      "a box checked, unchecked and set",
      [GIFT, { role: "checkbox", name: "Newsletter" }],
    ],
    ["a choice in a list", [{ role: "combobox", name: "Size" }]],
    ["a key pressed on a field", [NAME]],
    ["a field typed into and cleared", [NAME]],
    ["a double click", [COUNT]],
    ["elements that are only looked at", []],
    ["a click that is only tried", []],
    ["the same element used twice", [SAVE]],
    // By role, then by name, whatever the order of use.
    [
      "several elements, used in another order than they are listed",
      [COUNT, SAVE, GIFT, NAME],
    ],
    // Read before the click: afterwards the page, or the button, is gone.
    ["a click that leaves the page", [{ role: "link", name: "Next" }]],
    ["a button that removes itself", [{ role: "button", name: "Dismiss" }]],
    // Jevy waits for the element as the action does, so a slow page gives
    // the same fingerprint as a fast one.
    ["an element that appears late", [{ role: "button", name: "Late" }]],
    // The control the named element is in, when it is in one.
    ["the text inside a button", [{ role: "button", name: "Save order" }]],
    ["the icon inside a button", [{ role: "button", name: "Close" }]],
    [
      "text inside a button that is marked as presentation",
      [{ role: "button", name: "Archive" }],
    ],
    ["the text of a label", [{ role: "generic", name: "" }]],
    ["an element with no role", [{ role: "generic", name: "" }]],
    // The role and the name, never the value.
    ["a password field", [PASSWORD]],
    ["a password field that already holds a value", [PASSWORD]],
    [
      "a name that holds what a password field holds",
      [{ role: "button", name: "Use [REDACTED]" }, PASSWORD],
    ],
    [
      "a name that holds an email address",
      [{ role: "button", name: "Sign out [REDACTED]" }],
    ],
    // Used, and recorded with no name: the name is the table's data.
    ["a row of a table", [{ role: "row", name: "" }]],
    ["a cell of a table", [{ role: "cell", name: "" }]],
    ["an option of a list box", [{ role: "option", name: "Team plan" }]],
    ["an element inside a frame", [{ role: "button", name: "Framed" }]],
    ["a context from browser.newContext()", [SAVE]],
    ["hooks › an element used in beforeEach and afterEach", [SAVE, GIFT, NAME]],
    // The tests passed: each action failed when, and as, it does without
    // Jevy.
    ["actions that fail › on an element that never appears", []],
    ["actions that fail › on a locator that names two elements", []],
    [
      "actions that fail › on an element that appears after the action's timeout",
      [],
    ],
    ["actions that fail › within the page's default timeout", []],
    ["actions that fail › called in a helper that returns the promise", []],
    ["actions that fail › after an element was used", [SAVE]],
    // Known gap: an action that names no locator is not recorded.
    ["a page's own click and a key on the keyboard", []],
    // The click in beforeAll belongs to no test.
    ["a page opened in beforeAll › first, which only looks at it", []],
    ["a page opened in beforeAll › second, which uses it", [SAVE]],
    ["a browser launched by hand", []],
    ["the last test, which uses nothing", []],
  ])("%s", (title, expected) => {
    expect(elements.get(title), output).toEqual(expected);
  });

  it("holds nothing a test typed into a password field", () => {
    expect(file).not.toBe("");
    expect(file).not.toContain(SECRET);
    expect(file).not.toContain("hunter2");
  });

  it("holds no email address from a name", () => {
    expect(file).not.toContain("jane.doe");
  });

  it.each(["a skipped test", "a test declared with Playwright's own test"])(
    "has no fingerprint for %s",
    (title) => {
      expect(elements.has(title)).toBe(false);
    },
  );

  it("holds nothing a table's row or cell holds", () => {
    expect(file).not.toBe("");
    for (const text of ["Jane Doe", "John Roe", "Card 4111", "Card 5500"]) {
      expect(file).not.toContain(text);
    }
  });

  it("lists exactly the tests above", () => {
    expect(elements.size).toBe(40);
  });
});
