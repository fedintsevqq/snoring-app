import { test } from "node:test";
import assert from "node:assert/strict";
import {
  normalizeObservation,
  deduplicateObservations,
  comparableCohortKey,
} from "../src/lib/health-measurement-provenance";
const base = {
  source: "ble",
  deviceKey: "local-device-a",
  metric: "rmssd",
  unit: "ms",
  value: 35,
  method: "ecg-rr",
  sourceRecordId: "rec-a",
  startMs: 1760000000000,
  endMs: 1760000300000,
  durationMs: 300000,
  position: "seated",
  protocol: "resting",
  quality: "good",
  artifactFraction: 0.01,
} as const;
const normalized = (overrides: Record<string, unknown> = {}) =>
  normalizeObservation({ ...base, ...overrides })!;
test("valid metric is observed without invented stress or score", () => {
  const v = normalized();
  assert.equal(v.value, 35);
  assert.equal(v.method, "ecg-rr");
  assert.equal("stress" in v, false);
});
test("wrong units and impossible values rejected", () => {
  for (const overrides of [
    { unit: "bpm" },
    { value: NaN },
    { value: -1 },
    { value: Infinity },
    { metric: "stress" },
    { method: "unknown" },
  ])
    assert.equal(normalizeObservation({ ...base, ...overrides }), null);
});
test("missing or short HRV measurement window cannot enter comparable trend", () => {
  assert.equal(
    comparableCohortKey(normalized({ durationMs: undefined })),
    null,
  );
  assert.equal(
    comparableCohortKey(
      normalized({ durationMs: 30000, endMs: base.startMs + 30000 }),
    ),
    null,
  );
});
test("unknown timezone is never invented and absolute times preserve instants", () => {
  const v = normalized();
  assert.equal(v.startMs, 1760000000000);
  assert.equal(v.offsetMinutes, null);
  assert.equal(normalized({ offsetMinutes: 180 }).offsetMinutes, 180);
  assert.equal(normalizeObservation({ ...base, offsetMinutes: 999 }), null);
});
test("HRV PRV and wearable reported HRV form separate cohorts", () => {
  const a = normalized(),
    b = normalized({ method: "ppg-prv" }),
    c = normalized({ method: "wearable-reported" });
  const keys = [a, b, c].map(comparableCohortKey);
  assert.equal(
    keys.every((x) => x !== null),
    true,
  );
  assert.equal(new Set(keys).size, 3);
});
test("poor, unknown, missing metadata and artifact flagged are excluded", () => {
  for (const overrides of [
    { quality: "poor" },
    { quality: undefined },
    { artifactFraction: undefined },
    { artifactFraction: 0.2 },
    { position: undefined },
    { protocol: undefined },
    { deviceKey: undefined },
    { durationMs: 300000, endMs: undefined },
  ])
    assert.equal(comparableCohortKey(normalized(overrides)), null);
});
test("distinct source/device measurements and conflicting records retained; exact repeat removed", () => {
  const a = normalized(),
    b = normalized({ source: "file" }),
    c = normalized({ deviceKey: "local-device-b" }),
    d = normalized({ value: 40 }),
    e = normalized({ sourceRecordId: "rec-b" });
  assert.deepEqual(deduplicateObservations([a, a, b, c, d, e]), [
    a,
    b,
    c,
    d,
    e,
  ]);
});
test("anonymous rows lacking source record/device identity are preserved", () => {
  const v = normalized({ sourceRecordId: undefined, deviceKey: undefined });
  assert.deepEqual(deduplicateObservations([v, v]), [v, v]);
});
test("no guessed measurement time from receivedAt", () => {
  const a = normalized({
    startMs: null,
    endMs: null,
    receivedAtMs: base.startMs,
  });
  assert.equal(a.startMs, null);
  assert.equal(a.endMs, null);
  assert.equal(comparableCohortKey(a), null);
});
test("unknown legacy wellness metadata remains unknown", () => {
  const a = normalizeObservation({
    source: "apple-health",
    metric: "heartRate",
    unit: "bpm",
    value: 66,
    startMs: base.startMs,
    endMs: base.startMs,
  });
  assert.ok(a);
  assert.equal(a.deviceKey, null);
  assert.equal(a.method, "unknown");
  assert.equal(a.quality, "unknown");
  assert.equal(a.durationMs, null);
  assert.equal(comparableCohortKey(a), null);
});
test("method label distinguishes ECG-HRV, optical PRV, vendor HRV and unspecified comparison", async () => {
  const { measurementLabel } =
    await import("../src/lib/health-measurement-provenance");
  assert.notEqual(
    measurementLabel(normalized()),
    measurementLabel(normalized({ method: "ppg-prv" })),
  );
  assert.notEqual(
    measurementLabel(normalized({ method: "ppg-prv" })),
    measurementLabel(normalized({ method: "wearable-reported" })),
  );
  assert.equal(normalized({ origin: "watch" }).origin, "watch");
  assert.equal(normalized().origin, "unknown");
});
test("native legacy adapter keeps only recorded time and source; no guessed method or window", async () => {
  const { normalizeImportedObservation } =
    await import("../src/lib/health-measurement-provenance");
  const o = normalizeImportedObservation({
    source: "apple-health",
    kind: "heartRate",
    value: 70,
    startMs: base.startMs,
    endMs: base.endMs,
    origin: "watch",
  });
  assert.ok(o);
  assert.equal(o.method, "unknown");
  assert.equal(o.durationMs, null);
  assert.equal(o.origin, "watch");
  assert.equal(o.quality, "unknown");
  assert.equal(o.deviceKey, null);
  assert.equal(o.unit, "bpm");
});
test("legacy adapter never invents HRV from pulse, rejects other metric classes and fabricated vendor data", async () => {
  const { normalizeImportedObservation } =
    await import("../src/lib/health-measurement-provenance");
  for (const kind of [
    "rmssd",
    "sdnn",
    "sleepStage",
    "bloodPressure",
    "breathingDisturbances",
  ])
    assert.equal(
      normalizeImportedObservation({
        source: "apple-health",
        kind,
        value: 70,
        startMs: base.startMs,
        endMs: base.endMs,
        origin: "watch",
      }),
      null,
    );
});
