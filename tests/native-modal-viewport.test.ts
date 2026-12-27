import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync } from "node:fs";
import { JSDOM } from "jsdom";

function fixture({
  native = true,
  userAgent = "Mozilla/5.0 (iPhone; CPU iPhone OS 26_0 like Mac OS X) AppleWebKit/605.1.15",
  viewport = true,
}: { native?: boolean; userAgent?: string; viewport?: boolean } = {}) {
  const dom = new JSDOM(
    `<main class="${native ? "native-mobile" : ""}"><div class="modal-backdrop"><section class="journal-modal" role="dialog" aria-modal="true"><input type="text" /></section></div></main>`,
    { pretendToBeVisual: true },
  );
  const view = dom.window;
  Object.defineProperty(view.navigator, "userAgent", {
    value: userAgent,
    configurable: true,
  });
  Object.defineProperty(view, "innerHeight", {
    value: 844,
    configurable: true,
    writable: true,
  });
  const metrics = Object.assign(new view.EventTarget(), {
    width: 390,
    height: 844,
    offsetTop: 0,
    offsetLeft: 0,
    scale: 1,
  });
  if (viewport)
    Object.defineProperty(view, "visualViewport", {
      value: metrics,
      configurable: true,
    });
  let seq = 0;
  const frames = new Map<number, FrameRequestCallback>();
  view.requestAnimationFrame = (callback) => {
    const id = ++seq;
    frames.set(id, callback);
    return id;
  };
  view.cancelAnimationFrame = (id) => {
    frames.delete(id);
  };
  const flush = () => {
    const callbacks = [...frames.values()];
    frames.clear();
    callbacks.forEach((callback) => callback(0));
  };
  const dialog = view.document.querySelector<HTMLElement>(".journal-modal")!;
  const backdrop = dialog.parentElement!;
  const input = dialog.querySelector("input")!;
  const event = (name: string) => metrics.dispatchEvent(new view.Event(name));
  return {
    dom,
    view: view as unknown as Window,
    metrics,
    frames,
    flush,
    dialog,
    backdrop,
    input,
    event,
  };
}
const api = () => import("../src/app/native-modal-viewport");

