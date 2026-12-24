import { afterEach, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import {
  IDBIndex,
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

const makeRecording = (id: string): Recording => ({
  id,
  startedAt: Date.now() - 12 * 60 * 60 * 1_000,
  duration: 0,
  size: 0,
  mimeType: "audio/webm",
  status: "recording",
  samples: [],
});

test("8-, 12-, and 16-hour synthetic nights preserve all fragment order and metadata", async () => {
  const store = await import("../src/lib/recordings");
  const bytesPerChunk = 64;
  for (const hours of [8, 12, 16]) {
    const recording = makeRecording(`synthetic-${hours}-hour-night`);
    await store.createRecording(recording);
    const chunkCount = hours * 60 * 6;
    const writes: Promise<void>[] = [];
    for (let index = 0; index < chunkCount; index += 1) {
      const payload = new Uint8Array(bytesPerChunk);
      payload.fill(index % 251);
      writes.push(
        store.savePart(
          recording.id,
          index,
          new Blob([payload], { type: recording.mimeType }),
          (index + 1) * 10,
        ),
      );
    }
    await Promise.all(writes);

    const saved = await store.getRecording(recording.id);
    assert.equal(saved?.duration, hours * 60 * 60);
    assert.equal(saved?.size, chunkCount * bytesPerChunk);
    const audio = await store.getRecordingBlob(recording.id);
    assert.equal(audio.size, chunkCount * bytesPerChunk);
    assert.equal(audio.type, recording.mimeType);
    const bytes = new Uint8Array(await audio.arrayBuffer());
    for (let index = 0; index < chunkCount; index += 1) {
      const expected = index % 251;
      const start = index * bytesPerChunk;
      assert.ok(
        bytes
          .subarray(start, start + bytesPerChunk)
          .every((value) => value === expected),
        `${hours}h chunk ${index} is present and in order`,
      );
    }
    await store.finishRecording({
      ...recording,
      duration: hours * 60 * 60,
      size: chunkCount * bytesPerChunk,
      status: "ready",
    });
  }
});

test("simulated quota rollback of a chunk write leaves audio and metadata unchanged", async () => {
  const store = await import("../src/lib/recordings");
  const recording = makeRecording("quota-failure-atomicity");
  await store.createRecording(recording);
  await store.savePart(recording.id, 0, new Blob(["committed"]), 10);

  const originalPut = IDBObjectStore.prototype.put;
  let quotaTriggered = false;
  IDBObjectStore.prototype.put = function (value, ...args) {
    const request = originalPut.apply(this, [value, ...args]);
    if (
      !quotaTriggered &&
      typeof value === "object" &&
      value !== null &&
      "key" in value &&
      value.key === `${recording.id}:1`
    ) {
      quotaTriggered = true;
      const transaction = this.transaction;
      queueMicrotask(() => transaction.abort());
    }
    return request;
  };
  try {
    await assert.rejects(
      store.savePart(recording.id, 1, new Blob(["quota rejected"]), 20),
    );
  } finally {
    IDBObjectStore.prototype.put = originalPut;
  }

  assert.equal(quotaTriggered, true);
  const saved = await store.getRecording(recording.id);
  assert.equal(saved?.duration, 10);
  assert.equal(saved?.size, 9);
  assert.equal((await store.getRecordingBlob(recording.id)).size, 9);
});

test("abrupt transaction abort restores only the committed audio prefix during recovery", async () => {
  const store = await import("../src/lib/recordings");
  const recording = makeRecording("quota-abort-prefix");
  await store.createRecording(recording);
  await store.savePart(recording.id, 0, new Blob(["committed"]), 10);

  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, 2);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(["parts", "recordings"], "readwrite");
    tx.objectStore("parts").put({
      key: `${recording.id}:1`,
      recordingId: recording.id,
      index: 1,
      data: new Blob(["uncommitted"]),
    });
    const rowRequest = tx.objectStore("recordings").get(recording.id);
    rowRequest.onsuccess = () => {
      const row = rowRequest.result as Recording;
      row.duration = 20;
      row.size += 11;
      tx.objectStore("recordings").put(row);
      tx.abort();
    };
    tx.oncomplete = () => reject(new Error("expected simulated abrupt abort"));
    tx.onabort = () => resolve();
    tx.onerror = () => resolve();
  });
  db.close();

  const recovered = await store.recoverInterruptedRecordings(
    Date.now() + 31_000,
  );
  assert.equal(recovered.length, 1);
  assert.equal(recovered[0].status, "interrupted");
  assert.equal(recovered[0].duration, 10);
  assert.equal(recovered[0].size, 9);
  assert.equal((await store.getRecordingBlob(recording.id)).size, 9);
});

