import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { indexedDB, IDBKeyRange } from "fake-indexeddb";
import type { Recording } from "../src/lib/recordings";
import * as storage from "../src/lib/recordings";
import {
  healthNightWindow,
  makeHealthDevicePreview,
  summarizeHealthDeviceImport,
} from "../src/lib/health-device-sync";

Object.assign(globalThis, { indexedDB, IDBKeyRange });
const reset = () =>
  new Promise<void>((resolve, reject) => {
    const req = indexedDB.deleteDatabase("hrapnet-local");
    req.onsuccess = () => resolve();
    req.onerror = () => reject(req.error);
    req.onblocked = () => reject(new Error("blocked"));
  });
beforeEach(reset);
afterEach(reset);
const night: Recording = {
  id: "fixture-night",
  startedAt: 1700000000000,
  endedAt: 1700000060000,
  duration: 60,
  size: 0,
  mimeType: "audio/wav",
  status: "ready",
  samples: [],
  biometrics: [{ timestamp: 1700000000000, heartRate: 63 }],
};
const window = healthNightWindow(night)!;
const observation = {
  source: "apple-health",
  kind: "heartRate",
  startMs: window.startMs,
  endMs: window.startMs,
  value: 72,
  origin: "watch",
} as const;
const apple = () =>
  makeHealthDevicePreview(
    night,
    "apple-health",
    {
      state: "available",
      samples: [observation],
      failedKinds: [],
      truncated: false,
    },
    false,
  );
test("local health imports are isolated from Recording/backup and replace per source, not existing biometrics", async () => {
  await storage.createRecording(night);
  const first = await storage.saveHealthDeviceImport(night, apple(), {
    confirmed: true,
    expectedPriorImportedAt: null,
  });
  const second = await storage.saveHealthDeviceImport(night, apple(), {
    confirmed: true,
    expectedPriorImportedAt: first.importedAt,
  });
  const android = makeHealthDevicePreview(
    night,
    "health-connect",
    {
      state: "available",
      samples: [
        {
          ...observation,
          source: "health-connect",
          kind: "bloodPressure",
          value: { systolic: 120, diastolic: 80 },
        },
      ],
      failedKinds: [],
      truncated: false,
    },
    true,
  );
  await storage.saveHealthDeviceImport(night, android, {
    confirmed: true,
    expectedPriorImportedAt: null,
  });
  assert.equal((await storage.getHealthDeviceImports(night)).length, 2);
  assert.equal(second.samples.length, 1);
  assert.deepEqual(
    (await storage.getRecording(night.id))?.biometrics,
    night.biometrics,
  );
  assert.doesNotMatch(
    JSON.stringify(await storage.getLocalBackupSnapshot()),
    /apple-health|health-connect/,
  );
  assert.doesNotMatch(
    JSON.stringify((await storage.exportRecording(night.id)).recording),
    /apple-health|health-connect/,
  );
  const summaries = await storage.getHealthDeviceSummaries(night);
  assert.equal(summaries.length, 2);
  assert.ok(summaries.every((s) => !Object.hasOwn(s, "samples")));
  await storage.removeRecording(night.id);
  assert.deepEqual(await storage.getHealthDeviceImports(night), []);
});

test("stale, deleted, aborted, or unconfirmed preview cannot overwrite persisted observations", async () => {
  await storage.createRecording(night);
  const first = await storage.saveHealthDeviceImport(night, apple(), {
    confirmed: true,
    expectedPriorImportedAt: null,
  });
  await assert.rejects(
    storage.saveHealthDeviceImport(night, apple(), {
      confirmed: false as true,
      expectedPriorImportedAt: first.importedAt,
    }),
    /не подтверждено/,
  );
  await assert.rejects(
    storage.saveHealthDeviceImport(night, apple(), {
      confirmed: true,
      expectedPriorImportedAt: null,
    }),
    /изменил/,
  );
  const controller = new AbortController();
  controller.abort();
  await assert.rejects(
    storage.saveHealthDeviceImport(night, apple(), {
      confirmed: true,
      expectedPriorImportedAt: first.importedAt,
      signal: controller.signal,
    }),
  );
  await assert.rejects(
    storage.saveHealthDeviceImport({ ...night, duration: 61 }, apple(), {
      confirmed: true,
      expectedPriorImportedAt: first.importedAt,
    }),
    /изменил/,
  );
  assert.equal(
    (await storage.getHealthDeviceImports(night))[0].importedAt,
    first.importedAt,
  );
  await storage.removeRecording(night.id);
  await assert.rejects(
    storage.saveHealthDeviceImport(night, apple(), {
      confirmed: true,
      expectedPriorImportedAt: null,
    }),
  );
});

