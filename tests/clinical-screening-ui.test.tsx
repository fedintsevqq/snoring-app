import assert from "node:assert/strict";
import { afterEach, before, test } from "node:test";
import React, { useState } from "react";
import { JSDOM } from "jsdom";
import {
  CLINICAL_SCREENING_QUESTIONS,
  type ClinicalScreeningAnswers,
} from "../src/lib/clinical-screening";
import type { NightJournal, Recording } from "../src/lib/recordings";
const dom = new JSDOM("<!doctype html><html lang='ru'><body></body></html>", {
  pretendToBeVisual: true,
  url: "https://clinical-fixture.test/",
});
Object.assign(globalThis, {
  window: dom.window,
  document: dom.window.document,
  HTMLElement: dom.window.HTMLElement,
  Node: dom.window.Node,
  Event: dom.window.Event,
  MouseEvent: dom.window.MouseEvent,
  IS_REACT_ACT_ENVIRONMENT: true,
});
Object.defineProperty(globalThis, "navigator", {
  configurable: true,
  value: dom.window.navigator,
});
let ui: typeof import("@testing-library/react");
let ClinicalScreeningPanel: typeof import("../src/components/ClinicalScreeningPanel").ClinicalScreeningPanel;
let PrintNightReportButton: typeof import("../src/app/night-print-report").PrintNightReportButton;
let NightPrintReport: typeof import("../src/app/night-print-report").NightPrintReport;
before(async () => {
  ui = await import("@testing-library/react");
  ({ ClinicalScreeningPanel } =
    await import("../src/components/ClinicalScreeningPanel"));
  ({ NightPrintReport, PrintNightReportButton } =
    await import("../src/app/night-print-report"));
});
afterEach(() => ui.cleanup());
const start = 1720000000000;
const night: Recording = {
  id: "private-fixture-ID",
  startedAt: start,
  duration: 120,
  endedAt: start + 120000,
  size: 0,
  mimeType: "audio/webm",
  status: "ready",
  samples: [],
  note: "PRIVATE RECORDING NOTE",
  snoreAnalysisStatus: "ready",
  rhythmModelAvailable: true,
  respiratoryAcousticEvents: [
    {
      id: "private-cycle-id",
      kind: "rhythm-cycle",
      startSecond: 60,
      endSecond: 120,
      model: "fixture",
      score: 0.9,
    },
  ],
  biometrics: [{ timestamp: start, heartRate: 80, spo2: 90 }],
};
const journal: NightJournal = {
  recordingId: night.id,
  alcohol: false,
  caffeine: false,
  lateMeal: false,
  congestion: false,
  position: "unknown",
  rested: 3,
  daytimeSleepiness: true,
  witnessedBreathingPause: true,
  morningVitals: { sys: 190, dia: 110 },
  note: "PRIVATE JOURNAL NOTE",
  updatedAt: start,
};
const matched: ClinicalScreeningAnswers = {
  adultConfirmed: true,
  excessiveDaytimeSleepiness: true,
  habitualLoudSnoring: true,
  physicianDiagnosedHypertension: true,
};
function Harness({
  includePrint = false,
  initial = {},
}: {
  includePrint?: boolean;
  initial?: ClinicalScreeningAnswers;
}) {
  const [answers, onChange] = useState(initial);
  return (
    <>
      <ClinicalScreeningPanel
        night={night}
        journal={journal}
        answers={answers}
        onChange={onChange}
      />
      {includePrint && (
        <PrintNightReportButton
          night={night}
          journal={journal}
          clinicalAnswers={answers}
        />
      )}
    </>
  );
}
const question = (key: keyof ClinicalScreeningAnswers) =>
  CLINICAL_SCREENING_QUESTIONS.find((item) => item.key === key)!.label;
const change = (key: keyof ClinicalScreeningAnswers, value: string) =>
  ui.fireEvent.change(
    ui.screen.getByRole("combobox", { name: question(key) }),
    { target: { value } },
  );
const status = () => ui.screen.getByRole("status").textContent ?? "";
const openQuestions = () =>
  ui.fireEvent.click(
    ui.screen.getByRole("button", { name: "Ответить на вопросы" }),
  );

test("questions are collapsed by default and all six explicit answers start unknown despite audio, journal and elevated BP", () => {
  ui.render(<Harness />);
  const disclosure = ui.screen.getByRole("button", {
    name: "Ответить на вопросы",
  });
  assert.equal(disclosure.getAttribute("aria-expanded"), "false");
  assert.equal(ui.screen.queryAllByRole("combobox").length, 0);
  assert.match(status(), /наблюдения для обсуждения/);
  openQuestions();
  assert.equal(disclosure.getAttribute("aria-expanded"), "true");
  assert.equal(ui.screen.getAllByRole("combobox").length, 6);
  for (const { key } of CLINICAL_SCREENING_QUESTIONS) {
    const control = ui.screen.getByRole("combobox", {
      name: question(key),
    }) as HTMLSelectElement;
    assert.equal(control.value, "unknown");
    assert.deepEqual(
      [...control.options].map((o) => o.textContent),
      ["Не знаю / не указано", "Да", "Нет"],
    );
  }
  assert.equal(
    (
      ui.screen.getByRole("button", {
        name: "Очистить ответы",
      }) as HTMLButtonElement
    ).disabled,
    true,
  );
});

