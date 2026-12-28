import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { test } from "node:test";
import { applyDocumentTextStress } from "./text-stress.mjs";
const { JSDOM } = createRequire(import.meta.url)("jsdom");

test("font stress is exactly once even when a stressed subtree is replaced", async () => {
  const dom = new JSDOM(
    '<!doctype html><style>#text {font-size:16px} button{font-size:12px}</style><section id="fixture"><span id="text" style="color:red">Label</span><button>Button</button></section>',
  );
  const prev = {
    document: globalThis.document,
    HTMLElement: globalThis.HTMLElement,
    getComputedStyle: globalThis.getComputedStyle,
    requestAnimationFrame: globalThis.requestAnimationFrame,
    cancelAnimationFrame: globalThis.cancelAnimationFrame,
  };
  Object.assign(globalThis, {
    document: dom.window.document,
    HTMLElement: dom.window.HTMLElement,
    requestAnimationFrame: (callback) =>
      setTimeout(() => callback(performance.now()), 2),
    cancelAnimationFrame: clearTimeout,
    getComputedStyle: dom.window.getComputedStyle,
  });
  const font = () =>
    parseFloat(getComputedStyle(document.querySelector("#text")).fontSize);
  try {
    assert.equal(font(), 16);
    for (let i = 0; i < 4; i++) {
      const result = await applyDocumentTextStress(2);
      assert.equal(result.oversized, 0);
      assert.equal(result.undersized, 0);
      assert.equal(result.matched, result.total);
      assert.equal(font(), 32);
      assert.equal(document.querySelector("#text").style.fontSize, "");
      assert.equal(document.querySelector("#text").style.color, "red");
      if (i === 1) {
        const fixture = document.querySelector("#fixture");
        fixture.replaceWith(fixture.cloneNode(true));
      }
    }
    assert.equal(document.querySelectorAll("#xrapa-qa-font-stress").length, 1);
    await applyDocumentTextStress(1.5);
    assert.equal(font(), 24);
  } finally {
    Object.assign(globalThis, prev);
    dom.window.close();
  }
});
test("stale previous font measurements require distinct reset and apply frame phases", async () => {
  const dom = new JSDOM(
    '<!doctype html><style>#text {font-size:16px}</style><span id="text">Label</span>',
  );
  const prev = Object.fromEntries(
    [
      "document",
      "HTMLElement",
      "getComputedStyle",
      "requestAnimationFrame",
      "cancelAnimationFrame",
    ].map((key) => [key, globalThis[key]]),
  );
  let resetFrames = 0,
    applyFrames = 0,
    stale = false;
  const hasStress = () =>
    !!dom.window.document.getElementById("xrapa-qa-font-stress");
  Object.assign(globalThis, {
    document: dom.window.document,
    HTMLElement: dom.window.HTMLElement,
    requestAnimationFrame: (callback) =>
      setTimeout(() => {
        if (hasStress()) applyFrames++;
        else resetFrames++;
        callback(performance.now());
      }, 2),
    cancelAnimationFrame: clearTimeout,
    getComputedStyle: (element) => {
      if (
        stale &&
        element.id === "text" &&
        (!hasStress() ? resetFrames < 2 : applyFrames < 2)
      )
        return { fontSize: "32px" };
      return dom.window.getComputedStyle(element);
    },
  });
  try {
    assert.equal((await applyDocumentTextStress(2)).matched, 1);
    stale = true;
    resetFrames = 0;
    applyFrames = 0;
    const result = await applyDocumentTextStress(1.5);
    assert.equal(
      result.matched,
      result.total,
      "independent reset and apply render phases required",
    );
    assert.equal(
      parseFloat(getComputedStyle(document.getElementById("text")).fontSize),
      24,
    );
    assert.ok(resetFrames >= 2 && applyFrames >= 2);
  } finally {
    Object.assign(globalThis, prev);
    dom.window.close();
  }
});

