// DEV-001 (platform design standard): the attorney's getting-started list
// (src/presentation/getting-started.tsx), the real module transpiled and
// rendered with the installed React server renderer. It lists only what the
// attorney can do now, each task going to where it is done, shows progress
// from what is done, lets a request from Rosuno stand alone, and draws
// nothing at all once there is nothing to do and no decision to offer.
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { pathToFileURL } from "node:url";

import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import ts from "typescript";

const appRoot = new URL("../", import.meta.url);
const directory = mkdtempSync(join(tmpdir(), "getting-started-"));
after(() => rmSync(directory, { recursive: true, force: true }));

let GettingStarted;

before(async () => {
  // The design system's link is stood in by a plain anchor: only the list's
  // own markup is under test.
  writeFileSync(
    join(directory, "design-system.mjs"),
    `import { createElement } from ${JSON.stringify(import.meta.resolve("react"))};
export function AppLink({ href, className, children }) {
  return createElement("a", { href, className }, children);
}
`,
  );
  const source = readFileSync(
    new URL("src/presentation/getting-started.tsx", appRoot),
    "utf8",
  );
  const code = ts
    .transpileModule(source, {
      fileName: "getting-started.tsx",
      compilerOptions: {
        jsx: ts.JsxEmit.ReactJSX,
        module: ts.ModuleKind.ESNext,
        target: ts.ScriptTarget.ES2022,
        verbatimModuleSyntax: false,
      },
    })
    .outputText.replace(
      '"react/jsx-runtime"',
      JSON.stringify(import.meta.resolve("react/jsx-runtime")),
    )
    .replace(
      /from\s+"\.\/design-system\.tsx"/,
      `from ${JSON.stringify(pathToFileURL(join(directory, "design-system.mjs")).href)}`,
    );
  writeFileSync(join(directory, "getting-started.mjs"), code);
  ({ GettingStarted } = await import(
    pathToFileURL(join(directory, "getting-started.mjs")).href
  ));
});

const entry = (key, group, title, extra = {}) => ({
  key,
  group,
  title,
  detail: `${title} detail`,
  href: null,
  action: null,
  ...extra,
});

const checklist = (items) => ({ items });

const render = (props) =>
  renderToStaticMarkup(createElement(GettingStarted, props));

test("GS-1. it lists what the attorney can do now, each with its link, and counts what is done", () => {
  const html = render({
    checklist: checklist([
      entry("fees", "you", "Set your fees", {
        href: "/attorney/offers",
        action: "Set fees",
      }),
      entry("hours", "you", "Add weekly hours", {
        href: "/attorney/schedule",
        action: "Add hours",
      }),
      entry("two-step", "done", "Two-step sign-in"),
      entry("review", "rosuno", "Rosuno reviews your application"),
    ]),
  });
  assert.match(html, /Get ready/);
  assert.match(html, /1 of 3 done/);
  assert.match(html, /<progress[^>]*value="1"[^>]*max="3"/);
  assert.match(html, /href="\/attorney\/offers"[^>]*>Set fees</);
  assert.match(html, /href="\/attorney\/schedule"[^>]*>Add hours</);
  assert.ok(html.indexOf("Set your fees") < html.indexOf("Add weekly hours"));
  // What Rosuno itself does, and what is done, is never listed as a task.
  assert.equal(html.includes("Rosuno reviews your application"), false);
  assert.equal(html.includes("Two-step sign-in"), false);
});

test("GS-2. a task without a link is listed as text only", () => {
  const html = render({
    checklist: checklist([entry("bio", "you", "Add a biography")]),
  });
  assert.match(html, /Add a biography/);
  assert.equal(html.includes("<a "), false);
});

test("GS-3. with nothing to do and no decision to offer it draws nothing at all", () => {
  assert.equal(
    render({ checklist: checklist([entry("a", "done", "Done thing")]) }),
    "",
  );
  assert.equal(render({ checklist: checklist([]) }), "");
});

test("GS-4. the one decision the page offers is drawn even when nothing is left to do", () => {
  const html = render({
    checklist: checklist([entry("a", "done", "Done thing")]),
    control: createElement("button", { type: "button" }, "Go live"),
  });
  assert.match(html, /<button type="button">Go live<\/button>/);
  assert.match(html, /class="gs-control"/);
  assert.equal(html.includes("<ul"), false);
});

test("GS-5. a request from Rosuno stands alone: only its items, no count and no progress, and its own title", () => {
  const html = render({
    title: "Rosuno needs a few things",
    onlyKeys: "request:",
    checklist: checklist([
      entry("request:licence", "you", "Upload your licence", {
        href: "/attorney/professional",
        action: "Upload",
      }),
      entry("fees", "you", "Set your fees"),
      entry("request:old", "done", "Earlier answer"),
    ]),
  });
  assert.match(html, /Rosuno needs a few things/);
  assert.match(html, /Upload your licence/);
  assert.equal(html.includes("Set your fees"), false);
  assert.equal(html.includes("of "), false);
  assert.equal(html.includes("<progress"), false);
});
