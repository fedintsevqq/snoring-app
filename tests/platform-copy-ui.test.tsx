import assert from "node:assert/strict";
import { after, test } from "node:test";
import React from "react";
import { JSDOM } from "jsdom";
import { IDBKeyRange, indexedDB } from "fake-indexeddb";

const dom = new JSDOM('<!doctype html><html lang="ru"><body></body></html>', {
  pretendToBeVisual: true,
  url: "https://platform-copy.test/",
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
});
// JSDOM does not expose Element.scrollTo; production WebViews do.
Object.defineProperty(dom.window.HTMLElement.prototype, "scrollTo", {
  configurable: true,
  value: () => undefined,
});
Object.defineProperty(globalThis, "navigator", {
  configurable: true,
  value: dom.window.navigator,
});
Object.defineProperty(dom.window, "isSecureContext", {
  configurable: true,
  value: true,
});
Object.defineProperty(dom.window, "__TAURI_INTERNALS__", {
  configurable: true,
  value: { invoke: async () => null },
});
Object.defineProperty(dom.window.navigator, "storage", {
  configurable: true,
  value: { estimate: async () => ({}), persisted: async () => false },
});
Object.defineProperty(dom.window.navigator, "mediaDevices", {
  configurable: true,
  value: {
    enumerateDevices: async () => [],
    getUserMedia: async () => {
      throw new dom.window.DOMException("Denied by fixture", "NotAllowedError");
    },
  },
});
Object.defineProperty(globalThis, "DOMException", {
  configurable: true,
  value: dom.window.DOMException,
});
after(() => dom.window.close());

const desktopCases = [
  {
    name: "Windows",
    platform: "Win32",
    native: true,
    tip: /микрофон компьютера рядом с кроватью/,
    denied: /настройках Windows/,
  },
  {
    name: "Linux",
    platform: "Linux x86_64",
    native: true,
    tip: /микрофон компьютера рядом с кроватью/,
    denied: /настройках системы/,
  },
  {
    name: "macOS",
    platform: "MacIntel",
    native: true,
    tip: /микрофон Mac рядом с кроватью/,
    denied: /настройках macOS/,
  },
  {
    name: "Web on Mac",
    platform: "MacIntel",
    native: false,
    tip: /микрофон рядом с кроватью/,
    denied: /настройках браузера/,
  },
];
for (const fixture of desktopCases) {
  test(`${fixture.name}: Home tip and denied microphone test match the runtime`, async () => {
    Object.assign(globalThis, { isTauri: fixture.native });
    Object.defineProperty(dom.window.navigator, "platform", {
      configurable: true,
      value: fixture.platform,
    });
    const { render, screen, waitFor } = await import("@testing-library/react");
    const { default: userEvent } = await import("@testing-library/user-event");
    const { default: Home } = await import("../src/app/page");
    const store = await import("../src/lib/recordings");
    await store.clearAllData();
    await store.saveSettings({
      ...store.DEFAULT_SETTINGS,
      profile: { ...store.DEFAULT_SETTINGS.profile, setupComplete: true },
    });
    const view = render(React.createElement(Home));
    try {
      const tip = await screen.findByText(fixture.tip);
      if (fixture.name !== "macOS")
        assert.doesNotMatch(tip.textContent ?? "", /Mac|телефон/);
      const user = userEvent.setup();
      await user.click(screen.getByRole("button", { name: "Настройки" }));
      await user.click(
        screen.getByRole("button", {
          name: "Проверить микрофон без сохранения звука",
        }),
      );
      await waitFor(() =>
        assert.ok(screen.getAllByText(fixture.denied).length),
      );
      if (fixture.name !== "macOS")
        assert.equal(screen.queryByText(/Разрешите доступ.*macOS/), null);
    } finally {
      view.unmount();
    }
  });
}

for (const fixture of [
  { name: "iOS", platform: "iPhone", userAgent: "iPhone" },
  { name: "Android", platform: "Linux armv8l", userAgent: "Android" },
  {
    name: "iPad desktop UA",
    platform: "MacIntel",
    userAgent: "Macintosh",
    touchPoints: 5,
  },
]) {
  test(`${fixture.name}: native overview and settings use mobile device wording`, async () => {
    Object.assign(globalThis, { isTauri: true });
    const originalUserAgent = Object.getOwnPropertyDescriptor(
      dom.window.navigator,
      "userAgent",
    );
    const originalTouchPoints = Object.getOwnPropertyDescriptor(
      dom.window.navigator,
      "maxTouchPoints",
    );
    Object.defineProperty(dom.window.navigator, "platform", {
      configurable: true,
      value: fixture.platform,
    });
    Object.defineProperty(dom.window.navigator, "userAgent", {
      configurable: true,
      value: fixture.userAgent,
    });
    Object.defineProperty(dom.window.navigator, "maxTouchPoints", {
      configurable: true,
      value: fixture.touchPoints ?? 0,
    });
    const { render, screen } = await import("@testing-library/react");
    const { default: userEvent } = await import("@testing-library/user-event");
    const { default: Home } = await import("../src/app/page");
    const store = await import("../src/lib/recordings");
    await store.clearAllData();
    await store.saveSettings({
      ...store.DEFAULT_SETTINGS,
      profile: { ...store.DEFAULT_SETTINGS.profile, setupComplete: true },
    });
    const view = render(React.createElement(Home));
    try {
      const tip = await screen.findByText(
        /телефон или планшет рядом с кроватью/,
      );
      assert.doesNotMatch(tip.textContent ?? "", /Mac|компьютер/);
      const user = userEvent.setup();
      await user.click(screen.getByRole("button", { name: "Настройки" }));
      await screen.findByText(/Источник микрофона выбирает система устройства/);
      assert.equal(
        screen.queryByRole("button", {
          name: "Проверить микрофон без сохранения звука",
        }),
        null,
      );
      assert.equal(screen.queryByText(/Как защитить данные на Mac/), null);
    } finally {
      view.unmount();
      if (originalUserAgent)
        Object.defineProperty(
          dom.window.navigator,
          "userAgent",
          originalUserAgent,
        );
      else Reflect.deleteProperty(dom.window.navigator, "userAgent");
      if (originalTouchPoints)
        Object.defineProperty(
          dom.window.navigator,
          "maxTouchPoints",
          originalTouchPoints,
        );
      else Reflect.deleteProperty(dom.window.navigator, "maxTouchPoints");
    }
  });
}
