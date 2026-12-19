import { afterEach, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { IDBKeyRange, indexedDB } from "fake-indexeddb";
import type { Recording } from "../src/lib/recordings";

Object.defineProperty(globalThis, "indexedDB", {
  value: indexedDB,
  configurable: true,
  writable: true,
});
Object.defineProperty(globalThis, "IDBKeyRange", {
  value: IDBKeyRange,
  configurable: true,
  writable: true,
});

const DB_NAME = "hrapnet-local";
const clearDatabase = () =>
  new Promise<void>((resolve, reject) => {
    const request = indexedDB.deleteDatabase(DB_NAME);
    request.onsuccess = () => resolve();
    request.onerror = () => reject(request.error);
    request.onblocked = () => reject(new Error("Test database is still open"));
  });

beforeEach(clearDatabase);
afterEach(clearDatabase);

test("saves, orders, reconstructs, and deletes a night and its journal", async () => {
  const store = await import("../src/lib/recordings");
  const night: Recording = {
    id: "night-a",
    startedAt: 10,
    duration: 0,
    size: 0,
    mimeType: "audio/webm;codecs=opus",
    status: "recording",
    samples: [],
  };
  await store.createRecording(night);
  await store.savePart(
    night.id,
    0,
    new Blob(["first"], { type: night.mimeType }),
  );
  await store.savePart(
    night.id,
    1,
    new Blob(["second"], { type: night.mimeType }),
  );
  await store.appendSamples(night.id, [{ second: 10, rms: 0.04, peak: 0.12 }]);
  await store.finishRecording({
    ...night,
    endedAt: 20,
    duration: 20,
    size: 11,
    status: "ready",
    samples: [{ second: 10, rms: 0.04, peak: 0.12 }],
  });
  await store.saveJournal({
    recordingId: night.id,
    alcohol: false,
    caffeine: true,
    lateMeal: false,
    congestion: false,
    position: "side",
    rested: 4,
    note: "test",
    updatedAt: 20,
  });
  await store.createRecording({ ...night, id: "night-b", startedAt: 30 });

  const rows = await store.listRecordings();
  assert.deepEqual(
    rows.map((row) => row.id),
    ["night-b", "night-a"],
  );
  assert.equal(rows[1].status, "ready");
  const blob = await store.getRecordingBlob(night.id);
  assert.equal(blob.size, 11);
  assert.equal(await blob.text(), "firstsecond");
  assert.equal((await store.getJournal(night.id))?.position, "side");

  await store.removeRecording(night.id);
  assert.deepEqual(
    (await store.listRecordings()).map((row) => row.id),
    ["night-b"],
  );
  assert.equal(await store.getJournal(night.id), undefined);
  assert.equal((await store.getRecordingBlob(night.id)).size, 0);
});

test("persists snore events and analysis availability on the recording locally", async () => {
  const store = await import("../src/lib/recordings");
  const night: Recording = {
    id: "snore-night",
    startedAt: 100,
    duration: 0,
    size: 0,
    mimeType: "audio/webm",
    status: "recording",
    samples: [],
  };
  const event = {
    id: "event-1",
    startSecond: 12.5,
    endSecond: 14,
    score: 0.38,
    model: "yamnet-tfjs-v1",
  };
  await store.createRecording(night);
  await store.updateSnoreAnalysisStatus(night.id, "ready");
  await store.saveSnoreEvent(night.id, event);
  await store.saveSnoreEvent(night.id, { ...event, score: 0.44 });

  const saved = await store.getRecording(night.id);
  assert.equal(saved?.snoreAnalysisStatus, "ready");
  assert.deepEqual(saved?.snoreEvents, [{ ...event, score: 0.44 }]);
});

test("recovers interrupted nights and keeps the duration of saved fragments", async () => {
  const store = await import("../src/lib/recordings");
  const night: Recording = {
    id: "in-progress",
    startedAt: 100,
    duration: 0,
    size: 0,
    mimeType: "audio/webm",
    status: "recording",
    samples: [],
    snoreAnalysisStatus: "ready",
    snoreEvents: [],
  };
  await store.createRecording(night);
  await store.savePart(
    night.id,
    0,
    new Blob(["first"], { type: night.mimeType }),
  );
  await store.savePart(
    night.id,
    1,
    new Blob(["second"], { type: night.mimeType }),
  );

  const recovered = await store.recoverInterruptedRecordings();
  assert.equal(recovered.length, 1);
  assert.equal(recovered[0].status, "interrupted");
  assert.equal(recovered[0].snoreAnalysisStatus, "incomplete");
  assert.equal(recovered[0].duration, 20);
  assert.equal((await store.listRecordings())[0].status, "interrupted");
  assert.equal((await store.getRecordingBlob(night.id)).size, 11);
});

test("upgrades the original v1 database without losing old nights", async () => {
  const request = indexedDB.open(DB_NAME, 1);
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    request.onupgradeneeded = () => {
      const database = request.result;
      database.createObjectStore("recordings", { keyPath: "id" });
      const parts = database.createObjectStore("parts", { keyPath: "key" });
      parts.createIndex("by-recording", "recordingId", { unique: false });
      request.transaction!.objectStore("recordings").put({
        id: "legacy",
        startedAt: 50,
        duration: 8,
        size: 4,
        mimeType: "audio/webm",
      });
      parts.put({
        key: "legacy:0",
        recordingId: "legacy",
        index: 0,
        data: new Blob(["old!"]),
      });
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  db.close();

  const store = await import("../src/lib/recordings");
  const [legacy] = await store.listRecordings();
  assert.equal(legacy.id, "legacy");
  assert.equal(legacy.status, "ready");
  assert.deepEqual(legacy.samples, []);
  assert.equal((await store.getRecordingBlob("legacy")).size, 4);
});

test("fills newly introduced profile and alarm defaults when reading older settings", async () => {
  const store = await import("../src/lib/recordings");
  await store.saveSettings({
    deviceId: "old-microphone",
    bitrate: 32_000,
    keepAwake: false,
  });
  const settings = await store.getSettings();
  assert.equal(settings.deviceId, "old-microphone");
  assert.equal(settings.profile.setupComplete, false);
  assert.equal(settings.alarm.enabled, false);
  assert.equal(settings.alarm.stopRecordingAtAlarm, true);
  assert.deepEqual(settings.alarm.extraSchedules, []);
});

test("clears recordings, audio parts, journals, and saved settings together", async () => {
  const store = await import("../src/lib/recordings");
  const night: Recording = {
    id: "clear-me",
    startedAt: 200,
    duration: 10,
    size: 4,
    mimeType: "audio/webm",
    status: "ready",
    samples: [],
  };
  await store.createRecording(night);
  await store.savePart(night.id, 0, new Blob(["audio"]));
  await store.saveJournal({
    recordingId: night.id,
    alcohol: false,
    caffeine: false,
    lateMeal: false,
    congestion: false,
    position: "unknown",
    rested: 3,
    note: "private note",
    updatedAt: 200,
  });
  await store.saveSettings({
    ...store.DEFAULT_SETTINGS,
    deviceId: "mic-private-id",
    bitrate: 32_000,
    keepAwake: false,
  });

  await store.clearAllData();

  assert.deepEqual(await store.listRecordings(), []);
  assert.equal(await store.getJournal(night.id), undefined);
  assert.equal((await store.getRecordingBlob(night.id)).size, 0);
  assert.deepEqual(await store.getSettings(), store.DEFAULT_SETTINGS);
});
