import assert from "node:assert/strict";
import { test } from "node:test";
import React from "react";
import { JSDOM } from "jsdom";
import type { Recording } from "../src/lib/recordings";
import type { MorningCheckInPatch } from "../src/components/MorningCheckInPanel";

const dom = new JSDOM(
  '<!doctype html><html lang="ru"><head></head><body></body></html>',
  { pretendToBeVisual: true, url: "https://clinician.test" },
);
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

test("morning check-in starts unanswered, saves only touched false and midpoint, skip never saves", async () => {
  const { render, screen, within } = await import("@testing-library/react");
  const user = (await import("@testing-library/user-event")).default.setup();
  const { MorningCheckInPanel } =
    await import("../src/components/MorningCheckInPanel");
  const saves: MorningCheckInPatch[] = [];
  let skipped = 0;
  const view = render(
    <MorningCheckInPanel
      recordingId="synthetic"
      nightLabel="Ночь 25.12"
      onSave={async (patch) => {
        saves.push(patch);
        return true;
      }}
      onSkip={() => skipped++}
    />,
  );
  try {
    assert.equal(screen.queryAllByRole("radio").length, 0);
    await user.click(screen.getByRole("button", { name: "Ответить" }));
    const groups = screen.getAllByRole("radiogroup");
    assert.equal(groups.length, 3);
    assert.equal(screen.queryAllByRole("radio", { checked: true }).length, 0);
    const save = screen.getByRole("button", { name: "Сохранить ответы" });
    assert.ok(save.matches(":disabled"));
    await user.click(
      within(
        screen.getByRole("radiogroup", { name: "Насколько вы отдохнули?" }),
      ).getByRole("radio", { name: "3" }),
    );
    await user.click(
      within(
        screen.getByRole("radiogroup", {
          name: "Есть головная боль после пробуждения?",
        }),
      ).getByRole("radio", { name: "Нет" }),
    );
    await user.click(save);
    await screen.findByText("Ответы сохранены локально.");
    assert.deepEqual(saves[0].touched, { rested: 3, morningHeadache: false });
    assert.equal(skipped, 0);
    await user.click(
      within(
        screen.getByRole("radiogroup", {
          name: "Просыпались ночью с ощущением удушья?",
        }),
      ).getByRole("radio", { name: "Не знаю" }),
    );
    await user.click(
      screen.getByRole("button", { name: "Пропустить без сохранения" }),
    );
    assert.equal(skipped, 1);
    assert.equal(saves.length, 1);
  } finally {
    view.unmount();
  }
});
test("explicit unknown retry preserves draft, Escape collapses rather than storing answers", async () => {
  const { render, screen, within } = await import("@testing-library/react");
  const user = (await import("@testing-library/user-event")).default.setup();
  const { MorningCheckInPanel } =
    await import("../src/components/MorningCheckInPanel");
  let attempts = 0;
  let last: MorningCheckInPatch | undefined;
  const view = render(
    <MorningCheckInPanel
      recordingId="synthetic"
      nightLabel="Тест"
      configuredKeys={["gaspingOrChoking"]}
      onSave={async (patch) => {
        last = patch;
        return ++attempts > 1;
      }}
      onSkip={() => undefined}
    />,
  );
  try {
    await user.click(screen.getByRole("button", { name: "Ответить" }));
    const unknown = within(screen.getByRole("radiogroup")).getByRole("radio", {
      name: "Не знаю",
    }) as HTMLInputElement;
    await user.click(unknown);
    await user.keyboard("{Escape}");
    assert.equal(
      screen
        .getByRole("button", { name: "Ответить" })
        .getAttribute("aria-expanded"),
      "false",
    );
    assert.equal(attempts, 0);
    await user.click(screen.getByRole("button", { name: "Ответить" }));
    assert.ok(
      (screen.getByRole("radio", { name: "Не знаю" }) as HTMLInputElement)
        .checked,
    );
    await user.click(screen.getByRole("button", { name: "Сохранить ответы" }));
    await screen.findByRole("alert");
    assert.ok(
      (screen.getByRole("radio", { name: "Не знаю" }) as HTMLInputElement)
        .checked,
    );
    await user.click(screen.getByRole("button", { name: "Сохранить ответы" }));
    await screen.findByText("Ответы сохранены локально.");
    assert.deepEqual(last?.touched, { gaspingOrChoking: null });
    assert.equal(attempts, 2);
  } finally {
    view.unmount();
  }
});
test("question settings can turn every question off, no default answer is created", async () => {
  const { render, screen } = await import("@testing-library/react");
  const user = (await import("@testing-library/user-event")).default.setup();
  const { MorningCheckInQuestionSettings, MorningCheckInPanel } =
    await import("../src/components/MorningCheckInPanel");
  let selected: readonly string[] | undefined;
  const view = render(
    <MorningCheckInQuestionSettings
      configuredKeys={["rested"]}
      onSave={async (keys) => {
        selected = keys;
        return true;
      }}
    />,
  );
  try {
    await user.click(
      screen.getByRole("checkbox", { name: "Насколько вы отдохнули?" }),
    );
    await user.click(screen.getByRole("button", { name: "Сохранить вопросы" }));
    await screen.findByText("Настройки вопросов сохранены");
    assert.deepEqual(selected, []);
  } finally {
    view.unmount();
  }
  const hidden = render(
    <MorningCheckInPanel
      recordingId="next"
      nightLabel="Тест"
      configuredKeys={[]}
      onSave={async () => {
        throw new Error("must not save");
      }}
      onSkip={() => undefined}
    />,
  );
  try {
    assert.equal(
      screen.queryByRole("heading", { name: "Утренний чек-ин" }),
      null,
    );
  } finally {
    hidden.unmount();
  }
});
const now = Date.parse("2026-12-27T12:00:00Z");
function fixture(id: string, startedAt: number): Recording {
  return {
    id,
    startedAt,
    endedAt: startedAt + 7200000,
    duration: 7200,
    size: 2048,
    mimeType: "audio/wav",
    status: "ready",
    samples: [],
    bedroomMode: "solo",
    snoreAnalysisStatus: "ready",
    snoreAnalysisCoverage: 1,
    snoreAnalysisModelVersion: "v6.2",
    snoreEvents: [],
    note: "PRIVATE NOTE",
  };
}
test("period panel switches 7/30/90 and prints one local sanitized snapshot, no automatic print", async () => {
  const { render, screen, within, waitFor } =
    await import("@testing-library/react");
  const user = (await import("@testing-library/user-event")).default.setup();
  const { PeriodClinicalReportPanel, PERIOD_CLINICAL_PRINT_SELECTOR } =
    await import("../src/components/PeriodClinicalReportPanel");
  const { serializePrintReport } =
    await import("../src/lib/mobile-print-report");
  const records = [
    fixture("PRIVATE_ID", now - 2 * 86400000),
    fixture("older", now - 20 * 86400000),
    fixture("oldest", now - 60 * 86400000),
  ];
  let html = "";
  let prints = 0;
  const view = render(
    <PeriodClinicalReportPanel
      recordings={records}
      journals={{}}
      nowMs={now}
      timeZone="UTC"
      healthReadState="ready"
      healthByRecording={{}}
      onPrint={(selector) => {
        assert.equal(selector, PERIOD_CLINICAL_PRINT_SELECTOR);
        prints++;
        html = serializePrintReport(
          document.querySelector<HTMLElement>(selector)!,
        );
      }}
    />,
  );
  try {
    const group = screen.getByRole("group", { name: "Период отчёта" });
    assert.equal(
      within(group)
        .getByRole("button", { name: "7 дней" })
        .getAttribute("aria-pressed"),
      "true",
    );
    assert.equal(prints, 0);
    await user.click(within(group).getByRole("button", { name: "30 дней" }));
    assert.equal(
      within(group)
        .getByRole("button", { name: "30 дней" })
        .getAttribute("aria-pressed"),
      "true",
    );
    await user.click(within(group).getByRole("button", { name: "90 дней" }));
    assert.equal(
      within(group)
        .getByRole("button", { name: "90 дней" })
        .getAttribute("aria-pressed"),
      "true",
    );
    assert.equal(prints, 0);
    await user.click(
      screen.getByRole("button", { name: "Печатный отчёт за период" }),
    );
    await waitFor(() => assert.equal(prints, 1));
    assert.match(html, /2026-09-29/);
    assert.match(html, /90 календарных дат/);
    assert.match(html, /Это не диагноз/);
    assert.match(html, /Apple Health/);
    assert.doesNotMatch(html, /PRIVATE_ID|PRIVATE NOTE|<audio|<script/);
    assert.equal(document.querySelector(PERIOD_CLINICAL_PRINT_SELECTOR), null);
  } finally {
    view.unmount();
  }
});
test("print waits during local health read and empty period cannot print", async () => {
  const { render, screen } = await import("@testing-library/react");
  const { PeriodClinicalReportPanel } =
    await import("../src/components/PeriodClinicalReportPanel");
  const records = [fixture("night", now - 86400000)];
  const view = render(
    <PeriodClinicalReportPanel
      recordings={records}
      journals={{}}
      nowMs={now}
      timeZone="UTC"
      healthReadState="loading"
    />,
  );
  try {
    assert.ok(
      screen
        .getByRole("button", { name: "Печатный отчёт за период" })
        .matches(":disabled"),
    );
    assert.ok(screen.getByText("Читаем локальные сводки приборов…"));
    view.rerender(
      <PeriodClinicalReportPanel
        recordings={[]}
        journals={{}}
        nowMs={now}
        timeZone="UTC"
        healthReadState="ready"
      />,
    );
    assert.ok(
      screen
        .getByRole("button", { name: "Печатный отчёт за период" })
        .matches(":disabled"),
    );
  } finally {
    view.unmount();
  }
});