test("a stale unscaled sentinel aborts before any new measurement", async () => {
  const dom = new JSDOM(
    '<!doctype html><style>#text {font-size:16px}</style><span id="text">Label</span>',
  );
  const prev = Object.fromEntries(
    [
      "document",
      "HTMLElement",
      "getComputedStyle",
      "requestAnimationFrame",
      "cancelAnimationFrame",
    ].map((key) => [key, globalThis[key]]),
  );
  Object.assign(globalThis, {
    document: dom.window.document,
    HTMLElement: dom.window.HTMLElement,
    requestAnimationFrame: (callback) =>
      setTimeout(() => callback(performance.now()), 2),
    cancelAnimationFrame: clearTimeout,
    getComputedStyle: (element) =>
      element.id === "xrapa-qa-font-baseline-sentinel"
        ? { fontSize: "26px" }
        : dom.window.getComputedStyle(element),
  });
  try {
    await assert.rejects(
      () => applyDocumentTextStress(2),
      /reset sentinel: expected 13px, got 26px/,
    );
    assert.equal(document.getElementById("xrapa-qa-font-stress"), null);
  } finally {
    Object.assign(globalThis, prev);
    dom.window.close();
  }
});
async function withDynamicText(mutate, check) {
  const dom = new JSDOM(
    '<!doctype html><style>span {font-size:16px}</style><span id="text">Label</span>',
  );
  const prev = Object.fromEntries(
    [
      "document",
      "HTMLElement",
      "getComputedStyle",
      "requestAnimationFrame",
      "cancelAnimationFrame",
    ].map((key) => [key, globalThis[key]]),
  );
  Object.assign(globalThis, {
    document: dom.window.document,
    HTMLElement: dom.window.HTMLElement,
    getComputedStyle: dom.window.getComputedStyle,
    requestAnimationFrame: (callback) =>
      setTimeout(() => {
        const style = document.getElementById("xrapa-qa-font-stress");
        if (style) mutate(style);
        callback(performance.now());
      }, 2),
    cancelAnimationFrame: clearTimeout,
  });
  try {
    await check();
  } finally {
    Object.assign(globalThis, prev);
    dom.window.close();
  }
}
test("a new eligible node during apply is included in a fresh measured generation", async () => {
  let inserted = false;
  await withDynamicText(
    () => {
      if (inserted) return;
      inserted = true;
      const node = document.createElement("span");
      node.id = "new";
      node.textContent = "Synthetic new node";
      document.body.append(node);
    },
    async () => {
      const result = await applyDocumentTextStress(2);
      assert.equal(result.total, 2);
      assert.equal(result.matched, 2);
      assert.equal(
        parseFloat(getComputedStyle(document.getElementById("new")).fontSize),
        32,
      );
    },
  );
});
test("continuous eligible replacements during apply fail after a bounded reapply", async () => {
  await withDynamicText(
    () => {
      const old = document.getElementById("text");
      const replacement = old.cloneNode(true);
      old.replaceWith(replacement);
    },
    async () => {
      await assert.rejects(
        () => applyDocumentTextStress(2),
        /eligible membership changed/,
      );
    },
  );
});

test("invalid scale fails instead of falsely passing accessibility coverage", async () => {
  for (const scale of [NaN, Infinity, 0, 4])
    await assert.rejects(
      () => applyDocumentTextStress(scale),
      /Invalid text stress scale/,
    );
});

test("undersized font remains a failure and diagnostics omit text content", async () => {
  const dom = new JSDOM(
    '<!doctype html><body><span class="fixture">PRIVATE-SYNTHETIC-TEXT</span></body>',
  );
  const prev = {
    document: globalThis.document,
    HTMLElement: globalThis.HTMLElement,
    getComputedStyle: globalThis.getComputedStyle,
    requestAnimationFrame: globalThis.requestAnimationFrame,
    cancelAnimationFrame: globalThis.cancelAnimationFrame,
  };
  Object.assign(globalThis, {
    document: dom.window.document,
    HTMLElement: dom.window.HTMLElement,
    requestAnimationFrame: (callback) =>
      setTimeout(() => callback(performance.now()), 2),
    cancelAnimationFrame: clearTimeout,
    getComputedStyle: (el) =>
      el.className === "fixture"
        ? { fontSize: "16px" }
        : dom.window.getComputedStyle(el),
  });
  try {
    const result = await applyDocumentTextStress(2);
    assert.equal(result.undersized, 1);
    assert.equal(result.matched, 0);
    assert.equal(result.oversized, 0);
    const example = result.diagnostics.examples[0];
    assert.equal(example.baseline, 16);
    assert.equal(example.target, 32);
    assert.equal(example.actual, 16);
    assert.equal(example.qaSelectorMatches, true);
    assert.equal(example.marker, "0");
    assert.equal(result.diagnostics.sheetRules, 2);
    assert.ok(!JSON.stringify(result).includes("PRIVATE-SYNTHETIC-TEXT"));
  } finally {
    Object.assign(globalThis, prev);
    dom.window.close();
  }
});
