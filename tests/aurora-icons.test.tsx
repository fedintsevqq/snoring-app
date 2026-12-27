import assert from "node:assert/strict";
import { after, test } from "node:test";
import React from "react";
import { JSDOM } from "jsdom";
import { readFileSync } from "node:fs";
const dom = new JSDOM('<!doctype html><html lang="ru"><body></body></html>', {
  pretendToBeVisual: true,
  url: "https://icons.fixture/",
});
Object.assign(globalThis, {
  window: dom.window,
  document: dom.window.document,
  HTMLElement: dom.window.HTMLElement,
  Node: dom.window.Node,
  Event: dom.window.Event,
  MouseEvent: dom.window.MouseEvent,
  KeyboardEvent: dom.window.KeyboardEvent,
  IS_REACT_ACT_ENVIRONMENT: true,
});
Object.defineProperty(globalThis, "navigator", {
  configurable: true,
  value: dom.window.navigator,
});
after(() => dom.window.close());
const ui = Promise.all([
  import("@testing-library/react"),
  import("@testing-library/user-event"),
  import("../src/components/MobileTabBar"),
  import("../src/components/JournalFactorIcon"),
]);
const nav = [
  ["Сегодня", "overview"],
  ["Запись", "record"],
  ["История", "nights"],
  ["Динамика", "trends"],
  ["Настройки", "settings"],
] as const;

test("five mobile routes use the same decorative Aurora glyphs and retain labelled selected state", async () => {
  const [{ render, screen }, { default: userEvent }, { MobileTabBar }] =
    await ui;
  const chosen: string[] = [];
  const view = render(
    <MobileTabBar page="journal" onNavigate={(p) => chosen.push(p)} />,
  );
  try {
    assert.equal(screen.getAllByRole("button").length, 5);
    for (const [label] of nav) {
      const button = screen.getByRole("button", { name: label });
      assert.equal(button.getAttribute("aria-label"), label);
      assert.equal(
        button.querySelector(".mobile-tab-label-full")?.textContent,
        label,
      );
      const short = button.querySelector(".mobile-tab-label-short");
      assert.ok(short?.textContent && short.textContent.length <= label.length);
      assert.equal(short.getAttribute("aria-hidden"), "true");
    }
    for (const [label, glyph] of nav) {
      const button = screen.getByRole("button", { name: label });
      const icon = button.querySelector("svg.aurora-icon");
      assert.ok(icon, `shared ${glyph} glyph`);
      assert.equal(icon.getAttribute("data-aurora-glyph"), glyph);
      assert.equal(icon.getAttribute("aria-hidden"), "true");
      assert.equal(icon.getAttribute("focusable"), "false");
      assert.equal(icon.getAttribute("viewBox"), "0 0 32 32");
      assert.equal(icon.getAttribute("width"), "30");
      assert.equal(
        button.getAttribute("aria-current"),
        glyph === "nights" ? "page" : null,
      );
    }
    const user = userEvent.setup();
    await user.tab();
    assert.ok(
      document.activeElement ===
        screen.getByRole("button", { name: "Сегодня" }),
    );
    await user.keyboard("{Enter}");
    await user.click(screen.getByRole("button", { name: "Запись" }));
    assert.deepEqual(chosen, ["overview", "record"]);
  } finally {
    view.unmount();
  }
});

test("all sleep factor icons are vectors beside visible labels, have stable size and distinct glyph identities", async () => {
  const [{ render, screen }, {}, {}, { JournalFactorIcon }] = await ui;
  const factors = [
    "alcohol",
    "caffeine",
    "lateMeal",
    "congestion",
    "nicotine",
    "eveningExercise",
    "witnessedBreathingPause",
    "gaspingOrChoking",
    "daytimeSleepiness",
    "morningHeadache",
    "nasal_aid",
    "dental_appliance",
    "chin_strap",
    "pap_device",
    "positional_aid",
    "other",
    "vitals",
    "sleep",
  ];
  const view = render(
    <>
      {factors.map((factor) => (
        <button key={factor} type="button" aria-pressed={false}>
          <JournalFactorIcon factor={factor} />
          {factor}
        </button>
      ))}
    </>,
  );
  try {
    const designs = new Set<string>();
    for (const factor of factors) {
      const button = screen.getByRole("button", { name: factor });
      const icon = button.querySelector("svg.aurora-icon.journal-factor-icon");
      assert.ok(icon, `shared factor ${factor}`);
      assert.equal(icon.getAttribute("width"), "28");
      assert.equal(icon.getAttribute("aria-hidden"), "true");
      assert.equal(icon.getAttribute("focusable"), "false");
      assert.equal(icon.getAttribute("data-aurora-glyph"), factor);
      const paths = icon.querySelector(".aurora-glyph");
      assert.ok(paths);
      designs.add(paths.innerHTML);
    }
    assert.equal(
      designs.size,
      factors.length,
      "different concepts must not silently reuse the same silhouette",
    );
    assert.equal(screen.queryAllByRole("img").length, 0);
  } finally {
    view.unmount();
  }
});

test("an unknown factor key cannot resolve an inherited prototype member", async () => {
  const [{ render }, {}, {}, { JournalFactorIcon }] = await ui;
  const view = render(<JournalFactorIcon factor="constructor" />);
  try {
    const icon = view.container.querySelector("svg.aurora-icon");
    assert.ok(icon);
    assert.equal(icon.getAttribute("data-aurora-glyph"), "unknown");
  } finally {
    view.unmount();
  }
});

test("desktop nav uses shared glyph from existing page id, styles preserve active semantics and high contrast", () => {
  const page = readFileSync(
    new URL("../src/app/page.tsx", import.meta.url),
    "utf8",
  );
  assert.match(page, /<AuroraIcon\s+glyph=\{item\.id\}/);
  assert.match(
    page,
    /aria-current=\{page === item\.id \? "page" : undefined\}/,
  );
  const css = readFileSync(
    new URL("../src/app/aurora-icons.css", import.meta.url),
    "utf8",
  );
  assert.match(css, /\.mobile-glass-tab\[aria-current="page"\]/);
  assert.match(css, /\.nav-link\[aria-current="page"\]/);
  assert.match(css, /\.journal-flag\[aria-pressed="true"\]/);
  assert.match(css, /@media\s*\(forced-colors:\s*active\)/);
});

test("mobile tabs use actual text-scaled container sizing, never split words, retain touch and focus", () => {
  const css = readFileSync(
    new URL("../src/app/sleep-tools.css", import.meta.url),
    "utf8",
  );
  assert.match(
    css,
    /\.mobile-glass-tab\s*\{[^}]*container-type:\s*inline-size/,
  );
  assert.match(css, /\.mobile-glass-tab\s*\{[^}]*min-width:\s*44px/);
  assert.match(
    css,
    /\.mobile-tab-label-full,\s*\.mobile-tab-label-short\s*\{[^}]*white-space:\s*nowrap/,
  );
  assert.match(css, /@container mobile-tab \(inline-size < 4\.45em\)/);
  assert.match(css, /@container mobile-tab \(inline-size < 5\.3em\)/);
  assert.match(
    css,
    /@container mobile-tab \(inline-size < 3\.4em\)\s*\{[^}]*display:\s*none/,
  );
  assert.match(css, /\.mobile-glass-tab:focus-visible\s*\{[^}]*outline:/);
});