test("explicit local health read is bounded and stale results discarded when recordings change", async () => {
  const { render, screen, waitFor, act } =
    await import("@testing-library/react");
  const user = (await import("@testing-library/user-event")).default.setup();
  const { PeriodClinicalReportWithLocalHealth, selectPeriodHealthNights } =
    await import("../src/components/PeriodClinicalReportWithLocalHealth");
  const active = fixture("first", now - 86400000);
  const next = fixture("next", now - 2 * 86400000);
  const outside = fixture("outside", now - 100 * 86400000);
  const selected = selectPeriodHealthNights(
    [active, next, outside, { ...active, id: "ongoing", status: "recording" }],
    now,
    "UTC",
  );
  assert.deepEqual(
    selected.nights.map((r) => r.id),
    ["first", "next"],
  );
  const large = Array.from({ length: 190 }, (_, i) =>
    fixture(`fixture-${i}`, now - 86400000 + i * 1000),
  );
  assert.equal(selectPeriodHealthNights(large, now, "UTC").nights.length, 180);
  const calls: string[] = [];
  let resolveFirst!: (value: []) => void;
  const firstRead = new Promise<[]>((resolve) => {
    resolveFirst = resolve;
  });
  const reader = async (night: Recording) => {
    calls.push(night.id);
    if (night.id === "first") return firstRead;
    return [];
  };
  const props = {
    journals: {},
    nowMs: now,
    timeZone: "UTC",
    readSummaries: reader,
  };
  const view = render(
    <PeriodClinicalReportWithLocalHealth
      {...props}
      recordings={[active, next, outside]}
    />,
  );
  try {
    assert.deepEqual(calls, []);
    await user.click(
      screen.getByRole("button", {
        name: "Добавить сохранённые измерения устройств",
      }),
    );
    await waitFor(() => assert.deepEqual(calls, ["first"]));
    view.rerender(
      <PeriodClinicalReportWithLocalHealth {...props} recordings={[next]} />,
    );
    await act(async () => {
      resolveFirst([]);
      await firstRead;
    });
    assert.deepEqual(
      calls,
      ["first"],
      "stale sequential read must not continue",
    );
    assert.ok(screen.getByText("Сводки ещё не загружены в отчёт."));
    await user.click(
      screen.getByRole("button", {
        name: "Добавить сохранённые измерения устройств",
      }),
    );
    await waitFor(() => assert.deepEqual(calls, ["first", "next"]));
    await screen.findByRole("button", {
      name: "Обновить сохранённые измерения устройств",
    });
  } finally {
    view.unmount();
  }
});

