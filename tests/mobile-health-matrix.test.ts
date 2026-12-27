import test from "node:test";
import assert from "node:assert/strict";
import {
  isValidVitals,
  meanPressure,
  correlateBP,
  type BPObservation,
} from "../src/lib/bp-correlation";
import {
  parseAbpmInstant,
  parseAbpmCsv,
  beforeAbpm,
  duringSleep,
  summarizeAbpm,
  type AbpmSession,
} from "../src/lib/abpm";
import {
  createJsonBiometricsProvider,
  importBiometricsIntoSession,
  analyzeChronoSenseNight,
  buildMorningSleepReport,
} from "../src/lib/chronosense";
import { buildCardioHistory } from "../src/lib/cardio-history";
import type { Recording, NightJournal } from "../src/lib/recordings";

const minute = 60_000;
const hour = 60 * minute;
const start = Date.parse("2026-04-04T20:00:00Z");
const night = (overrides: Partial<Recording> = {}): Recording => ({
  id: "synthetic",
  startedAt: start,
  duration: 8 * 3600,
  size: 0,
  mimeType: "audio/webm",
  status: "ready",
  samples: [],
  snoreAnalysisStatus: "ready",
  snoreAnalysisCoverage: 1,
  snoreEvents: [],
  ...overrides,
});
const row = (timestamp: number, sys = 120, dia = 80) => ({
  timestamp,
  sys,
  dia,
});
const session = (readings: AbpmSession["readings"]): AbpmSession => ({
  sleepStart: start,
  sleepEnd: start + 8 * hour,
  readings,
});

for (const [label, value, valid] of [
  ["SYS lower", { sys: 60, dia: 30 }, true],
  ["SYS below", { sys: 59, dia: 30 }, false],
  ["SYS upper", { sys: 260, dia: 80 }, true],
  ["SYS above", { sys: 261, dia: 80 }, false],
  ["DIA lower", { sys: 120, dia: 30 }, true],
  ["DIA below", { sys: 120, dia: 29 }, false],
  ["DIA upper", { sys: 200, dia: 160 }, true],
  ["DIA above", { sys: 200, dia: 161 }, false],
  ["one-point pressure gap", { sys: 81, dia: 80 }, true],
  ["equal pressures", { sys: 80, dia: 80 }, false],
  ["reversed pressures", { sys: 79, dia: 80 }, false],
  ["missing DIA", { sys: 120 }, false],
  ["missing SYS", { dia: 80 }, false],
  ["fractional SYS", { sys: 120.1, dia: 80 }, false],
  ["fractional DIA", { sys: 120, dia: 80.1 }, false],
  ["numeric text", { sys: "120", dia: 80 }, false],
  ["NaN SYS", { sys: NaN, dia: 80 }, false],
  ["infinite DIA", { sys: 120, dia: Infinity }, false],
  ["null HR", { hr: null }, false],
  ["HR lower", { hr: 30 }, true],
  ["HR below", { hr: 29 }, false],
  ["HR upper", { hr: 220 }, true],
  ["HR above", { hr: 221 }, false],
  ["fractional HR", { hr: 99.5 }, false],
  ["HR text", { hr: "99" }, false],
  ["medication false", { medication: false }, true],
  ["medication text", { medication: "false" }, false],
  ["unknown field", { hr: 72, source: "x" }, false],
  ["no BP but time", { time: "08:00" }, false],
  ["single midnight", { sys: 120, dia: 80, time: "00:00" }, true],
  ["single invalid hour", { sys: 120, dia: 80, time: "24:00" }, false],
  ["single invalid minute", { sys: 120, dia: 80, time: "12:60" }, false],
  ["single seconds", { sys: 120, dia: 80, time: "12:00:00" }, false],
  ["single unpadded", { sys: 120, dia: 80, time: "2:00" }, false],
] as const) {
  test("mobile diary boundary: " + label, () => {
    assert.equal(isValidVitals(value), valid);
    if (!valid) assert.equal(meanPressure(value as never), null);
  });
}
for (const [time, time2] of [
  ["00:00", "00:01"],
  ["12:00", "12:01"],
  ["12:59", "13:00"],
  ["23:59", "00:00"],
]) {
  test("paired diary mean and minute rollover " + time, () => {
    const v = { sys: 119, dia: 79, sys2: 124, dia2: 80, time, time2 };
    assert.deepEqual(meanPressure(v), { sys: 121.5, dia: 79.5 });
    assert.deepEqual(
      meanPressure({
        ...v,
        sys: v.sys2,
        dia: v.dia2,
        sys2: v.sys,
        dia2: v.dia,
      }),
      meanPressure(v),
    );
  });
}
const pair = {
  sys: 120,
  dia: 80,
  sys2: 130,
  dia2: 85,
  time: "07:30",
  time2: "07:31",
};
for (const [label, patch] of [
  ["same time", { time2: "07:30" }],
  ["late", { time2: "07:32" }],
  ["earlier", { time2: "07:29" }],
  ["no first time", { time: undefined }],
  ["no second time", { time2: undefined }],
  ["second partial sys", { sys2: undefined }],
  ["second partial dia", { dia2: undefined }],
  ["second reversed", { sys2: 80, dia2: 85 }],
  ["second over range", { sys2: 261 }],
] as const) {
  test("paired diary rejects " + label, () => {
    assert.equal(isValidVitals({ ...pair, ...patch }), false);
    assert.equal(meanPressure({ ...pair, ...patch }), null);
  });
}

