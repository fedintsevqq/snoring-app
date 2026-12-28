import { test, after, afterEach } from "node:test";
import assert from "node:assert/strict";
import React from "react";
import { JSDOM } from "jsdom";
import type { VoxFloatingBlockers } from "../src/lib/vox-floating-state";

const dom = new JSDOM("<!doctype html><html lang='ru'><body></body></html>", {
  url: "https://vox-local.test",
  pretendToBeVisual: true,
});
Object.assign(globalThis, {
  window: dom.window,
  document: dom.window.document,
  Node: dom.window.Node,
  HTMLElement: dom.window.HTMLElement,
  IS_REACT_ACT_ENVIRONMENT: true,
});
Object.defineProperty(globalThis, "navigator", {
  configurable: true,
  value: dom.window.navigator,
});
// jsdom does not implement a browser top layer. The shim verifies React event
// wiring and focus decisions only, not real native modality/geometry/inertness.
const prototype = dom.window.HTMLDialogElement.prototype;
Object.defineProperty(prototype, "showModal", {
  configurable: true,
  value(this: HTMLDialogElement) {
    this.setAttribute("open", "");
  },
});
Object.defineProperty(prototype, "close", {
  configurable: true,
  value(this: HTMLDialogElement) {
    this.removeAttribute("open");
    this.dispatchEvent(new dom.window.Event("close"));
  },
});
const ui = Promise.all([
  import("@testing-library/react"),
  import("../src/components/FloatingVoxAssistant"),
]).then(([a, b]) => ({ ...a, ...b }));
afterEach(async () => (await ui).cleanup());
after(() => dom.window.close());
const clear: VoxFloatingBlockers = {
  recording: false,
  otherModal: false,
  keyboard: false,
};

async function setup(language: "ru" | "en" = "ru") {
  const { render, fireEvent, FloatingVoxAssistant } = await ui;
  let mounts = 0;
  const TextContent = ({ onClose }: { onClose: () => void }) => {
    mounts += 1;
    return (
      <>
        <label htmlFor="fixture-vox">Synthetic question</label>
        <input id="fixture-vox" defaultValue="" />
        <button type="button" onClick={onClose}>
          Synthetic navigation
        </button>
      </>
    );
  };
  const content = (blockers: VoxFloatingBlockers) => (
    <FloatingVoxAssistant
      language={language}
      blockers={blockers}
      TextContent={TextContent}
    />
  );
  const view = render(content(clear));
  const launcher = view.getByRole("button", {
    name: language === "ru" ? "Открыть помощника Вокс" : "Open Vox assistant",
  });
  return { view, launcher, fireEvent, content, mounts: () => mounts };
}

test("launch is explicit, mounts only approved slot, focuses close and exposes disabled voice controls", async () => {
  const { view, launcher, fireEvent, mounts } = await setup();
  assert.equal(mounts(), 0);
  assert.equal(view.queryByRole("dialog"), null);
  fireEvent.click(launcher);
  const dialog = view.getByRole("dialog", { name: "Вокс" });
  const close = view.getByRole("button", { name: "Закрыть помощника Вокс" });
  assert.equal(document.activeElement, close);
  assert.equal(launcher.getAttribute("aria-expanded"), "true");
  assert.equal(dialog.getAttribute("aria-modal"), "true");
  assert.ok(mounts() > 0);
  assert.equal(
    (
      view.getByRole("button", {
        name: "Голосовой ввод недоступен",
      }) as HTMLButtonElement
    ).disabled,
    true,
  );
  assert.equal(
    (
      view.getByRole("button", {
        name: "Озвучивание недоступно",
      }) as HTMLButtonElement
    ).disabled,
    true,
  );
  assert.equal(dialog.querySelector("audio,video,iframe"), null);
  fireEvent.click(close);
  assert.equal(view.queryByRole("dialog"), null);
  assert.equal(document.activeElement, launcher);
});

for (const key of ["recording", "otherModal"] as const) {
  test(`${key} suppresses launcher and closes without reopening after blocker`, async () => {
    const { view, launcher, fireEvent, content } = await setup();
    fireEvent.click(launcher);
    view.rerender(content({ ...clear, [key]: true }));
    assert.equal(view.queryByRole("dialog"), null);
    assert.equal((launcher as HTMLButtonElement).hidden, true);
    view.rerender(content(clear));
    assert.equal(view.queryByRole("dialog"), null);
    assert.equal((launcher as HTMLButtonElement).hidden, false);
  });
}

test("external keyboard hides launcher; own text keyboard preserves draft then Escape closes", async () => {
  const { view, launcher, fireEvent, content } = await setup();
  view.rerender(content({ ...clear, keyboard: true }));
  assert.equal((launcher as HTMLButtonElement).hidden, true);
  fireEvent.click(launcher);
  assert.equal(view.queryByRole("dialog"), null);
  view.rerender(content(clear));
  fireEvent.click(launcher);
  const input = view.getByRole("textbox", {
    name: "Synthetic question",
  }) as HTMLInputElement;
  fireEvent.change(input, { target: { value: "synthetic draft" } });
  view.rerender(content({ ...clear, keyboard: true }));
  assert.equal(input.value, "synthetic draft");
  const dialog = view.getByRole("dialog");
  fireEvent(dialog, new dom.window.Event("cancel", { cancelable: true }));
  assert.equal(view.queryByRole("dialog"), null);
  view.rerender(content(clear));
  assert.equal(view.queryByRole("dialog"), null);
});

