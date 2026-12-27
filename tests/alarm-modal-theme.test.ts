import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

const theme = readFileSync(
  new URL("../src/app/theme.css", import.meta.url),
  "utf8",
);
const css =
  readFileSync(new URL("../src/app/sleep-tools.css", import.meta.url), "utf8") +
  readFileSync(
    new URL("../src/app/sleep-schedule-dial.css", import.meta.url),
    "utf8",
  );
const dark =
  theme.match(/:root\s*\{[^}]*color-scheme:\s*dark;[^}]*\}/)?.[0] ?? "";
function token(name: string) {
  const value = dark.match(
    new RegExp(`--alarm-panel-${name}:\\s*(#[0-9a-f]{6})`, "i"),
  )?.[1];
  assert.ok(value, `missing dark token: ${name}`);
  return value;
}
function luminance(hex: string) {
  const [r, g, b] = hex
    .slice(1)
    .match(/.{2}/g)!
    .map((x) => Number.parseInt(x, 16) / 255)
    .map((x) => (x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4));
  return r * 0.2126 + g * 0.7152 + b * 0.0722;
}
function contrast(a: string, b: string) {
  const [lo, hi] = [luminance(a), luminance(b)].sort((x, y) => x - y);
  return (hi + 0.05) / (lo + 0.05);
}
function block(selector: string) {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const body = css.match(new RegExp(`${escaped}\\s*\\{([^}]+)\\}`))?.[1];
  assert.ok(body, `missing rule ${selector}`);
  return body;
}
function uses(body: string, property: string, name: string, fallback: string) {
  const stripped = body.replace(/\s+/g, "");
  assert.ok(
    stripped.includes(
      `${property}:var(--alarm-panel-${name},${fallback.replace(/\s+/g, "")})`,
    ),
    `${property} uses the dark token with original light fallback: ${name}`,
  );
}

test("all dark alarm surfaces are subdued; text, dial selections, error, border and focus meet contrast", () => {
  const surfaces = [
    "background",
    "surface",
    "input",
    "dial-outer",
    "selected",
    "raised",
    "error-background",
    "primary",
  ];
  for (const name of surfaces)
    assert.ok(luminance(token(name)) < 0.12, `${name} is a real dark surface`);
  for (const bg of ["background", "surface", "input", "dial-outer", "raised"]) {
    for (const text of ["title", "text", "muted"])
      assert.ok(contrast(token(text), token(bg)) >= 4.5, `${text} on ${bg}`);
    assert.ok(contrast(token("focus"), token(bg)) >= 3, `focus on ${bg}`);
    assert.ok(contrast(token("border"), token(bg)) >= 3, `boundary on ${bg}`);
  }
  assert.ok(contrast(token("selected-text"), token("selected")) >= 4.5);
  assert.ok(contrast(token("accent"), token("selected")) >= 3);
  assert.ok(contrast(token("error-text"), token("error-background")) >= 4.5);
  assert.ok(contrast(token("error-border"), token("error-background")) >= 3);
  assert.ok(contrast(token("selected-text"), token("primary")) >= 4.5);
});

test("modal, dial, minute selector, extra schedules and file input preserve existing light colors via tokens", () => {
  uses(
    block(".alarm-modal-card"),
    "background",
    "background",
    "linear-gradient(155deg,#fff 0%,#f6f7f0 100%)",
  );
  uses(block(".sleep-schedule-dial"), "background", "surface", "#f8faf6");
  assert.match(block(".sleep-dial-track"), /--alarm-panel-border/);
  uses(block(".sleep-dial-time input"), "background", "input", "#fff");
  uses(block(".alarm-extra-card"), "background", "surface", "#f9fbf7");
  uses(block(".alarm-extra-name"), "background", "input", "#fff");
  uses(block(".alarm-file-trigger-face"), "background", "input", "#fff");
  uses(block(".alarm-stop-recording"), "background", "surface", "#f6f9f3");
  uses(
    block(".alarm-panel .sleep-safety-note"),
    "background",
    "raised",
    "#edf2e9",
  );
  assert.match(
    css,
    /color-scheme:\s*var\(--alarm-panel-color-scheme,\s*light\)/,
  );
});

