import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

const theme = readFileSync(
  new URL("../src/app/theme.css", import.meta.url),
  "utf8",
);
const styles = readFileSync(
  new URL("../src/app/sleep-tools.css", import.meta.url),
  "utf8",
);
const dark =
  theme.match(/:root\s*\{[^}]*color-scheme:\s*dark;[^}]*\}/)?.[0] ?? "";
function token(name: string) {
  const match = dark.match(
    new RegExp(`--alarm-shortcut-${name}:\\s*(#[0-9a-f]{6})`, "i"),
  );
  assert.ok(match, `missing dark-skin alarm token: ${name}`);
  return match[1];
}
function luminance(hex: string) {
  const [r, g, b] = hex
    .slice(1)
    .match(/.{2}/g)!
    .map((x) => parseInt(x, 16) / 255)
    .map((x) => (x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4));
  return r * 0.2126 + g * 0.7152 + b * 0.0722;
}
function contrast(a: string, b: string) {
  const [low, high] = [luminance(a), luminance(b)].sort((x, y) => x - y);
  return (high + 0.05) / (low + 0.05);
}

test("secondary alarm cards use restrained dark tokens with accessible text, boundary, glyph and focus", () => {
  const bg = token("background");
  const iconBackground = token("icon-background");
  const icon = token("icon");
  assert.ok(
    luminance(bg) < 0.05,
    "secondary cards must not be luminous white competing with primary recording",
  );
  for (const name of ["title", "caption"])
    assert.ok(contrast(token(name), bg) >= 4.5, `normal text ${name}`);
  for (const name of ["border", "hover-border", "focus"])
    assert.ok(contrast(token(name), bg) >= 3, `control state ${name}`);
  assert.ok(
    contrast(token("border"), "#080b14") >= 3,
    "card boundary against dark canvas",
  );
  assert.ok(contrast(icon, iconBackground) >= 3);
  assert.ok(contrast(icon, bg) >= 3);
});

test("both alarm buttons consume skin tokens while retaining original light fallback colors", () => {
  const cards = styles.match(
    /\.overview-alarm-card,\s*\.record-alarm-shortcut\s*\{([^}]+)\}/,
  )?.[1];
  assert.ok(cards);
  assert.match(
    cards,
    /background:\s*var\(\s*--alarm-shortcut-background,\s*linear-gradient\(110deg,\s*#f5f8f1,\s*#fff\)\s*\)/,
  );
  assert.match(
    cards,
    /border:\s*1px solid var\(--alarm-shortcut-border,\s*#dce5d9\)/,
  );
  assert.match(cards, /color:\s*var\(--alarm-shortcut-title,\s*#264331\)/);
  assert.match(
    styles,
    /\.overview-alarm-copy small,\s*\.record-alarm-shortcut small\s*\{[^}]*color:\s*var\(--alarm-shortcut-caption,\s*#66776a\)/,
  );
  assert.match(
    styles,
    /\.overview-alarm-icon\s*\{[^}]*background:\s*var\(--alarm-shortcut-icon-background,\s*#e2eddf\)/,
  );
  assert.match(
    styles,
    /\.record-alarm-shortcut > svg:first-child\s*\{[^}]*color:\s*var\(--alarm-shortcut-icon,\s*#527a59\)/,
  );
});

test("both alarm shortcuts retain adequate target sizing, keyboard focus and bounded copy", () => {
  const cards = styles.match(
    /\.overview-alarm-card,\s*\.record-alarm-shortcut\s*\{([^}]+)\}/,
  )?.[1];
  assert.match(cards ?? "", /min-height:\s*48px/);
  assert.match(
    styles,
    /\.overview-alarm-card:focus-visible,\s*\.record-alarm-shortcut:focus-visible\s*\{[^}]*outline:\s*3px solid var\(--alarm-shortcut-focus,/,
  );
  assert.match(
    styles,
    /\.overview-alarm-copy,\s*\.record-alarm-shortcut span\s*\{[^}]*min-width:\s*0/,
  );
  assert.match(
    styles,
    /\.overview-alarm-copy,\s*\.record-alarm-shortcut span\s*\{[^}]*overflow-wrap:\s*anywhere/,
  );
});
