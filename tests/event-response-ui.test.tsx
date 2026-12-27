import assert from "node:assert/strict";
import { afterEach, before, test } from "node:test";
import React from "react";
import { JSDOM } from "jsdom";
import type { Recording, SnoreEvent } from "../src/lib/recordings";

const dom = new JSDOM("<!doctype html><html lang='ru'><body></body></html>", {
  pretendToBeVisual: true,
  url: "https://event-response.test/",
});
Object.assign(globalThis, {
  window: dom.window,
  document: dom.window.document,
  HTMLElement: dom.window.HTMLElement,
  Node: dom.window.Node,
  Event: dom.window.Event,
  getComputedStyle: dom.window.getComputedStyle.bind(dom.window),
  IS_REACT_ACT_ENVIRONMENT: true,
});
Object.defineProperty(globalThis, "navigator", {
  configurable: true,
  value: dom.window.navigator,
});
let render: typeof import("@testing-library/react").render;
let screen: typeof import("@testing-library/react").screen;
let within: typeof import("@testing-library/react").within;
let cleanup: typeof import("@testing-library/react").cleanup;
let EventResponse: typeof import("../src/components/EventResponse").EventResponse;
before(async () => {
  ({ render, screen, within, cleanup } =
    await import("@testing-library/react"));
  ({ EventResponse } = await import("../src/components/EventResponse"));
});
afterEach(() => cleanup());

const startedAt = 1720000000000;
function event(
  startSecond: number,
  patch: Partial<SnoreEvent> = {},
): SnoreEvent {
  return {
    id: String(startSecond),
    startSecond,
    endSecond: startSecond + 2,
    score: 0.9,
    model: "fixture",
    ...patch,
  };
}
function night(patch: Partial<Recording> = {}): Recording {
  return {
    id: "synthetic-night",
    startedAt,
    endedAt: startedAt + 192000,
    status: "ready",
    duration: 192,
    size: 0,
    mimeType: "audio/webm",
    samples: [],
    cardioRms: Array<number>(192).fill(0.001),
    snoreEvents: [event(40)],
    biometrics: Array.from({ length: 192 }, (_, i) => ({
      timestamp: startedAt + i * 1000,
      heartRate: i >= 42 && i < 102 ? 66 : 60,
      spo2: i >= 52 && i < 72 ? 95 : 98,
      motion: 0,
    })),
    ...patch,
  };
}
const regionName = "Пульс и SpO₂ около эпизодов храпа";
const report = () => screen.getByRole("region", { name: regionName });
const text = () => report().textContent?.replace(/\s+/g, " ") ?? "";
function assertNoCurves() {
  assert.equal(within(report()).queryAllByRole("img").length, 0);
  assert.equal(
    within(report()).queryByRole("heading", { name: /Тихие участки/ }),
    null,
  );
  assert.doesNotMatch(text(), /Пульс \d+,\d+ →|площадь снижения/);
}
function assertDisclaimer() {
  assert.match(text(), /Расчёты выполняются локально/);
  assert.match(
    text(),
    /не доказывает причину изменений и не устанавливает диагноз/,
  );
}

test("rendered valid episode and quiet control show numeric estimates and explanatory labels", () => {
  render(<EventResponse recording={night()} />);
  assert.ok(
    within(report()).getByRole("heading", {
      name: "ChronoSense · Пульс и SpO₂ около храпа",
    }),
  );
  assert.match(text(), /подошло 1 из 1 своих эпизодов/);
  assert.match(text(), /30 с до начала и 60 с после конца/);
  assert.match(text(), /Пульс 60,0 → 66,0 уд\/мин \(\+6,0\)/);
  assert.match(text(), /SpO₂ 98,0 → 97,0 % \(-1,0\)/);
  assert.match(text(), /среднем около 20,0 с, площадь снижения 60,0/);
  assert.match(text(), /пульс 100,0 \/ 100,0%, SpO₂ 100,0 \/ 100,0%/);
  assert.ok(
    within(report()).getByRole("heading", {
      name: "Тихие участки той же ночи · 1",
    }),
  );
  assert.match(text(), /Движение измерено в 100,0% секунд/);
  assert.match(text(), /Пульс 60,0 → 60,0 уд\/мин \(0,0\)/);
  assert.match(text(), /не клиническая гипоксическая нагрузка/);
  assert.match(text(), /Пунктир — тихие участки/);
  assertDisclaimer();
});

