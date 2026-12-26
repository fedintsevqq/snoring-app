import assert from "node:assert/strict";
import { test } from "node:test";
import {
  analyzeChronoSenseNight,
  buildMorningSleepReport,
  importBiometricsIntoSession,
  createJsonBiometricsProvider,
} from "../src/lib/chronosense";
import type { Recording } from "../src/lib/recordings";

const makeNight = (): Recording => {
  const startedAt = 1_700_000_000_000;
  return {
    id: "night",
    startedAt,
    duration: 600,
    size: 0,
    mimeType: "audio/webm",
    status: "ready",
    samples: [],
    snoreEvents: [
      {
        id: "event",
        startSecond: 100,
        endSecond: 110,
        score: 0.86,
        model: "v4",
      },
    ],
    biometrics: [
      { timestamp: startedAt + 45_000, heartRate: 60, spo2: 98 },
      { timestamp: startedAt + 65_000, heartRate: 62, spo2: 97 },
      { timestamp: startedAt + 110_000, heartRate: 70, spo2: 94 },
      { timestamp: startedAt + 140_000, heartRate: 72, spo2: 95 },
    ],
  };
};

test("ChronoSense aligns watch time series with audio event epoch timestamps", () => {
  const result = analyzeChronoSenseNight(makeNight());
  assert.equal(result.eventCount, 1);
  assert.equal(result.alignedEventCount, 1);
  assert.equal(result.heartRateChangeBpm, 10);
  assert.equal(result.spo2ChangePercentagePoints, -3);
  assert.match(result.limitations.join(" "), /не доказывает причинную связь/);
});

test("provider joins future pause-like acoustic patterns to wearable changes by timestamp", () => {
  const night = makeNight();
  night.respiratoryAcousticEvents = [
    {
      id: "pause-proxy",
      kind: "pause-like-transition",
      startSecond: 300,
      endSecond: 310,
      score: 0.7,
      model: "experimental-v5",
    },
  ];
  night.biometrics!.push(
    { timestamp: night.startedAt + 245_000, heartRate: 60, spo2: 98 },
    { timestamp: night.startedAt + 265_000, heartRate: 62, spo2: 97 },
    { timestamp: night.startedAt + 310_000, heartRate: 72, spo2: 93 },
    { timestamp: night.startedAt + 340_000, heartRate: 74, spo2: 94 },
  );
  const result = analyzeChronoSenseNight(night);
  assert.equal(result.eventCount, 2);
  assert.equal(result.alignedEventCount, 2);
  assert.equal(
    result.eventAssociations[1].eventKind,
    "respiratory-acoustic-pattern",
  );
  assert.equal(result.eventAssociations[1].spo2Change, -4);
  assert.match(result.limitations.join(" "), /не доказывает причинную связь/);
});

test("recurring pause-like acoustic annotations prompt cautious specialist guidance", () => {
  const night = makeNight();
  night.respiratoryAcousticEvents = [0, 1, 2].map((index) => ({
    id: `pause-${index}`,
    kind: "pause-like-transition" as const,
    startSecond: 200 + index * 60,
    endSecond: 210 + index * 60,
    score: 0.7,
    model: "v5-clinical",
  }));
  const report = buildMorningSleepReport(night);
  assert.equal(report.wellnessOnly, true);
  assert.ok(
    report.recommendations.some((item) => /специалистом по сну/.test(item)),
  );
  assert.ok(
    report.recommendations.some((item) =>
      /не подтверждает остановки дыхания/.test(item),
    ),
  );
});

test("parses Health Auto Export metrics and binds only timestamps inside the selected night", () => {
  const night = makeNight();
  const start = night.startedAt;
  const json = JSON.stringify({
    data: {
      metrics: [
        {
          name: "Heart Rate",
          units: "count/min",
          data: [
            { date: new Date(start + 10_000).toISOString(), qty: 64 },
            { date: "not-a-timestamp", qty: 88 },
            { date: new Date(start + 700_000).toISOString(), qty: 71 },
          ],
        },
        {
          name: "Oxygen Saturation",
          units: "%",
          data: [{ date: new Date(start + 11_000).toISOString(), qty: 0.97 }],
        },
        {
          name: "Sleep Analysis",
          data: [
            {
              date: new Date(start + 12_000).toISOString(),
              value: "HKCategoryValueSleepAnalysisAsleepREM",
            },
          ],
        },
      ],
    },
  });
  const imported = importBiometricsIntoSession(night, json);
  assert.equal(imported.biometrics?.length, 3);
  assert.equal(imported.biometrics?.[0].heartRate, 64);
  assert.equal(imported.biometrics?.[1].spo2, 97);
  assert.equal(imported.biometrics?.[2].sleepStage, "REM");
  assert.ok(
    imported.biometrics?.every(
      (sample) => sample.timestamp < start + night.duration * 1_000,
    ),
  );
});

test("wearable JSON provider validates, sorts, and ignores out-of-range values", () => {
  const provider = createJsonBiometricsProvider(
    JSON.stringify([
      {
        timestamp: 1_700_000_000_100,
        heartRate: 65,
        spo2: 97,
        sleepStage: "REM",
      },
      { timestamp: 1_700_000_000_000, heartRate: 500, spo2: 88 },
      { timestamp: "bad", heartRate: 70 },
    ]),
  );
  const rows = provider.getBiometrics(makeNight());
  assert.equal(rows.length, 2);
  assert.ok(rows[0].timestamp < rows[1].timestamp);
  assert.equal(rows[0].heartRate, undefined);
  assert.equal(rows[0].spo2, 88);
  assert.equal(rows[1].heartRate, 65);
  assert.throws(() => createJsonBiometricsProvider("{"), /повреждён/);
});

test("experimental rhythm cycles do not count as pauses or wearable associations", () => {
  const night = makeNight();
  night.respiratoryAcousticEvents = [
    {
      id: "cycle",
      kind: "rhythm-cycle",
      startSecond: 60,
      endSecond: 120,
      score: 0.9,
      model: "v7.2-rhythm",
    },
  ];
  const result = analyzeChronoSenseNight(night);
  assert.equal(result.pauseLikePatternCount, 0);
  assert.equal(result.eventCount, 1);
  assert.equal(
    result.eventAssociations.some((event) => event.eventId === "cycle"),
    false,
  );
});
