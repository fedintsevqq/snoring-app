import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const css = readFileSync(
  new URL("../src/app/sleep-tools.css", import.meta.url),
  "utf8",
);
const scoped = css.split("/* Narrow settings intrinsic-size reflow")[1] ?? "";
function rule(selector: string) {
  const match = Array.from(scoped.matchAll(/([^{}]+)\{([^{}]+)\}/g)).find((m) =>
    m[1].split(",").some((s) => s.trim() === selector),
  );
  assert.ok(match, `Missing narrow settings rule for ${selector}`);
  return match[2];
}
test("single settings tracks can shrink below min-content width", () => {
  assert.match(scoped, /@media \(max-width: 760px\)/);
  for (const name of [
    ".settings-layout",
    ".settings-main",
    ".settings-layout .settings-control",
    ".settings-layout .profile-grid",
  ])
    assert.match(rule(name), /grid-template-columns:\s*minmax\(0,\s*1fr\)/);
  assert.match(rule(".settings-aside"), /repeat\(2,\s*minmax\(0,\s*1fr\)\)/);
  assert.match(
    scoped,
    /@media \(max-width: 480px\)\s*\{\s*\.settings-aside\s*\{\s*grid-template-columns:\s*minmax\(0,\s*1fr\)/,
  );
});
test("cards, text and controls wrap rather than inflate the settings grid", () => {
  for (const name of [
    ".settings-layout > *",
    ".settings-main > *",
    ".settings-aside > *",
    ".settings-layout .settings-heading > div:last-child",
    ".settings-layout .settings-control > *",
    ".settings-layout .select-wrap",
  ]) {
    const body = rule(name);
    assert.match(body, /min-width:\s*0;/);
    assert.match(body, /max-width:\s*100%;/);
  }
  assert.match(
    rule(".settings-layout .settings-card"),
    /overflow-wrap:\s*anywhere/,
  );
  assert.match(
    rule(".settings-layout .storage-meter > div"),
    /flex-wrap:\s*wrap/,
  );
  assert.match(rule(".settings-layout .settings-icon"), /flex:\s*none/);
});
test("native controls retain touch targets, can grow vertically and never hide layout overflow", () => {
  const fields = rule(
    '.settings-layout input:not([type="checkbox"]):not([type="radio"])',
  );
  assert.match(fields, /min-width:\s*0;/);
  assert.match(fields, /max-width:\s*100%;/);
  const select = rule(".settings-layout .select-wrap select");
  assert.match(select, /height:\s*auto;/);
  assert.match(select, /min-height:\s*46px;/);
  const button = rule(".settings-layout .button-primary");
  assert.match(button, /min-height:\s*44px;/);
  assert.match(button, /height:\s*auto;/);
  assert.match(button, /white-space:\s*normal;/);
  assert.match(button, /overflow-wrap:\s*anywhere;/);
  assert.doesNotMatch(
    scoped,
    /(?:font-size:|overflow(?:-x)?:\s*(?:hidden|clip)|text-overflow:|line-clamp:|transform:\s*scale)/,
  );
});