test("English shell and explicit text navigation close without starting voice", async () => {
  const { view, launcher, fireEvent } = await setup("en");
  fireEvent.click(launcher);
  const dialog = view.getByRole("dialog", { name: "Vox" });
  assert.equal(dialog.getAttribute("lang"), "en");
  assert.ok(view.getByText("Text mode · voice is not connected yet"));
  fireEvent.click(view.getByRole("button", { name: "Synthetic navigation" }));
  assert.equal(view.queryByRole("dialog"), null);
});

test("unsupported dialog engine shows honest text fallback, never fake modal", async () => {
  const { view, launcher, fireEvent } = await setup();
  const original = Object.getOwnPropertyDescriptor(prototype, "showModal")!;
  Object.defineProperty(prototype, "showModal", {
    configurable: true,
    value: undefined,
  });
  try {
    fireEvent.click(launcher);
    assert.equal(view.queryByRole("dialog"), null);
    assert.ok(
      view.getByRole("status").textContent?.includes("Панель недоступна"),
    );
  } finally {
    Object.defineProperty(prototype, "showModal", original);
  }
});

test("Tab and Shift+Tab wrap only visible, enabled sheet controls", async () => {
  const { view, launcher, fireEvent } = await setup();
  fireEvent.click(launcher);
  const close = view.getByRole("button", { name: "Закрыть помощника Вокс" });
  const input = view.getByRole("textbox");
  const last = view.getByRole("button", { name: "Synthetic navigation" });
  // Synthetic DOM geometry only: no assertion that a real WebKit hit target works.
  for (const element of [close, input, last]) {
    Object.defineProperty(element, "getClientRects", {
      value: () => [{ width: 44, height: 44 }],
    });
  }
  last.focus();
  fireEvent.keyDown(last, { key: "Tab" });
  assert.equal(document.activeElement, close);
  fireEvent.keyDown(close, { key: "Tab", shiftKey: true });
  assert.equal(document.activeElement, last);
});

test("visual viewport shrink and pan adjust only sheet and clear on close", async () => {
  const { view, launcher, fireEvent } = await setup();
  const viewport = Object.assign(new dom.window.EventTarget(), {
    height: 400,
    offsetTop: 30,
  });
  const oldViewport = Object.getOwnPropertyDescriptor(window, "visualViewport");
  const oldHeight = Object.getOwnPropertyDescriptor(window, "innerHeight");
  Object.defineProperty(window, "visualViewport", {
    configurable: true,
    value: viewport,
  });
  Object.defineProperty(window, "innerHeight", {
    configurable: true,
    value: 800,
  });
  try {
    fireEvent.click(launcher);
    const dialog = view.getByRole("dialog") as HTMLDialogElement;
    assert.equal(dialog.style.getPropertyValue("--vox-sheet-height"), "400px");
    assert.equal(dialog.style.getPropertyValue("--vox-sheet-top"), "30px");
    assert.equal(dialog.dataset.compact, "true");
    viewport.height = 600;
    viewport.offsetTop = 90;
    viewport.dispatchEvent(new dom.window.Event("resize"));
    assert.equal(dialog.style.getPropertyValue("--vox-sheet-height"), "600px");
    assert.equal(dialog.style.getPropertyValue("--vox-sheet-top"), "90px");
    assert.equal(dialog.dataset.compact, "false");
    fireEvent.click(
      view.getByRole("button", { name: "Закрыть помощника Вокс" }),
    );
    viewport.height = 200;
    viewport.dispatchEvent(new dom.window.Event("scroll"));
    assert.equal(dialog.style.getPropertyValue("--vox-sheet-height"), "");
    assert.equal(dialog.style.getPropertyValue("--vox-sheet-top"), "");
    assert.equal(dialog.dataset.compact, undefined);
    assert.equal(
      document.documentElement.style.getPropertyValue("--vox-sheet-height"),
      "",
    );
  } finally {
    if (oldViewport)
      Object.defineProperty(window, "visualViewport", oldViewport);
    else Reflect.deleteProperty(window, "visualViewport");
    if (oldHeight) Object.defineProperty(window, "innerHeight", oldHeight);
  }
});

test("queued close event cannot close a freshly reopened conversation", async () => {
  const { view, launcher, fireEvent } = await setup();
  fireEvent.click(launcher);
  fireEvent.click(view.getByRole("button", { name: "Закрыть помощника Вокс" }));
  fireEvent.click(launcher);
  const dialog = view.getByRole("dialog");
  fireEvent(dialog, new dom.window.Event("close"));
  assert.equal(view.getByRole("dialog"), dialog);
  assert.equal(launcher.getAttribute("aria-expanded"), "true");
});
