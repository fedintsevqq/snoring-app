import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { JSDOM } from "jsdom";

function fixture(
  className = "app-shell native-mobile",
  width = 390,
  height = 763,
) {
  const dom = new JSDOM(
    `<main id="home" class="${className}"><input type="text"><input type="range"><div role="dialog" aria-modal="true"><textarea></textarea></div></main>`,
    { pretendToBeVisual: true },
  );
  const view = dom.window;
  const viewport = Object.assign(new view.EventTarget(), {
    width,
    height,
    offsetTop: 0,
    offsetLeft: 0,
    scale: 1,
  });
  Object.defineProperty(view, "visualViewport", { value: viewport });
  const root = view.document.querySelector<HTMLElement>("#home")!;
  const input = root.querySelector<HTMLInputElement>('input[type="text"]')!;
  let safeArea = 0;
  const nativeStyle = view.getComputedStyle.bind(view);
  view.getComputedStyle = (element, pseudo) => {
    if (element === root && pseudo === "::before") {
      const preferred =
        parseFloat(root.style.getPropertyValue("--native-ios-status-height")) ||
        64;
      const limit = parseFloat(
        root.style.getPropertyValue("--native-ios-status-limit"),
      );
      return {
        height: `${Math.min(Math.max(safeArea, preferred), Number.isFinite(limit) ? limit : Infinity)}px`,
      } as CSSStyleDeclaration;
    }
    return nativeStyle(element, pseudo);
  };
  let frameId = 0;
  const frames = new Map<number, FrameRequestCallback>();
  view.requestAnimationFrame = (f) => {
    frames.set(++frameId, f);
    return frameId;
  };
  view.cancelAnimationFrame = (id) => {
    frames.delete(id);
  };
  const flush = () => {
    const pending = [...frames.values()];
    frames.clear();
    pending.forEach((f) => f(0));
  };
  const change = (values: Partial<typeof viewport>) => {
    Object.assign(viewport, values);
    viewport.dispatchEvent(new view.Event("resize"));
    flush();
  };
  const box = (top: number, bottom: number) => ({
    x: 0,
    y: top,
    top,
    bottom,
    left: 0,
    right: width,
    width,
    height: bottom - top,
    toJSON: () => ({}),
  });
  root.getBoundingClientRect = () => box(0, height);
  input.getBoundingClientRect = () =>
    box(340 - root.scrollTop, 384 - root.scrollTop);
  Object.defineProperties(root, {
    clientHeight: { value: height },
    scrollHeight: { value: 1800 },
  });
  return {
    dom,
    view: view as unknown as Window,
    viewport,
    root,
    input,
    frames,
    flush,
    change,
    setSafeArea: (value: number) => {
      safeArea = value;
    },
    paintedHeight: () =>
      parseFloat(view.getComputedStyle(root, "::before").height),
  };
}
const open = (f: ReturnType<typeof fixture>) =>
  f.root.getAttribute("data-native-ios-status-shield") === "true";
const api = () => import("../src/app/native-ios-status-area");
for (const width of [280, 390])
  test(`native iOS ${width}px protects the status area during main-field keyboard pan and restores on close`, async () => {
    const f = fixture(undefined, width);
    const { bindNativeIosStatusArea } = await api();
    const stop = bindNativeIosStatusArea(f.root, f.view);
    try {
      f.root.scrollTop = 245;
      f.input.focus();
      f.flush();
      assert.equal(open(f), false);
      f.change({ height: 460, offsetTop: 84 });
      assert.equal(open(f), true);
      assert.equal(
        f.root.style.getPropertyValue("--native-ios-status-top"),
        "84px",
      );
      assert.equal(
        f.root.style.getPropertyValue("--native-ios-status-height"),
        "64px",
      );
      assert.ok(f.input.getBoundingClientRect().top >= 156);
      assert.equal(f.input.value, "");
      assert.equal(f.root.ownerDocument.activeElement, f.input);
      f.input.blur();
      f.flush();
      assert.equal(
        open(f),
        true,
        "retain shield while dismissal is still panned",
      );
      f.change({ height: 763, offsetTop: 0 });
      assert.equal(open(f), false);
      assert.equal(
        f.root.style.getPropertyValue("--native-ios-status-top"),
        "",
      );
    } finally {
      stop();
      f.dom.window.close();
    }
  });
