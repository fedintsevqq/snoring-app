import "fake-indexeddb/auto";
import test, { afterEach, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { indexedDB } from "fake-indexeddb";
import {
  acquireAudioStorageLease,
  clearAllData,
  deleteAudioKeepAnalytics,
  getJournal,
  getRecording,
  getStorageAuditSnapshot,
  hasRecordingAudio,
  listRecordingAudioPartMetadata,
  restoreBackupAudioPart,
  type Recording,
} from "../src/lib/recordings";
import {
  buildStorageForecast,
  filterStorageRecords,
  formatBytes,
  sortStorageRecords,
  sumSelectedAudioBytes,
  type StorageRecord,
} from "../src/lib/storage-management";
const DB = "hrapnet-local";
const clearDb = () =>
  new Promise<void>((resolve, reject) => {
    const r = indexedDB.deleteDatabase(DB);
    r.onsuccess = () => resolve();
    r.onerror = () => reject(r.error);
    r.onblocked = () => reject(new Error("storage fixture DB is still open"));
  });
beforeEach(clearDb);
afterEach(clearDb);
const openDb = () =>
  new Promise<IDBDatabase>((resolve, reject) => {
    const r = indexedDB.open(DB, 2);
    r.onupgradeneeded = () => {
      const db = r.result;
      db.createObjectStore("recordings", { keyPath: "id" });
      const parts = db.createObjectStore("parts", { keyPath: "key" });
      parts.createIndex("by-recording", "recordingId", { unique: false });
      db.createObjectStore("journal", { keyPath: "recordingId" });
      db.createObjectStore("settings", { keyPath: "key" });
    };
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
const base: Recording = {
  id: "storage-night",
  startedAt: 1_735_000_000_000,
  duration: 30,
  size: 6,
  mimeType: "audio/webm",
  status: "ready",
  samples: [{ second: 1, rms: 0.2, peak: 0.4 }],
  snoreAnalysisStatus: "ready",
  snoreAnalysisCoverage: 1,
  snoreEpisodeCount: 2,
};
async function seed() {
  const db = await openDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(["recordings", "parts", "journal"], "readwrite");
    tx.objectStore("recordings").put(base);
    tx.objectStore("journal").put({
      recordingId: base.id,
      note: "Оставить дневник",
      updatedAt: 4,
    });
    for (let index = 0; index < 3; index++)
      tx.objectStore("parts").put({
        key: `${base.id}:${index}`,
        recordingId: base.id,
        index,
        data: new Blob([new Uint8Array([index, index + 1])]),
        endSecond: (index + 1) * 10,
      });
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
  db.close();
}

test("audio-only cleanup atomically preserves night analytics and journal, then archive restore adds audio back", async () => {
  await seed();
  const before = await getStorageAuditSnapshot();
  assert.equal(before.audioByRecording[base.id]?.bytes, 6);
  const lease = await acquireAudioStorageLease("fixture removal");
  await assert.rejects(
    () => acquireAudioStorageLease("second tab"),
    /уже выполняется/,
  );
  await assert.rejects(
    () => clearAllData(),
    /Дождитесь завершения резервного копирования/,
  );
  const result = await deleteAudioKeepAnalytics(base.id, lease);
  assert.deepEqual(result, { removed: true, freedBytes: 6, removedParts: 3 });
  const afterDelete = await getRecording(base.id);
  assert.equal(afterDelete?.duration, 30);
  assert.equal(afterDelete?.snoreEpisodeCount, 2);
  assert.equal(afterDelete?.samples.length, 1);
  assert.equal(afterDelete?.size, 0);
  assert.equal(afterDelete?.audioDeletedPartCount, 3);
  assert.equal((await getJournal(base.id))?.note, "Оставить дневник");
  assert.equal(await hasRecordingAudio(base.id), false);
  for (let index = 0; index < 3; index++)
    assert.equal(
      await restoreBackupAudioPart(
        base.id,
        index,
        new Blob([new Uint8Array([index, index + 1])]),
        (index + 1) * 10,
        lease,
      ),
      true,
    );
  assert.equal(
    await restoreBackupAudioPart(
      base.id,
      0,
      new Blob([new Uint8Array([9])]),
      10,
      lease,
    ),
    false,
  );
  const restored = await getRecording(base.id);
  assert.equal(restored?.size, 6);
  assert.equal(restored?.audioDeletedAt, undefined);
  assert.equal((await listRecordingAudioPartMetadata(base.id)).length, 3);
  assert.equal((await getJournal(base.id))?.note, "Оставить дневник");
  await lease.release();
});

test("storage diagnostics are read-only and report orphan and size discrepancies", async () => {
  await seed();
  const db = await openDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(["recordings", "parts"], "readwrite");
    tx.objectStore("recordings").put({ ...base, size: 999 });
    tx.objectStore("parts").put({
      key: "orphan:0",
      recordingId: "orphan",
      index: 0,
      data: new Blob([new Uint8Array([7])]),
    });
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
  db.close();
  const snapshot = await getStorageAuditSnapshot();
  assert.deepEqual(snapshot.orphanPartRecordingIds, ["orphan"]);
  const record = snapshot.recordings.find((item) => item.id === base.id)!;
  const parts = snapshot.audioByRecording[base.id]!;
  assert.equal(parts.bytes, 6);
  assert.equal(record.size, 999);
  assert.equal((await listRecordingAudioPartMetadata(base.id)).length, 3);
});

test("storage forecasts and list helpers behave with 0, 1, 100, 365, 1095 and 3000 fixture nights", () => {
  for (const count of [0, 1, 100, 365, 1095, 3000]) {
    const rows: Recording[] = Array.from({ length: count }, (_, index) => ({
      ...base,
      id: `night-${index}`,
      startedAt: base.startedAt - index * 86_400_000,
      duration: 28_800,
      size: 72_000_000,
      status: index % 11 === 0 ? "interrupted" : "ready",
    }));
    const forecast = buildStorageForecast({
      recordings: rows,
      headroomBytes: 1_000_000_000,
      bitrate: 20_000,
      includeNativeMirror: true,
      now: base.startedAt,
    });
    assert.equal(forecast.sampleCount, Math.max(0, count));
    assert.ok(forecast.eightHourBytes !== null);
    assert.ok(forecast.expectedMonthlyBytes! >= forecast.expectedWeeklyBytes!);
    const managed: StorageRecord[] = rows
      .slice(0, 20)
      .map((recording, index) => ({
        recording,
        audio: {
          recordingId: recording.id,
          audioBytes: index * 100,
          partCount: index ? 1 : 0,
          missingPartCount: 0,
          sizeMismatch: false,
          hasAudio: index > 0,
          readErrors: 0,
        },
      }));
    assert.equal(
      sortStorageRecords(managed, "size")[0]?.audio.audioBytes,
      managed.length ? (managed.length - 1) * 100 : undefined,
    );
    assert.equal(
      filterStorageRecords(managed, "no-audio").length,
      managed.length ? 1 : 0,
    );
    assert.equal(
      sumSelectedAudioBytes(managed, ["night-19"]),
      managed.length > 19 ? 1900 : 0,
    );
  }
  assert.equal(formatBytes(0), "0 Б");
  assert.match(formatBytes(1_000_000), /МБ/);
});

test("active recordings reject a cleanup lease and leave every audio part untouched", async () => {
  await seed();
  const db = await openDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction("recordings", "readwrite");
    tx.objectStore("recordings").put({
      ...base,
      status: "recording",
      startedAt: Date.now(),
      lastActivityAt: Date.now(),
    });
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
  db.close();
  await assert.rejects(
    acquireAudioStorageLease("active cleanup"),
    /Завершите активную запись/,
  );
  assert.equal(await hasRecordingAudio(base.id), true);
  assert.equal((await listRecordingAudioPartMetadata(base.id)).length, 3);
});