test("both SVG charts have unique accessible names, valid curves, axes and reference styles", () => {
  render(<EventResponse recording={night()} />);
  for (const title of ["Пульс, уд/мин", "SpO₂, процентные пункты"]) {
    const chart = within(report()).getByRole("img", {
      name: `${title} относительно среднего до эпизода`,
    });
    assert.equal(chart.getAttribute("viewBox"), "0 0 320 94");
    assert.match(chart.textContent ?? "", /−30 с/);
    assert.match(chart.textContent ?? "", /эпизод/);
    assert.match(chart.textContent ?? "", /\+60 с/);
    const actual = chart.querySelector('path[stroke="#74e3cd"]');
    const control = chart.querySelector('path[stroke="#ffcf89"]');
    assert.ok(actual);
    assert.ok(control);
    assert.equal(actual.getAttribute("stroke-dasharray"), null);
    assert.equal(control.getAttribute("stroke-dasharray"), "4 3");
    for (const curve of [actual, control]) {
      const d = curve.getAttribute("d") ?? "";
      assert.doesNotMatch(d, /NaN|Infinity|undefined/);
      assert.equal(
        (d.match(/M/g) ?? []).length,
        2,
        "pre/post series must be visually separated",
      );
      assert.equal((d.match(/[ML]/g) ?? []).length, 90);
    }
  }
  assert.equal(within(report()).getAllByRole("img").length, 2);
});

test("no recordings or event data render empty report without invented numeric measurements", () => {
  render(
    <EventResponse
      recording={night({
        duration: 0,
        endedAt: startedAt,
        snoreEvents: [],
        cardioRms: [],
        biometrics: [],
      })}
    />,
  );
  assert.match(text(), /подошло 0 из 0 своих эпизодов/);
  assert.doesNotMatch(text(), /Исключено:/);
  assert.match(text(), /Нужны данные пульса и SpO₂/);
  assertNoCurves();
  assertDisclaimer();
});

for (const [name, patch] of [
  ["missing biometrics", { biometrics: undefined }],
  [
    "only heart rate",
    {
      biometrics: night().biometrics!.map(({ timestamp, heartRate }) => ({
        timestamp,
        heartRate,
      })),
    },
  ],
  [
    "only oxygen",
    {
      biometrics: night().biometrics!.map(({ timestamp, spo2 }) => ({
        timestamp,
        spo2,
      })),
    },
  ],
  [
    "six-second sampling gap",
    { biometrics: night().biometrics!.filter((_, i) => i % 6 === 0) },
  ],
] as const) {
  test(`partial data (${name}) shows sparse exclusion without zero substitutes`, () => {
    render(<EventResponse recording={night(patch)} />);
    assert.match(text(), /подошло 0 из 1 своих эпизодов/);
    assert.match(text(), /пробелы в биометрии — 1/);
    assertNoCurves();
    assertDisclaimer();
  });
}

test("observed coverage discloses interpolation on regularly sampled wearable measurements", () => {
  const biometrics = night().biometrics!.filter((_, i) => i % 5 === 0);
  render(<EventResponse recording={night({ biometrics })} />);
  assert.match(text(), /подошло 1 из 1 своих эпизодов/);
  assert.match(text(), /пульс 20,0 \/ 20,0%, SpO₂ 20,0 \/ 20,0%/);
  assert.doesNotMatch(text(), /пульс 100,0 \/ 100,0%/);
  assert.match(text(), /Движение измерено в 20,0% секунд/);
  assert.match(text(), /Пропущенные секунды оцениваются/);
  assert.match(text(), /значения до и после эпизода не смешиваются/);
  assertDisclaimer();
});

test("unavailable control retains episode charts but visually and textually omits comparator", () => {
  const biometrics = night().biometrics!.map(
    ({ timestamp, heartRate, spo2 }) => ({ timestamp, heartRate, spo2 }),
  );
  render(<EventResponse recording={night({ biometrics })} />);
  assert.match(text(), /подошло 1 из 1 своих эпизодов/);
  assert.ok(
    within(report()).getByRole("heading", {
      name: "Тихие участки той же ночи · 0",
    }),
  );
  assert.match(text(), /Нет полных 90-секундных тихих участков/);
  assert.doesNotMatch(text(), /Пунктир — тихие участки|Движение измерено в/);
  for (const chart of within(report()).getAllByRole("img")) {
    assert.ok(chart.querySelector('path[stroke="#74e3cd"]'));
    assert.equal(chart.querySelector('path[stroke="#ffcf89"]'), null);
  }
  assertDisclaimer();
});

