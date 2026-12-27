import { test, after, afterEach } from "node:test";
import assert from "node:assert/strict";
import React from "react";
import { JSDOM } from "jsdom";
import { readFileSync } from "node:fs";

const dom = new JSDOM("<!doctype html><html lang='ru'><body></body></html>", {
  url: "https://vox-medical.test",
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
async function open() {
  const { render, fireEvent, VoxAssistantPanel, within } = await ui;
  const view = render(
    <VoxAssistantPanel
      recordings={[]}
      journals={{}}
      onOpenNight={() => assert.fail("Medical panel must not access a night")}
      onAction={() =>
        assert.fail("Medical panel must not navigate or request permission")
      }
    />,
  );
  assert.equal(
    view.queryByRole("region", { name: "Медицинская справка Вокса" }),
    null,
  );
  const details = view
    .getByRole("region", { name: "Локальный помощник Вокс" })
    .querySelector("details")!;
  details.open = true;
  fireEvent(details, new dom.window.Event("toggle", { bubbles: true }));
  const card = view.getByRole("region", { name: "Медицинская справка Вокса" });
  return { view, card, fireEvent, within, details };
}
function show(
  details: HTMLDetailsElement,
  fireEvent: Awaited<typeof ui>["fireEvent"],
) {
  details.open = true;
  fireEvent(details, new dom.window.Event("toggle", { bubbles: true }));
}
test("safety help is visible before a choice, not a medical assessment or auto call", async () => {
  const { card } = await open();
  assert.match(card.textContent ?? "", /Нужна срочная помощь\?/);
  assert.match(card.textContent ?? "", /экстренн|неотложн/i);
  assert.equal(card.querySelector("[data-vox-medical-answer]"), null);
  assert.equal(card.querySelector("a,iframe,img,video,audio"), null);
});
test("glossary presents one selected educational article with clear public source URLs", async () => {
  const { card, fireEvent } = await open();
  show(
    card.querySelector<HTMLDetailsElement>(".vox-medical-glossary")!,
    fireEvent,
  );
  const topics = Array.from(
    card.querySelectorAll<HTMLButtonElement>("[data-vox-knowledge]"),
  );
  assert.ok(topics.length >= 5);
  fireEvent.click(topics[0]);
  const answer = card.querySelector("[data-vox-medical-answer='knowledge']")!;
  assert.ok(answer);
  assert.match(answer.textContent ?? "", /https:\/\//);
  assert.match(answer.textContent ?? "", /Источник|источник/);
  assert.match(answer.textContent ?? "", /не диагноз|не диагност|ограничения/i);
  fireEvent.click(topics[1]);
  assert.equal(
    card.querySelectorAll("[data-vox-medical-answer='knowledge']").length,
    1,
  );
  assert.equal(topics[0].getAttribute("aria-pressed"), "false");
  assert.equal(topics[1].getAttribute("aria-pressed"), "true");
});
test("bounded question clears unknown private text, never turns no-match into reassurance", async () => {
  const { card, fireEvent, within } = await open();
  show(
    card.querySelector<HTMLDetailsElement>(".vox-medical-glossary")!,
    fireEvent,
  );
  const input = within(card).getByRole("textbox", {
    name: "Найти медицинский термин",
  }) as HTMLInputElement;
  assert.equal(input.maxLength, 160);
  assert.equal(input.getAttribute("spellcheck"), "false");
  fireEvent.change(input, { target: { value: "opaque-private-symptom" } });
  fireEvent.submit(input.closest("form")!);
  assert.equal(input.value, "");
  assert.doesNotMatch(card.textContent ?? "", /opaque-private-symptom/);
  assert.ok(card.querySelector("[data-vox-medical-answer='unsupported']"));
  assert.match(card.textContent ?? "", /экстренн|неотложн/i);
  fireEvent.click(
    within(card).getByRole("button", { name: "Не знаю / очистить" }),
  );
  assert.equal(card.querySelector("[data-vox-medical-answer]"), null);
  assert.match(card.textContent ?? "", /экстренн|неотложн/i);
});
test("explicit urgent sign yields only local safety guidance, clears previous educational article", async () => {
  const { card, fireEvent } = await open();
  show(
    card.querySelector<HTMLDetailsElement>(".vox-medical-glossary")!,
    fireEvent,
  );
  fireEvent.click(
    card.querySelector<HTMLButtonElement>("[data-vox-knowledge]")!,
  );
  show(
    card.querySelector<HTMLDetailsElement>(".vox-medical-urgent")!,
    fireEvent,
  );
  const urgent = card.querySelector<HTMLButtonElement>("[data-vox-urgent]")!;
  assert.ok(urgent);
  fireEvent.click(urgent);
  assert.equal(
    card.querySelector("[data-vox-medical-answer='knowledge']"),
    null,
  );
  const answer = card.querySelector("[data-vox-medical-answer='urgent']")!;
  assert.ok(answer);
  assert.match(answer.textContent ?? "", /экстренн|неотложн/i);
  assert.equal(card.querySelector("a[href^='tel:'],iframe,video,audio"), null);
});
test("large native disclosure controls and wrapping do not clip long source URLs", async () => {
  const css =
    readFileSync(
      new URL("../src/app/vox-assistant.css", import.meta.url),
      "utf8",
    ).split("/* Vox medical education and safety */")[1] ?? "";
  assert.match(css, /min-height:\s*44px/);
  assert.match(css, /overflow-wrap:\s*anywhere/);
  assert.match(css, /minmax\(0,\s*1fr\)/);
  assert.doesNotMatch(
    css,
    /overflow(?:-x)?:\s*(?:hidden|clip)|font-size:\s*\dpx|animation:/,
  );
});

test("main question routes only explicit urgent self-report to local safety and clears raw input", async () => {
  const { view, card, fireEvent, within, details } = await open();
  const field = view.getByRole("textbox", {
    name: "Задать вопрос о своей ночи",
  }) as HTMLInputElement;
  fireEvent.change(field, { target: { value: "я сейчас задыхаюсь" } });
  fireEvent.submit(field.closest("form")!);
  assert.equal(field.value, "");
  assert.equal(view.container.querySelector(".vox-answer"), null);
  const alert = within(
    view.getByRole("region", { name: "Медицинская справка Вокса" }),
  ).getByRole("alert");
  assert.match(alert.textContent ?? "", /экстренн/i);
  assert.doesNotMatch(view.container.textContent ?? "", /я сейчас задыхаюсь/i);
  fireEvent.click(
    within(
      view.getByRole("region", { name: "Медицинская справка Вокса" }),
    ).getByRole("button", { name: "Не знаю / очистить" }),
  );
  details.open = false;
  fireEvent(details, new dom.window.Event("toggle", { bubbles: true }));
  show(details, fireEvent);
  assert.equal(view.queryByRole("alert"), null);
  assert.equal(card.querySelector("a[href^='tel:']"), null);
});
test("finite provenance displays descriptive Russian labels and rejects unknown machine codes", async () => {
  const { voxEvidenceSourceLabel } = await ui;
  const expected: Record<string, string> = {
    "recording-metadata": "Сохранённые метаданные записи",
    "native-pcm-metadata-check":
      "Сопоставление размера и длительности PCM по метаданным",
    "stored-envelope": "Сохранённые отсчёты уровня звука",
    "detector-window-counter":
      "Счётчик обработанных окон модели, не доля времени",
    "recorded-model-version": "Сохранённая версия модели",
    "verified-part-manifest": "Проверенный список аудиофрагментов",
    "verified-window-intervals": "Проверенные интервалы обработки модели",
    unknown: "Источник не подтверждён",
    "local:recording-duration-v1":
      "Метаданные длительности записи, не время сна",
    "diary-confirmed-v1": "Явно подтверждённый ответ дневника",
    "health:apple-health:watch:import-v1:hourly-median-v1":
      "Apple Health · наблюдения часов по часовым интервалам",
    "health:health-connect:watch:import-v1:hourly-median-v1":
      "Health Connect · наблюдения часов по часовым интервалам",
    "acoustic:v6.2:solo:raw-model-markers-v1":
      "Отметки модели AST v6.2 · одиночный режим",
    "opaque-private-code": "Источник не подтверждён",
  };
  for (const [code, label] of Object.entries(expected))
    assert.equal(voxEvidenceSourceLabel(code), label);
});

test("paraphrased discovery offers source cards to choose, not a generated medical answer", async () => {
  const { card, fireEvent, within } = await open();
  show(
    card.querySelector<HTMLDetailsElement>(".vox-medical-glossary")!,
    fireEvent,
  );
  const field = within(card).getByRole("textbox", {
    name: "Найти медицинский термин",
  }) as HTMLInputElement;
  const phrase = "Чем отличаются HRV и PRV";
  assert.equal(field.getAttribute("enterkeyhint"), "search");
  field.focus();
  assert.equal(document.activeElement, field);
  fireEvent.change(field, { target: { value: phrase } });
  fireEvent.submit(field.closest("form")!);
  assert.equal(field.value, "");
  assert.notEqual(
    document.activeElement,
    field,
    "submit reveals results without keyboard overlay",
  );
  assert.doesNotMatch(card.textContent ?? "", new RegExp(phrase));
  const results = card.querySelector("[data-vox-medical-answer='discovery']")!;
  assert.ok(
    results,
    "supported paraphrase should discover a card before choosing",
  );
  assert.match(results.textContent ?? "", /локальный поиск/i);
  assert.match(results.textContent ?? "", /не оценк[ау]/i);
  assert.match(results.textContent ?? "", /https:\/\//);
  assert.equal(
    card.querySelector("[data-vox-medical-answer='knowledge']"),
    null,
  );
  const hits = results.querySelectorAll<HTMLButtonElement>(
    "[data-vox-discovery-topic]",
  );
  assert.ok(hits.length >= 1 && hits.length <= 3);
  const rhythm = results.querySelector<HTMLButtonElement>(
    "[data-vox-discovery-topic='hrv-prv']",
  )!;
  assert.ok(rhythm);
  fireEvent.click(rhythm);
  assert.equal(
    card.querySelector("[data-vox-medical-answer='discovery']"),
    null,
  );
  assert.match(
    card.querySelector("[data-vox-medical-answer='knowledge']")?.textContent ??
      "",
    /HRV/,
  );
});
test("exact glossary alias remains immediate, unsupported or urgent request clears previous discovery", async () => {
  const { card, fireEvent, within } = await open();
  show(
    card.querySelector<HTMLDetailsElement>(".vox-medical-glossary")!,
    fireEvent,
  );
  const field = within(card).getByRole("textbox", {
    name: "Найти медицинский термин",
  }) as HTMLInputElement;
  const query = (value: string) => {
    fireEvent.change(field, { target: { value } });
    fireEvent.submit(field.closest("form")!);
  };
  query("AHI");
  assert.ok(card.querySelector("[data-vox-medical-answer='knowledge']"));
  assert.equal(
    card.querySelector("[data-vox-medical-answer='discovery']"),
    null,
  );
  query("что означают децибелы dBFS");
  assert.ok(card.querySelector("[data-vox-medical-answer='discovery']"));
  query("почему у меня пауза дыхания ночью");
  assert.ok(card.querySelector("[data-vox-medical-answer='unsupported']"));
  assert.equal(
    card.querySelector("[data-vox-medical-answer='discovery']"),
    null,
  );
  query("opaque-private-query");
  assert.ok(card.querySelector("[data-vox-medical-answer='unsupported']"));
  assert.equal(
    card.querySelector("[data-vox-medical-answer='knowledge']"),
    null,
  );
  assert.match(card.textContent ?? "", /не означает, что состояние безопасно/);
  query("что значит покрытие окон анализа");
  assert.ok(card.querySelector("[data-vox-medical-answer='discovery']"));
  query("у меня сейчас сильная боль в груди");
  assert.ok(card.querySelector("[data-vox-medical-answer='urgent']"));
  assert.equal(
    card.querySelector("[data-vox-medical-answer='discovery']"),
    null,
  );
  assert.equal(field.value, "");
});
