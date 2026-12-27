import test from "node:test";
import assert from "node:assert/strict";
import {
  analyzeChronoSenseNight,
  buildMorningSleepReport,
  createJsonBiometricsProvider,
  importBiometricsIntoSession,
  sessionBiometricsProvider,
} from "../src/lib/chronosense";
import type {
  BiometricSample,
  NightJournal,
  Recording,
} from "../src/lib/recordings";

const start = Date.parse("2026-01-08T20:00:00Z");
const makeNight = (patch: Partial<Recording> = {}): Recording => ({
  id: "synthetic-night",
  startedAt: start,
  duration: 1800,
  size: 0,
  mimeType: "audio/webm",
  status: "ready",
  samples: [],
  snoreEvents: [
    {
      id: "marker",
      model: "fixture",
      score: 0.8,
      startSecond: 300,
      endSecond: 310,
    },
  ],
  ...patch,
});
const get = (input: unknown) =>
  createJsonBiometricsProvider(JSON.stringify(input)).getBiometrics(
    makeNight(),
  );

for (const [label, wrap] of [
  ["root biometrics", (samples: unknown[]) => ({ biometrics: samples })],
  ["root samples", (samples: unknown[]) => ({ samples })],
  [
    "nested biometrics",
    (samples: unknown[]) => ({ data: { biometrics: samples } }),
  ],
  ["nested samples", (samples: unknown[]) => ({ data: { samples } })],
] as const) {
  test("ChronoSense direct container: " + label, () => {
    assert.deepEqual(
      get(
        wrap([
          null,
          1,
          [],
          {
            timestamp: start,
            heart_rate: 71,
            oxygen_saturation: 98,
            movement: 0.2,
          },
        ]),
      ),
      [{ timestamp: start, heartRate: 71, spo2: 98, motion: 0.2 }],
    );
  });
}

test("ChronoSense named metric arrays normalize aliases and unit representations", () => {
  assert.deepEqual(
    get({
      "heart-rate": [null, { startDate: start, quantity: "72" }],
      "oxygen level": [{ date: start + 1000, average: 0.97 }],
      accelerometer: [{ timestamp: start + 2000, result: 0.5 }],
      "sleep analysis": [{ timestamp: start + 3000, stage: "Stage 2" }],
      ignored: [{ timestamp: start + 4000, value: 123 }],
      data: { "blood oxygen": [{ date: start + 5000, qty: 96 }] },
    }),
    [
      { timestamp: start, heartRate: 72 },
      { timestamp: start + 1000, spo2: 97 },
      { timestamp: start + 2000, motion: 0.5 },
      { timestamp: start + 3000, sleepStage: "core" },
      { timestamp: start + 5000, spo2: 96 },
    ],
  );
});

test("ChronoSense flat metrics use name/type/identifier and ignore unknown metrics and malformed items", () => {
  assert.deepEqual(
    get({
      metrics: [
        null,
        { name: "pulse" },
        { name: "unsupported", data: [{ date: start, qty: 70 }] },
        { data: [{ date: start, qty: 80 }] },
        { type: "heartRate", data: [false, { start_date: start, avg: "73" }] },
        {
          identifier: "oxygen_saturation",
          data: [{ startDate: start + 1, quantity: 95 }],
        },
        { name: "movement", data: [{ timestamp: start + 2, value: 0 }] },
        {
          name: "sleepStage",
          data: [{ timestamp: start + 3, sleepStage: "N1" }],
        },
        {
          name: "blood oxygen",
          data: [{ timestamp: start + 4, value: "bad" }],
        },
      ],
    }),
    [
      { timestamp: start, heartRate: 73 },
      { timestamp: start + 1, spo2: 95 },
      { timestamp: start + 2, motion: 0 },
      { timestamp: start + 3, sleepStage: "light" },
    ],
  );
});

for (const [input, expected] of [
  ["N3", "deep"],
  ["stage 3", "deep"],
  ["deep", "deep"],
  ["stage 2", "core"],
  ["N2", "core"],
  ["core", "core"],
  ["stage 1", "light"],
  ["light", "light"],
  ["N1", "light"],
  ["WAKE", "awake"],
  ["awake", "awake"],
  ["asleep", "asleep"],
  ["sleep", "asleep"],
  ["unclassified", "unclassified"],
  ["z".repeat(120), "z".repeat(100)],
] as const) {
  test("ChronoSense stage normalization: " + input.slice(0, 20), () => {
    assert.deepEqual(get([{ timestamp: start, sleep_stage: input }]), [
      { timestamp: start, sleepStage: expected },
    ]);
  });
}

