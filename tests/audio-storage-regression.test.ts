import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import {
  indexedDB,
  IDBKeyRange,
  IDBObjectStore,
  IDBIndex,
} from "fake-indexeddb";
import {
  createRecording,
  savePart,
  exportRecording,
  getRecordingBlob,
  getRecording,
  updateSnoreAnalysisStatus,
  finishRecording,
} from "../src/lib/recordings";
import type { Recording } from "../src/lib/recordings";

Object.assign(globalThis, { indexedDB, IDBKeyRange });
const reset = () =>
  new Promise<void>((resolve, reject) => {
    const req = indexedDB.deleteDatabase("hrapnet-local");
    req.onsuccess = () => resolve();
    req.onerror = () => reject(req.error);
    req.onblocked = () => reject(new Error("QA database still open"));
  });
beforeEach(reset);
afterEach(reset);

const night: Recording = {
  id: "synthetic-recorder",
  startedAt: 1,
  duration: 0,
  size: 0,
  mimeType: "audio/mp4",
  status: "recording",
  samples: [],
};

test("materialized MediaRecorder chunks survive simulated loss of IDB external Blob backing", async () => {
  await createRecording(night);
  const original = IDBObjectStore.prototype.put;
  let lostBlobWrites = 0;
  IDBObjectStore.prototype.put = function (value, key?) {
    if (this.name === "parts" && value.data instanceof Blob) {
      lostBlobWrites++;
      return original.call(
        this,
        { ...value, data: new Blob([], { type: value.data.type }) },
        key,
      );
    }
    return original.call(this, value, key);
  };
  try {
    await savePart(night.id, 1, new Blob(["second"], { type: "" }), 2);
    await savePart(night.id, 0, new Blob(["first"], { type: "audio/mp4" }), 1);
    assert.equal(lostBlobWrites, 0);
    assert.equal((await getRecording(night.id))?.size, 11);
    const result = await exportRecording(night.id);
    assert.equal(result.blob.type, "audio/mp4");
    assert.equal(await result.blob.text(), "firstsecond");
    assert.equal(
      await (await getRecordingBlob(night.id)).text(),
      "firstsecond",
    );
  } finally {
    IDBObjectStore.prototype.put = original;
  }
});

test("an unreadable or truncated MediaRecorder chunk fails before claiming persisted bytes", async () => {
  await createRecording(night);
  const corrupt = new Blob(["bytes"], { type: "audio/mp4" });
  Object.defineProperty(corrupt, "arrayBuffer", {
    value: async () => new Uint8Array([1]).buffer,
  });
  await assert.rejects(savePart(night.id, 0, corrupt, 1));
  assert.equal((await getRecording(night.id))?.size, 0);
  assert.equal((await getRecordingBlob(night.id)).size, 0);
});

test("nonzero audio metadata with no readable audio fails export distinctly, without changing metadata", async () => {
  await createRecording({ ...night, size: 62500, status: "ready" });
  await assert.rejects(exportRecording(night.id), /аудио/i);
  assert.equal((await getRecording(night.id))?.size, 62500);
});

test("legacy IDB Blob remains readable via scoped primary-key fallback when the index loses its row", async () => {
  await createRecording({ ...night, size: 6, status: "ready" });
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open("hrapnet-local", 3);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction("parts", "readwrite");
      tx.objectStore("parts").put({
        key: `${night.id}:0`,
        recordingId: night.id,
        index: 0,
        data: new Blob(["legacy"], { type: "audio/mp4" }),
      });
      tx.oncomplete = () => resolve();
      tx.onabort = tx.onerror = () => reject(tx.error);
    });
  } finally {
    db.close();
  }
  const original = IDBIndex.prototype.getAll;
  IDBIndex.prototype.getAll = function (...args) {
    return this.name === "by-recording"
      ? original.call(this, IDBKeyRange.only("missing-index-row"))
      : original.apply(this, args);
  };
  try {
    const result = await exportRecording(night.id);
    assert.equal(await result.blob.text(), "legacy");
    assert.equal(result.blob.type, "audio/mp4");
    assert.equal(await (await getRecordingBlob(night.id)).text(), "legacy");
  } finally {
    IDBIndex.prototype.getAll = original;
  }
});

