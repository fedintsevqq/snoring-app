import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const theme = readFileSync(
  new URL("../src/app/theme.css", import.meta.url),
  "utf8",
);
const report = readFileSync(
  new URL("../src/app/clinician-report.css", import.meta.url),
  "utf8",
);
const narrow = theme.split("/* Synthetic-history narrow reflow */")[1] ?? "";
const passport =
  report.split("/* Measurement passport disclosure targets */")[1] ?? "";
function rule(css: string, selector: string) {
  const match = Array.from(css.matchAll(/([^{}]+)\{([^{}]+)\}/g)).find((m) =>
    m[1].split(",").some((s) => s.trim().replace(/\s+/g, " ") === selector),
  );
  assert.ok(match, `Missing scoped rule: ${selector}`);
  return match[2];
}

test("small record card keeps ornamental ring inside its scroll width", () => {
  assert.match(narrow, /@media \(max-width: 480px\)/);
  const ring = rule(narrow, ".record-card.mobile-night-card::after");
  assert.match(ring, /right:\s*0;/);
  assert.match(ring, /width:\s*min\(390px,\s*100%\)/);
  assert.match(ring, /aspect-ratio:\s*1;/);
});
test("recent nights heading and history action reflow without losing text or touch target", () => {
  assert.match(
    rule(narrow, ".recent-section .section-heading"),
    /flex-wrap:\s*wrap/,
  );
  for (const selector of [
    ".recent-section .section-heading > *",
    ".mobile-night-main > *",
  ]) {
    const body = rule(narrow, selector);
    assert.match(body, /min-width:\s*0;/);
    assert.match(body, /max-width:\s*100%;/);
    assert.match(body, /overflow-wrap:\s*anywhere/);
  }
  const button = rule(
    narrow,
    ".recent-section .section-heading > .outline-button",
  );
  assert.match(button, /min-height:\s*44px;/);
  assert.match(button, /height:\s*auto;/);
  assert.match(button, /white-space:\s*normal;/);
  assert.doesNotMatch(
    narrow,
    /font-size:|overflow(?:-x)?:\s*(?:hidden|clip)|text-overflow:/,
  );
});
test("both measurement provenance summary levels have large native disclosure targets", () => {
  const selector =
    'section.mobile-analysis-card[aria-label="Паспорт медицинских измерений"] summary';
  const body = rule(passport, selector);
  assert.match(body, /min-height:\s*44px;/);
  assert.match(body, /min-width:\s*0;/);
  assert.match(body, /overflow-wrap:\s*anywhere;/);
  assert.doesNotMatch(
    body,
    /display:\s*(?:none|flex|grid)|overflow:\s*(?:hidden|clip)/,
  );
  assert.match(
    rule(passport, `${selector}:focus-visible`),
    /outline:\s*2px solid/,
  );
});
