import { test, after, afterEach } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import React from "react";
import { JSDOM } from "jsdom";
import type { Recording } from "../src/lib/recordings";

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
const ui = Promise.all([
  import("@testing-library/react"),
  import("../src/components/VoxAssistantPanel"),
]).then(([a, b]) => ({ ...a, ...b }));
afterEach(async () => (await ui).cleanup());
after(() => dom.window.close());
const start = Date.parse("2026-12-26T20:00:00Z");
const night: Recording = {
  id: "local-test-night",
  startedAt: start,
  endedAt: start + 3600000,
  duration: 3600,
  size: 0,
  mimeType: "audio/wav",
  status: "interrupted",
  samples: [],
  snoreAnalysisStatus: "incomplete",
  snoreEvents: [],
};
async function open(recordings: Recording[] = [night]) {
  const { render, fireEvent, VoxAssistantPanel } = await ui;
  const opened: string[] = [];
  const actions: string[] = [];
  const view = render(
    <VoxAssistantPanel
      recordings={recordings}
      journals={{}}
      onOpenNight={(row) => opened.push(row.id)}
      onAction={(action) => actions.push(action.id)}
      asOf={start + 7200000}
      timeZone="UTC"
    />,
  );
  const card = view.getByRole("region", { name: "Локальный помощник Вокс" });
  const details = card.querySelector("details")!;
  assert.equal(details.open, false);
  assert.equal(card.querySelector("[data-vox-intent]"), null);
  details.open = true;
  fireEvent(details, new dom.window.Event("toggle", { bubbles: true }));
  return { view, card, details, opened, actions, fireEvent };
}
test("prepared local questions are progressively disclosed and selected via pressed state", async () => {
  const { card, fireEvent, view } = await open();
  const questions = Array.from(
    card.querySelectorAll<HTMLButtonElement>("[data-vox-intent]"),
  );
  assert.equal(questions.length, 6);
  assert.ok(
    questions.every(
      (q) =>
        q.type === "button" &&
        q.textContent?.trim() &&
        q.getAttribute("aria-pressed") === "false",
    ),
  );
  fireEvent.click(questions[0]);
  assert.equal(questions[0].getAttribute("aria-pressed"), "true");
  assert.ok(card.querySelector(".vox-answer[aria-live='polite']"));
  fireEvent.click(questions[1]);
  assert.equal(
    card.querySelectorAll("[data-vox-intent][aria-pressed='true']").length,
    1,
  );
  assert.equal(questions[1].getAttribute("aria-pressed"), "true");
  assert.equal(view.container.querySelector("textarea,iframe,video"), null);
});
test("empty state offers an explicit navigation action without starting the recorder", async () => {
  const { card, actions, fireEvent } = await open([]);
  fireEvent.click(
    card.querySelector<HTMLButtonElement>("[data-vox-intent='today']")!,
  );
  const btn = card.querySelector<HTMLButtonElement>(
    "[data-vox-action='record']",
  );
  assert.ok(btn, "empty answer should offer navigation to record");
  assert.deepEqual(actions, []);
  fireEvent.click(btn);
  assert.deepEqual(actions, ["record"]);
});
test("existing recording link opens exactly the selected saved night", async () => {
  const { card, opened, fireEvent, view } = await open();
  fireEvent.click(view.getByRole("button", { name: "Открыть запись ночи" }));
  assert.deepEqual(opened, [night.id]);
  fireEvent.click(
    card.querySelector<HTMLButtonElement>("[data-vox-intent='quality']")!,
  );
  assert.ok(card.querySelector(".vox-answer"));
  assert.match(
    card.querySelector(".vox-answer")!.textContent ?? "",
    /прерв|неполн|подтвержд/i,
  );
  assert.notEqual(
    card.querySelector(".vox-answer")!.textContent?.includes(night.id),
    true,
  );
});
test("mascot is decorative and offscreen by default; finite animation and reduced-motion safeguards", async () => {
  const { card } = await open();
  assert.equal(
    card.querySelector(".vox-motion")?.getAttribute("data-visible"),
    "false",
  );
  assert.equal(
    card.querySelector(".vox-motion svg")?.getAttribute("aria-hidden"),
    "true",
  );
  const css = readFileSync(
    new URL("../src/app/vox-assistant.css", import.meta.url),
    "utf8",
  );
  assert.match(css, /prefers-reduced-motion:\s*reduce/);
  assert.match(css, /animation:\s*none/);
  assert.match(css, /min-height:\s*44px/);
  assert.doesNotMatch(css, /animation[^;]*\binfinite\b|backdrop-filter:/);
});