for (const [input, expected] of [
  ["2026-04-04T20:00Z", start],
  ["2026-04-04T23:00:00+03:00", start],
  ["2026-04-04T06:00:00-14:00", start],
  ["2026-04-05T10:00:00+14:00", start],
  ["2026-04-04T14:30:00-05:30", start],
  ["2026-04-05T01:45:00+05:45", start],
  ["2026-04-04T20:00:00.001Z", start + 1],
  ["2026-04-04T20:00:00.01Z", start + 10],
  ["2026-04-04T20:00:00.1Z", start + 100],
  [" 2026-04-04T20:00:00+00:00 ", start],
  ["2024-02-29T00:00:00Z", 1709164800000],
] as const) {
  test("ABPM unambiguous instant " + input, () =>
    assert.equal(parseAbpmInstant(input), expected),
  );
}
for (const input of [
  "2025-02-29T00:00Z",
  "2026-04-31T20:00Z",
  "2026-13-01T20:00Z",
  "2026-00-01T20:00Z",
  "2026-04-04T24:00Z",
  "2026-04-04T20:60Z",
  "2026-04-04T20:00:60Z",
  "2026-04-04T20:00:00.0001Z",
  "2026-04-04T20:00:00+14:01",
  "2026-04-04T20:00:00-15:00",
  "2026-04-04T20:00:00+03:60",
  "2026-04-04T20:00:00-00:00",
  "2026-04-04T20:00:00",
  "2026-04-04 20:00:00Z",
  "2026-04-04",
]) {
  test("ABPM rejects ambiguous or invalid instant " + input, () =>
    assert.ok(Number.isNaN(parseAbpmInstant(input))),
  );
}
const iso = "2026-04-04T20:00:00Z";
for (const [label, csv, expectedHr] of [
  ["comma", "timestamp,sys,dia\n" + iso + ",120,80", undefined],
  ["semicolon", "timestamp;sys;dia;hr\n" + iso + ";120;80;65", 65],
  ["CRLF", "timestamp,sys,dia,hr\r\n" + iso + ",120,80,70\r\n", 70],
  ["upper case", "TIMESTAMP,SYS,DIA,HR\n" + iso + ",120,80,80", 80],
  [
    "quoted fields",
    '"timestamp","sys","dia","hr"\n"' + iso + '","120","80","90"',
    90,
  ],
  [
    "whitespace",
    "timestamp, sys , dia , hr\n" + iso + ", 120 , 80 , ",
    undefined,
  ],
] as const) {
  test("ABPM CSV supported form " + label, () => {
    const actual = parseAbpmCsv(csv, night());
    assert.deepEqual(actual.readings, [
      {
        timestamp: start,
        sys: 120,
        dia: 80,
        ...(expectedHr === undefined ? {} : { hr: expectedHr }),
      },
    ]);
  });
}
const header = "timestamp,sys,dia,hr\n";
for (const [label, csv, error] of [
  ["empty", "", /заголовок/],
  ["shifted header", "sys,timestamp,dia\n120," + iso + ",80", /заголовок/],
  [
    "extra column",
    "timestamp,sys,dia,hr,notes\n" + iso + ",120,80,90,n",
    /заголовок/,
  ],
  ["no readings", header, /от 1 до 500/],
  ["missing cell", header + iso + ",120,80", /число столбцов/],
  ["extra cell", header + iso + ",120,80,70,0", /число столбцов/],
  ["decimal", header + iso + ",120.1,80,70", /целые значения/],
  ["exponent", header + iso + ",1e2,80,70", /целые значения/],
  ["negative", header + iso + ",120,-80,70", /целые значения/],
  ["NaN", header + iso + ",NaN,80,70", /целые значения/],
  ["HR above range", header + iso + ",120,80,221", /целые значения/],
  [
    "HR required numeric when nonempty",
    header + iso + ",120,80,null",
    /целые значения/,
  ],
  [
    "duplicate instant with offset",
    header + iso + ",120,80,70\n2026-04-04T23:00:00+03:00,121,81,71",
    /Повтор/,
  ],
  ["outside recording", header + "2026-04-05T04:00:00Z,120,80,70", /интервал/],
  ["over 1MiB", header + "a".repeat(1024 * 1024), /1 МБ/],
] as const) {
  test("ABPM CSV rejected: " + label, () =>
    assert.throws(() => parseAbpmCsv(csv, night()), error),
  );
}
for (const count of [499, 500, 501]) {
  test("ABPM row count " + count, () => {
    const csv =
      header +
      Array.from(
        { length: count },
        (_, i) => new Date(start + i * 1000).toISOString() + ",120,80,",
      ).join("\n");
    if (count > 500) assert.throws(() => parseAbpmCsv(csv, night()), /500/);
    else assert.equal(parseAbpmCsv(csv, night()).readings.length, count);
  });
}
for (const [offset, expected] of [
  [-1, false],
  [0, true],
  [1, true],
  [8 * hour - 1, true],
  [8 * hour, false],
  [8 * hour + 1, false],
] as const) {
  test("ABPM half-open sleep boundary offset " + offset, () =>
    assert.equal(duringSleep(session([row(start)]), start + offset), expected),
  );
}
for (const [offsetMinutes, expected] of [
  [0, null],
  [1, null],
  [2, { startSecond: 0, endSecond: 60 }],
  [4, { startSecond: 0, endSecond: 180 }],
  [5, { startSecond: 0, endSecond: 240 }],
  [6, { startSecond: 60, endSecond: 300 }],
] as const) {
  test(
    "ABPM clipped pre-cuff window at recording minute " + offsetMinutes,
    () => {
      const t = start + offsetMinutes * minute;
      assert.deepEqual(
        beforeAbpm(session([row(t)]), night(), t).clip,
        expected,
      );
    },
  );
}
for (const [count, spread, valid] of [
  [6, 30, false],
  [7, 10, false],
  [7, 40, true],
  [8, 30, true],
] as const) {
  test(
    "ABPM night average requires samples and hourly spread " +
      count +
      "/" +
      spread,
    () => {
      const readings = Array.from({ length: count }, (_, i) =>
        row(start + i * spread * minute, 100, 60),
      );
      assert.deepEqual(
        summarizeAbpm(session(readings)).night,
        valid ? { sys: 100, dia: 60 } : null,
      );
    },
  );
}

