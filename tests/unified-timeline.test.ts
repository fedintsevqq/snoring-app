import { test } from "node:test";
import assert from "node:assert/strict";
import type { Recording } from "../src/lib/recordings";
import type {
  HealthDeviceImport,
  HealthDeviceObservation,
  HealthDeviceSource,
} from "../src/lib/health-device-sync";
import {
  buildUnifiedTimeline,
  formatUnifiedInstant,
  viewVitalLane,
} from "../src/lib/unified-timeline";
const start = Date.parse("2026-10-25T00:00:00Z"),
  end = start + 7200000,
  asOf = end + 10000;
const night: Recording = {
  id: "synthetic-personal-night",
  startedAt: start,
  endedAt: end,
  duration: 7200,
  size: 10,
  mimeType: "audio/wav",
  status: "ready",
  samples: [],
};
const hr = (
  source: HealthDeviceSource,
  value = 72,
  origin: "watch" | "unknown" = "watch",
  at = start + 1000,
): HealthDeviceObservation => ({
  source,
  kind: "heartRate",
  startMs: at,
  endMs: at,
  value,
  origin,
});
const input = (
  source: HealthDeviceSource,
  samples: HealthDeviceObservation[],
  patch: Partial<HealthDeviceImport> = {},
): HealthDeviceImport => ({
  version: 1,
  recordingId: night.id,
  source,
  window: { startMs: start, endMs: end, approximate: false },
  includeExtra: true,
  state: "available",
  samples,
  failedKinds: [],
  truncated: false,
  importedAt: end,
  ...patch,
});
const build = (n = night, imports: HealthDeviceImport[] | null = null) =>
  buildUnifiedTimeline(n, imports, asOf);
