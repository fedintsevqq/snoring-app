import "fake-indexeddb/auto";
import test, { afterEach, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { indexedDB } from "fake-indexeddb";
import {
  getLocalBackupSnapshot,
  listRecordingAudioPartMetadata,
  mergeLocalBackupMetadata,
  restoreBackupAudioPart,
  type Recording,
} from "../src/lib/recordings";

const DB = "hrapnet-local";
const clear = () =>
  new Promise<void>((resolve, reject) => {
    const request = indexedDB.deleteDatabase(DB);
    request.onsuccess = () => resolve();
    request.onerror = () => reject(request.error);
    request.onblocked = () =>
      reject(new Error("Recording fixture DB is still open"));
  });
beforeEach(clear);
afterEach(clear);
const openFixtureDb = () =>
  new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open(DB, 2);
    request.onupgradeneeded = () => {
      const db = request.result;
      db.createObjectStore("recordings", { keyPath: "id" });
      const parts = db.createObjectStore("parts", { keyPath: "key" });
      parts.createIndex("by-recording", "recordingId", { unique: false });
      db.createObjectStore("journal", { keyPath: "recordingId" });
      db.createObjectStore("settings", { keyPath: "key" });
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
const existing: Recording = {
  id: "collision",
  startedAt: 1000,
  duration: 60,
  size: 12,
  mimeType: "audio/webm",
  status: "ready",
  samples: [],
};

test("restore skips journal and audio for a conflicting recording ID without overwriting local metadata", async () => {
  const db = await openFixtureDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction("recordings", "readwrite");
    tx.objectStore("recordings").put(existing);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
  db.close();
  const incoming = { ...existing, startedAt: 2000 };
  const result = await mergeLocalBackupMetadata({
    recordings: [
      {
        recording: incoming,
        journal: { recordingId: "collision", note: "Из архива", updatedAt: 1 },
      },
    ],
  });
  assert.deepEqual(result.conflicts, ["collision"]);
  assert.equal(result.addedJournals, 0);
  const snapshot = await getLocalBackupSnapshot();
  assert.equal(snapshot.recordings[0]?.recording.startedAt, 1000);
  assert.equal(snapshot.recordings[0]?.journal, null);
  await assert.rejects(
    () => restoreBackupAudioPart("missing", 0, new Blob([new Uint8Array([1])])),
    /без связанной записи/,
  );
});

test("audio part restore is add-only and idempotent", async () => {
  const result = await mergeLocalBackupMetadata({
    recordings: [{ recording: existing, journal: null }],
  });
  assert.equal(result.addedRecordings, 1);
  const bytes = new Blob([new Uint8Array([1, 2, 3])]);
  assert.equal(await restoreBackupAudioPart(existing.id, 0, bytes, 3), true);
  assert.equal(
    await restoreBackupAudioPart(
      existing.id,
      0,
      new Blob([new Uint8Array([9])]),
      4,
    ),
    false,
  );
  assert.deepEqual(await listRecordingAudioPartMetadata(existing.id), [
    { index: 0, endSecond: 3, size: 3 },
  ]);
});
