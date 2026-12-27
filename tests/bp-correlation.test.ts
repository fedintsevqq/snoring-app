import assert from "node:assert/strict";
import { test } from "node:test";
import {
  correlateBP,
  isValidVitals,
  meanPressure,
  type BPObservation,
} from "../src/lib/bp-correlation";

test("АД и ЧСС допускают граничные целые значения, отдельный пульс и отметку о приёме", () => {
  for (const value of [
    {},
    { hr: 30 },
    { hr: 220 },
    { medication: false },
    { sys: 60, dia: 30 },
    { sys: 260, dia: 160, hr: 70, medication: true },
  ])
    assert.ok(isValidVitals(value));
  for (const value of [
    null,
    [],
    { sys: 120 },
    { dia: 80 },
    { sys: 90, dia: 90 },
    { sys: 90, dia: 95 },
    { sys: 59, dia: 30 },
    { sys: 261, dia: 80 },
    { sys: 120, dia: 29 },
    { sys: 180, dia: 161 },
    { sys: 120.5, dia: 80 },
    { sys: 120, dia: 80.5 },
    { hr: 29 },
    { hr: 221 },
    { hr: NaN },
    { hr: Infinity },
    { hr: 70.5 },
    { hr: "70" },
    { medication: 1 },
    { comment: "" },
  ])
    assert.equal(isValidVitals(value), false, JSON.stringify(value));
});

function observations(): BPObservation[] {
  return Array.from({ length: 6 }, (_, i) => ({
    date: "2026-01-0" + (i + 1),
    morning: { sys: 120 + i, dia: 80 },
    evening: { sys: 110 + 3 * i, dia: 75 },
    hr: 60 + i,
    night: {
      index: null,
      baseline: null,
      delta: null,
      mfccShift: null,
      acoustics: null,
      cycles: null,
      confirmedCycles: null,
      cyclesPerHour: null,
    },
  }));
}

test("Для сравнения нужны пять разных дат с корректным утренним давлением", () => {
  const rows = observations();
  rows[4].morning = { sys: 120 };
  rows[5].morning = { sys: 130, dia: 80, hr: 221 };
  assert.deepEqual(correlateBP([...rows, ...rows]), {
    mode: "insufficient",
    count: 4,
    insights: [],
  });
});

test("Ridge учитывает изменение за ночь при пяти парах и переходит к утреннему АД при четырёх", () => {
  const rows = observations();
  delete rows[0].evening;
  const paired = correlateBP(rows);
  assert.equal(paired.mode, "rise");
  assert.equal(paired.count, 5);
  assert.match(
    paired.insights[0],
    /Ночной пульс.*отрицательная.*изменением верхнего/,
  );
  rows[1].evening = { sys: 100, dia: 110 };
  const morning = correlateBP(rows);
  assert.equal(morning.mode, "morning");
  assert.equal(morning.count, 6);
  assert.match(
    morning.insights[0],
    /Ночной пульс.*положительная.*уровнем верхнего/,
  );
});

test("Ridge разделяет вес между совпадающими признаками и отбрасывает признаки с менее чем пятью наблюдениями", () => {
  const rows = observations();
  rows.forEach((row, i) => {
    row.morning = { sys: 120, dia: 80 + i * 2 };
    row.evening = { sys: 110, dia: 75 };
    row.night.mfccShift = i;
    row.spo2 = i < 4 ? 98 - i : undefined;
  });
  const result = correlateBP(rows);
  assert.equal(result.insights.length, 2);
  assert.ok(result.insights.some((line) => line.includes("MFCC")));
  assert.ok(result.insights.some((line) => line.includes("Ночной пульс")));
  for (const line of result.insights)
    assert.match(line, /положительная.*изменением нижнего/);
  for (const row of rows) row.morning = { sys: 120, dia: 80 };
  assert.match(correlateBP(rows).insights[0], /не удалось выделить связь/);
});

test("Повторный замер требует двух полных пар и интервала ровно в минуту", () => {
  const first = { sys: 120, dia: 80 };
  const pair = { ...first, time: "23:59", sys2: 125, dia2: 77, time2: "00:00" };
  assert.deepEqual(meanPressure(first), first);
  assert.deepEqual(meanPressure({ ...first, time: "08:00" }), first);
  assert.deepEqual(meanPressure(pair), { sys: 122.5, dia: 78.5 });
  assert.equal(meanPressure({ hr: 65 }), null);
  for (const bad of [
    { time: "08:00" },
    { ...first, time: "7:00" },
    { ...pair, sys: undefined },
    { ...pair, time: undefined },
    { ...pair, time2: undefined },
    { ...pair, sys2: undefined },
    { ...pair, dia2: undefined },
    { ...pair, sys2: 77 },
    { ...pair, dia2: 60.5 },
    { ...pair, time2: "24:00" },
    { ...pair, time2: "23:59" },
    { ...pair, time2: "23:58" },
    { ...pair, time2: "00:01" },
    { ...pair, time: "07:00:00", time2: "07:01" },
  ]) {
    assert.equal(isValidVitals(bad), false, JSON.stringify(bad));
    assert.equal(meanPressure(bad), null);
  }
});

test("Ridge учитывает средние обоих замеров утром и вечером", () => {
  const rows = observations();
  rows.forEach((row, i) => {
    row.morning = {
      sys: 120 + i,
      dia: 80,
      time: "07:00",
      sys2: 130 - 3 * i,
      dia2: 80,
      time2: "07:01",
    };
    delete row.evening;
  });
  assert.match(
    correlateBP(rows).insights[0],
    /отрицательная.*уровнем верхнего/,
  );
  rows.forEach((row, i) => {
    row.evening = {
      sys: 110,
      dia: 75,
      time: "22:00",
      sys2: 130 - 5 * i,
      dia2: 75,
      time2: "22:01",
    };
  });
  assert.match(
    correlateBP(rows).insights[0],
    /положительная.*изменением верхнего/,
  );
});