test("ChronoSense same-timestamp merge preserves prior values when later metric invalid", () => {
  const results = get([
    { timestamp: start + 1, sleepStage: "N3" },
    { timestamp: start, hr: 60 },
    { date: new Date(start).toISOString(), spo2: 97 },
    { timestamp: start / 1000, motion: 3 },
    { timestamp: start, stage: "asleep" },
    { timestamp: start, hr: 300, spo2: 101, motion: 1e6 },
    { timestamp: start, hr: 65 },
    { timestamp: start + 1, heartRate: 68 },
  ]);
  assert.deepEqual(results, [
    {
      timestamp: start,
      heartRate: 65,
      spo2: 97,
      motion: 3,
      sleepStage: "asleep",
    },
    { timestamp: start + 1, heartRate: 68, sleepStage: "deep" },
  ]);
});

test("ChronoSense invalid timestamp diagnostics and absence of recognized values", () => {
  assert.throws(
    () =>
      get([
        { timestamp: 9e15, hr: 70 },
        { timestamp: {}, hr: 70 },
        { timestamp: start, spo2: "bad", stage: 1 },
        { timestamp: "bad" },
      ]),
    /Некорректных временных меток: 3/,
  );
});

test("ChronoSense permits exactly 100000 unique samples but rejects one more in selected night", () => {
  const samples = Array.from({ length: 100001 }, (_, i) => ({
    timestamp: start + i,
    heartRate: 65,
  }));
  assert.equal(
    importBiometricsIntoSession(
      makeNight({ duration: 100 }),
      JSON.stringify(samples),
    ).biometrics?.length,
    100000,
  );
  assert.throws(
    () =>
      importBiometricsIntoSession(
        makeNight({ duration: 101 }),
        JSON.stringify(samples),
      ),
    /100 000/,
  );
});

test("ChronoSense import returns new object; existing samples unchanged; zero duration imports none", () => {
  const source = makeNight({
    duration: 0,
    biometrics: [{ timestamp: start, heartRate: 60 }],
  });
  const result = importBiometricsIntoSession(
    source,
    JSON.stringify([{ timestamp: start, heartRate: 90 }]),
  );
  assert.notEqual(source, result);
  assert.deepEqual(source.biometrics, [{ timestamp: start, heartRate: 60 }]);
  assert.deepEqual(result.biometrics, []);
  assert.deepEqual(sessionBiometricsProvider.getBiometrics(makeNight()), []);
});

test("ChronoSense sample windows use exact inclusive/exclusive boundaries", () => {
  const center = start + 305000;
  const biometrics: BiometricSample[] = [
    { timestamp: center - 120001, heartRate: 99, spo2: 80 },
    { timestamp: center - 120000, heartRate: 60, spo2: 97 },
    { timestamp: center - 30001, heartRate: 64, spo2: 99 },
    { timestamp: center - 30000, heartRate: 74, spo2: 94 },
    { timestamp: center + 120000, heartRate: 70, spo2: 96 },
    { timestamp: center + 120001, heartRate: 99, spo2: 80 },
    { timestamp: NaN, heartRate: 90 },
    { timestamp: start - 1, heartRate: 90 },
    { timestamp: center, heartRate: NaN },
  ];
  const actual = analyzeChronoSenseNight(makeNight(), {
    getBiometrics: () => biometrics,
  });
  assert.deepEqual(actual.eventAssociations, [
    {
      eventId: "marker",
      eventKind: "snore-marker",
      timestamp: center,
      baselineHeartRate: 62,
      nearbyHeartRate: 72,
      heartRateChange: 10,
      baselineSpo2: 98,
      nearbySpo2: 95,
      spo2Change: -3,
      baselineSamples: 2,
      nearbySamples: 2,
    },
  ]);
  assert.equal(actual.heartRateChangeBpm, 10);
  assert.equal(actual.spo2ChangePercentagePoints, -3);
  assert.equal(biometrics[0].timestamp, center - 120001);
});

test("ChronoSense accepts motion and stage-only data without inventing vital changes", () => {
  const center = start + 305000;
  const result = analyzeChronoSenseNight(
    makeNight({
      biometrics: [
        { timestamp: center - 60000, motion: 1 },
        { timestamp: center + 60000, sleepStage: "awake" },
      ],
    }),
  );
  assert.equal(result.eventCount, 1);
  assert.equal(result.alignedEventCount, 0);
  assert.equal(result.heartRateChangeBpm, null);
  assert.equal(result.spo2ChangePercentagePoints, null);
  assert.equal(result.eventAssociations[0].baselineSamples, 1);
  assert.equal(result.eventAssociations[0].nearbySamples, 1);
  assert.match(result.limitations.join(" "), /не подтверждают апноэ/);
});

