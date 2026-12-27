import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync } from "node:fs";
import { JSDOM } from "jsdom";

function fixture(width = 360, height = 800, native = true) {
  const dom = new JSDOM(
    `<main class="${native ? "native-mobile native-android" : "app-shell"}" id="home"><header class="topbar"></header><section><input type="text"><input type="range"><div role="dialog" aria-modal="true"><textarea></textarea></div></section><nav class="mobile-glass-tabs"></nav></main>`,
    { pretendToBeVisual: true },
  );
  const view = dom.window;
  const v = Object.assign(new view.EventTarget(), {
    width,
    height,
    offsetTop: 0,
    offsetLeft: 0,
    scale: 1,
  });
  Object.defineProperty(view, "visualViewport", { value: v });
  const root = view.document.querySelector<HTMLElement>("#home")!;
  const field = root.querySelector<HTMLInputElement>("input[type=text]")!;
  let id = 0;
  const frames = new Map<number, FrameRequestCallback>();
  view.requestAnimationFrame = (f) => {
    frames.set(++id, f);
    return id;
  };
  view.cancelAnimationFrame = (id) => {
    frames.delete(id);
  };
  const flush = () => {
    const pending = [...frames.values()];
    frames.clear();
    pending.forEach((f) => f(0));
  };
  const resize = (h: number, w = width) => {
    v.height = h;
    v.width = w;
    v.dispatchEvent(new view.Event("resize"));
    flush();
  };
  const box = (top: number, bottom: number) => ({
    top,
    bottom,
    left: 0,
    right: width,
    width,
    height: bottom - top,
    x: 0,
    y: top,
    toJSON: () => ({}),
  });
  root.getBoundingClientRect = () => box(0, v.height);
  root.querySelector<HTMLElement>(".topbar")!.getBoundingClientRect = () =>
    box(0, 60);
  root.querySelector<HTMLElement>("nav")!.getBoundingClientRect = () =>
    box(v.height - 77, v.height - 8);
  field.getBoundingClientRect = () =>
    box(485 - root.scrollTop, 529 - root.scrollTop);
  Object.defineProperties(root, {
    clientHeight: { get: () => v.height },
    scrollHeight: { value: 1400 },
  });
  return {
    dom,
    view: view as unknown as Window,
    v,
    root,
    field,
    frames,
    flush,
    resize,
  };
}
const api = () => import("../src/app/native-android-ime");
const open = (f: ReturnType<typeof fixture>) =>
  f.root.getAttribute("data-native-android-ime") === "true";
for (const width of [280, 360, 915])
  test(`Android ${width}px focus and IME shrink hides floating tabs and exposes untouched field`, async () => {
    const f = fixture(width, width === 915 ? 412 : 800);
    const { bindNativeAndroidIme } = await api();
    const stop = bindNativeAndroidIme(f.root, f.view);
    try {
      f.field.focus();
      f.flush();
      assert.equal(open(f), false);
      f.resize(width === 915 ? 235 : 420);
      assert.equal(open(f), true);
      assert.ok(f.field.getBoundingClientRect().bottom <= f.v.height - 8);
      assert.ok(f.field.getBoundingClientRect().top >= 68);
      assert.equal(f.field.value, "");
      assert.equal(f.dom.window.document.activeElement, f.field);
      f.resize(width === 915 ? 412 : 800);
      assert.equal(open(f), false);
    } finally {
      stop();
      f.dom.window.close();
    }
  });
test("Android bare resize, range input, and modal field never hide floating tabs", async () => {
  const f = fixture();
  const { bindNativeAndroidIme } = await api();
  const stop = bindNativeAndroidIme(f.root, f.view);
  try {
    f.resize(440);
    assert.equal(open(f), false);
    f.field.focus();
    f.flush();
    assert.equal(open(f), false, "focus after bare resize is not a keyboard");
    f.field.blur();
    f.flush();
    f.resize(800);
    f.root.querySelector<HTMLInputElement>("input[type=range]")!.focus();
    f.flush();
    f.resize(440);
    assert.equal(open(f), false);
    f.resize(800);
    f.root.querySelector("textarea")!.focus();
    f.flush();
    f.resize(440);
    assert.equal(open(f), false);
  } finally {
    stop();
    f.dom.window.close();
  }
});
test("Android Escape, blur and clean-up restore navigation while viewport is still short", async () => {
  const f = fixture();
  const { bindNativeAndroidIme } = await api();
  const stop = bindNativeAndroidIme(f.root, f.view);
  try {
    f.field.focus();
    f.flush();
    f.resize(440);
    assert.equal(open(f), true);
    f.field.dispatchEvent(
      new f.dom.window.KeyboardEvent("keydown", {
        key: "Escape",
        bubbles: true,
      }),
    );
    f.flush();
    assert.equal(open(f), false);
    assert.notEqual(f.dom.window.document.activeElement, f.field);
    f.resize(800);
    f.field.focus();
    f.flush();
    f.resize(440);
    assert.equal(open(f), true);
    f.field.blur();
    f.flush();
    assert.equal(open(f), false);
    f.resize(800);
    f.field.focus();
    f.flush();
    f.resize(440);
    assert.equal(open(f), true);
    stop();
    assert.equal(open(f), false);
    f.v.dispatchEvent(new f.dom.window.Event("resize"));
    assert.equal(f.frames.size, 0);
  } finally {
    stop();
    f.dom.window.close();
  }
});
test("rotation and pinch zoom are not keyboard evidence; nonnative root untouched", async () => {
  const f = fixture();
  const { bindNativeAndroidIme } = await api();
  const stop = bindNativeAndroidIme(f.root, f.view);
  try {
    f.field.focus();
    f.flush();
    f.resize(360, 800);
    assert.equal(open(f), false);
    f.v.scale = 1.5;
    f.resize(200, 800);
    assert.equal(open(f), false);
  } finally {
    stop();
    f.dom.window.close();
  }
  const desktop = fixture(360, 800, false);
  const off = bindNativeAndroidIme(desktop.root, desktop.view);
  desktop.field.focus();
  desktop.resize(420);
  assert.equal(open(desktop), false);
  off();
  desktop.dom.window.close();
});
test("Android-only CSS removes navigation from both layout and accessibility while IME visible", () => {
  const css = readFileSync("src/app/sleep-tools.css", "utf8");
  assert.match(
    css,
    /\.native-android\[data-native-android-ime="true"\] \.mobile-glass-tabs\s*\{\s*display: none;/,
  );
});