test("typed local question resolves a known topic and clears unsupported private input without echo", async () => {
  const { card, fireEvent, view } = await open();
  const input = view.getByRole("textbox", {
    name: "Задать вопрос о своей ночи",
  }) as HTMLInputElement;
  const form = input.closest("form")!;
  assert.equal(input.maxLength, 160);
  assert.equal(input.getAttribute("spellcheck"), "false");
  assert.equal(input.getAttribute("enterkeyhint"), "search");
  input.focus();
  assert.equal(document.activeElement, input);
  fireEvent.change(input, { target: { value: "Что изменилось?" } });
  fireEvent.submit(form);
  assert.notEqual(
    document.activeElement,
    input,
    "submit dismisses mobile keyboard",
  );
  assert.equal(
    card
      .querySelector("[data-vox-intent='changes']")
      ?.getAttribute("aria-pressed"),
    "true",
  );
  assert.equal(input.value, "");
  fireEvent.change(input, { target: { value: "opaque-private-token" } });
  fireEvent.submit(form);
  assert.equal(input.value, "");
  assert.equal(
    card.querySelector(".vox-answer")?.getAttribute("data-answer-status"),
    "unsupported",
  );
  assert.doesNotMatch(card.textContent ?? "", /opaque-private-token/);
});

test("answer stays tied to the asked night and never opens a replacement after deletion", async () => {
  const { card, view, fireEvent, opened } = await open();
  const { VoxAssistantPanel } = await ui;
  fireEvent.click(
    card.querySelector<HTMLButtonElement>("[data-vox-intent='night']")!,
  );
  assert.ok(card.querySelector(".vox-evidence"));
  const replacement = { ...night, id: "other-night", duration: 7200 };
  view.rerender(
    <VoxAssistantPanel
      recordings={[replacement]}
      journals={{}}
      onOpenNight={(row) => opened.push(row.id)}
      asOf={start + 90_000_000}
      timeZone="UTC"
    />,
  );
  assert.equal(
    card.querySelector(".vox-answer")?.getAttribute("data-answer-status"),
    "empty",
  );
  assert.match(
    card.querySelector(".vox-answer")?.textContent ?? "",
    /Выбранная завершённая запись недоступна/,
  );
  assert.equal(card.querySelector(".vox-evidence"), null);
  assert.equal(card.querySelector("[data-vox-action='open-night']"), null);
  assert.deepEqual(opened, []);
});

test("recovery-pending night never exposes a brief or question audio CTA", async () => {
  const pending: Recording = {
    ...night,
    id: "recovering",
    startedAt: start + 1000,
    endedAt: start + 3601000,
    recoveryPending: true,
  };
  const { card, view, opened, fireEvent } = await open([pending]);
  assert.ok(!card.querySelector(".vox-link"));
  assert.ok(!card.querySelector(".vox-facts"));
  fireEvent.click(
    card.querySelector<HTMLButtonElement>("[data-vox-intent='night']")!,
  );
  assert.ok(!card.querySelector("[data-vox-action='open-night']"));
  assert.equal(opened.length, 0);
  const { VoxAssistantPanel } = await ui;
  view.rerender(
    <VoxAssistantPanel
      recordings={[{ ...pending, recoveryPending: false }]}
      journals={{}}
      onOpenNight={(row) => opened.push(row.id)}
      asOf={start + 7200000}
      timeZone="UTC"
    />,
  );
  assert.ok(!card.querySelector("[data-vox-action='open-night']"));
  fireEvent.click(
    card.querySelector<HTMLButtonElement>("[data-vox-intent='night']")!,
  );
  const action = card.querySelector<HTMLButtonElement>(
    "[data-vox-action='open-night']",
  );
  assert.ok(action);
  fireEvent.click(action);
  assert.deepEqual(opened, [pending.id]);
});