for (const [offset, expected] of [
  [119, 1],
  [120, 0],
  [490, 0],
  [491, 1],
] as const) {
  test("ChronoSense cuff guard boundary at second " + offset, () => {
    const result = analyzeChronoSenseNight(
      makeNight({
        abpm: {
          sleepStart: start,
          sleepEnd: start + 1800000,
          readings: [{ timestamp: start + offset * 1000, sys: 120, dia: 80 }],
        },
      }),
    );
    assert.equal(result.eventCount, expected);
    assert.equal(result.alignedEventCount, 0);
  });
}

test("ChronoSense aggregate ignores missing metric changes in otherwise aligned events", () => {
  const r = makeNight({
    snoreEvents: [
      {
        id: "hr",
        model: "fixture",
        score: 0.8,
        startSecond: 300,
        endSecond: 310,
      },
      {
        id: "spo2",
        model: "fixture",
        score: 0.8,
        startSecond: 800,
        endSecond: 810,
      },
      {
        id: "none",
        model: "fixture",
        score: 0.8,
        startSecond: 1300,
        endSecond: 1310,
      },
    ],
    biometrics: [
      { timestamp: start + 245000, heartRate: 70 },
      { timestamp: start + 305000, heartRate: 78 },
      { timestamp: start + 745000, spo2: 97 },
      { timestamp: start + 805000, spo2: 94 },
    ],
  });
  const result = analyzeChronoSenseNight(r);
  assert.equal(result.eventCount, 3);
  assert.equal(result.alignedEventCount, 2);
  assert.equal(result.heartRateChangeBpm, 8);
  assert.equal(result.spo2ChangePercentagePoints, -3);
  assert.equal(result.eventAssociations[2].heartRateChange, null);
});

const journal = (patch: Partial<NightJournal> = {}): NightJournal => ({
  recordingId: "synthetic-night",
  alcohol: false,
  caffeine: false,
  lateMeal: false,
  congestion: false,
  position: "unknown",
  rested: 4,
  note: "private synthetic note",
  updatedAt: start,
  ...patch,
});
for (const [label, patch, pattern] of [
  ["caffeine", { caffeine: true }, /не означает, что кофеин был причиной/],
  ["alcohol", { alcohol: true }, /не считайте одну ночь доказательством/],
  ["congestion", { congestion: true }, /обсудить стойкие симптомы/],
  [
    "back position",
    { position: "back" as const },
    /не назначает позиционное лечение/,
  ],
  ["fatigue", { rested: 2 }, /обсудите это со специалистом по сну/],
] as const) {
  test("ChronoSense report cautious guidance for " + label, () => {
    const report = buildMorningSleepReport(makeNight(), journal(patch));
    assert.equal(report.wellnessOnly, true);
    assert.equal(report.recommendations.length, 1);
    assert.match(report.recommendations[0], pattern);
    assert.equal(Object.keys(report.diary!).length, 5);
    assert.equal("note" in report.diary!, false);
  });
}

test("ChronoSense no data report contains meaningful limitations and no invented changes", () => {
  const report = buildMorningSleepReport(makeNight({ duration: NaN }));
  assert.equal(report.diary, null);
  assert.equal(report.wellnessOnly, true);
  assert.equal(report.biometrics.eventCount, 0);
  assert.match(report.recommendations[0], /наблюдений недостаточно/);
  assert.match(
    report.biometrics.limitations.join(" "),
    /не измеряют поток воздуха/,
  );
});

test("ChronoSense wellness only after alignment and repeated transition patterns", () => {
  const r = makeNight({
    respiratoryAcousticEvents: [0, 1, 2].map((i) => ({
      id: "pause" + i,
      kind: "pause-like-transition",
      model: "fixture",
      score: 0.8,
      startSecond: 400 + i * 100,
      endSecond: 410 + i * 100,
    })),
  });
  const report = buildMorningSleepReport(r, journal({ rested: 3 }), {
    getBiometrics: () => [
      { timestamp: start + 245000, heartRate: 70 },
      { timestamp: start + 305000, heartRate: 80 },
    ],
  });
  assert.equal(report.biometrics.pauseLikePatternCount, 3);
  assert.ok(report.biometrics.alignedEventCount > 0);
  assert.equal(report.wellnessOnly, true);
  assert.equal(report.recommendations.length, 2);
  assert.match(
    report.recommendations.join(" "),
    /не подтверждает остановки дыхания/,
  );
  assert.match(
    report.recommendations.join(" "),
    /не является медицинской оценкой/,
  );
});