for (const [key, values] of [
  ["heartRate", [19, 20, 20.5, 250, 251]],
  ["spo2", [49, 50, 50.5, 100, 101]],
  ["motion", [-1e6, -999999, 0, 999999, 1e6]],
] as const) {
  for (const [index, value] of values.entries()) {
    test("ChronoSense import " + key + " boundary " + value, () => {
      const fallback = key === "heartRate" ? { spo2: 96 } : { heartRate: 70 };
      const data = JSON.stringify([
        { timestamp: start, ...fallback, [key]: value },
      ]);
      const actual = importBiometricsIntoSession(night(), data).biometrics;
      const expected = {
        timestamp: start,
        ...fallback,
        ...(index > 0 && index < 4 ? { [key]: value } : {}),
      };
      assert.deepEqual(actual, [expected]);
    });
  }
}
for (const [label, input] of [
  ["epoch milliseconds", start],
  ["epoch seconds", start / 1000],
  ["ISO UTC", iso],
  ["positive offset", "2026-04-04T23:00:00+03:00"],
  ["negative offset", "2026-04-04T15:00:00-05:00"],
] as const) {
  test("ChronoSense timestamp normalization " + label, () => {
    const json = JSON.stringify([{ timestamp: input, hr: "65" }]);
    assert.deepEqual(importBiometricsIntoSession(night(), json).biometrics, [
      { timestamp: start, heartRate: 65 },
    ]);
  });
}
for (const [label, input] of [
  ["broken JSON", "["],
  ["empty array", "[]"],
  ["null", "null"],
  ["unknown container", '{"x":[]}'],
  ["malformed timestamp", '[{"timestamp":"no","hr":70}]'],
  ["missing timestamp", '[{"hr":70}]'],
  ["no usable values", JSON.stringify([{ timestamp: start, hr: "" }])],
]) {
  test("ChronoSense rejects " + label, () =>
    assert.throws(() => createJsonBiometricsProvider(input)),
  );
}
for (const [offset, kept] of [
  [-1, false],
  [0, true],
  [1, true],
  [8 * hour - 1, true],
  [8 * hour, false],
] as const) {
  test("ChronoSense selected night filtering " + offset, () => {
    assert.equal(
      importBiometricsIntoSession(
        night(),
        JSON.stringify([{ timestamp: start + offset, spo2: 96 }]),
      ).biometrics?.length,
      kept ? 1 : 0,
    );
  });
}
for (const [label, patch] of [
  ["explicit discontinuity", { audioClockDiscontinuous: true }],
  ["wall clock deviation", { endedAt: start + 8 * hour + 10001 }],
  ["invalid wall clock", { endedAt: NaN }],
] as const) {
  test("ChronoSense rejects alignment on " + label, () => {
    const r = night({
      ...patch,
      snoreEvents: [
        { id: "s", model: "v", score: 0.9, startSecond: 100, endSecond: 110 },
      ],
      biometrics: [
        { timestamp: start + 45000, heartRate: 60 },
        { timestamp: start + 110000, heartRate: 70 },
      ],
    });
    assert.equal(analyzeChronoSenseNight(r).alignedEventCount, 0);
    assert.equal(analyzeChronoSenseNight(r).heartRateChangeBpm, null);
  });
}
for (const [label, first, second, expectedHr, expectedSpo2] of [
  ["HR only", { heartRate: 60 }, { heartRate: 70 }, 10, null],
  ["SpO2 only", { spo2: 98 }, { spo2: 94 }, null, -4],
  ["separate metrics", { heartRate: 60 }, { spo2: 94 }, null, null],
  [
    "equal samples",
    { heartRate: 70, spo2: 98 },
    { heartRate: 70, spo2: 98 },
    0,
    0,
  ],
  [
    "two directional changes",
    { heartRate: 80, spo2: 94 },
    { heartRate: 70, spo2: 98 },
    -10,
    4,
  ],
] as const) {
  test("ChronoSense association missingness " + label, () => {
    const r = night({
      snoreEvents: [
        { id: "s", model: "v", score: 0.9, startSecond: 100, endSecond: 110 },
      ],
      biometrics: [
        { timestamp: start + 45000, ...first },
        { timestamp: start + 110000, ...second },
      ],
    });
    const result = analyzeChronoSenseNight(r);
    assert.equal(result.heartRateChangeBpm, expectedHr);
    assert.equal(result.spo2ChangePercentagePoints, expectedSpo2);
    assert.match(result.limitations.join(" "), /не доказывает причинную связь/);
    assert.equal(buildMorningSleepReport(r).wellnessOnly, true);
  });
}

