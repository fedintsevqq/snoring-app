import { test, after } from "node:test";
import assert from "node:assert/strict";
import React from "react";
import { JSDOM } from "jsdom";
import { VOX_SAFETY_FALLBACK } from "../src/lib/vox-safety";

const dom = new JSDOM("<!doctype html><html lang='ru'><body></body></html>", {
  url: "https://qa-vox.fixture",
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
after(() => dom.window.close());
const ui = Promise.all([
  import("@testing-library/react"),
  import("../src/components/VoxAssistantPanel"),
]);

test("actual QA surface is opt-in, unconditional fallback before controls, untrusted DOM events cannot confirm", async () => {
  const [{ render, fireEvent, cleanup }, { VoxAssistantPanel }] = await ui;
  const previous = process.env.NEXT_PUBLIC_VOX_EXPLICIT_SAFETY_QA;
  const props = {
    recordings: [],
    journals: {},
    onOpenNight: () => assert.fail("Night opened"),
    onAction: () => assert.fail("Unexpected navigation"),
  };
  try {
    delete process.env.NEXT_PUBLIC_VOX_EXPLICIT_SAFETY_QA;
    let view = render(<VoxAssistantPanel {...props} />);
    assert.equal(view.container.querySelector("[data-vox-qa]"), null);
    cleanup();
    process.env.NEXT_PUBLIC_VOX_EXPLICIT_SAFETY_QA = "1";
    view = render(<VoxAssistantPanel {...props} />);
    const card = view.container.querySelector(
      "[data-vox-qa='explicit-safety']",
    )!;
    assert.ok(card);
    const fallback = card.querySelector("[data-qa-conditional-fallback]")!;
    assert.equal(fallback.textContent, VOX_SAFETY_FALLBACK);
    assert.ok(!fallback.closest("details"));
    const signs = card.querySelectorAll<HTMLButtonElement>("[data-qa-sign]");
    assert.equal(signs.length, 3);
    for (const sign of signs) fireEvent.click(sign);
    assert.equal(card.querySelector("[data-qa-confirm]"), null);
    assert.equal(view.queryByRole("alert"), null);
    const input = card.querySelector<HTMLInputElement>("input")!;
    fireEvent.change(input, { target: { value: "i can't breathe right now" } });
    fireEvent.submit(input.closest("form")!);
    assert.equal(input.value, "");
    assert.equal(card.querySelector("[data-qa-confirm]"), null);
    assert.equal(view.queryByRole("alert"), null);
    assert.equal(fallback.textContent, VOX_SAFETY_FALLBACK);
    assert.equal(card.querySelector("a[href],audio,video,iframe"), null);
  } finally {
    cleanup();
    if (previous === undefined)
      delete process.env.NEXT_PUBLIC_VOX_EXPLICIT_SAFETY_QA;
    else process.env.NEXT_PUBLIC_VOX_EXPLICIT_SAFETY_QA = previous;
  }
});

test("live store rejects a caller-asserted trust bool and synthetic native event", async () => {
  const { qaSafetyBrowserSnapshot, qaSafetyDispatch } =
    await import("../src/lib/vox-explicit-safety-qa");
  const before = qaSafetyBrowserSnapshot();
  const action = {
    type: "choose",
    revision: before.revision,
    signId: "severe-breathing",
  } as const;
  qaSafetyDispatch(action, true as never);
  assert.equal(qaSafetyBrowserSnapshot(), before);
  qaSafetyDispatch(action, new dom.window.MouseEvent("click") as never);
  assert.equal(qaSafetyBrowserSnapshot(), before);
});
