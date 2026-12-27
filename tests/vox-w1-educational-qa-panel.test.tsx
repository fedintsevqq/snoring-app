import { test, after, afterEach } from "node:test";
import assert from "node:assert/strict";
import React from "react";
import { JSDOM } from "jsdom";
const dom = new JSDOM("<!doctype html><html lang='ru'><body></body></html>", {
  url: "https://vox-w1-synthetic.test",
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
  import("../src/components/VoxW1EducationalQaPreview"),
]).then(([a, b]) => ({ ...a, ...b }));
afterEach(async () => (await ui).cleanup());
after(() => dom.window.close());
const setEnv = (mode: string | undefined, flag: string | undefined) => {
  for (const [k, v] of Object.entries({
    NODE_ENV: mode,
    NEXT_PUBLIC_VOX_W1_PREVIEW_QA: flag,
  })) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
};
test("production cannot display preview even with QA flag; development default off", async () => {
  const { render, VoxW1EducationalQaPreview } = await ui;
  const mode = process.env.NODE_ENV,
    flag = process.env.NEXT_PUBLIC_VOX_W1_PREVIEW_QA;
  try {
    setEnv("production", "1");
    const a = render(<VoxW1EducationalQaPreview />);
    assert.equal(a.container.childElementCount, 0);
    a.unmount();
    setEnv("development", undefined);
    const b = render(<VoxW1EducationalQaPreview />);
    assert.equal(b.container.childElementCount, 0);
    b.unmount();
  } finally {
    setEnv(mode, flag);
  }
});
test("opt-in developer sees only explicit synthetic RU/EN cards with manual links and no fetch", async () => {
  const { render, fireEvent, waitFor, within, VoxW1EducationalQaPreview } =
    await ui;
  const mode = process.env.NODE_ENV,
    flag = process.env.NEXT_PUBLIC_VOX_W1_PREVIEW_QA;
  const old = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = async () => {
    calls++;
    throw Error("No fetch allowed");
  };
  try {
    setEnv("development", "1");
    const v = render(<VoxW1EducationalQaPreview />);
    const details = v.container.querySelector<HTMLDetailsElement>(
      "[data-vox-w1-qa-preview]",
    )!;
    assert.ok(details);
    details.open = true;
    fireEvent(details, new dom.window.Event("toggle", { bubbles: true }));
    await waitFor(() =>
      assert.ok(
        within(details).getByRole("button", {
          name: "Синтетическая карточка QA",
        }),
      ),
    );
    assert.equal(details.querySelector("[data-vox-w1-qa-card]"), null);
    assert.match(
      details.textContent ?? "",
      /не прошедшая независимую медицинскую проверку/,
    );
    fireEvent.click(
      within(details).getByRole("button", {
        name: "Синтетическая карточка QA",
      }),
    );
    assert.match(details.textContent ?? "", /Не содержит медицинских сведений/);
    fireEvent.click(within(details).getByRole("button", { name: "English" }));
    assert.equal(details.lang, "en");
    assert.match(details.textContent ?? "", /Contains no medical information/);
    const links = Array.from(details.querySelectorAll("a"));
    assert.equal(links.length, 2);
    assert.ok(
      links.every(
        (a) =>
          a.protocol === "https:" &&
          a.rel.includes("noreferrer") &&
          a.target === "_blank",
      ),
    );
    assert.equal(calls, 0);
    fireEvent.click(
      within(details).getByRole("button", { name: "Close card" }),
    );
    assert.equal(details.querySelector("[data-vox-w1-qa-card]"), null);
    assert.equal(calls, 0);
    v.unmount();
  } finally {
    globalThis.fetch = old;
    setEnv(mode, flag);
  }
});
test("development opt-in loads the integrated lazy synthetic preview without a network request", async () => {
  const { render, waitFor } = await ui;
  const mode = process.env.NODE_ENV;
  const flag = process.env.NEXT_PUBLIC_VOX_W1_PREVIEW_QA;
  const oldFetch = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = async () => {
    calls++;
    throw Error("No fetch allowed");
  };
  try {
    setEnv("development", "1");
    const { VoxMedicalHelpPanel } =
      await import("../src/components/VoxMedicalHelpPanel");
    const view = render(<VoxMedicalHelpPanel />);
    await waitFor(() =>
      assert.ok(view.container.querySelector("[data-vox-w1-qa-preview]")),
    );
    assert.equal(view.container.querySelector("[data-vox-w1-qa-card]"), null);
    assert.equal(calls, 0);
    view.unmount();
  } finally {
    globalThis.fetch = oldFetch;
    setEnv(mode, flag);
  }
});
