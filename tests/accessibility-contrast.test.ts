import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

function luminance(color: string): number {
  const channels = color
    .slice(1)
    .match(/.{2}/g)
    ?.map((value) => Number.parseInt(value, 16) / 255);
  assert.equal(channels?.length, 3, `Expected a hex color, got ${color}`);
  const linear = channels!.map((value) =>
    value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4,
  );
  return 0.2126 * linear[0] + 0.7152 * linear[1] + 0.0722 * linear[2];
}

function contrast(foreground: string, background: string): number {
  const values = [luminance(foreground), luminance(background)].sort(
    (a, b) => b - a,
  );
  return (values[0] + 0.05) / (values[1] + 0.05);
}

function declaration(css: string, selector: string, property: string): string {
  const rules = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)];
  const matchingRules = rules.filter(([, selectors]) =>
    selectors.split(",").some((candidate) => candidate.trim() === selector),
  );
  assert.ok(matchingRules.length, `Missing CSS selector ${selector}`);
  const values = matchingRules
    .map(
      (rule) =>
        rule[2].match(
          new RegExp(`(?:^|;)\\s*${property}\\s*:\\s*([^;]+)`, "m"),
        )?.[1],
    )
    .filter((value): value is string => value !== undefined);
  assert.ok(values.length, `Missing ${property} for ${selector}`);
  return values
    .at(-1)!
    .trim()
    .replace(/!important$/, "")
    .trim();
}

test("reported light/dark interface surfaces keep readable foreground contrast", async () => {
  const sleepTools = await readFile("src/app/sleep-tools.css", "utf8");
  const securityTools = await readFile("src/app/security-tools.css", "utf8");
  const feedbackTools = await readFile("src/app/feedback-tools.css", "utf8");
  const theme = await readFile("src/app/theme.css", "utf8");
  const cases = [
    {
      css: sleepTools,
      selector: ".alarm-enabled",
      foreground: "color",
      background: "#ffffff",
    },
    {
      css: sleepTools,
      selector: ".profile-settings .settings-control",
      foreground: "color",
      background: "#141a2a",
    },
    {
      css: sleepTools,
      selector: ".alarm-panel .settings-control",
      foreground: "color",
      background: "#ffffff",
    },
    {
      css: sleepTools,
      selector: ".alarm-panel .alarm-installed-list",
      foreground: "color",
      background: declaration(
        sleepTools,
        ".alarm-panel .alarm-installed-list",
        "background",
      ),
    },
    {
      css: sleepTools,
      selector: ".alarm-panel .alarm-installed-description small",
      foreground: "color",
      background: declaration(
        sleepTools,
        ".alarm-panel .alarm-installed-list",
        "background",
      ),
    },
    {
      css: sleepTools,
      selector:
        ".alarm-panel .alarm-installed-list li.is-disabled .alarm-installed-time",
      foreground: "color",
      background: declaration(
        sleepTools,
        ".alarm-panel .alarm-installed-list",
        "background",
      ),
    },
    {
      css: securityTools,
      selector: ".mac-security-dialog > p",
      foreground: "color",
      background: "#141a2a",
    },
    {
      css: feedbackTools,
      selector: ".feedback-dialog > p",
      foreground: "color",
      background: "#141a2a",
    },
    {
      css: feedbackTools,
      selector: ".feedback-about p",
      foreground: "color",
      background: "#101525",
    },
    {
      css: feedbackTools,
      selector: ".feedback-about h3",
      foreground: "color",
      background: "#101525",
    },
    {
      css: feedbackTools,
      selector: ".feedback-dialog > label",
      foreground: "color",
      background: "#141a2a",
    },
    {
      css: feedbackTools,
      selector: ".feedback-dialog textarea",
      foreground: "color",
      background: "#101525",
    },
    {
      css: feedbackTools,
      selector: ".feedback-dialog textarea::placeholder",
      foreground: "color",
      background: "#101525",
    },
  ];

  for (const item of cases) {
    const foreground = declaration(item.css, item.selector, item.foreground);
    assert.match(foreground, /^#[0-9a-f]{6}$/i);
    assert.ok(
      contrast(foreground, item.background) >= 4.5,
      `${item.selector}: ${foreground} on ${item.background} must meet WCAG AA normal-text contrast`,
    );
  }

  for (const selector of [
    ".overview-aside .stat-card",
    ".overview-aside .featured-stat",
  ]) {
    const background = declaration(theme, selector, "background");
    assert.equal(
      background,
      "#141a2a",
      `${selector} must not retain a light-theme surface behind light text`,
    );
    for (const textSelector of [
      ".stat-card > span",
      ".stat-card > b",
      ".stat-foot",
    ]) {
      const foreground = declaration(theme, textSelector, "color");
      assert.ok(
        contrast(foreground, background) >= 4.5,
        `${textSelector}: ${foreground} on ${background} must meet WCAG AA normal-text contrast`,
      );
    }
  }

  const themeVariable = (name: string) => {
    const values = [
      ...theme.matchAll(new RegExp(`--${name}:\\s*(#[0-9a-f]{6})`, "gi")),
    ];
    assert.ok(values.length, `Missing theme variable --${name}`);
    return values.at(-1)![1];
  };
  const muted = themeVariable("muted");
  const ink = themeVariable("ink");
  const fieldBackground = themeVariable("white");
  assert.ok(contrast(muted, fieldBackground) >= 4.5);
  assert.ok(contrast(ink, fieldBackground) >= 4.5);
});

test("night recording controls retain readable contrast and touch-size affordances", async () => {
  const css = await readFile("src/app/globals.css", "utf8");
  const background = declaration(
    css,
    ".night-mode-active .record-card",
    "background",
  );
  const stateText = declaration(
    css,
    ".night-mode-active .record-state",
    "color",
  );
  assert.ok(contrast(stateText, background) >= 4.5);
  assert.equal(
    declaration(css, ".night-automation-panel .outline-button", "min-height"),
    "44px",
  );
  assert.equal(
    declaration(css, ".record-buttons .button-stop", "min-height"),
    "44px",
  );
  assert.match(
    css,
    /\.night-mode-active :focus-visible\s*\{\s*outline:\s*3px solid/,
  );
  assert.match(css, /prefers-reduced-motion:\s*reduce/);
});