test("selected window bounds and source-only observations preserve missingness", () => {
  assert.equal(healthNightWindow({ ...night, status: "recording" }), null);
  assert.equal(
    healthNightWindow({
      ...night,
      duration: 90001,
      endedAt: night.startedAt + 90001000,
    }),
    null,
  );
  assert.equal(
    healthNightWindow({ ...night, audioClockDiscontinuous: true })?.approximate,
    true,
  );
  assert.throws(() =>
    makeHealthDevicePreview(
      night,
      "apple-health",
      {
        state: "empty_or_denied",
        samples: [],
        failedKinds: [],
        truncated: false,
      },
      false,
    ),
  );
  const preview = makeHealthDevicePreview(
    night,
    "apple-health",
    {
      state: "available",
      samples: [observation, { ...observation, startMs: window.startMs - 1 }],
      failedKinds: [],
      truncated: false,
    },
    false,
  );
  assert.equal(preview.state, "partial");
  const summary = summarizeHealthDeviceImport({
    ...preview,
    importedAt: window.endMs,
  });
  assert.deepEqual(summary.missingKinds, [
    "spo2",
    "respiratoryRate",
    "sleepStage",
  ]);
  assert.equal(summary.observationCount, 1);
  assert.equal(summary.originCounts.watch, 1);
});

test("source removal needs explicit confirmation and current revision; other source and original night remain", async () => {
  await storage.createRecording(night);
  const appleRow = await storage.saveHealthDeviceImport(night, apple(), {
    confirmed: true,
    expectedPriorImportedAt: null,
  });
  const android = makeHealthDevicePreview(
    night,
    "health-connect",
    {
      state: "available",
      samples: [
        {
          ...observation,
          source: "health-connect",
          kind: "bloodPressure",
          value: { systolic: 120, diastolic: 80 },
        },
      ],
      failedKinds: [],
      truncated: false,
    },
    true,
  );
  await storage.saveHealthDeviceImport(night, android, {
    confirmed: true,
    expectedPriorImportedAt: null,
  });
  await assert.rejects(
    storage.removeHealthDeviceImport(night, "apple-health", {
      confirmed: false as true,
      expectedPriorImportedAt: appleRow.importedAt,
    }),
  );
  await assert.rejects(
    storage.removeHealthDeviceImport(night, "apple-health", {
      confirmed: true,
      expectedPriorImportedAt: appleRow.importedAt + 1,
    }),
  );
  const controller = new AbortController();
  controller.abort();
  await assert.rejects(
    storage.removeHealthDeviceImport(night, "apple-health", {
      confirmed: true,
      expectedPriorImportedAt: appleRow.importedAt,
      signal: controller.signal,
    }),
  );
  await assert.rejects(
    storage.removeHealthDeviceImport(
      { ...night, startedAt: night.startedAt + 1 },
      "apple-health",
      { confirmed: true, expectedPriorImportedAt: appleRow.importedAt },
    ),
  );
  assert.equal((await storage.getHealthDeviceImports(night)).length, 2);
  await storage.removeHealthDeviceImport(night, "apple-health", {
    confirmed: true,
    expectedPriorImportedAt: appleRow.importedAt,
  });
  assert.deepEqual(
    (await storage.getHealthDeviceImports(night)).map((r) => r.source),
    ["health-connect"],
  );
  assert.deepEqual(
    (await storage.getRecording(night.id))?.biometrics,
    night.biometrics,
  );
  assert.ok(await storage.getRecording(night.id));
  await storage.clearAllData();
  assert.deepEqual(await storage.getHealthDeviceImports(night), []);
});