test("native iOS shields resize-only keyboard even when WKWebView reports zero pan", async () => {
  const f = fixture();
  const { bindNativeIosStatusArea } = await api();
  const stop = bindNativeIosStatusArea(f.root, f.view);
  try {
    f.input.focus();
    f.flush();
    f.change({ height: 460 });
    assert.equal(open(f), true);
    assert.equal(
      f.root.style.getPropertyValue("--native-ios-status-top"),
      "0px",
    );
    f.change({ height: 763 });
    assert.equal(open(f), false);
  } finally {
    stop();
    f.dom.window.close();
  }
});
test("native iOS bare resize, hardware focus, pinch zoom, rotation and modal keyboard do not add a main shield", async () => {
  const f = fixture();
  const { bindNativeIosStatusArea } = await api();
  const stop = bindNativeIosStatusArea(f.root, f.view);
  try {
    f.change({ height: 460 });
    f.input.focus();
    f.flush();
    assert.equal(open(f), false);
    f.input.blur();
    f.flush();
    f.change({ height: 763 });
    f.input.focus();
    f.flush();
    f.change({ scale: 1.3, height: 460, offsetTop: 80 });
    assert.equal(open(f), false);
    f.change({ scale: 1, width: 844, height: 390, offsetTop: 0 });
    assert.equal(open(f), false);
    f.input.blur();
    f.flush();
    f.root.querySelector("textarea")!.focus();
    f.flush();
    f.change({ height: 240, offsetTop: 80 });
    assert.equal(open(f), false);
  } finally {
    stop();
    f.dom.window.close();
  }
});
for (const className of ["app-shell", "app-shell native-mobile native-android"])
  test(`${className} is untouched`, async () => {
    const f = fixture(className);
    const { bindNativeIosStatusArea } = await api();
    const stop = bindNativeIosStatusArea(f.root, f.view);
    try {
      f.input.focus();
      f.flush();
      f.change({ height: 460, offsetTop: 84 });
      assert.equal(open(f), false);
      assert.equal(f.frames.size, 0);
    } finally {
      stop();
      f.dom.window.close();
    }
  });
