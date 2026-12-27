import assert from "node:assert/strict";
import { after, test } from "node:test";
import { JSDOM } from "jsdom";
import React from "react";
import type { NightJournal, Recording } from "../src/lib/recordings";
const dom = new JSDOM('<!doctype html><html lang="ru"><body></body></html>', {
  pretendToBeVisual: true,
  url: "https://diary.fixture/",
});
Object.assign(globalThis, {
  window: dom.window,
  document: dom.window.document,
  HTMLElement: dom.window.HTMLElement,
  Node: dom.window.Node,
  Event: dom.window.Event,
  MouseEvent: dom.window.MouseEvent,
  KeyboardEvent: dom.window.KeyboardEvent,
  IS_REACT_ACT_ENVIRONMENT: true,
});
Object.defineProperty(globalThis, "navigator", {
  configurable: true,
  value: dom.window.navigator,
});
const ui = Promise.all([
  import("@testing-library/react"),
  import("../src/app/trend-tools"),
]);
after(async () => {
  (await ui)[0].cleanup();
  dom.window.close();
});
const now = Date.parse("2026-03-10T12:00:00Z"),
  recording: Recording = {
    id: "synthetic-default",
    startedAt: now - 86400000,
    duration: 7200,
    size: 0,
    mimeType: "audio/wav",
    status: "ready",
    samples: [],
  };
const journal: NightJournal = {
  recordingId: recording.id,
  alcohol: false,
  caffeine: false,
  lateMeal: false,
  congestion: false,
  position: "unknown",
  devicesUsed: [],
  rested: 3,
  note: "",
  updatedAt: 1,
  witnessedBreathingPause: false,
  gaspingOrChoking: false,
  daytimeSleepiness: false,
};

test("legacy default-only diary UI shows unknown, not rating 3, symptom 0 or pseudo-device recommendation", async () => {
  const [{ render, screen }, { SleepDiaryAnalyticsPanel }] = await ui;
  const view = render(
    <SleepDiaryAnalyticsPanel
      recordings={[recording]}
      journals={{ [recording.id]: journal }}
      now={now}
      rangeDays={7}
    />,
  );
  try {
    const rest = screen.getByText("Средняя самооценка отдыха").parentElement!;
    assert.equal(rest.querySelector("b")?.textContent, "—");
    const symptom = screen.getByText(
      /Ночей с отмеченными паузами дыхания/,
    ).parentElement!;
    assert.equal(symptom.querySelector("b")?.textContent, "—");
    assert.match(
      symptom.textContent ?? "",
      /Пропуск не означает отсутствие симптомов/,
    );
    assert.doesNotMatch(
      view.container.textContent ?? "",
      /3\.0 \/ 5|Вы отмечали устройство/,
    );
    assert.ok(
      screen.getByText(
        /Пустой список не означает, что устройство не использовалось/,
      ),
    );
  } finally {
    view.unmount();
  }
});
test("explicit rating 3 and all three known negatives display actual observations; prior nondefault source labelled", async () => {
  const [{ render, screen }, { SleepDiaryAnalyticsPanel }] = await ui;
  const explicit: NightJournal = {
    ...journal,
    observationsV1: {
      version: 1,
      recordingId: recording.id,
      updatedAt: 2,
      answers: {
        rested: 3,
        witnessedBreathingPause: false,
        gaspingOrChoking: false,
        daytimeSleepiness: false,
      },
    },
  };
  const view = render(
    <SleepDiaryAnalyticsPanel
      recordings={[recording]}
      journals={{ [recording.id]: explicit }}
      now={now}
      rangeDays={7}
    />,
  );
  try {
    const rest = screen.getByText("Средняя самооценка отдыха").parentElement!;
    assert.equal(rest.querySelector("b")?.textContent, "3.0 / 5");
    const symptom = screen.getByText(
      /Ночей с отмеченными паузами дыхания/,
    ).parentElement!;
    assert.equal(symptom.querySelector("b")?.textContent, "0");
    assert.match(symptom.textContent ?? "", /1 из 1/);
    view.rerender(
      <SleepDiaryAnalyticsPanel
        recordings={[recording]}
        journals={{
          [recording.id]: {
            ...journal,
            rested: 4,
            gaspingOrChoking: true,
            devicesUsed: ["nasal_aid"],
          },
        }}
        now={now}
        rangeDays={7}
      />,
    );
    assert.match(
      screen.getByText("Средняя самооценка отдыха").parentElement
        ?.textContent ?? "",
      /1 прежних оценок/,
    );
    assert.ok(screen.getByText(/ранее сохранённых положительных отметок/));
    assert.match(
      view.container.textContent ?? "",
      /Вы отмечали устройство «Назальная полоска/,
    );
  } finally {
    view.unmount();
  }
});