test("iOS modal follows visual viewport offset/height when keyboard pans and shrinks", async () => {
  const f = fixture();
  const { bindNativeModalViewport } = await api();
  const unbind = bindNativeModalViewport(f.dialog, f.view);
  try {
    assert.equal(f.backdrop.getAttribute("data-native-viewport"), "true");
    assert.equal(
      f.backdrop.style.getPropertyValue("--native-modal-height"),
      "844px",
    );
    assert.equal(f.backdrop.getAttribute("data-native-keyboard"), null);
    f.input.focus();
    Object.assign(f.metrics, { height: 514, offsetTop: 185, offsetLeft: 0 });
    f.event("resize");
    f.event("scroll");
    assert.equal(f.frames.size, 1);
    f.flush();
    assert.equal(
      f.backdrop.style.getPropertyValue("--native-modal-top"),
      "185px",
    );
    assert.equal(
      f.backdrop.style.getPropertyValue("--native-modal-height"),
      "514px",
    );
    assert.equal(f.backdrop.getAttribute("data-native-keyboard"), "true");
    f.input.blur();
    Object.assign(f.metrics, { height: 844, offsetTop: 0 });
    f.event("resize");
    f.flush();
    assert.equal(
      f.backdrop.style.getPropertyValue("--native-modal-top"),
      "0px",
    );
    assert.equal(f.backdrop.getAttribute("data-native-keyboard"), null);
  } finally {
    unbind();
    f.dom.window.close();
  }
});
test("iOS modal adjusts only its own scroll container when focused field falls beneath keyboard", async () => {
  const f = fixture();
  const { bindNativeModalViewport } = await api();
  const unbind = bindNativeModalViewport(f.dialog, f.view);
  try {
    Object.defineProperties(f.dialog, {
      scrollHeight: { value: 1200 },
      clientHeight: { value: 400 },
      clientTop: { value: 0 },
    });
    f.dialog.getBoundingClientRect = () => ({
      top: 70,
      bottom: 470,
      height: 400,
      width: 360,
      left: 15,
      right: 375,
      x: 15,
      y: 70,
      toJSON: () => ({}),
    });
    f.input.getBoundingClientRect = () => ({
      top: 480,
      bottom: 520,
      height: 40,
      width: 100,
      left: 15,
      right: 115,
      x: 15,
      y: 480,
      toJSON: () => ({}),
    });
    f.dialog.scrollTop = 100;
    f.input.focus();
    Object.assign(f.metrics, { height: 490, offsetTop: 120 });
    f.event("resize");
    f.flush();
    assert.ok(
      f.dialog.scrollTop > 140,
      "focused field must be shifted into internal scroll viewport",
    );
    assert.equal(f.dom.window.document.documentElement.scrollTop, 0);
  } finally {
    unbind();
    f.dom.window.close();
  }
});
for (const [name, options] of [
  ["desktop", { native: false }],
  ["Android", { userAgent: "Mozilla/5.0 (Linux; Android 15)" }],
  ["no VisualViewport", { viewport: false }],
] as const) {
  test(`viewport workaround leaves ${name} unchanged`, async () => {
    const f = fixture(options);
    const { bindNativeModalViewport } = await api();
    const unbind = bindNativeModalViewport(f.dialog, f.view);
    try {
      Object.assign(f.metrics, { height: 490, offsetTop: 120 });
      f.event("resize");
      f.flush();
      assert.equal(f.backdrop.getAttribute("data-native-viewport"), null);
      assert.equal(
        f.dialog.closest("main")?.getAttribute("data-native-keyboard-shield"),
        null,
      );
      assert.equal(f.backdrop.style.getPropertyValue("--native-modal-top"), "");
    } finally {
      unbind();
      f.dom.window.close();
    }
  });
}
test("iOS modal does not override intentional pinch zoom and resumes unit-scale geometry", async () => {
  const f = fixture();
  const { bindNativeModalViewport } = await api();
  const unbind = bindNativeModalViewport(f.dialog, f.view);
  try {
    Object.assign(f.metrics, {
      scale: 1.5,
      width: 260,
      height: 560,
      offsetTop: 40,
    });
    f.event("resize");
    f.flush();
    assert.equal(f.backdrop.getAttribute("data-native-viewport"), null);
    Object.assign(f.metrics, {
      scale: 1,
      width: 390,
      height: 840,
      offsetTop: 0,
    });
    f.event("resize");
    f.flush();
    assert.equal(f.backdrop.getAttribute("data-native-viewport"), "true");
    assert.equal(f.backdrop.getAttribute("data-native-keyboard"), null);
  } finally {
    unbind();
    f.dom.window.close();
  }
});
test("iOS rotation resets keyboard-height baseline and clamps negative rubber-band offsets", async () => {
  const f = fixture();
  const { bindNativeModalViewport } = await api();
  const unbind = bindNativeModalViewport(f.dialog, f.view);
  try {
    Object.assign(f.metrics, {
      width: 844,
      height: 390,
      offsetTop: -4,
      offsetLeft: -2,
    });
    Object.defineProperty(f.view, "innerHeight", {
      value: 390,
      configurable: true,
    });
    f.event("resize");
    f.flush();
    assert.equal(f.backdrop.getAttribute("data-native-keyboard"), null);
    assert.equal(
      f.backdrop.style.getPropertyValue("--native-modal-top"),
      "0px",
    );
    assert.equal(
      f.backdrop.style.getPropertyValue("--native-modal-left"),
      "0px",
    );
  } finally {
    unbind();
    f.dom.window.close();
  }
});
test("iOS modal unbind cancels queued frame and restores styles without leaking listeners", async () => {
  const f = fixture();
  const { bindNativeModalViewport } = await api();
  f.backdrop.style.setProperty("--native-modal-height", "12px");
  const unbind = bindNativeModalViewport(f.dialog, f.view);
  f.event("resize");
  assert.equal(f.frames.size, 1);
  unbind();
  assert.equal(f.frames.size, 0);
  assert.equal(
    f.backdrop.style.getPropertyValue("--native-modal-height"),
    "12px",
  );
  assert.equal(f.backdrop.getAttribute("data-native-viewport"), null);
  f.event("resize");
  f.event("scroll");
  f.input.focus();
  assert.equal(f.frames.size, 0);
  f.dom.window.close();
});
test("native modal stylesheet constrains only opt-in visual viewport geometry and safe areas", () => {
  const css = readFileSync("src/app/sleep-tools.css", "utf8");
  assert.match(
    css,
    /\.native-mobile \.modal-backdrop\[data-native-viewport="true"\][\s\S]*?height: var\(--native-modal-height/,
  );
  assert.match(css, /data-native-keyboard="true"[\s\S]*?safe-area-inset-top/);
  assert.match(
    css,
    /data-native-viewport="true"\][\s\S]*?\.journal-modal[\s\S]*?max-height: 100%/,
  );
});

test("keyboard shield covers native app background outside panned rectangle and restores after dismiss", async () => {
  const f = fixture();
  const { bindNativeModalViewport } = await api();
  const root = f.dialog.closest<HTMLElement>(".native-mobile")!;
  const body = f.dom.window.document.body;
  const before = body.getAttribute("style");
  const unbind = bindNativeModalViewport(f.dialog, f.view);
  try {
    assert.equal(root.getAttribute("data-native-keyboard-shield"), null);
    f.input.focus();
    Object.assign(f.metrics, { height: 514, offsetTop: 185 });
    f.event("resize");
    f.flush();
    assert.equal(root.getAttribute("data-native-keyboard-shield"), "true");
    assert.equal(
      f.backdrop.style.getPropertyValue("--native-modal-top"),
      "185px",
    );
    assert.equal(body.getAttribute("style"), before);
    f.input.blur();
    Object.assign(f.metrics, { height: 844, offsetTop: 0 });
    f.event("resize");
    f.flush();
    assert.equal(root.getAttribute("data-native-keyboard-shield"), null);
    assert.equal(body.getAttribute("style"), before);
  } finally {
    unbind();
    f.dom.window.close();
  }
});

