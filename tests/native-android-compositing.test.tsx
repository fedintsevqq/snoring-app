import assert from "node:assert/strict";
import { after, test } from "node:test";
import { readFileSync } from "node:fs";
import React from "react";
import { JSDOM } from "jsdom";
import { indexedDB, IDBKeyRange } from "fake-indexeddb";

const dom = new JSDOM("<!doctype html><html lang='ru'><body></body></html>", {
  pretendToBeVisual: true,
  url: "https://native-compositor.test/",
});
Object.assign(globalThis, {
  window: dom.window,
  document: dom.window.document,
  HTMLElement: dom.window.HTMLElement,
  Node: dom.window.Node,
  Event: dom.window.Event,
  MouseEvent: dom.window.MouseEvent,
  getComputedStyle: dom.window.getComputedStyle.bind(dom.window),
  requestAnimationFrame: dom.window.requestAnimationFrame.bind(dom.window),
  cancelAnimationFrame: dom.window.cancelAnimationFrame.bind(dom.window),
  indexedDB,
  IDBKeyRange,
  IS_REACT_ACT_ENVIRONMENT: true,
  isTauri: false,
});
Object.defineProperty(dom.window.HTMLElement.prototype, "scrollTo", {
  configurable: true,
  value: () => undefined,
});
Object.defineProperty(globalThis, "navigator", {
  configurable: true,
  value: dom.window.navigator,
});
Object.defineProperty(dom.window.navigator, "storage", {
  configurable: true,
  value: { estimate: async () => ({ usage: 0, quota: 4e9 }) },
});
Object.defineProperty(dom.window.navigator, "mediaDevices", {
  configurable: true,
  value: {
    enumerateDevices: async () => [],
    getUserMedia: async () => {
      throw new Error("Synthetic tests must never acquire microphone");
    },
  },
});
Object.defineProperty(dom.window, "__TAURI_INTERNALS__", {
  configurable: true,
  value: { invoke: async () => ({ state: "idle", chunks: 0, durationMs: 0 }) },
});
after(() => dom.window.close());
const ui = Promise.all([
  import("@testing-library/react"),
  import("../src/app/page"),
  import("../src/lib/recordings"),
]);
for (const platform of [
  {
    name: "Android native",
    tauri: true,
    ua: "Mozilla/5.0 (Linux; Android 14; Mobile) AppleWebKit/537.36",
    native: true,
    low: true,
  },
  {
    name: "iOS native",
    tauri: true,
    ua: "Mozilla/5.0 (iPhone; CPU iPhone OS 26_0) AppleWebKit/605.1.15",
    native: true,
    low: false,
  },
  {
    name: "Android browser",
    tauri: false,
    ua: "Mozilla/5.0 (Linux; Android 14; Mobile)",
    native: false,
    low: false,
  },
  {
    name: "desktop Tauri",
    tauri: true,
    ua: "Mozilla/5.0 (Macintosh; Intel Mac OS X)",
    native: false,
    low: false,
  },
])
  test(`composition fallback is isolated: ${platform.name}`, async () => {
    const [{ render, waitFor, within }, { default: Home }, store] = await ui;
    Object.assign(globalThis, { isTauri: platform.tauri });
    Object.defineProperty(dom.window.navigator, "userAgent", {
      configurable: true,
      value: platform.ua,
    });
    Object.defineProperty(dom.window.navigator, "platform", {
      configurable: true,
      value: "fixture",
    });
    Object.defineProperty(dom.window.navigator, "maxTouchPoints", {
      configurable: true,
      value: 0,
    });
    await store.clearAllData();
    await store.saveSettings({
      ...store.DEFAULT_SETTINGS,
      profile: { ...store.DEFAULT_SETTINGS.profile, setupComplete: true },
    });
    const view = render(<Home />);
    try {
      await waitFor(() =>
        assert.ok(view.container.querySelector(".app-shell")),
      );
      const shell = view.container.querySelector(".app-shell")!;
      assert.equal(shell.classList.contains("native-mobile"), platform.native);
      assert.equal(shell.classList.contains("native-android"), platform.low);
      if (platform.native) {
        const nav = within(shell as HTMLElement).getByRole("navigation", {
          name: "Основная мобильная навигация",
        });
        assert.equal(within(nav).getAllByRole("button").length, 5);
      }
    } finally {
      view.unmount();
    }
  });
const css = readFileSync(
  new URL("../src/app/sleep-tools.css", import.meta.url),
  "utf8",
).replace(/\/\*[\s\S]*?\*\//g, "");
test("Android fallback removes only backdrop sampling on persistent and overlay layers", () => {
  for (const name of [
    ".topbar",
    ".mobile-glass-tabs",
    ".modal-backdrop",
    ".alarm-modal-backdrop",
  ]) {
    const block = Array.from(css.matchAll(/([^{}]+)\{([^{}]+)\}/g)).find(
      (m) =>
        m[1].split(",").some((s) => s.trim() === `.native-android ${name}`) &&
        /backdrop-filter:\s*none/.test(m[2]),
    );
    assert.ok(block, `missing Android-only no blur for ${name}`);
    assert.match(block[2], /-webkit-backdrop-filter:\s*none/);
    assert.ok(
      block[1].split(",").every((s) => s.trim().startsWith(".native-android ")),
    );
  }
  assert.match(
    css,
    /\.mobile-glass-tabs\s*\{[^}]*position:\s*fixed;[^}]*backdrop-filter:\s*blur/,
  );
});
test("Android glass keeps centered width and Aurora opaque surfaces without transformed fixed layer", () => {
  const rule = css.match(
    /\.native-android \.mobile-glass-tabs\s*\{([^}]+)\}/,
  )?.[1];
  assert.ok(rule);
  assert.match(rule, /left:\s*0;/);
  assert.match(rule, /right:\s*0;/);
  assert.match(rule, /margin-inline:\s*auto;/);
  assert.match(rule, /transform:\s*none;/);
  assert.match(rule, /isolation:\s*auto;/);
  assert.match(rule, /background:\s*linear-gradient\(/);
  assert.doesNotMatch(rule, /width:|rgba\(/);
  assert.match(
    css,
    /\.native-android \.topbar\s*\{[^}]*background:\s*#[0-9a-f]{6}/i,
  );
});
