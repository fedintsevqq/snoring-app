import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { after, before, test } from "node:test";
import { createRequire } from "node:module";
import React from "react";
import { JSDOM } from "jsdom";
import type * as TestingLibrary from "@testing-library/react";
let cleanup: typeof TestingLibrary.cleanup;
let fireEvent: typeof TestingLibrary.fireEvent;
let render: typeof TestingLibrary.render;
let screen: typeof TestingLibrary.screen;
let waitFor: typeof TestingLibrary.waitFor;
import type { Recording } from "../src/lib/recordings";

type ReportProps = React.ComponentProps<
  typeof import("../src/app/morning-report").MorningReport
>;
let MorningReport: typeof import("../src/app/morning-report").MorningReport;
const testRequire = createRequire(import.meta.url);
testRequire.extensions[".css"] = () => undefined;

const dom = new JSDOM('<!doctype html><html lang="ru"><body></body></html>', {
  pretendToBeVisual: true,
  url: "https://morning-report.test/",
});
Object.assign(globalThis, {
  window: dom.window,
  document: dom.window.document,
  HTMLElement: dom.window.HTMLElement,
  Node: dom.window.Node,
  Event: dom.window.Event,
  MouseEvent: dom.window.MouseEvent,
  getComputedStyle: dom.window.getComputedStyle.bind(dom.window),
  requestAnimationFrame: dom.window.requestAnimationFrame.bind(dom.window),
  cancelAnimationFrame: dom.window.cancelAnimationFrame.bind(dom.window),
  IS_REACT_ACT_ENVIRONMENT: true,
});
Object.defineProperty(globalThis, "navigator", {
  configurable: true,
  value: dom.window.navigator,
});

before(async () => {
  ({ cleanup, fireEvent, render, screen, waitFor } =
    await import("@testing-library/react"));
  ({ MorningReport } = await import("../src/app/morning-report"));
});

after(() => {
  cleanup();
  dom.window.close();
});

const recording: Recording = {
  id: "ui-night",
  startedAt: Date.parse("2026-12-17T22:30:00Z"),
  endedAt: Date.parse("2026-12-18T06:30:00Z"),
  duration: 8 * 3_600,
  size: 80_000,
  mimeType: "audio/webm",
  status: "ready",
  samples: [],
  snoreAnalysisStatus: "ready",
  snoreAnalysisCoverage: 1,
  snoreModelVersion: "detector-v1",
  snoreAnalysisIntervals: [{ startSecond: 0, endSecond: 8 * 3_600 }],
  snoreEvents: [
    {
      id: "snore-1",
      startSecond: 1_000,
      endSecond: 1_018,
      score: 0.91,
      model: "detector-v1",
    },
  ],
};

const renderReport = (overrides: Partial<ReportProps> = {}) => {
  const onOpen = (
    record: Recording,
    eventId?: string,
    mode?: "play" | "jump",
  ) => {
    opened.push({ id: record.id, eventId, mode });
  };
  const props: ReportProps = {
    recordings: [recording],
    latest: recording,
    audioAvailable: true,
    loading: false,
    onRecord: () => {
      recorded += 1;
    },
    onOpen,
    onJournal: () => {
      journaled += 1;
    },
    onSaveCheckIn: async () => undefined,
    onTrends: () => {
      trended += 1;
    },
    onExport: () => {
      exported += 1;
    },
    ...overrides,
  };
  return render(<MorningReport {...props} />);
};
let opened: Array<{ id: string; eventId?: string; mode?: string }> = [];
let recorded = 0;
let journaled = 0;
let trended = 0;
let exported = 0;

const reset = () => {
  cleanup();
  opened = [];
  recorded = 0;
  journaled = 0;
  trended = 0;
  exported = 0;
};

test("empty, loading, and active-recording states don't suggest a fabricated night", () => {
  reset();
  renderReport({ recordings: [], latest: null, audioAvailable: null });
  assert.ok(screen.getByText(/Пока нет завершённых записей/));
  fireEvent.click(screen.getByRole("button", { name: /Начать первую запись/ }));
  assert.equal(recorded, 1);

  reset();
  renderReport({ recordings: [recording], latest: null, loading: true });
  assert.ok(screen.getByRole("status"));
  assert.ok(screen.getByText(/Загружаем метаданные/));

  reset();
  renderReport({
    recordings: [{ ...recording, id: "active", status: "recording" }],
    latest: null,
  });
  assert.ok(screen.getByText(/Запись ещё идёт/));
  assert.equal(
    screen.queryByRole("button", { name: /Начать первую запись/ }),
    null,
  );
});