test("stacked native modal keyboard shields restore prior root state only after final owner releases", async () => {
  const f = fixture();
  const { bindNativeModalViewport } = await api();
  const root = f.dialog.closest<HTMLElement>(".native-mobile")!;
  root.setAttribute("data-native-keyboard-shield", "previous");
  const sibling = f.backdrop.cloneNode(true) as HTMLElement;
  root.appendChild(sibling);
  const dialog = sibling.querySelector<HTMLElement>(".journal-modal")!;
  const a = bindNativeModalViewport(f.dialog, f.view);
  const b = bindNativeModalViewport(dialog, f.view);
  try {
    Object.assign(f.metrics, { height: 500, offsetTop: 130 });
    f.event("resize");
    f.flush();
    assert.equal(root.getAttribute("data-native-keyboard-shield"), "true");
    a();
    assert.equal(root.getAttribute("data-native-keyboard-shield"), "true");
    Object.assign(f.metrics, { scale: 1.5 });
    f.event("resize");
    f.flush();
    assert.equal(root.getAttribute("data-native-keyboard-shield"), "previous");
    Object.assign(f.metrics, { scale: 1 });
    f.event("resize");
    f.flush();
    assert.equal(root.getAttribute("data-native-keyboard-shield"), "true");
    b();
    assert.equal(root.getAttribute("data-native-keyboard-shield"), "previous");
  } finally {
    a();
    b();
    f.dom.window.close();
  }
});

test("keyboard shield stylesheet hides only marked background branches without collapsing layout", () => {
  const css = readFileSync("src/app/sleep-tools.css", "utf8");
  const shield = css.match(
    /\.native-mobile\[data-native-keyboard-shield="true"\]\s+\[data-native-modal-background="true"\]\s*\{([^}]+)\}/,
  );
  assert.ok(shield);
  assert.match(shield[1], /opacity:\s*0\s*!important/);
  assert.match(shield[1], /transition:\s*none/);
  assert.doesNotMatch(shield[1], /display:\s*none/);
});

test("actual scoped CSS hides marked branches without touching the active dialog or unrelated roots", () => {
  const css = readFileSync("src/app/sleep-tools.css", "utf8");
  const shield = css.match(
    /\.native-mobile\[data-native-keyboard-shield="true"\]\s+\[data-native-modal-background="true"\]\s*\{([^}]+)\}/,
  );
  assert.ok(shield);
  const dom = new JSDOM(
    `<style>${shield[0]}</style><main class="native-mobile" data-native-keyboard-shield="true"><aside id="background" data-native-modal-background="true" style="display:block">Background</aside><section id="dialog">Dialog</section></main><main id="other" data-native-modal-background="true">Unrelated</main>`,
  );
  try {
    const doc = dom.window.document;
    const background = doc.getElementById("background")!;
    const dialog = doc.getElementById("dialog")!;
    const other = doc.getElementById("other")!;
    assert.equal(dom.window.getComputedStyle(background).opacity, "0");
    assert.equal(dom.window.getComputedStyle(background).display, "block");
    assert.notEqual(dom.window.getComputedStyle(dialog).opacity, "0");
    assert.notEqual(dom.window.getComputedStyle(other).opacity, "0");
    doc
      .querySelector(".native-mobile")!
      .removeAttribute("data-native-keyboard-shield");
    assert.notEqual(dom.window.getComputedStyle(background).opacity, "0");
  } finally {
    dom.window.close();
  }
});

test("iOS sleep planner uses the same visual viewport containment when keyboard appears", async () => {
  const f = fixture();
  f.dialog.className = "alarm-modal-card";
  f.backdrop.className = "alarm-modal-backdrop";
  const { bindNativeModalViewport } = await api();
  const unbind = bindNativeModalViewport(f.dialog, f.view);
  try {
    assert.equal(f.backdrop.getAttribute("data-native-viewport"), "true");
    f.input.focus();
    Object.assign(f.metrics, { height: 514, offsetTop: 140 });
    f.event("resize");
    f.flush();
    assert.equal(f.backdrop.getAttribute("data-native-keyboard"), "true");
    assert.equal(
      f.backdrop.style.getPropertyValue("--native-modal-height"),
      "514px",
    );
  } finally {
    unbind();
    f.dom.window.close();
  }
});
