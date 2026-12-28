import { test, after, afterEach } from "node:test";
import assert from "node:assert/strict";
import React from "react";
import { JSDOM } from "jsdom";

const dom = new JSDOM("<!doctype html><html lang='ru'><body></body></html>", {
  url: "https://vox-fields.test",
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
const ui = Promise.all([
  import("@testing-library/react"),
  import("../src/components/VoxAssistantPanel"),
]).then(([a, b]) => ({ ...a, ...b }));
afterEach(async () => (await ui).cleanup());
after(() => dom.window.close());

for (const language of ["ru-RU", "en-US"]) {
  test(`Vox fields have a unique explicit visible label relation under ${language}`, async () => {
    // The app shell in this revision is RU; an English system locale must
    // not silently replace its accessible names or duplicate IDs.
    Object.defineProperty(dom.window.navigator, "language", {
      configurable: true,
      value: language,
    });
    const { render, fireEvent, within, VoxAssistantPanel } = await ui;
    const props = {
      recordings: [],
      journals: {},
      onOpenNight: () => assert.fail("No night read"),
    };
    const view = render(
      <>
        <VoxAssistantPanel {...props} />
        <VoxAssistantPanel {...props} />
      </>,
    );
    const cards = view.getAllByRole("region", {
      name: "Локальный помощник Вокс",
    });
    const fields: HTMLInputElement[] = [];
    for (const card of cards) {
      const details = card.querySelector("details")!;
      details.open = true;
      fireEvent(details, new dom.window.Event("toggle", { bubbles: true }));
      const glossary = card.querySelector<HTMLDetailsElement>(
        ".vox-medical-glossary",
      )!;
      glossary.open = true;
      fireEvent(glossary, new dom.window.Event("toggle", { bubbles: true }));
      for (const name of [
        "Задать вопрос о своей ночи",
        "Найти медицинский термин",
      ]) {
        const field = within(card).getByRole("textbox", {
          name,
        }) as HTMLInputElement;
        const label = field.closest("label")!;
        // Web accessible name already worked with implicit wrapping labels.
        // Require an explicit native-friendly association without duplicated ARIA.
        assert.equal(label.textContent?.trim(), name);
        assert.equal(label.control, field);
        assert.ok(field.id, "Explicit input ID required for label association");
        assert.equal(label.htmlFor, field.id);
        assert.equal(document.getElementById(field.id), field);
        assert.deepEqual(Array.from(field.labels ?? []), [label]);
        assert.equal(field.hasAttribute("aria-label"), false);
        assert.equal(field.hasAttribute("aria-labelledby"), false);
        assert.equal(field.getAttribute("enterkeyhint"), "search");
        fields.push(field);
      }
    }
    assert.equal(fields.length, 4);
    assert.equal(new Set(fields.map((field) => field.id)).size, fields.length);
  });
}