test("mismatched local device summary exposes read error instead of attaching unrelated health data", async () => {
  const { render, screen } = await import("@testing-library/react");
  const user = (await import("@testing-library/user-event")).default.setup();
  const { PeriodClinicalReportWithLocalHealth } =
    await import("../src/components/PeriodClinicalReportWithLocalHealth");
  const record = fixture("night", now - 86400000);
  const view = render(
    <PeriodClinicalReportWithLocalHealth
      recordings={[record]}
      journals={{}}
      nowMs={now}
      timeZone="UTC"
      readSummaries={async () => [
        {
          source: "apple-health",
          window: {
            startMs: record.startedAt - 1000,
            endMs: record.endedAt!,
            approximate: false,
          },
          importedAt: now,
          state: "available",
          truncated: false,
          observationCount: 0,
          counts: {},
          missingKinds: [],
          failedKinds: [],
          originCounts: { watch: 0, other: 0, unknown: 0 },
          firstMs: record.startedAt,
          lastMs: record.startedAt,
          numeric: {},
        },
      ]}
    />,
  );
  try {
    await user.click(
      screen.getByRole("button", {
        name: "Добавить сохранённые измерения устройств",
      }),
    );
    await screen.findByText(/Не прочитано: 1/);
    assert.ok(screen.getByText(/Часть сводок приборов прочитать не удалось/));
  } finally {
    view.unmount();
  }
});