test("nothing loaded is not a denied/no-health conclusion and does not fabricate lanes", () => {
  const r = build();
  assert.deepEqual(r.vitals, []);
  assert.deepEqual(r.sourceStates, {});
  assert.equal(r.alignment, "shared-approximate");
  assert.equal(r.audioIsRoomObservation, true);
});
test("explicitly loaded empty import list indicates not imported, never healthy/zero", () => {
  const r = build(night, []);
  assert.equal(r.sourceStates["apple-health"], "not-imported");
  assert.equal(r.sourceStates["health-connect"], "not-imported");
  assert.equal(r.vitals.length, 0);
});
test("native source and origin remain separate; exact duplicate dedup, conflicts retained", () => {
  const r = build(night, [
    input("apple-health", [
      hr("apple-health"),
      hr("apple-health"),
      hr("apple-health", 75),
      hr("apple-health", 72, "unknown"),
    ]),
    input("health-connect", [hr("health-connect")]),
  ]);
  assert.equal(r.vitals.length, 3);
  const l = r.vitals.find(
    (x) => x.source === "apple-health" && x.origin === "watch",
  )!;
  assert.equal(l.observations.length, 2);
  assert.equal(l.conflictingSameInstant, true);
  assert.equal(l.quality, "unknown");
  assert.equal(l.deviceIdentity, null);
  assert.deepEqual(
    l.observations.map((x) => x.value),
    [72, 75],
  );
});
test("stale night, duplicate source, mismatched window, future import refused", () => {
  for (const bad of [
    input("apple-health", [hr("apple-health")], { recordingId: "different" }),
    input("apple-health", [hr("apple-health")], {
      window: { startMs: start + 1, endMs: end, approximate: false },
    }),
    input("apple-health", [hr("apple-health")], { importedAt: asOf + 400000 }),
  ]) {
    const r = build(night, [bad]);
    assert.equal(r.sourceStates["apple-health"], "invalid");
    assert.equal(r.vitals.length, 0);
  }
  assert.equal(
    build(night, [
      input("apple-health", [hr("apple-health")]),
      input("apple-health", [hr("apple-health")]),
    ]).sourceStates["apple-health"],
    "invalid",
  );
});
test("native invalid timestamps, wrong source, impossible values and zero missing are excluded", () => {
  const r = build(night, [
    input("apple-health", [
      hr("apple-health", 72, "watch", start - 1),
      hr("apple-health", 72, "watch", end),
      hr("apple-health", 0),
      hr("apple-health", NaN),
      hr("health-connect"),
      hr("apple-health", 82, "watch", start),
      {
        source: "apple-health",
        kind: "spo2",
        startMs: start,
        endMs: start,
        origin: "watch",
        value: 0,
      },
    ]),
  ]);
  assert.equal(r.sourceStates["apple-health"], "partial");
  assert.equal(r.vitals.length, 1);
  assert.equal(r.vitals[0].observations.length, 1);
  assert.equal(r.vitals[0].observations[0].value, 82);
});
test("five physiological lanes preserve values and units, proprietary distress index omitted", () => {
  const r = build(night, [
    input("apple-health", [
      {
        source: "apple-health",
        kind: "spo2",
        startMs: start,
        endMs: start,
        origin: "watch",
        value: 96,
      },
      {
        source: "apple-health",
        kind: "respiratoryRate",
        startMs: start + 100,
        endMs: start + 200,
        origin: "watch",
        value: 15,
      },
      {
        source: "apple-health",
        kind: "breathingDisturbances",
        startMs: start,
        endMs: start,
        origin: "watch",
        value: 50,
      },
      {
        source: "apple-health",
        kind: "sleepStage",
        startMs: start,
        endMs: start + 600000,
        origin: "watch",
        value: "core",
        clipped: true,
      },
      hr("apple-health"),
    ]),
    input("health-connect", [
      {
        source: "health-connect",
        kind: "bloodPressure",
        startMs: start,
        endMs: start,
        origin: "other",
        value: { systolic: 120, diastolic: 80 },
      },
    ]),
  ]);
  assert.deepEqual(
    new Set(r.vitals.map((l) => l.unit)),
    new Set(["bpm", "%", "breaths/min", "stage", "mmHg"]),
  );
  assert.ok(
    r.vitals.find((l) => l.kind === "sleepStage")!.observations[0].clipped,
  );
  assert.deepEqual(
    r.vitals.find((l) => l.kind === "bloodPressure")!.observations[0].value,
    { systolic: 120, diastolic: 80 },
  );
});
test("optional BP without consent and wrong source-stage taxonomy refused", () => {
  const r = build(night, [
    input(
      "health-connect",
      [
        {
          source: "health-connect",
          kind: "bloodPressure",
          startMs: start,
          endMs: start,
          origin: "other",
          value: { systolic: 120, diastolic: 80 },
        },
        {
          source: "health-connect",
          kind: "sleepStage",
          startMs: start,
          endMs: start + 1000,
          origin: "watch",
          value: "core",
        },
      ],
      { includeExtra: false },
    ),
  ]);
  assert.equal(r.vitals.length, 0);
  assert.equal(r.sourceStates["health-connect"], "partial");
});
test("manual observations remain source unknown and point-stage never becomes interval", () => {
  const r = build({
    ...night,
    biometrics: [
      { timestamp: start - 1, heartRate: 70 },
      { timestamp: start, heartRate: 70, spo2: 97, sleepStage: "REM" },
      { timestamp: end, heartRate: 72 },
      { timestamp: start + 2000, sleepStage: "constructor" },
    ],
  });
  assert.equal(r.vitals.length, 3);
  assert.ok(
    r.vitals.every((l) => l.source === "manual-json" && l.origin === "unknown"),
  );
  const s = r.vitals.find((l) => l.kind === "sleepStage")!.observations;
  assert.equal(s.length, 1);
  assert.equal(s[0].value, "rem");
  assert.equal(s[0].startMs, s[0].endMs);
});
test("ABPM one-night half-open restriction and HR source separation", () => {
  const r = build({
    ...night,
    abpm: {
      sleepStart: start,
      sleepEnd: end,
      readings: [
        { timestamp: start - 1, sys: 120, dia: 80 },
        { timestamp: start, sys: 121, dia: 81, hr: 69 },
        { timestamp: end, sys: 122, dia: 82 },
      ],
    },
  });
  assert.equal(r.vitals.length, 2);
  assert.ok(
    r.vitals.every(
      (l) => l.source === "manual-abpm" && l.observations.length === 1,
    ),
  );
  assert.deepEqual(
    r.vitals.find((l) => l.kind === "bloodPressure")!.observations[0].value,
    { systolic: 121, diastolic: 81 },
  );
});
test("interrupted, paused, missing end, >1s drift separate audio clock from vitals", () => {
  for (const n of [
    { ...night, status: "interrupted" as const },
    { ...night, audioClockDiscontinuous: true },
    { ...night, endedAt: undefined },
    { ...night, endedAt: end + 1001 },
  ])
    assert.equal(build(n).alignment, "separate-audio-clock");
});
test("invalid absolute window leaves relative acoustic markers but no health overlay", () => {
  const n = {
    ...night,
    startedAt: NaN,
    snoreEvents: [
      {
        id: "private",
        startSecond: 2,
        endSecond: 3,
        score: 0.8,
        model: "v6.2",
      },
    ],
    biometrics: [{ timestamp: start, heartRate: 72 }],
  };
  const r = build(n, [input("apple-health", [hr("apple-health")])]);
  assert.equal(r.alignment, "no-absolute-window");
  assert.equal(r.acoustic.length, 1);
  assert.equal(r.vitals.length, 0);
});
test("active/recovery-pending night does not expose unfinished observations", () => {
  for (const n of [
    { ...night, status: "recording" as const },
    { ...night, recoveryPending: true },
  ]) {
    const r = build(n, [input("apple-health", [hr("apple-health")])]);
    assert.equal(r.window, null);
    assert.equal(r.vitals.length, 0);
  }
});
test("acoustic clipping, partner uncertainty, metadata minimization", () => {
  const event = {
    id: "private-event-id",
    startSecond: -2,
    endSecond: 3,
    score: 0.8,
    model: "v6.2",
    userNote: "private-note",
    personalizationEmbedding: [123],
    speakerLabel: "partner" as const,
  };
  const r = build({
    ...night,
    bedroomMode: "partner",
    snoreEvents: [event],
    respiratoryAcousticEvents: [
      {
        id: "private-rhythm",
        startSecond: 7199,
        endSecond: 7201,
        score: 0.9,
        model: "v7.2",
        kind: "rhythm-cycle",
      },
    ],
  });
  assert.equal(r.partnerMode, true);
  assert.equal(r.audioIsRoomObservation, true);
  assert.equal(r.acoustic[0].startSecond, 0);
  assert.equal(r.acoustic[0].sourceAttribution, "partner");
  assert.equal(r.acoustic[0].clipped, true);
  assert.equal(r.acoustic[1].endSecond, 7200);
  assert.equal(r.acoustic[1].clipped, true);
  const json = JSON.stringify(r);
  for (const privateKey of [
    "private-event-id",
    "private-note",
    "personalizationEmbedding",
    "synthetic-personal-night",
    "private-rhythm",
  ])
    assert.ok(!json.includes(privateKey));
});
test("zoom clips interval visually but original observed boundaries unchanged; gaps stay empty", () => {
  const r = build(night, [
    input("apple-health", [
      {
        source: "apple-health",
        kind: "sleepStage",
        startMs: start,
        endMs: start + 10000,
        origin: "watch",
        value: "rem",
      },
    ]),
  ]);
  const lane = r.vitals[0];
  const view = viewVitalLane(lane, start + 1000, start + 2000);
  assert.equal(view[0].displayStartMs, start + 1000);
  assert.equal(view[0].observation.startMs, start);
  assert.equal(view[0].observation.endMs, start + 10000);
  assert.deepEqual(viewVitalLane(lane, start + 10000, start + 20000), []);
  assert.deepEqual(viewVitalLane(lane, NaN, end), []);
});
test("DST repeated local times preserve unique UTC offsets and chronology", () => {
  const a = formatUnifiedInstant(
      Date.parse("2026-10-25T00:30:00Z"),
      "Europe/Berlin",
    )!,
    b = formatUnifiedInstant(
      Date.parse("2026-10-25T01:30:00Z"),
      "Europe/Berlin",
    )!;
  assert.match(a.local, /02:30:00/);
  assert.match(b.local, /02:30:00/);
  assert.notEqual(a.local, b.local);
  assert.ok(a.utc < b.utc);
  assert.equal(formatUnifiedInstant(start, "bad-zone"), null);
  assert.equal(formatUnifiedInstant(NaN, "UTC"), null);
});
