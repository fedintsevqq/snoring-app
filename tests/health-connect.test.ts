import test from "node:test";
import assert from "node:assert/strict";
import {
  healthConnectAvailability,
  syncHealthConnectNight,
  type HealthConnectBridge,
} from "../src/lib/health-connect";
const start = 1_700_000_000_000,
  end = start + 3600000;
const request = { startMs: start, endMs: end, confirmed: true };
const sample = (
  kind: string,
  value: unknown,
  startMs = start,
  endMs = startMs,
) => ({
  kind,
  value,
  startMs,
  endMs,
  source: "health-connect",
  origin: "unknown",
});
const bridge = (response: unknown): HealthConnectBridge => ({
  status: async () => ({ state: "available" }),
  read: async () => response,
});
const available = (samples: unknown[], extras = {}) => ({
  state: "available",
  samples,
  truncated: false,
  failedKinds: [],
  ...extras,
});

test("Health Connect availability never reads data", async () => {
  let reads = 0;
  const b = {
    status: async () => ({ state: "available" }),
    read: async () => {
      reads++;
      return available([]);
    },
  };
  assert.equal(await healthConnectAvailability(b), "available");
  assert.equal(reads, 0);
});
for (const patch of [
  { confirmed: false },
  { startMs: NaN },
  { endMs: start },
  { endMs: start + 86400001 },
  { startMs: -1 },
  { startMs: start + 0.5 },
  { includeBloodPressure: "yes" },
]) {
  test(
    "Health Connect rejects unconfirmed/invalid interval " +
      JSON.stringify(patch),
    async () => {
      let reads = 0;
      await assert.rejects(
        syncHealthConnectNight({ ...request, ...patch } as never, {
          ...bridge(null),
          read: async () => {
            reads++;
            return null;
          },
        }),
      );
      assert.equal(reads, 0);
    },
  );
}
test("Health Connect returns unavailable if native status fails", async () => {
  assert.equal(
    await healthConnectAvailability({
      ...bridge(null),
      status: async () => {
        throw new Error("offline");
      },
    }),
    "unavailable",
  );
});
for (const state of ["empty_or_denied", "unavailable", "error"] as const) {
  test("Health Connect does not expose samples for " + state, async () => {
    assert.deepEqual(
      await syncHealthConnectNight(
        request,
        bridge({ state, samples: [sample("heartRate", 70)] }),
      ),
      { state, samples: [], truncated: false, failedKinds: [] },
    );
  });
}
test("Health Connect returns only requested range, data origin and known values", async () => {
  const raw = available([
    sample("heartRate", 70),
    sample("spo2", 98, start + 1),
    sample("respiratoryRate", 15, start + 2),
    sample("sleepStage", "light", start + 3, start + 3003),
    sample("heartRate", 99, end),
    sample("spo2", 110),
    sample("sleepStage", "REM-like", start, start + 1),
    sample("heartRate", 68, start - 1),
    { ...sample("heartRate", 70), source: "apple-health" },
  ]);
  const result = await syncHealthConnectNight(request, bridge(raw));
  assert.equal(result.state, "partial");
  assert.deepEqual(result.samples, raw.samples.slice(0, 4));
});
test("Health Connect keeps explicit BP pair atomic and never reads it when not selected", async () => {
  const raw = available([
    sample("bloodPressure", { systolic: 120, diastolic: 80 }),
    sample("heartRate", 70),
  ]);
  const result = await syncHealthConnectNight(request, bridge(raw));
  assert.equal(result.state, "partial");
  assert.deepEqual(result.samples, [raw.samples[1]]);
  const yes = await syncHealthConnectNight(
    { ...request, includeBloodPressure: true },
    bridge(raw),
  );
  assert.equal(yes.state, "available");
  assert.deepEqual(yes.samples, raw.samples);
});
test("Health Connect refuses malformed BP pair and clips only valid sleep interval", async () => {
  const result = await syncHealthConnectNight(
    { ...request, includeBloodPressure: true },
    bridge(
      available([
        sample("bloodPressure", { systolic: 80, diastolic: 100 }),
        sample("bloodPressure", {
          systolic: 120,
          diastolic: 80,
          diagnosis: "x",
        }),
        sample(
          "bloodPressure",
          { systolic: 120, diastolic: 80 },
          start,
          start + 1,
        ),
        { ...sample("sleepStage", "deep", start, start + 1000), clipped: true },
      ]),
    ),
  );
  assert.equal(result.state, "partial");
  assert.deepEqual(result.samples, [
    { ...sample("sleepStage", "deep", start, start + 1000), clipped: true },
  ]);
});
test("Health Connect exact duplicates are removed, distinct same-timestamp readings retained", async () => {
  const a = sample("heartRate", 70),
    b = sample("heartRate", 71);
  const result = await syncHealthConnectNight(
    request,
    bridge(available([a, b, a])),
  );
  assert.deepEqual(result.samples, [a, b]);
});
test("Health Connect enforces bounded per-kind rows and propagates partial type failures", async () => {
  const rows = Array.from({ length: 5001 }, (_, i) =>
    sample("heartRate", 70, start + i),
  );
  const result = await syncHealthConnectNight(
    request,
    bridge(
      available(rows, {
        failedKinds: ["spo2", "spo2", "bogus"],
        truncated: true,
      }),
    ),
  );
  assert.equal(result.samples.length, 5000);
  assert.equal(result.state, "partial");
  assert.equal(result.truncated, true);
  assert.deepEqual(result.failedKinds, ["spo2"]);
});
