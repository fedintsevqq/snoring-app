import assert from "node:assert/strict";
import { afterEach, before, test } from "node:test";
import React from "react";
import { JSDOM } from "jsdom";
import type { HealthDeviceSummary } from "../src/lib/health-device-sync";
import type { Recording } from "../src/lib/recordings";
import { serializePrintReport } from "../src/lib/mobile-print-report";

const dom = new JSDOM("<!doctype html><html lang='ru'><body></body></html>", {
  pretendToBeVisual: true,
  url: "https://health-print-fixture.test/",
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
let NightPrintReport: typeof import("../src/app/night-print-report").NightPrintReport;
let PrintNightReportButton: typeof import("../src/app/night-print-report").PrintNightReportButton;
before(async () => {
  ui = await import("@testing-library/react");
  ({ NightPrintReport, PrintNightReportButton } =
    await import("../src/app/night-print-report"));
});
afterEach(() => ui.cleanup());
const start = 1720000000000;
const night: Recording = {
  id: "private-night-id",
  startedAt: start,
  endedAt: start + 120000,
  duration: 120,
  size: 0,
  mimeType: "audio/webm",
  status: "ready",
  samples: [],
  note: "PRIVATE NOTE",
};
const base: HealthDeviceSummary = {
  source: "apple-health",
  window: { startMs: start, endMs: start + 120000, approximate: true },
  importedAt: start + 200000,
  state: "partial",
  truncated: true,
  observationCount: 6,
  counts: { heartRate: 2, spo2: 1, sleepStage: 2, breathingDisturbances: 1 },
  missingKinds: ["respiratoryRate"],
  failedKinds: ["respiratoryRate"],
  originCounts: { watch: 4, other: 1, unknown: 1 },
  firstMs: start,
  lastMs: start + 100000,
  numeric: {
    heartRate: { count: 2, min: 60, max: 72, mean: 66 },
    spo2: { count: 1, min: 97, max: 97, mean: 97 },
    breathingDisturbances: { count: 1, min: 2.5, max: 2.5, mean: 2.5 },
  },
};
const pair: HealthDeviceSummary = {
  source: "health-connect",
  window: { ...base.window, approximate: false },
  importedAt: base.importedAt,
  state: "available",
  truncated: false,
  observationCount: 3,
  counts: { respiratoryRate: 1, bloodPressure: 2 },
  missingKinds: ["heartRate", "spo2", "sleepStage"],
  failedKinds: [],
  originCounts: { watch: 1, other: 2, unknown: 0 },
  firstMs: start,
  lastMs: start + 100000,
  numeric: { respiratoryRate: { count: 1, min: 14, max: 14, mean: 14 } },
  bloodPressure: {
    count: 2,
    systolic: { min: 110, max: 130 },
    diastolic: { min: 70, max: 85 },
  },
};
const report = () => document.querySelector(".night-print-report")!;
const content = () => report().textContent?.replace(/\s+/g, " ") ?? "";

test("health print describes Apple Health and Health Connect aggregated metrics separately with uncertainty", () => {
  ui.render(<NightPrintReport night={night} healthSummaries={[base, pair]} />);
  const section = report().querySelector(
    '[aria-label="Импортированные данные здоровья"]',
  );
  assert.ok(section);
  const text = section.textContent?.replace(/\s+/g, " ") ?? "";
  assert.match(text, /Apple Health/);
  assert.match(text, /Health Connect/);
  assert.match(text, /расчётный интервал/i);
  assert.match(text, /неполные данные/i);
  assert.match(text, /ограничен лимитом/i);
  assert.match(text, /Пульс.*2 измерения.*60–72.*66 уд\/мин/);
  assert.match(text, /SpO₂.*1 измерение.*97.*%/);
  assert.match(text, /Стадии сна.*2 интервала.*не.*длительность/i);
  assert.match(text, /Частота дыхания.*1 измерение.*14.*в мин/);
  assert.match(text, /2 пары.*110–130.*70–85.*мм рт. ст./);
  assert.match(text, /Нарушения дыхания Apple.*1 измерение.*2,5.*не AHI/i);
  assert.match(text, /Нет сохранённых данных.*Частота дыхания/);
  assert.match(text, /Ошибка чтения.*Частота дыхания/);
  assert.match(text, /не непрерывн.*не.*диагноз/i);
});

test("print button passes current aggregate imports and keeps existing clinical answers", async () => {
  let captured = "";
  const oldPrint = dom.window.print;
  dom.window.print = () => {
    captured = content();
  };
  const view = ui.render(
    <PrintNightReportButton
      night={night}
      healthSummaries={[base]}
      clinicalAnswers={{
        adultConfirmed: true,
        excessiveDaytimeSleepiness: true,
        habitualLoudSnoring: true,
        physicianDiagnosedHypertension: true,
      }}
    />,
  );
  try {
    ui.fireEvent.click(
      ui.screen.getByRole("button", { name: "Печатный отчёт для сомнолога" }),
    );
    assert.match(captured, /Apple Health/);
    assert.match(captured, /Обсудите обследование сна с врачом/);
    view.rerender(
      <PrintNightReportButton night={night} healthSummaries={[pair]} />,
    );
    ui.fireEvent.click(
      ui.screen.getByRole("button", { name: "Печатный отчёт для сомнолога" }),
    );
    assert.match(captured, /Health Connect/);
    assert.doesNotMatch(captured, /2,5|Обсудите обследование сна с врачом/);
  } finally {
    dom.window.print = oldPrint;
  }
});

test("empty or invalid health aggregates are labeled missing, never output NaN or raw/private fields", () => {
  const privateSummary = {
    ...base,
    recordingId: "PRIVATE TRACK ID",
    samples: [{ value: "PRIVATE RAW VALUE" }],
    numeric: { heartRate: { count: 2, min: NaN, max: Infinity, mean: NaN } },
    counts: { heartRate: 2 },
  } as HealthDeviceSummary;
  const view = ui.render(
    <NightPrintReport night={night} healthSummaries={[privateSummary]} />,
  );
  const html = serializePrintReport(report() as HTMLElement);
  assert.match(html, /Apple Health/);
  assert.match(html, /нет данных/i);
  assert.doesNotMatch(
    html,
    /NaN|Infinity|PRIVATE|private-night-id|<script|<iframe/,
  );
  view.rerender(<NightPrintReport night={night} healthSummaries={[]} />);
  assert.match(
    content(),
    /Данные Apple Health и Health Connect не импортированы/,
  );
});

test("health summary with mismatched night window is not included in another night's report", () => {
  const stale = {
    ...base,
    window: { startMs: start - 1000, endMs: start + 119000, approximate: true },
  };
  ui.render(<NightPrintReport night={night} healthSummaries={[stale]} />);
  const section = report().querySelector(
    '[aria-label="Импортированные данные здоровья"]',
  )!;
  assert.match(section.textContent ?? "", /актуальный интервал не подтверждён/);
  assert.doesNotMatch(section.textContent ?? "", /60–72|2,5|6 образцов/);
});
