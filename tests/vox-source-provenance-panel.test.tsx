import { test, after, afterEach } from "node:test";
import assert from "node:assert/strict";
import React from "react";
import { JSDOM } from "jsdom";
import {
  VOX_KNOWLEDGE_SOURCES,
  VOX_KNOWLEDGE_TOPICS,
} from "../src/lib/vox-knowledge";
import { VOX_SAFETY_FALLBACK } from "../src/lib/vox-safety";

const dom = new JSDOM("<!doctype html><html lang='ru'><body></body></html>", {
  url: "https://vox-provenance.test",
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
  import("../src/components/VoxMedicalHelpPanel"),
]).then(([a, b]) => ({ ...a, ...b }));
afterEach(async () => (await ui).cleanup());
after(() => dom.window.close());

function openGlossary(container: HTMLElement) {
  container.querySelector<HTMLDetailsElement>(".vox-medical-glossary")!.open =
    true;
}

for (const missing of [true, false]) {
  test(`exact alias and topic controls reject ${missing ? "missing" : "altered"} citation`, async () => {
    const { render, fireEvent, VoxMedicalHelpPanel } = await ui;
    const source = VOX_KNOWLEDGE_SOURCES["fda-oximetry"];
    try {
      if (missing)
        Reflect.deleteProperty(VOX_KNOWLEDGE_SOURCES, "fda-oximetry");
      else
        Reflect.set(VOX_KNOWLEDGE_SOURCES, "fda-oximetry", {
          ...source,
          url: "https://example.invalid",
        });
      const view = render(<VoxMedicalHelpPanel />);
      openGlossary(view.container);
      const field = view.getByRole("textbox", {
        name: "Найти медицинский термин",
      });
      fireEvent.change(field, { target: { value: "spo2" } });
      fireEvent.submit(field.closest("form")!);
      assert.ok(
        view.container.querySelector('[data-vox-medical-answer="unavailable"]'),
      );
      assert.equal(
        view.container.querySelector('[data-vox-medical-answer="knowledge"]'),
        null,
      );
      assert.ok(view.getByText(VOX_SAFETY_FALLBACK));
      fireEvent.click(
        view.container.querySelector('[data-vox-knowledge="spo2"]')!,
      );
      assert.ok(
        view.container.querySelector(
          ".vox-medical-topic [data-vox-medical-answer='unavailable']",
        ),
      );
      assert.equal(
        view.container.querySelector('[data-vox-medical-answer="knowledge"]'),
        null,
      );
      assert.equal(
        view.container.textContent?.includes("example.invalid"),
        false,
      );
    } finally {
      Reflect.set(VOX_KNOWLEDGE_SOURCES, "fda-oximetry", source);
    }
  });
}

test("open educational choice is rechecked on rerender after losing its source", async () => {
  const { render, fireEvent, VoxMedicalHelpPanel } = await ui;
  const source = VOX_KNOWLEDGE_SOURCES["fda-oximetry"];
  const view = render(<VoxMedicalHelpPanel />);
  openGlossary(view.container);
  fireEvent.click(view.container.querySelector('[data-vox-knowledge="spo2"]')!);
  assert.ok(
    view.container.querySelector('[data-vox-medical-answer="knowledge"]'),
  );
  try {
    Reflect.deleteProperty(VOX_KNOWLEDGE_SOURCES, "fda-oximetry");
    view.rerender(<VoxMedicalHelpPanel />);
    assert.ok(
      view.container.querySelector('[data-vox-medical-answer="unavailable"]'),
    );
    assert.equal(
      view.container.querySelector('[data-vox-medical-answer="knowledge"]'),
      null,
    );
    assert.ok(view.getByText(VOX_SAFETY_FALLBACK));
  } finally {
    Reflect.set(VOX_KNOWLEDGE_SOURCES, "fda-oximetry", source);
  }
});

