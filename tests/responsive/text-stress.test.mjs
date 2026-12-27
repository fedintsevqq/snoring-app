import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { test } from "node:test";
import { applyDocumentTextStress } from "./text-stress.mjs";
const { JSDOM } = createRequire(import.meta.url)("jsdom");

test("font stress is exactly once even when a stressed subtree is replaced", () => {
  const dom = new JSDOM(
    '<!doctype html><style>#text {font-size:16px} button{font-size:12px}</style><section id="fixture"><span id="text" style="color:red">Label</span><button>Button</button></section>',
  );
  const prev = {
    document: globalThis.document,
    HTMLElement: globalThis.HTMLElement,
    getComputedStyle: globalThis.getComputedStyle,
  };
  Object.assign(globalThis, {
    document: dom.window.document,
    HTMLElement: dom.window.HTMLElement,
    getComputedStyle: dom.window.getComputedStyle,
  });
  const font = () =>
    parseFloat(getComputedStyle(document.querySelector("#text")).fontSize);
  try {
    assert.equal(font(), 16);
    for (let i = 0; i < 4; i++) {
      const result = applyDocumentTextStress(2);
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
    applyDocumentTextStress(1.5);
    assert.equal(font(), 24);
  } finally {
    Object.assign(globalThis, prev);
    dom.window.close();
  }
});
test("invalid scale fails instead of falsely passing accessibility coverage", () => {
  for (const scale of [NaN, Infinity, 0, 4])
    assert.throws(
      () => applyDocumentTextStress(scale),
      /Invalid text stress scale/,
    );
});

test("undersized font remains a failure and diagnostics omit text content", () => {
  const dom = new JSDOM(
    '<!doctype html><body><span class="fixture">PRIVATE-SYNTHETIC-TEXT</span></body>',
  );
  const prev = {
    document: globalThis.document,
    HTMLElement: globalThis.HTMLElement,
    getComputedStyle: globalThis.getComputedStyle,
  };
  Object.assign(globalThis, {
    document: dom.window.document,
    HTMLElement: dom.window.HTMLElement,
    getComputedStyle: (el) =>
      el.className === "fixture"
        ? { fontSize: "16px" }
        : dom.window.getComputedStyle(el),
  });
  try {
    const result = applyDocumentTextStress(2);
    assert.equal(result.undersized, 1);
    assert.equal(result.matched, 0);
    assert.equal(result.oversized, 0);
    const example = result.diagnostics.examples[0];
    assert.equal(example.baseline, 16);
    assert.equal(example.target, 32);
    assert.equal(example.actual, 16);
    assert.equal(example.qaSelectorMatches, true);
    assert.equal(example.marker, "0");
    assert.equal(result.diagnostics.sheetRules, 1);
    assert.ok(!JSON.stringify(result).includes("PRIVATE-SYNTHETIC-TEXT"));
  } finally {
    Object.assign(globalThis, prev);
    dom.window.close();
  }
});
