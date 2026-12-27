import assert from "node:assert/strict";
import { after, test } from "node:test";
import React from "react";
import { JSDOM } from "jsdom";
import { readFileSync } from "node:fs";
import type { Recording } from "../src/lib/recordings";
import { buildAudioTimeline } from "../src/lib/audio-timeline";

const dom = new JSDOM('<!doctype html><html lang="ru"><body></body></html>', {
  pretendToBeVisual: true,
  url: "https://timeline.fixture/",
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
  import("../src/components/AudioPeakTimeline"),
]);
const samples = Array.from({ length: 10 }, (_, i) => ({
  second: 60 + i * 180,
  rms: 0.03 + i * 0.005,
  peak: 0.05 + i * 0.01,
}));
const night: Recording = {
  id: "synthetic-timeline",
  startedAt: 1700000000000,
  duration: 3600,
  size: 2048,
  mimeType: "audio/wav",
  status: "ready",
  samples,
  snoreEvents: [],
};
const bins = buildAudioTimeline(night);
const playable = bins.filter((b) => !!b.clip);
const graphButtons = (graph: HTMLElement) =>
  Array.from(graph.querySelectorAll<HTMLButtonElement>(".peak-timeline-bin"));

test("graph keyboard navigation is one tab stop, skips missing intervals, and plays exact clip only on activation", async () => {
  const [{ render, screen }, { default: userEvent }, { AudioPeakTimeline }] =
    await ui;
  const selected: NonNullable<(typeof bins)[number]["clip"]>[] = [];
  const view = render(
    <AudioPeakTimeline
      night={night}
      current={0}
      enabled
      onPlay={(clip) => selected.push(clip)}
    />,
  );
  try {
    const user = userEvent.setup();
    const graph = screen.getByRole("group", {
      name: "Интерактивный график уровня звука",
    });
    const available = graphButtons(graph).filter((b) => !b.disabled);
    assert.equal(available.length, 10);
    assert.equal(available.filter((b) => b.tabIndex === 0).length, 1);
    await user.click(screen.getByRole("button", { name: "Увеличить график" }));
    await user.click(
      screen.getByRole("button", { name: "Показать всю запись" }),
    );
    await user.tab();
    const full = graphButtons(
      screen.getByRole("group", { name: "Интерактивный график уровня звука" }),
    ).filter((b) => !b.disabled);
    assert.ok(document.activeElement === full[0]);
    await user.keyboard("{ArrowRight}");
    assert.ok(document.activeElement === full[1]);
    assert.equal(full.filter((b) => b.tabIndex === 0).length, 1);
    assert.equal(selected.length, 0);
    await user.keyboard("{Enter}");
    assert.deepEqual(selected, [playable[1].clip]);
    await user.keyboard("{End}");
    assert.ok(document.activeElement === full.at(-1));
    await user.keyboard("{Home}");
    assert.ok(document.activeElement === full[0]);
    await user.keyboard(" ");
    assert.deepEqual(selected, [playable[1].clip, playable[0].clip]);
  } finally {
    view.unmount();
  }
});

test("all ten measured clips can be selected in a large chronological list without a second chart", async () => {
  const [{ render, screen }, { default: userEvent }, { AudioPeakTimeline }] =
    await ui;
  const selected: NonNullable<(typeof bins)[number]["clip"]>[] = [];
  const view = render(
    <AudioPeakTimeline
      night={night}
      current={0}
      enabled
      onPlay={(clip) => selected.push(clip)}
    />,
  );
  try {
    const user = userEvent.setup();
    assert.equal(view.container.querySelectorAll(".peak-list-item").length, 6);
    const toggle = screen.getByRole("button", {
      name: /Все доступные фрагменты/,
    });
    assert.equal(toggle.getAttribute("aria-expanded"), "false");
    await user.click(toggle);
    assert.equal(toggle.getAttribute("aria-expanded"), "true");
    const all = Array.from(
      view.container.querySelectorAll<HTMLButtonElement>(".peak-list-item"),
    );
    assert.equal(all.length, 10);
    for (let i = 0; i < all.length; i++) await user.click(all[i]);
    assert.deepEqual(
      selected,
      playable.map((b) => b.clip),
    );
    assert.equal(
      view.container.querySelectorAll(".peak-timeline-bars").length,
      1,
    );
    await user.click(toggle);
    assert.equal(toggle.getAttribute("aria-expanded"), "false");
    assert.equal(view.container.querySelectorAll(".peak-list-item").length, 6);
  } finally {
    view.unmount();
  }
});

test("disabled playback has no interactive graph or list targets but permits returning from zoom", async () => {
  const [{ render, screen }, { default: userEvent }, { AudioPeakTimeline }] =
    await ui;
  const view = render(
    <AudioPeakTimeline
      night={night}
      current={0}
      enabled={false}
      onPlay={() => assert.fail("Disabled playback must not invoke play")}
    />,
  );
  try {
    const user = userEvent.setup();
    assert.ok(
      graphButtons(
        screen.getByRole("group", {
          name: "Интерактивный график уровня звука",
        }),
      ).every((b) => b.disabled && b.tabIndex === -1),
    );
    await user.click(screen.getByRole("button", { name: "Увеличить график" }));
    assert.ok(screen.getByText("Выбранный участок"));
    await user.click(
      screen.getByRole("button", { name: "Показать всю запись" }),
    );
    await user.click(
      screen.getByRole("button", { name: /Все доступные фрагменты/ }),
    );
    assert.ok(
      Array.from(
        view.container.querySelectorAll<HTMLButtonElement>(".peak-list-item"),
      ).every((b) => b.disabled),
    );
  } finally {
    view.unmount();
  }
});

function luminance(hex: string) {
  const rgb = hex
    .match(/.{2}/g)!
    .map((x) => Number.parseInt(x, 16) / 255)
    .map((x) => (x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4));
  return rgb[0] * 0.2126 + rgb[1] * 0.7152 + rgb[2] * 0.0722;
}
function contrast(a: string, b: string) {
  const values = [luminance(a), luminance(b)].sort((x, y) => x - y);
  return (values[1] + 0.05) / (values[0] + 0.05);
}
test("night metric labels meet normal-text contrast and zoomed bins have 48px targets inside bounded scroller", () => {
  const css = readFileSync(
    new URL("../src/app/sleep-tools.css", import.meta.url),
    "utf8",
  );
  const cards = css.match(/\.night-metric-grid > div\s*\{([^}]+)\}/)![1];
  const labels = css.match(/\.night-metric-grid span\s*\{([^}]+)\}/)![1];
  const values = css.match(/\.night-metric-grid b\s*\{([^}]+)\}/)![1];
  const bg = cards.match(/background:\s*#([\da-f]{6})/i)![1];
  for (const style of [labels, values])
    assert.ok(contrast(bg, style.match(/color:\s*#([\da-f]{6})/i)![1]) >= 4.5);
  assert.match(labels, /font-size:\s*12px/);
  assert.match(values, /font-variant-numeric:\s*tabular-nums/);
  const zoom = css.match(
    /\.peak-timeline-scroll\.is-zoomed \.peak-timeline-bars\s*\{([^}]+)\}/,
  )![1];
  assert.match(zoom, /minmax\(48px,\s*1fr\)/);
  const scroll = css.match(/\.peak-timeline-scroll\s*\{([^}]+)\}/)![1];
  assert.match(scroll, /max-width:\s*100%/);
  assert.match(scroll, /overflow-x:\s*auto/);
});