for (const value of [NaN, Infinity, -Infinity, 19, 251]) {
  test(
    "ChronoSense provider discards invalid HR independently: " + value,
    () => {
      const r = makeNight();
      const result = analyzeChronoSenseNight(r, {
        getBiometrics: () => [
          { timestamp: start + 245000, heartRate: value, spo2: 98 },
          { timestamp: start + 305000, heartRate: 70, spo2: 95 },
        ],
      });
      assert.equal(result.eventAssociations[0].baselineHeartRate, null);
      assert.equal(result.heartRateChangeBpm, null);
      assert.equal(result.spo2ChangePercentagePoints, -3);
      assert.equal(result.alignedEventCount, 1);
    },
  );
}
for (const value of [NaN, Infinity, -Infinity, 49, 101]) {
  test(
    "ChronoSense provider discards invalid SpO2 independently: " + value,
    () => {
      const r = makeNight();
      const result = analyzeChronoSenseNight(r, {
        getBiometrics: () => [
          { timestamp: start + 245000, heartRate: 60, spo2: 98 },
          { timestamp: start + 305000, heartRate: 70, spo2: value },
        ],
      });
      assert.equal(result.eventAssociations[0].nearbySpo2, null);
      assert.equal(result.spo2ChangePercentagePoints, null);
      assert.equal(result.heartRateChangeBpm, 10);
      assert.equal(result.alignedEventCount, 1);
    },
  );
}
test("ChronoSense excludes wholly invalid samples and never reports a change", () => {
  const result = analyzeChronoSenseNight(makeNight(), {
    getBiometrics: () => [
      { timestamp: start + 245000, heartRate: 19, spo2: 101 },
      { timestamp: start + 305000, heartRate: 251, spo2: 49 },
    ],
  });
  assert.equal(result.alignedEventCount, 0);
  assert.equal(result.heartRateChangeBpm, null);
  assert.equal(result.spo2ChangePercentagePoints, null);
  assert.equal(result.eventAssociations[0].baselineSamples, 0);
  assert.equal(result.eventAssociations[0].nearbySamples, 0);
});
test("ChronoSense accepts documented physiological import boundaries in provider", () => {
  const result = analyzeChronoSenseNight(makeNight(), {
    getBiometrics: () => [
      { timestamp: start + 245000, heartRate: 20, spo2: 50 },
      { timestamp: start + 305000, heartRate: 250, spo2: 100 },
    ],
  });
  assert.equal(result.heartRateChangeBpm, 230);
  assert.equal(result.spo2ChangePercentagePoints, 50);
});
for (const input of [
  "non-REM",
  "NREM",
  "nonREM",
  "REM-like",
  "REM artifact",
  "not asleep",
  "unknown sleep",
  "deep-ish",
  "N20",
  "awake?",
  "reminder",
  "hardcore",
]) {
  test("ChronoSense unknown sleep stage is not reclassified: " + input, () => {
    assert.deepEqual(get([{ timestamp: start, sleepStage: input }]), [
      { timestamp: start, sleepStage: input },
    ]);
  });
}
for (const [input, expected] of [
  [" REM ", "REM"],
  ["HKCategoryValueSleepAnalysisAsleepREM", "REM"],
  ["HKCategoryValueSleepAnalysisAsleepDeep", "deep"],
  ["HKCategoryValueSleepAnalysisAsleepCore", "core"],
  ["HKCategoryValueSleepAnalysisAwake", "awake"],
  ["HKCategoryValueSleepAnalysisAsleep", "asleep"],
  ["HKCategoryValueSleepAnalysisAsleepUnspecified", "asleep"],
  ["stage-3", "deep"],
  ["stage_2", "core"],
  ["  N1  ", "light"],
] as const) {
  test("ChronoSense exact supported stage label " + input, () =>
    assert.deepEqual(get([{ timestamp: start, sleepStage: input }]), [
      { timestamp: start, sleepStage: expected },
    ]),
  );
}

test("ChronoSense never exports default diary negatives or trusts superseded fatigue and caffeine flags", () => {
  const report = buildMorningSleepReport(
    makeNight(),
    journal({ rested: 3, caffeine: false, alcohol: false, congestion: false }),
  );
  assert.deepEqual(report.diary, {
    alcohol: null,
    caffeine: null,
    congestion: null,
    position: "unknown",
    rested: null,
  });
  const overridden = buildMorningSleepReport(
    makeNight(),
    journal({
      rested: 2,
      caffeine: true,
      observationsV1: {
        version: 1,
        recordingId: "synthetic-night",
        updatedAt: start + 1,
        answers: { rested: null, caffeine: false },
      },
    }),
  );
  assert.equal(overridden.diary?.rested, null);
  assert.equal(overridden.diary?.caffeine, false);
  assert.doesNotMatch(
    overridden.recommendations.join(" "),
    /слабое утреннее восстановление|отмечайте время кофеина/,
  );
});