test("same-length byte corruption on durable readback aborts both audio and size update", async () => {
  await createRecording(night);
  const original = IDBObjectStore.prototype.put;
  IDBObjectStore.prototype.put = function (value, key?) {
    if (this.name === "parts" && value.data instanceof ArrayBuffer) {
      return original.call(
        this,
        { ...value, data: new Uint8Array(value.data.byteLength).buffer },
        key,
      );
    }
    return original.call(this, value, key);
  };
  try {
    await assert.rejects(savePart(night.id, 0, new Blob(["abc"])), /проверить/);
  } finally {
    IDBObjectStore.prototype.put = original;
  }
  assert.equal((await getRecording(night.id))?.size, 0);
  assert.equal((await getRecordingBlob(night.id)).size, 0);
});

test("actual detector version persists with zero snore events through incomplete status and finalization", async () => {
  await createRecording(night);
  await updateSnoreAnalysisStatus(night.id, "ready", "v6.2");
  assert.equal(
    (await getRecording(night.id))?.snoreAnalysisModelVersion,
    "v6.2",
  );
  await updateSnoreAnalysisStatus(
    night.id,
    "incomplete",
    "yamnet-audioset-fallback",
  );
  await updateSnoreAnalysisStatus(
    night.id,
    "ready",
    "yamnet-audioset-fallback",
  );
  await finishRecording({
    ...night,
    status: "interrupted",
    snoreAnalysisStatus: "incomplete",
  });
  const saved = await getRecording(night.id);
  assert.equal(saved?.snoreAnalysisModelVersion, "v6.2");
  assert.equal(saved?.snoreAnalysisStatus, "incomplete");
  assert.equal(saved?.snoreEvents?.length ?? 0, 0);
});

test("unavailable or invalid detector version does not invent model identity", async () => {
  await createRecording(night);
  await updateSnoreAnalysisStatus(night.id, "unavailable", "v6.2");
  assert.equal(
    (await getRecording(night.id))?.snoreAnalysisModelVersion,
    undefined,
  );
  await updateSnoreAnalysisStatus(night.id, "ready", "  unverified-v99  ");
  assert.equal(
    (await getRecording(night.id))?.snoreAnalysisModelVersion,
    undefined,
  );
  await updateSnoreAnalysisStatus(night.id, "ready", "approved-snore-head-v4");
  assert.equal(
    (await getRecording(night.id))?.snoreAnalysisModelVersion,
    "approved-snore-head-v4",
  );
});

test("partial legacy recording index cannot omit surviving canonical audio tail", async () => {
  await createRecording(night);
  await savePart(night.id, 0, new Blob(["first"], { type: "audio/mp4" }), 1);
  await savePart(night.id, 1, new Blob(["second"], { type: "audio/mp4" }), 2);
  // A distinct recording whose primary key shares the same textual prefix
  // must never be assembled into this recording.
  const neighbor: Recording = {
    ...night,
    id: night.id + ":neighbor",
    status: "ready",
  };
  await createRecording(neighbor);
  await savePart(neighbor.id, 0, new Blob(["unrelated"]), 1);
  const original = IDBIndex.prototype.getAll;
  IDBIndex.prototype.getAll = function (...args) {
    return this.name === "by-recording"
      ? original.call(this, args[0], 1)
      : original.apply(this, args);
  };
  try {
    assert.equal(
      await (await getRecordingBlob(night.id)).text(),
      "firstsecond",
    );
    assert.equal(
      await (await exportRecording(night.id)).blob.text(),
      "firstsecond",
    );
    assert.equal((await getRecording(night.id))?.size, 11);
    assert.equal((await getRecording(neighbor.id))?.size, 9);
  } finally {
    IDBIndex.prototype.getAll = original;
  }
});

test("available bytes do not imply complete audio when metadata or fragment indices disagree", async () => {
  await createRecording({ ...night, status: "ready", size: 12 });
  // Simulate an old write that claimed more bytes than its surviving part.
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open("hrapnet-local", 3);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction("parts", "readwrite");
      tx.objectStore("parts").put({
        key: `${night.id}:1`,
        recordingId: night.id,
        index: 1,
        data: new Blob(["tail"], { type: "audio/mp4" }),
      });
      tx.oncomplete = () => resolve();
      tx.onerror = tx.onabort = () => reject(tx.error);
    });
  } finally {
    db.close();
  }
  const result = await exportRecording(night.id);
  assert.equal(result.audioIntegrity, "size-or-parts-mismatch");
  assert.equal(await result.blob.text(), "tail");
  assert.equal((await getRecording(night.id))?.size, 12);
});