test("completed night shows measured summary and doesn't autoplay clips", async () => {
  reset();
  renderReport();
  assert.ok(screen.getByRole("heading", { name: "Итоги ночи" }));
  assert.ok(screen.getByText("Анализ завершён"));
  assert.ok(screen.getByText("8 ч"));
  assert.equal(screen.getAllByText("18 секунд").length, 2);
  assert.ok(screen.getByText(/Это записанное время, не измерение сна/));
  assert.equal(opened.length, 0);
  fireEvent.click(screen.getByRole("button", { name: /Прослушать фрагмент/ }));
  assert.deepEqual(opened[0], {
    id: "ui-night",
    eventId: "snore-1",
    mode: "play",
  });
});

test("known zero events render as zero without a clip or autoplay", () => {
  reset();
  const quiet = { ...recording, id: "quiet-night", snoreEvents: [] };
  renderReport({ recordings: [quiet], latest: quiet });
  assert.ok(screen.getByText("Анализ завершён"));
  assert.equal(screen.getByText("0").textContent, "0");
  assert.ok(screen.getByText(/эпизоды предполагаемого храпа не обнаружены/));
  assert.equal(
    screen.queryByRole("button", { name: /Прослушать фрагмент/ }),
    null,
  );
  assert.equal(opened.length, 0);
});

test("missing audio hides playback clips and preserves unknown quality as a visible status", () => {
  reset();
  renderReport({ audioAvailable: false });
  assert.ok(screen.getByText("Аудио отсутствует"));
  assert.equal(
    screen.queryByRole("button", { name: /Прослушать фрагмент/ }),
    null,
  );
  assert.ok(screen.getByText(/исходное аудио/i));
});

test("all report actions route to the existing app features", () => {
  reset();
  renderReport();
  fireEvent.click(screen.getByRole("button", { name: /Полная запись/ }));
  fireEvent.click(screen.getByRole("button", { name: "Дневник" }));
  fireEvent.click(screen.getByRole("button", { name: "Динамика" }));
  fireEvent.click(screen.getByRole("button", { name: "Экспорт" }));
  assert.equal(opened[0]?.id, "ui-night");
  assert.equal(journaled, 1);
  assert.equal(trended, 1);
  assert.equal(exported, 1);
});

test("optional morning check-in saves only selected fields through the existing callback", async () => {
  reset();
  const saved: {
    value: { recordingId: string; checkIn: Record<string, unknown> } | null;
  } = { value: null };
  renderReport({
    onSaveCheckIn: async (recordingId, checkIn) => {
      saved.value = { recordingId, checkIn };
    },
  });
  fireEvent.click(screen.getByText("Быстрый утренний дневник"));
  fireEvent.change(screen.getByLabelText("Насколько выспались?"), {
    target: { value: "4" },
  });
  fireEvent.change(screen.getByLabelText("Самочувствие после пробуждения"), {
    target: { value: "tired" },
  });
  fireEvent.change(screen.getByLabelText("Положение тела, если известно"), {
    target: { value: "side" },
  });
  fireEvent.change(screen.getByLabelText("Заложенность носа утром"), {
    target: { value: "no" },
  });
  fireEvent.change(screen.getByLabelText("Комментарий, если нужен"), {
    target: { value: "Короткая заметка" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Сохранить отметки" }));
  await waitFor(() => assert.ok(saved.value));
  const result = saved.value;
  assert.ok(result);
  assert.equal(result.recordingId, "ui-night");
  assert.equal(result.checkIn.rested, 4);
  assert.equal(result.checkIn.feeling, "tired");
  assert.equal(result.checkIn.position, "side");
  assert.equal(result.checkIn.congestion, false);
  assert.equal(result.checkIn.comment, "Короткая заметка");
});

test("morning report component contains no autoplay attribute or direct media play call", async () => {
  const source = await readFile(
    new URL("../src/app/morning-report.tsx", import.meta.url),
    "utf8",
  );
  assert.doesNotMatch(source, /\bautoPlay\b|\.play\s*\(/);
});
