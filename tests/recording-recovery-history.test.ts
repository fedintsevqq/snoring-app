import { afterEach, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import {
  IDBDatabase,
  IDBKeyRange,
  IDBObjectStore,
  indexedDB,
} from "fake-indexeddb";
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

test("recovery scans candidates with a cursor instead of materializing full recording history", async () => {
  const store = await import("../src/lib/recordings");
  await store.createRecording({
    id: "cursor-recovery-target",
    startedAt: Date.now() - 60_000,
    duration: 10,
    size: 0,
    mimeType: "audio/webm",
    status: "recording",
    samples: Array.from({ length: 1_000 }, (_, second) => ({
      second,
      rms: 0.1,
      peak: 0.2,
    })),
  });
  const originalGetAll = IDBObjectStore.prototype.getAll;
  let recordingGetAllCalls = 0;
  IDBObjectStore.prototype.getAll = function (...args) {
    if (this.name === "recordings") recordingGetAllCalls += 1;
    return originalGetAll.apply(this, args);
  };
  try {
    const recovered = await store.recoverInterruptedRecordings(
      Date.now() + 31_000,
    );
    assert.equal(recovered.length, 1);
  } finally {
    IDBObjectStore.prototype.getAll = originalGetAll;
  }
  assert.equal(recordingGetAllCalls, 0);
});

test("history batches 1,000 nights and journals in one transaction while omitting heavy analysis payloads", async () => {
  const store = await import("../src/lib/recordings");
  await store.getSettings();
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, 2);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(["recordings", "journal"], "readwrite");
    const recordings = tx.objectStore("recordings");
    const journals = tx.objectStore("journal");
    for (let index = 0; index < 1_000; index += 1) {
      const id = `synthetic-history-${index}`;
      const recording: Recording = {
        id,
        startedAt: index,
        duration: 3_600,
        size: 20_000,
        mimeType: "audio/webm",
        status: "ready",
        samples: [],
        snoreEvents: Array.from({ length: 1 }, (_, event) => ({
          id: `${id}-event-${event}`,
          startSecond: event,
          endSecond: event + 1,
          score: 0.6,
          model: "synthetic",
          personalizationEmbedding: Array(1_024).fill(0.1),
        })),
      };
      recordings.put(recording);
      journals.put({
        recordingId: id,
        alcohol: false,
        caffeine: false,
        lateMeal: false,
        congestion: false,
        position: "unknown",
        rested: 3,
        note: `note ${index}`,
        updatedAt: index,
      });
    }
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error);
  });
  db.close();

  const originalTransaction = IDBDatabase.prototype.transaction;
  let historyTransactions = 0;
  IDBDatabase.prototype.transaction = function (stores, ...args) {
    const names = Array.isArray(stores) ? stores : [stores];
    if (names.includes("recordings") && names.includes("journal"))
      historyTransactions += 1;
    return originalTransaction.call(this, stores, ...args);
  };
  try {
    const history = await store.getRecordingHistory();
    assert.equal(history.recordings.length, 1_000);
    assert.equal(Object.keys(history.journals).length, 1_000);
    assert.equal(history.recordings[0].snoreEvents, undefined);
    assert.equal(history.recordings[0].snoreEventCount, 1);
    assert.equal(history.recordings[0].snoreEventDurationSeconds, 1);
    assert.equal(history.recordings[0].snoreEventTimingBuckets?.[0], 1);
    assert.equal(history.recordings[0].samples.length, 0);
  } finally {
    IDBDatabase.prototype.transaction = originalTransaction;
  }
  assert.equal(historyTransactions, 1);
});