const observations = (count: number): BPObservation[] =>
  Array.from({ length: count }, (_, i) => ({
    date: "2026-04-" + String(i + 1).padStart(2, "0"),
    duration: 8 * 3600,
    morning: { sys: 120 + i, dia: 80 },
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
for (const count of [0, 1, 2, 3, 4, 5, 6]) {
  test("longitudinal distinct dated minimum " + count, () => {
    const result = correlateBP(observations(count));
    assert.equal(result.count, count);
    assert.equal(result.mode, count < 5 ? "insufficient" : "morning");
    if (count < 5) assert.deepEqual(result.insights, []);
    else assert.match(result.insights.join(" "), /не удалось выделить связь/);
  });
}
for (const paired of [0, 1, 2, 3, 4, 5, 6]) {
  test("longitudinal valid evening pairing count " + paired, () => {
    const rows = observations(6);
    rows.slice(0, paired).forEach((r) => {
      r.evening = { sys: 110, dia: 75 };
    });
    const result = correlateBP(rows);
    assert.equal(result.mode, paired >= 5 ? "rise" : "morning");
    assert.equal(result.count, paired >= 5 ? paired : 6);
  });
}
const journal = (
  id: string,
  extra: Partial<NightJournal> = {},
): NightJournal => ({
  recordingId: id,
  alcohol: false,
  caffeine: false,
  lateMeal: false,
  congestion: false,
  position: "unknown",
  rested: 3,
  note: "",
  updatedAt: start,
  ...extra,
});
for (const [label, patch] of [
  ["zero duration", { duration: 0 }],
  ["negative duration", { duration: -1 }],
  ["NaN duration", { duration: NaN }],
  ["infinite duration", { duration: Infinity }],
  ["invalid start", { startedAt: NaN }],
  ["interrupted", { status: "interrupted" as const }],
  ["recording", { status: "recording" as const }],
] as const) {
  test("cardio history excludes " + label, () =>
    assert.equal(buildCardioHistory([night(patch)], {}).rows.length, 0),
  );
}
for (const [label, biometrics, expectedHr, expectedSpo2] of [
  ["empty", [], undefined, undefined],
  ["HR only", [{ timestamp: start, heartRate: 65 }], 65, undefined],
  ["SpO2 only", [{ timestamp: start, spo2: 97 }], undefined, 97],
  [
    "mix",
    [
      { timestamp: start, heartRate: 60 },
      { timestamp: start + 1, heartRate: 80, spo2: 98 },
    ],
    70,
    98,
  ],
  [
    "invalid readings",
    [{ timestamp: start, heartRate: 251, spo2: 101 }],
    undefined,
    undefined,
  ],
  [
    "outside night",
    [{ timestamp: start - 1, heartRate: 70, spo2: 98 }],
    undefined,
    undefined,
  ],
] as const) {
  test("cardio history partial data " + label, () => {
    const r = night({ biometrics: [...biometrics] });
    const result = buildCardioHistory([r], {
      [r.id]: journal(r.id, { morningVitals: { sys: 120, dia: 80 } }),
    });
    assert.equal(result.rows[0].hr, expectedHr);
    assert.equal(result.rows[0].spo2, expectedSpo2);
    assert.equal(result.mode, "insufficient");
    assert.deepEqual(result.insights, []);
  });
}