test("repeated days, digital and analog choices use Aurora selection; status/error/disabled/focus remain visible", () => {
  uses(
    block(".alarm-day-picker button.selected"),
    "background",
    "selected",
    "#4f7959",
  );
  const handles = block(".sleep-dial-handle");
  assert.match(handles, /min-width:\s*44px/);
  assert.match(handles, /min-height:\s*44px/);
  assert.ok(contrast("#0c1930", "#b6baff") >= 4.5);
  assert.ok(contrast("#0c1930", "#8de8d6") >= 4.5);
  assert.match(
    block(".alarm-panel .button-primary.is-saved"),
    /--alarm-panel-selected/,
  );
  assert.match(block(".alarm-panel .alarm-status"), /--alarm-panel-text/);
  assert.match(
    block('.alarm-panel [role="alert"]'),
    /--alarm-panel-error-text/,
  );
  assert.match(
    block(
      ".alarm-modal-card :is(button, input, select, textarea):focus-visible",
    ),
    /outline:\s*3px solid var\(--alarm-panel-focus,/,
  );
  assert.match(
    block(".alarm-panel :is(button, input, select, textarea):disabled"),
    /--alarm-panel-disabled-opacity/,
  );
});

test("alarm volume retains a 44px semantic range with high-contrast Aurora track and thumb", () => {
  const volume = block('.alarm-volume input[type="range"]');
  assert.match(volume, /min-height:\s*44px/);
  assert.match(volume, /(?:^|;)\s*appearance:\s*none;/);
  assert.match(volume, /-webkit-appearance:\s*none;/);
  assert.match(
    block('.alarm-volume input[type="range"]::-webkit-slider-runnable-track'),
    /--alarm-volume-progress/,
  );
  const webkitThumb = block(
    '.alarm-volume input[type="range"]::-webkit-slider-thumb',
  );
  assert.match(webkitThumb, /width:\s*24px/);
  assert.match(webkitThumb, /height:\s*24px/);
  assert.match(
    block('.alarm-volume input[type="range"]::-moz-range-track'),
    /background:/,
  );
  assert.match(
    block('.alarm-volume input[type="range"]::-moz-range-progress'),
    /--alarm-panel-accent/,
  );
  assert.match(
    block('.alarm-volume input[type="range"]::-moz-range-thumb'),
    /width:\s*24px/,
  );
  // Measured Aurora colors: the inactive rail boundary, selected rail and
  // thumb edge must retain non-text contrast (>=3:1).
  assert.ok(contrast(token("border"), token("background")) >= 3);
  assert.ok(contrast(token("accent"), "#53627d") >= 3);
  assert.ok(contrast("#1b2338", token("accent")) >= 3);
  assert.ok(contrast(token("title"), "#53627d") >= 3);
});

test("file chooser uses a Russian label face and a keyboard-focusable native input", () => {
  const face = block(".alarm-file-trigger-face");
  assert.match(face, /min-height:\s*44px/);
  const file = block('.alarm-file-trigger input[type="file"]');
  assert.match(file, /opacity:\s*0;/);
  assert.match(file, /pointer-events:\s*none;/);
  assert.doesNotMatch(file, /display:\s*none|visibility:\s*hidden/);
  assert.match(
    css,
    /\.alarm-file-trigger\s+input\[type="file"\]:focus-visible\s*\+\s*\.alarm-file-trigger-face\s*\{[^}]*outline:\s*3px solid/,
  );
});

test("Aurora radio cards provide touch targets, wrapping, visible checked and forced-color focus states", () => {
  const choices = readFileSync(
    new URL("../src/app/alarm-choice-controls.css", import.meta.url),
    "utf8",
  );
  assert.match(
    choices,
    /\.alarm-choice-option,\s*\.alarm-melody-option\s*\{[^}]*min-height:\s*44px/,
  );
  assert.match(
    choices,
    /\.alarm-choice-radio\s*\{[^}]*inset:\s*0;[^}]*width:\s*100%;[^}]*height:\s*100%/,
  );
  assert.match(
    choices,
    /\.alarm-choice-radio:checked[^{]+\.alarm-choice-check\s*\{[^}]*visibility:\s*visible/,
  );
  assert.match(
    choices,
    /\.alarm-choice-radio:focus-visible[^{]*\{[^}]*outline:\s*3px solid/,
  );
  assert.match(choices, /@media\s*\(forced-colors:\s*active\)/);
  assert.ok(contrast(token("muted"), token("selected")) >= 4.5);
  assert.ok(contrast(token("accent"), token("selected")) >= 3);
  assert.match(choices, /minmax\(min\(100%,\s*5\.3rem\),\s*1fr\)/);
  assert.match(choices, /overflow-wrap:\s*anywhere/);
});

test("alarm text-field high contrast rule does not paint native radio circles over Aurora cards", () => {
  const sleepCss = readFileSync(
    new URL("../src/app/sleep-tools.css", import.meta.url),
    "utf8",
  );
  const choices = readFileSync(
    new URL("../src/app/alarm-choice-controls.css", import.meta.url),
    "utf8",
  );
  const textFieldRule = sleepCss.match(
    /\.alarm-panel\s+input:[^{]+\{[^}]*opacity:\s*1;[^}]*\}/,
  )?.[0];
  assert.ok(textFieldRule, "high contrast text-field rule must remain present");
  assert.match(
    textFieldRule,
    /:not\(\s*\[type="radio"\]\s*\)/,
    "native radio must not acquire text-field background, border and opacity",
  );
  const overlay =
    choices.match(/\.alarm-choice-radio\s*\{([^}]*)\}/)?.[1] ?? "";
  assert.match(overlay, /(?:^|;)\s*appearance:\s*none;/);
  assert.match(overlay, /-webkit-appearance:\s*none;/);
  assert.match(overlay, /opacity:\s*0;/);
  assert.match(overlay, /background:\s*transparent;/);
  assert.match(overlay, /border:\s*0;/);
  assert.doesNotMatch(overlay, /display:\s*none|visibility:\s*hidden/);
});

test("dial allows vertical modal scrolling outside active arc and endpoint hit targets", () => {
  assert.match(block(".sleep-dial-graph"), /touch-action:\s*pan-y/);
  assert.match(block(".sleep-dial-range-hit"), /touch-action:\s*none/);
  assert.match(block(".sleep-dial-handle"), /touch-action:\s*none/);
});
