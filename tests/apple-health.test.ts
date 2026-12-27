import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  healthKitAvailability,
  syncHealthKitNight,
  type HealthKitBridge,
} from "../src/lib/apple-health";

const startMs = 1_700_000_000_000;
const endMs = startMs + 60_000;
const sample = {
  kind: "heartRate",
  startMs,
  endMs: startMs + 1000,
  value: 62,
  origin: "watch",
  source: "apple-health",
} as const;
test("HealthKit status probe never requests authorization or reads actual health samples", async () => {
  let calls = 0;
  const bridge: HealthKitBridge = {
    status: async () => ({ state: "available" }),
    read: async () => {
      calls++;
      throw new Error("not called");
    },
  };
  assert.equal(await healthKitAvailability(bridge), "available");
  assert.equal(calls, 0);
});

test("only explicit confirmation and a bounded night can call native HealthKit read", async () => {
  const calls: unknown[] = [];
  const bridge: HealthKitBridge = {
    status: async () => ({ state: "available" }),
    read: async (args) => {
      calls.push(args);
      return {
        state: "available",
        samples: [sample],
        truncated: false,
        failedKinds: [],
      };
    },
  };
  for (const args of [
    { startMs, endMs, confirmed: false },
    { startMs: endMs, endMs: startMs, confirmed: true },
    { startMs, endMs: startMs + 24 * 3600_000 + 1, confirmed: true },
    { startMs: NaN, endMs, confirmed: true },
  ]) {
    await assert.rejects(syncHealthKitNight(args, bridge));
  }
  assert.equal(calls.length, 0);
  const result = await syncHealthKitNight(
    { startMs, endMs, confirmed: true },
    bridge,
  );
  assert.deepEqual(calls, [{ startMs, endMs, confirmed: true }]);
  assert.deepEqual(result.samples, [sample]);
});

test("unavailable / empty HealthKit data is never asserted to mean read permission denied", async () => {
  const bridge: HealthKitBridge = {
    status: async () => ({ state: "unavailable" }),
    read: async () => ({
      state: "empty_or_denied",
      samples: [],
      truncated: false,
      failedKinds: [],
    }),
  };
  assert.equal(await healthKitAvailability(bridge), "unavailable");
  assert.equal(
    (await syncHealthKitNight({ startMs, endMs, confirmed: true }, bridge))
      .state,
    "empty_or_denied",
  );
});

test("invalid or out-of-window native samples fail closed without exposing source identifiers", async () => {
  const bridge: HealthKitBridge = {
    status: async () => ({ state: "available" }),
    read: async () => ({
      state: "available",
      samples: [
        sample,
        { ...sample, startMs: startMs - 1 },
        { ...sample, kind: "spo2", value: 150 },
        { ...sample, origin: "other", sourceName: "personal app" },
      ],
      truncated: false,
      failedKinds: [],
    }),
  };
  const r = await syncHealthKitNight(
    { startMs, endMs, confirmed: true },
    bridge,
  );
  assert.equal(r.state, "partial");
  assert.deepEqual(r.samples, [sample, { ...sample, origin: "other" }]);
});

test("optional native health permission and runtime gate do not grant health access to base CI", () => {
  const base = readFileSync("src-tauri/capabilities/mobile.json", "utf8");
  const defaults = readFileSync(
    "src-tauri/plugins/tauri-plugin-night-recorder/permissions/default.toml",
    "utf8",
  );
  const native = readFileSync(
    "src-tauri/plugins/tauri-plugin-night-recorder/ios/Sources/HealthKitNightReader.swift",
    "utf8",
  );
  const config = JSON.parse(
    readFileSync("src-tauri/tauri.healthkit-qa.conf.json", "utf8"),
  );
  assert.doesNotMatch(base, /allow-read-health/);
  assert.doesNotMatch(defaults, /allow-read-health/);
  assert.match(native, /XrapaHealthKitEnabled/);
  assert.match(native, /requestAuthorization\(toShare:\s*\[\],\s*read:/);
  assert.doesNotMatch(
    native,
    /enableBackgroundDelivery|store\.save\(|HKAnchoredObjectQuery/,
  );
  assert.ok(
    config.app.security.capabilities.some((item: { permissions?: string[] }) =>
      item.permissions?.includes("night-recorder:allow-read-health"),
    ),
  );
});

test("Apple breathing disturbances are opt-in observations, not inferred apnea events", async () => {
  const observation = {
    ...sample,
    kind: "breathingDisturbances",
    value: 9.4,
  } as const;
  const bridge: HealthKitBridge = {
    status: async () => ({ state: "available" }),
    read: async () => ({
      state: "available",
      samples: [observation],
      truncated: false,
      failedKinds: [],
    }),
  };
  assert.deepEqual(
    (await syncHealthKitNight({ startMs, endMs, confirmed: true }, bridge))
      .samples,
    [],
  );
  const r = await syncHealthKitNight(
    { startMs, endMs, confirmed: true, includeBreathingDisturbances: true },
    bridge,
  );
  assert.deepEqual(r.samples, [observation]);
  assert.equal(r.state, "available");
});

test("partial metrics preserve valid local observations and indicate missing or limited query results", async () => {
  const bridge: HealthKitBridge = {
    status: async () => ({ state: "available" }),
    read: async () => ({
      state: "partial",
      samples: [sample],
      truncated: true,
      failedKinds: ["spo2", "spo2", "unsupported"],
    }),
  };
  const r = await syncHealthKitNight(
    { startMs, endMs, confirmed: true },
    bridge,
  );
  assert.equal(r.state, "partial");
  assert.equal(r.truncated, true);
  assert.deepEqual(r.failedKinds, ["spo2"]);
  assert.deepEqual(r.samples, [sample]);
});

test("platform-specific health commands use separate native bridges and optional BP pair contract", () => {
  const plugin = "src-tauri/plugins/tauri-plugin-night-recorder";
  const build = readFileSync(`${plugin}/build.rs`, "utf8");
  const native = readFileSync(`${plugin}/src/mobile.rs`, "utf8");
  const models = readFileSync(`${plugin}/src/models.rs`, "utf8");
  for (const name of [
    "health_status",
    "read_health",
    "health_connect_status",
    "read_health_connect",
  ])
    assert.ok(build.includes(`"${name}"`));
  assert.match(
    native,
    /target_os = "ios"[\s\S]*run_mobile_plugin_async\("readHealth"/,
  );
  assert.match(
    native,
    /target_os = "android"[\s\S]*run_mobile_plugin_async\("readHealthConnect"/,
  );
  assert.match(
    models,
    /BloodPressure\s*\{\s*systolic:\s*f64,\s*diastolic:\s*f64/,
  );
  assert.match(models, /include_blood_pressure:\s*Option<bool>/);
});