test("discovery choice rechecks source before display and selection", async () => {
  const { render, fireEvent, VoxMedicalHelpPanel } = await ui;
  const source = VOX_KNOWLEDGE_SOURCES["hrv-prv-study"];
  const view = render(<VoxMedicalHelpPanel />);
  openGlossary(view.container);
  const field = view.getByRole("textbox", { name: "Найти медицинский термин" });
  fireEvent.change(field, { target: { value: "Чем отличаются HRV и PRV?" } });
  fireEvent.submit(field.closest("form")!);
  const button = view.container.querySelector(
    '[data-vox-discovery-topic="hrv-prv"]',
  )!;
  assert.ok(button);
  try {
    Reflect.deleteProperty(VOX_KNOWLEDGE_SOURCES, "hrv-prv-study");
    fireEvent.click(button);
    assert.ok(
      view.container.querySelector('[data-vox-medical-answer="unavailable"]'),
    );
    assert.equal(
      view.container.querySelector('[data-vox-medical-answer="knowledge"]'),
      null,
    );
  } finally {
    Reflect.set(VOX_KNOWLEDGE_SOURCES, "hrv-prv-study", source);
  }
});

test("ordinary menu stays renderable with a sparse or malformed slot and stale choice", async () => {
  const { render, fireEvent, VoxMedicalHelpPanel } = await ui;
  const position = VOX_KNOWLEDGE_TOPICS.findIndex((x) => x.id === "spo2");
  const prior = VOX_KNOWLEDGE_TOPICS[position];
  const view = render(<VoxMedicalHelpPanel />);
  openGlossary(view.container);
  fireEvent.click(view.container.querySelector('[data-vox-knowledge="spo2"]')!);
  assert.ok(
    view.container.querySelector('[data-vox-medical-answer="knowledge"]'),
  );
  try {
    for (const corrupt of [
      null,
      undefined,
      { ...prior, title: "Synthetic unreviewed title" },
    ]) {
      Reflect.set(VOX_KNOWLEDGE_TOPICS, position, corrupt);
      view.rerender(<VoxMedicalHelpPanel />);
      const button = view.container.querySelector(
        '[data-vox-knowledge="spo2"]',
      )!;
      assert.equal(button.textContent, prior.title);
      assert.equal(
        view.container.textContent?.includes("Synthetic unreviewed title"),
        false,
      );
      assert.ok(
        view.container.querySelector('[data-vox-medical-answer="unavailable"]'),
      );
      assert.ok(view.getByText(VOX_SAFETY_FALLBACK));
    }
    Reflect.deleteProperty(VOX_KNOWLEDGE_TOPICS, position);
    view.rerender(<VoxMedicalHelpPanel />);
    assert.ok(view.container.querySelector('[data-vox-knowledge="spo2"]'));
    assert.ok(view.getByText(VOX_SAFETY_FALLBACK));
  } finally {
    Reflect.set(VOX_KNOWLEDGE_TOPICS, position, prior);
  }
});

test("explicit-safety QA shell retains emergency directions with malformed education and emergency source", async () => {
  const { render, VoxExplicitSafetyQaPanel } = await ui;
  const position = VOX_KNOWLEDGE_TOPICS.findIndex((x) => x.id === "spo2");
  const prior = VOX_KNOWLEDGE_TOPICS[position];
  const emergency = VOX_KNOWLEDGE_SOURCES["nhs-breathing"];
  try {
    Reflect.set(VOX_KNOWLEDGE_TOPICS, position, null);
    Reflect.deleteProperty(VOX_KNOWLEDGE_SOURCES, "nhs-breathing");
    const view = render(<VoxExplicitSafetyQaPanel />);
    assert.ok(view.getByText(VOX_SAFETY_FALLBACK));
    assert.ok(
      view.container.querySelector('[data-qa-sign="severe-breathing"]'),
    );
    // Native trusted-event education navigation is covered separately;
    // this synthetic shell test deliberately does not bypass isTrusted.
  } finally {
    Reflect.set(VOX_KNOWLEDGE_TOPICS, position, prior);
    Reflect.set(VOX_KNOWLEDGE_SOURCES, "nhs-breathing", emergency);
  }
});