test("Выборка учитывает длительность, время первого замера, пропуски и отметки о препаратах", () => {
  const rows = observations();
  for (const row of rows) {
    row.duration = 8 * 3600;
    row.morning = { ...row.morning, time: "08:00", medication: false };
    row.evening = { ...row.evening, time: "23:55", medication: true };
  }
  rows[0].evening = { ...rows[0].evening, time: "00:15" };
  assert.equal(correlateBP(rows).count, 6);
  rows[0].duration = 6 * 3600;
  assert.equal(correlateBP(rows).count, 5);
  rows[1].evening = { ...rows[1].evening, time: "21:00" };
  assert.equal(correlateBP(rows).mode, "morning");
  rows[1].morning = { ...rows[1].morning, time: "10:00" };
  assert.equal(correlateBP(rows).mode, "insufficient");
  rows[2].morning = { ...rows[2].morning, medication: undefined };
  rows[3].evening = { ...rows[3].evening, medication: false };
  assert.equal(correlateBP(rows).count, 2);
});

test("Ridge скрывает связь, если одна ночь меняет знак или создаёт весь разброс признака", () => {
  const rows = observations();
  rows[5].morning = { sys: 190, dia: 80 };
  assert.match(correlateBP(rows).insights[0], /не удалось выделить связь/);
  rows.forEach((row, i) => {
    row.hr = i === 5 ? 90 : 60;
  });
  assert.match(correlateBP(rows).insights[0], /не удалось выделить связь/);
});

test("comparison does not bridge incompatible time or duration through a middle night", () => {
  const rows = observations().slice(0, 5);
  for (const [i, row] of rows.entries()) {
    row.morning = {
      ...row.morning,
      time: "0" + (6 + Math.floor(i / 2)) + ":" + (i % 2 ? "30" : "00"),
      medication: true,
    };
    row.evening = { ...row.evening, time: "23:55", medication: false };
    row.duration = 8 * 3600;
  }
  assert.deepEqual(correlateBP(rows), {
    mode: "insufficient",
    count: 3,
    insights: [],
  });
  assert.deepEqual(correlateBP([...rows].reverse()), correlateBP(rows));
  for (const [i, row] of rows.entries()) {
    row.morning = { ...row.morning, time: "07:00" };
    row.duration = (6 + i * 0.5) * 3600;
  }
  assert.equal(correlateBP(rows).count, 3);
});

test("unknown comparison context is explicitly disclosed and midnight window stays comparable", () => {
  const rows = observations();
  assert.ok(
    correlateBP(rows).insights[0].includes("сопоставимость не подтверждена"),
  );
  for (const [i, row] of rows.entries()) {
    row.morning = {
      ...row.morning,
      time: i % 2 ? "00:20" : "23:40",
      medication: false,
    };
    row.evening = { ...row.evening, time: "21:00", medication: true };
    row.duration = 8 * 3600;
  }
  const result = correlateBP(rows);
  assert.equal(result.count, 6);
  assert.ok(
    result.insights.every(
      (line) => !line.includes("сопоставимость не подтверждена"),
    ),
  );
});

function habitObservations(
  source: "legacy" | "explicit" | "unknown" | "one-missing" | "wrong-night",
): BPObservation[] {
  return observations().map((row, i) => {
    const recordingId = "night-" + i;
    const alcohol = i >= 3;
    const journalId = source === "wrong-night" ? "unrelated-" + i : recordingId;
    return {
      ...row,
      recordingId,
      hr: undefined,
      duration: 28_800,
      morning: {
        sys: alcohol ? 155 : 110,
        dia: 80,
        time: "07:00",
        medication: false,
      },
      evening: { sys: 110, dia: 80, time: "22:00", medication: false },
      journal: {
        recordingId: journalId,
        alcohol,
        caffeine: false,
        lateMeal: false,
        congestion: false,
        position: "unknown",
        rested: 3,
        note: "",
        updatedAt: 1,
        ...(source !== "legacy"
          ? {
              observationsV1: {
                version: 1 as const,
                recordingId: journalId,
                updatedAt: 1,
                answers: {
                  alcohol:
                    source === "unknown" ||
                    (source === "one-missing" && i === 0)
                      ? null
                      : alcohol,
                },
              },
            }
          : {}),
      },
    };
  });
}

test("Ridge does not interpret legacy default, explicit unknown or unrelated diary as measured alcohol exposure", () => {
  for (const source of [
    "legacy",
    "unknown",
    "wrong-night",
    "one-missing",
  ] as const) {
    const result = correlateBP(habitObservations(source));
    assert.equal(result.count, 6);
    assert.doesNotMatch(result.insights.join(" "), /Алкоголь/, source);
  }
});

test("Ridge keeps a stable association with six explicit comparable yes/no answers", () => {
  const result = correlateBP(habitObservations("explicit"));
  assert.equal(result.count, 6);
  assert.match(
    result.insights.join(" "),
    /Алкоголь.*положительная.*Ночей с данными — 6/,
  );
});

test("Ridge cannot resurrect an explicitly unavailable pause rate from fallback cycle metadata", () => {
  const rows = observations();
  rows.forEach((row, i) => {
    row.hr = undefined;
    row.night.cyclesPerHour = i;
    row.pausesPerHour = null;
    row.morning = { sys: 120 + 10 * i, dia: 80 };
    row.evening = { sys: 110, dia: 80 };
  });
  assert.doesNotMatch(correlateBP(rows).insights.join(" "), /Частота звуков/);
});