test("new iOS shield is opaque, fitted to visible viewport top, touch-blocking and scoped; root effect binds it only on native iOS", () => {
  const css = readFileSync(
    new URL("../src/app/sleep-tools.css", import.meta.url),
    "utf8",
  ).replace(/\/\*[\s\S]*?\*\//g, "");
  const rule = css.match(
    /\.native-mobile:not\(\s*\.native-android\s*\)\[data-native-ios-status-shield="true"\]::before\s*\{([^}]+)\}/,
  )?.[1];
  assert.ok(rule);
  assert.match(rule, /position:\s*fixed/);
  assert.match(rule, /top:\s*var\(--native-ios-status-top/);
  assert.match(rule, /height:\s*min\(\s*max\(/);
  assert.match(rule, /var\(--native-ios-status-limit/);
  assert.match(rule, /background:\s*var\(--paper\)/);
  assert.match(rule, /pointer-events:\s*auto/);
  const page = readFileSync(
    new URL("../src/app/page.tsx", import.meta.url),
    "utf8",
  );
  assert.match(
    page,
    /nativeMobile && !nativeAndroid[\s\S]{0,180}bindNativeIosStatusArea/,
  );
});

test("iOS scroll events move the shield; the short viewport exclusion stays bounded and cleanup restores pre-existing styles", async () => {
  const f = fixture(undefined, 844, 390);
  f.root.style.setProperty("--native-ios-status-top", "7px", "important");
  f.root.style.setProperty("--native-ios-status-height", "21px");
  f.root.style.setProperty("--native-ios-status-limit", "11px", "important");
  const { bindNativeIosStatusArea } = await api();
  const stop = bindNativeIosStatusArea(f.root, f.view);
  try {
    f.input.focus();
    f.flush();
    f.change({ height: 180, offsetTop: 20 });
    assert.equal(open(f), true);
    assert.equal(
      f.root.style.getPropertyValue("--native-ios-status-height"),
      "45px",
    );
    f.viewport.offsetTop = 55;
    f.viewport.dispatchEvent(new f.dom.window.Event("scroll"));
    f.flush();
    assert.equal(
      f.root.style.getPropertyValue("--native-ios-status-top"),
      "55px",
    );
    stop();
    assert.equal(open(f), false);
    assert.equal(
      f.root.style.getPropertyValue("--native-ios-status-top"),
      "7px",
    );
    assert.equal(
      f.root.style.getPropertyPriority("--native-ios-status-top"),
      "important",
    );
    assert.equal(
      f.root.style.getPropertyValue("--native-ios-status-height"),
      "21px",
    );
    assert.equal(
      f.root.style.getPropertyValue("--native-ios-status-limit"),
      "11px",
    );
    assert.equal(
      f.root.style.getPropertyPriority("--native-ios-status-limit"),
      "important",
    );
    f.change({ height: 150, offsetTop: 80 });
    assert.equal(open(f), false);
  } finally {
    stop();
    f.dom.window.close();
  }
});

test("deep keyboard pan at zero scroll cannot cover any of the focused field", async () => {
  const f = fixture();
  f.setSafeArea(72);
  const { bindNativeIosStatusArea } = await api();
  const stop = bindNativeIosStatusArea(f.root, f.view);
  try {
    f.input.focus();
    f.flush();
    f.change({ height: 460, offsetTop: 320 });
    assert.equal(f.root.scrollTop, 0);
    assert.equal(f.input.getBoundingClientRect().top, 340);
    assert.ok(
      320 + f.paintedHeight() <= 332,
      "paint must stop before focused field even at upper scroll clamp",
    );
    assert.equal(f.root.ownerDocument.activeElement, f.input);
    f.change({ height: 460, offsetTop: 340 });
    assert.equal(
      f.paintedHeight(),
      0,
      "if there is no safe room, do not paint or hit-test the field",
    );
    f.change({ height: 460, offsetTop: 84 });
    assert.equal(
      f.paintedHeight(),
      72,
      "resolved CSS safe-area max is restored once field is clear",
    );
    f.input.blur();
    f.flush();
    f.change({ height: 763, offsetTop: 0 });
    assert.equal(open(f), false);
    assert.equal(
      f.root.style.getPropertyValue("--native-ios-status-limit"),
      "",
    );
  } finally {
    stop();
    f.dom.window.close();
  }
});

test("actual CSS safe-area height and remeasurement drive scroll; explicit user scroll is not fought", async () => {
  const f = fixture();
  f.setSafeArea(72);
  const { bindNativeIosStatusArea } = await api();
  const stop = bindNativeIosStatusArea(f.root, f.view);
  try {
    f.root.scrollTop = 245;
    f.input.focus();
    f.flush();
    f.change({ height: 460, offsetTop: 84 });
    assert.equal(f.paintedHeight(), 72);
    assert.ok(f.input.getBoundingClientRect().top >= 164);
    f.root.scrollTop = 245;
    f.root.dispatchEvent(new f.dom.window.Event("scroll"));
    f.flush();
    assert.equal(
      f.root.scrollTop,
      245,
      "respect intentional scroll instead of fighting it",
    );
    assert.ok(
      84 + f.paintedHeight() <= f.input.getBoundingClientRect().top - 8,
    );
    f.root.scrollTop = 150;
    f.root.dispatchEvent(new f.dom.window.Event("scroll"));
    f.flush();
    assert.equal(
      f.paintedHeight(),
      72,
      "restore full band when field clears it",
    );
  } finally {
    stop();
    f.dom.window.close();
  }
});

test("rotation while a focused iOS keyboard remains panned preserves only current bounded safe-area geometry", async () => {
  const f = fixture();
  const { bindNativeIosStatusArea } = await api();
  const stop = bindNativeIosStatusArea(f.root, f.view);
  try {
    f.input.focus();
    f.flush();
    f.change({ height: 460, offsetTop: 84 });
    assert.equal(open(f), true);
    // WKWebView can scroll while changing geometry; this isn't an intentional
    // page scroll. The keyboard geometry correction must take priority.
    f.root.scrollTop = 200;
    f.root.dispatchEvent(new f.dom.window.Event("scroll"));
    f.change({ width: 844, height: 180, offsetTop: 320 });
    assert.equal(
      open(f),
      true,
      "persistent pan after orientation is still a keyboard signal",
    );
    assert.equal(
      f.root.style.getPropertyValue("--native-ios-status-height"),
      "45px",
    );
    assert.equal(
      f.root.scrollTop,
      0,
      "correct browser auto-scroll during rotation where possible",
    );
    assert.ok(320 + f.paintedHeight() <= f.input.getBoundingClientRect().top);
    f.change({ width: 844, height: 390, offsetTop: 0 });
    assert.equal(open(f), false);
    assert.equal(
      f.root.style.getPropertyValue("--native-ios-status-limit"),
      "",
    );
  } finally {
    stop();
    f.dom.window.close();
  }
});

test("iOS keyboard shield covers physical origin as well as a panned layout viewport, without covering an editable field", async () => {
  const css = readFileSync(
    new URL("../src/app/sleep-tools.css", import.meta.url),
    "utf8",
  );
  const rule = css.match(
    /\.native-mobile:not\(\s*\.native-android\s*\)\[data-native-ios-status-shield="true"\]::after\s*\{([^}]+)\}/,
  )?.[1];
  assert.ok(
    rule,
    "a separate origin-anchored band must protect the physical screen when fixed painting follows the visual viewport",
  );
  assert.match(rule, /position:\s*fixed/);
  assert.match(rule, /top:\s*0(?:px)?\s*;/);
  assert.match(rule, /var\(--native-ios-status-origin-limit/);
  assert.match(rule, /pointer-events:\s*auto/);
  const f = fixture();
  const { bindNativeIosStatusArea } = await api();
  const stop = bindNativeIosStatusArea(f.root, f.view);
  try {
    f.setSafeArea(72);
    f.input.focus();
    f.flush();
    f.change({ height: 460, offsetTop: 47 });
    assert.equal(open(f), true);
    assert.equal(
      f.root.style.getPropertyValue("--native-ios-status-origin-limit"),
      "332px",
    );
    f.root.scrollTop = 315;
    f.root.dispatchEvent(new f.dom.window.Event("scroll"));
    f.flush();
    assert.equal(f.root.scrollTop, 315, "do not fight intentional scroll");
    assert.equal(
      f.root.style.getPropertyValue("--native-ios-status-origin-limit"),
      "17px",
      "origin exclusion cannot cover the focused field",
    );
    f.input.blur();
    f.flush();
    f.change({ height: 763, offsetTop: 0 });
    assert.equal(open(f), false);
    assert.equal(
      f.root.style.getPropertyValue("--native-ios-status-origin-limit"),
      "",
    );
  } finally {
    stop();
    f.dom.window.close();
  }
});