test("partner consent selection rerenders totals and hides or restores comparison", () => {
  const view = render(
    <EventResponse
      recording={night({
        bedroomMode: "partner",
        snoreEvents: [event(40, { speakerLabel: "likely_user" })],
      })}
    />,
  );
  assert.match(text(), /подошло 0 из 0 своих эпизодов/);
  assert.match(text(), /учитываются только эпизоды, подтверждённые как свои/);
  assertNoCurves();
  for (const speakerLabel of ["unknown", "partner"] as const) {
    view.rerender(
      <EventResponse
        recording={night({
          bedroomMode: "partner",
          snoreEvents: [event(40, { speakerLabel })],
        })}
      />,
    );
    assert.match(text(), /подошло 0 из 0 своих эпизодов/);
    assertNoCurves();
  }
  view.rerender(
    <EventResponse
      recording={night({
        bedroomMode: "partner",
        snoreEvents: [event(40, { speakerLabel: "user" })],
      })}
    />,
  );
  assert.match(text(), /подошло 1 из 1 своих эпизодов/);
  assert.equal(within(report()).getAllByRole("img").length, 2);
  view.rerender(<EventResponse recording={night({ bedroomMode: "solo" })} />);
  assert.doesNotMatch(text(), /При записи вдвоём/);
  assert.match(text(), /подошло 1 из 1 своих эпизодов/);
});

test("ABPM cuff at exact protection boundary excludes episode and rerender just outside restores it", () => {
  const abpm = {
    sleepStart: startedAt,
    sleepEnd: startedAt + 192000,
    readings: [{ timestamp: startedAt + 162000, sys: 110, dia: 70 }],
  };
  const view = render(<EventResponse recording={night({ abpm })} />);
  assert.match(text(), /замер СМАД \(запас ±60 с\) — 1/);
  assertNoCurves();
  view.rerender(
    <EventResponse
      recording={night({
        abpm: {
          ...abpm,
          readings: [
            { ...abpm.readings[0], timestamp: abpm.readings[0].timestamp + 1 },
          ],
        },
      })}
    />,
  );
  assert.match(text(), /подошло 1 из 1 своих эпизодов/);
  assert.equal(within(report()).getAllByRole("img").length, 2);
  assert.match(text(), /Тихие участки той же ночи · 0/);
});

test("edge and overlap exclusions are exposed as separate human-readable reasons", () => {
  const view = render(
    <EventResponse recording={night({ snoreEvents: [event(5)] })} />,
  );
  assert.match(text(), /границы записи — 1, соседние события — 0/);
  assertNoCurves();
  view.rerender(
    <EventResponse
      recording={night({
        snoreEvents: [event(40), event(70, { speakerLabel: "partner" })],
      })}
    />,
  );
  assert.match(text(), /границы записи — 0, соседние события — 1/);
  assertNoCurves();
});

test("discontinuous audio clock never shows trustworthy comparison and fresh data clears guard", () => {
  const view = render(<EventResponse recording={night()} />);
  assert.equal(within(report()).getAllByRole("img").length, 2);
  for (const patch of [
    { audioClockDiscontinuous: true },
    { endedAt: startedAt + 220000 },
  ]) {
    view.rerender(<EventResponse recording={night(patch)} />);
    assert.match(
      text(),
      /Сравнение недоступно: таймлайн аудио не совпадает с временем биометрических измерений/,
    );
    assert.match(text(), /подошло 0 из 1 своих эпизодов/);
    assert.doesNotMatch(text(), /Исключено:|Нужны данные пульса/);
    assertNoCurves();
    assertDisclaimer();
  }
  view.rerender(<EventResponse recording={night()} />);
  assert.doesNotMatch(text(), /Сравнение недоступно/);
  assert.equal(within(report()).getAllByRole("img").length, 2);
});

test("negative pulse delta and positive oxygen delta are formatted without clinical interpretation", () => {
  const biometrics = night().biometrics!.map((sample, i) => ({
    ...sample,
    heartRate: i >= 42 && i < 102 ? 60 : 66,
    spo2: i >= 42 && i < 102 ? 98 : 97,
  }));
  render(<EventResponse recording={night({ biometrics })} />);
  assert.match(text(), /Пульс 66,0 → 60,0 уд\/мин \(-6,0\)/);
  assert.match(text(), /SpO₂ 97,0 → 98,0 % \(\+1,0\)/);
  assert.match(text(), /около 0,0 с, площадь снижения 0,0/);
  assertDisclaimer();
});
