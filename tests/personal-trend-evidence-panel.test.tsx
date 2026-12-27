import assert from "node:assert/strict";
import { after, test } from "node:test";
import { JSDOM } from "jsdom";
import React from "react";
import type { NightInput } from "../src/lib/personal-trends";
const dom = new JSDOM('<!doctype html><html lang="ru"><body></body></html>', {
  pretendToBeVisual: true,
  url: "https://personal.local/",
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
  import("../src/components/PersonalTrendEvidencePanel"),
]);
after(async () => {
  (await ui)[0].cleanup();
  dom.window.close();
});
const asOf = Date.parse("2026-03-31T23:59:59Z");
function row(day: number, exercise?: boolean): NightInput {
  const startedAt = Date.UTC(2026, 2, day, 12),
    id = `night-${day}`,
    duration = day > 7 ? 7 * 3600 : 6 * 3600;
  return {
    recording: {
      id,
      startedAt,
      endedAt: startedAt + duration * 1000,
      duration,
      status: "ready",
      bedroomMode: "solo",
      snoreAnalysisStatus: "ready",
      snoreAnalysisCoverage: 1,
      snoreAnalysisModelVersion: "v6.2",
      snoreEvents: [
        {
          id: "marker",
          startSecond: 2,
          endSecond: 7,
          score: 0.8,
          model: "v6.2",
        },
      ],
    },
    ...(exercise === undefined
      ? {}
      : {
          diary: {
            recordingId: id,
            evidenceVersion: "diary-confirmed-v1",
            confirmedHabit: { eveningExercise: exercise },
          },
        }),
  };
}
test("empty or short Today panel never invents personal baseline or comparative difference", async () => {
  const [{ render, screen }, { PersonalTrendEvidencePanel }] = await ui;
  const view = render(
    <PersonalTrendEvidencePanel
      nights={[]}
      timeZone="UTC"
      asOf={asOf}
      onOpenNight={() => {}}
      variant="today"
    />,
  );
  try {
    assert.ok(screen.getByText(/Пока нет подходящей записи/));
    assert.equal(screen.queryByText(/Ваша медиана за предыдущие ночи/), null);
    view.rerender(
      <PersonalTrendEvidencePanel
        nights={[row(1), row(2)]}
        timeZone="UTC"
        asOf={asOf}
        onOpenNight={() => {}}
        variant="today"
      />,
    );
    assert.ok(screen.getByText(/нужно не менее семи/));
    assert.equal(screen.queryByText(/Разница с личной медианой/), null);
    assert.equal(screen.queryByText("Сравнить привычки до и после"), null);
  } finally {
    view.unmount();
  }
});
test("Today baseline renders source and units with link to exact observed night", async () => {
  const [
    { render, screen, fireEvent, within },
    { PersonalTrendEvidencePanel },
  ] = await ui;
  const opened: string[] = [];
  const rows = Array.from({ length: 8 }, (_, i) => row(i + 1));
  const view = render(
    <PersonalTrendEvidencePanel
      nights={rows}
      timeZone="UTC"
      asOf={asOf}
      onOpenNight={(id) => opened.push(id)}
      variant="today"
    />,
  );
  try {
    assert.ok(screen.getByText(/Ваша медиана за предыдущие ночи/));
    assert.ok(screen.getByText(/Локальные отметки модели v6.2/));
    const details = screen.getByText(
      "Из каких записей получено наблюдение",
    ).parentElement!;
    fireEvent.click(screen.getByText("Из каких записей получено наблюдение"));
    const button = within(details).getByRole("button", {
      name: "Открыть ночь 08.03.2026",
    });
    fireEvent.click(button);
    assert.deepEqual(opened, ["night-8"]);
    assert.match(details.textContent ?? "", /покрытие 100%/);
  } finally {
    view.unmount();
  }
});
test("Dynamics comparison requires explicit source/date, shows matched evidence without causal claim", async () => {
  const [{ render, screen, fireEvent }, { PersonalTrendEvidencePanel }] =
    await ui;
  const rows = Array.from({ length: 14 }, (_, i) => row(i + 1, i >= 7));
  const opened: string[] = [];
  const view = render(
    <PersonalTrendEvidencePanel
      nights={rows}
      timeZone="UTC"
      asOf={asOf}
      onOpenNight={(id) => opened.push(id)}
    />,
  );
  try {
    fireEvent.change(screen.getByLabelText("Показатель личной динамики"), {
      target: { value: "recordedHours" },
    });
    fireEvent.click(screen.getByText("Сравнить привычки до и после"));
    const compare = screen.getByRole("button", {
      name: "Сравнить периоды",
    }) as HTMLButtonElement;
    assert.equal(compare.disabled, true);
    fireEvent.change(screen.getByLabelText("Первый день после изменения"), {
      target: { value: "2026-03-08" },
    });
    assert.equal(compare.disabled, true);
    fireEvent.change(screen.getByLabelText("Сопоставимый источник"), {
      target: { value: "local:recording-duration-v1" },
    });
    assert.equal(compare.disabled, false);
    fireEvent.click(compare);
    assert.ok(screen.getByText(/Сопоставимые пары: 7 из 7/));
    assert.ok(screen.getByText("Медиана парных разниц"));
    assert.ok(
      screen.getByText(
        /Нельзя заключить, что изменение привычки вызвало разницу/,
      ),
    );
    fireEvent.change(screen.getByLabelText("Дней в каждом периоде"), {
      target: { value: "14" },
    });
    assert.equal(screen.queryByText("Медиана парных разниц"), null);
  } finally {
    view.unmount();
  }
});