test("adult answers distinguish unknown, no and yes; duplicate pause/choke group does not meet adult AASM criteria", () => {
  ui.render(<Harness />);
  openQuestions();
  change("adultConfirmed", "yes");
  change("excessiveDaytimeSleepiness", "yes");
  change("witnessedBreathingPause", "yes");
  change("gaspingOrChoking", "yes");
  assert.match(status(), /наблюдения для обсуждения/);
  change("physicianDiagnosedHypertension", "yes");
  assert.match(status(), /Обсудите обследование сна с врачом/);
  change("adultConfirmed", "no");
  assert.doesNotMatch(status(), /Обсудите обследование сна с врачом/);
  assert.match(status(), /детей и подростков/i);
  change("adultConfirmed", "yes");
  change("excessiveDaytimeSleepiness", "no");
  assert.doesNotMatch(status(), /Обсудите обследование сна с врачом/);
  change("excessiveDaytimeSleepiness", "unknown");
  assert.equal(
    (
      ui.screen.getByRole("combobox", {
        name: question("excessiveDaytimeSleepiness"),
      }) as HTMLSelectElement
    ).value,
    "unknown",
  );
});

test("clear answers resets only explicit questionnaire and current print preview", () => {
  ui.render(<Harness includePrint initial={matched} />);
  openQuestions();
  assert.match(status(), /Обсудите обследование сна с врачом/);
  const portal = document.querySelector(
    "body > .night-print-report:not(.doctor-report)",
  );
  assert.match(portal?.textContent ?? "", /Обсудите обследование сна с врачом/);
  ui.fireEvent.click(
    ui.screen.getByRole("button", { name: "Очистить ответы" }),
  );
  assert.match(status(), /наблюдения для обсуждения/);
  assert.doesNotMatch(
    portal?.textContent ?? "",
    /Обсудите обследование сна с врачом/,
  );
  for (const control of ui.screen.getAllByRole("combobox"))
    assert.equal((control as HTMLSelectElement).value, "unknown");
  assert.match(portal?.textContent ?? "", /190\/110/);
});

test("specialist disclosures separate reported symptoms and measured observations with missing values and privacy", () => {
  ui.render(<Harness />);
  const report = ui.screen.getByRole("region", {
    name: "Скрининг нарушений дыхания во сне",
  });
  assert.match(report.textContent ?? "", /не исключает апноэ/);
  const somnologist = ui.screen.getByRole("button", {
    name: "Наблюдения для врача-сомнолога",
  });
  const cardio = ui.screen.getByRole("button", {
    name: "Наблюдения для врача-кардиолога",
  });
  ui.fireEvent.click(somnologist);
  ui.fireEvent.click(cardio);
  assert.match(
    report.textContent ?? "",
    /Экспериментальные интервалы дыхательного ритма/,
  );
  assert.match(
    report.textContent ?? "",
    /Диагностированная врачом гипертензияНет данных/,
  );
  assert.match(report.textContent ?? "", /190\/110/);
  assert.match(report.textContent ?? "", /источник не подтверждён/);
  assert.match(report.textContent ?? "", /AASM/);
  assert.doesNotMatch(
    report.textContent ?? "",
    /PRIVATE|private-fixture-ID|private-cycle-id/,
  );
});

test("print report includes current clinical rows, cautious guidance and no identifiers or notes", () => {
  const view = ui.render(
    <NightPrintReport
      night={night}
      journal={journal}
      clinicalAnswers={matched}
    />,
  );
  const report = view.container.querySelector("article")!;
  assert.match(report.textContent ?? "", /Обсудите обследование сна с врачом/);
  assert.match(report.textContent ?? "", /Наблюдения для врача-сомнолога/);
  assert.match(report.textContent ?? "", /Наблюдения для врача-кардиолога/);
  assert.match(report.textContent ?? "", /190\/110/);
  assert.match(report.textContent ?? "", /не исключает апноэ/);
  assert.match(report.textContent ?? "", /10.5664\/jcsm.6506/);
  assert.doesNotMatch(
    report.textContent ?? "",
    /PRIVATE|private-fixture-ID|private-cycle-id/,
  );
});

test("print does not include unrelated night journal and missing answers remain unknown", () => {
  const view = ui.render(
    <NightPrintReport
      night={night}
      journal={{ ...journal, recordingId: "unrelated-private-id" }}
    />,
  );
  const report = view.container.querySelector("article")!;
  assert.doesNotMatch(
    report.textContent ?? "",
    /190\/110|unrelated-private-id|PRIVATE JOURNAL NOTE/,
  );
  assert.match(
    report.textContent ?? "",
    /Взрослый возраст явно не подтверждён/,
  );
  assert.match(report.textContent ?? "", /Не исключает|не исключает апноэ/);
});
