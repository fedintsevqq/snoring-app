import assert from "node:assert/strict";
import { afterEach, beforeEach, test } from "node:test";
import { IDBKeyRange, IDBObjectStore, indexedDB } from "fake-indexeddb";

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

const clearDatabase = () =>
  new Promise<void>((resolve, reject) => {
    const request = indexedDB.deleteDatabase("hrapnet-local");
    request.onsuccess = () => resolve();
    request.onerror = () => reject(request.error);
    request.onblocked = () =>
      reject(new Error("Morning-report test database is open"));
  });
beforeEach(clearDatabase);
afterEach(clearDatabase);

const baseRecording = {
  id: "morning-storage-night",
  startedAt: 1_800_000_000_000,
  endedAt: 1_800_028_800_000,
  duration: 8 * 3_600,
  size: 5,
  mimeType: "audio/webm",
  status: "ready" as const,
  samples: [],
  snoreAnalysisStatus: "ready" as const,
  snoreAnalysisCoverage: 1,
  snoreModelVersion: "detector-v1",
  snoreEvents: [
    {
      id: "event-1",
      startSecond: 20,
      endSecond: 30,
      score: 0.9,
      model: "detector-v1",
    },
  ],
};

test("history and audio-availability checks compute metadata without reading stored Blob rows", async () => {
  const recordings = await import("../src/lib/recordings");
  await recordings.createRecording({ ...baseRecording, status: "recording" });
  await recordings.savePart(baseRecording.id, 0, new Blob(["sound"]), 10);
  const originalGet = IDBObjectStore.prototype.get;
  let partBlobReads = 0;
  IDBObjectStore.prototype.get = function (key) {
    if (this.name === "parts") partBlobReads += 1;
    return originalGet.call(this, key);
  };
  try {
    const history = await recordings.getRecordingHistory();
    assert.equal(history.recordings[0]?.snoreEventCount, 1);
    assert.equal(history.recordings[0]?.snoreEventDurationSeconds, 10);
    assert.equal(await recordings.hasRecordingAudio(baseRecording.id), true);
    assert.equal(partBlobReads, 0);
  } finally {
    IDBObjectStore.prototype.get = originalGet;
  }
});

test("morning check-in persists inside the existing NightJournal record", async () => {
  const recordings = await import("../src/lib/recordings");
  await recordings.createRecording(baseRecording);
  const journal = {
    recordingId: baseRecording.id,
    alcohol: false,
    caffeine: false,
    lateMeal: false,
    congestion: false,
    position: "unknown" as const,
    rested: 3,
    note: "",
    updatedAt: 100,
    morningCheckIn: {
      rested: 4,
      feeling: "well" as const,
      position: "side" as const,
      congestion: false,
      comment: "Короткий комментарий",
      updatedAt: 101,
    },
  };
  await recordings.saveJournal(journal, 100);
  const saved = await recordings.getJournal(baseRecording.id);
  assert.deepEqual(saved?.morningCheckIn, journal.morningCheckIn);
  const history = await recordings.getRecordingHistory();
  assert.equal(
    history.journals[baseRecording.id]?.morningCheckIn?.feeling,
    "well",
  );
});
