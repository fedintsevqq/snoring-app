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
  const rules = [
    ...css.replace(/\/\*[\s\S]*?\*\//g, "").matchAll(/([^{}]+)\{([^{}]*)\}/g),
  ];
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
      darkBackgroundToken: "alarm-panel-background",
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
      darkBackgroundToken: "alarm-panel-input",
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
    const declared = declaration(item.css, item.selector, item.foreground);
    const variable = declared.match(
      /^var\(--([a-z0-9-]+),\s*(#[0-9a-f]{6})\)$/i,
    );
    const foreground = variable ? variable[2] : declared;
    assert.match(foreground, /^#[0-9a-f]{6}$/i);
    assert.ok(
      contrast(foreground, item.background) >= 4.5,
      `${item.selector}: ${foreground} on ${item.background} must meet WCAG AA normal-text contrast`,
    );
    if (item.darkBackgroundToken) {
      assert.ok(
        variable,
        `${item.selector} must use a dark theme token and light fallback`,
      );
      const tokenValue = (name: string) => {
        const values = [
          ...theme.matchAll(new RegExp(`--${name}:\\s*(#[0-9a-f]{6})`, "gi")),
        ];
        assert.ok(values.length, `Missing theme variable --${name}`);
        return values.at(-1)![1];
      };
      const darkForeground = tokenValue(variable[1]);
      const darkBackground = tokenValue(item.darkBackgroundToken);
      assert.ok(
        contrast(darkForeground, darkBackground) >= 4.5,
        `${item.selector}: actual Aurora color must meet WCAG AA normal-text contrast`,
      );
    } else
      assert.equal(
        variable,
        null,
        `${item.selector} unexpectedly changed to a variable`,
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

test("night palette keeps semantic notices, profile fields and journal text readable", async () => {
  const sleep = await readFile("src/app/sleep-tools.css", "utf8");
  const theme = await readFile("src/app/theme.css", "utf8");
  const assertPair = (
    css: string,
    selector: string,
    background: string,
    property = "color",
    threshold = 4.5,
  ) => {
    const color = declaration(css, selector, property);
    assert.match(color, /^#[0-9a-f]{6}$/i);
    assert.match(background, /^#[0-9a-f]{6}$/i);
    assert.ok(
      contrast(color, background) >= threshold,
      `${selector} ${property}: ${color} on ${background}`,
    );
  };
  for (const selector of [
    ".notice",
    ".notice-success",
    ".notice-info",
    ".notice-warning",
    ".notice-error",
  ]) {
    assertPair(theme, selector, declaration(theme, selector, "background"));
  }
  for (const prefix of [".profile-settings", ".profile-onboarding"]) {
    const field = `${prefix} input:not([type="checkbox"]):not([type="range"])`;
    const background = declaration(sleep, field, "background-color");
    assert.equal(background, "#101525");
    assertPair(sleep, field, background);
    assertPair(sleep, `${prefix} input::placeholder`, background);
    assertPair(sleep, `${prefix} select`, background);
    assertPair(sleep, `${prefix} textarea`, background);
  }
  for (const selector of [
    ".journal-modal .sleep-safety-note",
    ".profile-settings .profile-metric",
  ]) {
    assertPair(sleep, selector, declaration(sleep, selector, "background"));
  }
  for (const background of ["#211d39", "#141a2a"])
    assertPair(theme, ".security-card li", background);
  assertPair(
    theme,
    ".warning-card b",
    declaration(theme, ".warning-card", "background"),
  );
  assertPair(theme, ".rating-value", "#141a2a");
  assertPair(
    theme,
    '.journal-fields input[type="range"]',
    "#141a2a",
    "accent-color",
    3,
  );
  assertPair(theme, ".journal-modal", "#141a2a", "border-color", 3);
  assertPair(theme, ".night-detail-modal", "#141a2a", "border-color", 3);
  // Journal flags are checked/un-checked semantic surfaces.
  for (const selector of [".journal-flag", ".journal-flag.checked"])
    assertPair(theme, selector, declaration(theme, selector, "background"));
});

test("shared dark button interactions retain readable contrast including sticky touch hover", async () => {
  // The earlier light skin still participates in the cascade. Read it before
  // Aurora, just as layout.tsx imports globals.css then theme.css.
  const globals = await readFile("src/app/globals.css", "utf8");
  const theme = await readFile("src/app/theme.css", "utf8");
  const css = `${globals}\n${theme}`;
  for (const selector of [
    ".outline-button",
    ".button-pause",
    ".danger-button",
  ]) {
    for (const state of [":hover", ":focus-visible"]) {
      const foreground = declaration(css, selector + state, "color");
      const background = declaration(css, selector + state, "background");
      const ratio = contrast(foreground, background);
      assert.ok(
        ratio >= 4.5,
        `${selector}${state}: ${foreground} on ${background} = ${ratio.toFixed(2)}:1; WCAG AA requires 4.5:1`,
      );
    }
  }
});

test("Android zoom state stays distinct and readable; secondary actions and source filters use Aurora", async () => {
  const theme = await readFile("src/app/theme.css", "utf8");
  const sleep = await readFile("src/app/sleep-tools.css", "utf8");
  const selected =
    '.peak-timeline-toolbar .outline-button[aria-pressed="true"]';
  const assertReadable = (selector: string, css = theme) => {
    const foreground = declaration(css, selector, "color");
    const background = declaration(css, selector, "background");
    const ratio = contrast(foreground, background);
    assert.ok(
      ratio >= 4.5,
      `${selector}: ${foreground} on ${background} = ${ratio.toFixed(2)}:1`,
    );
    return background;
  };
  assert.notEqual(
    assertReadable(selected),
    declaration(theme, ".outline-button", "background"),
  );
  for (const state of [":hover", ":focus-visible", ":active"]) {
    assertReadable(selected + state);
  }
  assertReadable('.mobile-history-segment button[aria-current="page"]', sleep);
  // These controls previously fell back to square system-grey WebView widgets.
  for (const selector of [
    ".button-secondary",
    ".button-secondary:hover:not(:disabled)",
    ".button-secondary:focus-visible",
    ".button-secondary:active:not(:disabled)",
    ".button-secondary:disabled",
    "#speaker-filter",
    "#speaker-filter:hover",
    "#speaker-filter:focus-visible",
  ]) {
    assertReadable(selector);
  }
  assert.equal(
    declaration(theme, ".button-secondary:disabled", "cursor"),
    "not-allowed",
  );
  assert.equal(declaration(theme, "#speaker-filter", "min-height"), "44px");
  assert.equal(declaration(theme, "#speaker-filter", "width"), "100%");
});