test("paused recording remains leased while elapsed duration and audio stay unchanged", async () => {
  const store = await import("../src/lib/recordings");
  const lifecycle = await import("../src/lib/recording-lifecycle");
  const recording = makeRecording("paused-night-lease");
  await store.createRecording(recording);
  await store.savePart(recording.id, 0, new Blob(["before pause"]), 10);
  const pausedAt = Date.now();
  await store.touchRecording(recording.id, pausedAt);

  assert.equal(
    lifecycle.shouldRefreshRecordingLease("recording", "paused"),
    true,
  );
  await store.touchRecording(recording.id, pausedAt + 30_000);
  assert.deepEqual(
    await store.recoverInterruptedRecordings(pausedAt + 31_000),
    [],
    "a heartbeat during a long pause must keep another tab from recovering it",
  );
  const saved = await store.getRecording(recording.id);
  assert.equal(saved?.status, "recording");
  assert.equal(saved?.duration, 10);
  assert.equal((await store.getRecordingBlob(recording.id)).size, 12);
});

test("concurrent tabs share the lease but unique chunk indexes retain accurate size and duration", async () => {
  const tabA = await import("../src/lib/recordings");
  const tabB = await import("../src/lib/recordings");
  const recording = makeRecording("two-tab-night");
  await tabA.createRecording(recording);

  await Promise.all([
    tabA.savePart(recording.id, 0, new Blob(["first"]), 10),
    tabB.savePart(recording.id, 1, new Blob(["second"]), 20),
    tabA.appendSamples(recording.id, [{ second: 15, rms: 0.2, peak: 0.3 }]),
    tabB.appendSamples(recording.id, [{ second: 5, rms: 0.1, peak: 0.2 }]),
  ]);

  const saved = await tabA.getRecording(recording.id);
  assert.equal(saved?.size, 11);
  assert.equal(saved?.duration, 20);
  assert.deepEqual(
    saved?.samples?.map((sample) => sample.second),
    [5, 15],
  );
  assert.equal((await tabB.getRecordingBlob(recording.id)).size, 11);
});

test("recording history reads do not materialize all audio-part rows with getAll", async () => {
  const store = await import("../src/lib/recordings");
  const recording = makeRecording("history-read-memory-shape");
  await store.createRecording(recording);
  for (let index = 0; index < 240; index += 1) {
    await store.savePart(
      recording.id,
      index,
      new Blob(["x".repeat(128)]),
      (index + 1) * 10,
    );
  }

  const originalGetAll = IDBIndex.prototype.getAll;
  const originalOpenCursor = IDBIndex.prototype.openCursor;
  let cursorRequests = 0;
  let getAllRequests = 0;
  IDBIndex.prototype.getAll = function (
    ...args: Parameters<typeof originalGetAll>
  ) {
    getAllRequests += 1;
    return originalGetAll.apply(this, args);
  };
  IDBIndex.prototype.openCursor = function (...args) {
    cursorRequests += 1;
    return originalOpenCursor.apply(this, args);
  };
  try {
    const audio = await store.getRecordingBlob(recording.id);
    assert.equal(audio.size, 240 * 128);
  } finally {
    IDBIndex.prototype.getAll = originalGetAll;
    IDBIndex.prototype.openCursor = originalOpenCursor;
  }
  assert.equal(
    getAllRequests,
    0,
    "large audio payloads must not be loaded as one getAll result",
  );
  assert.equal(
    cursorRequests,
    1,
    "audio parts should be visited incrementally",
  );
});
