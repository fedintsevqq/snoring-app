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

const makeRecording = (
  id: string,
  extra: Partial<Recording> = {},
): Recording => ({
  id,
  startedAt: 100,
  duration: 0,
  size: 0,
  mimeType: "audio/mp4",
  status: "recording",
  samples: [],
  ...extra,
});

test("export rejects a stored recording with no audio parts", async () => {
  const store = await import("../src/lib/recordings");
  const night = makeRecording("export-without-audio", { status: "ready" });
  await store.createRecording(night);

  await assert.rejects(
    store.exportRecording(night.id),
    /нет сохранённых аудиофрагментов/i,
  );
});

test("export keeps available chunks, diagnoses gaps, and uses the recording MIME type", async () => {
  const store = await import("../src/lib/recordings");
  const night = makeRecording("gapped-audio", {
    duration: 30,
    size: 0,
    status: "recording",
  });
  await store.createRecording(night);
  await store.savePart(night.id, 0, new Blob(["abc"]), 10);
  await store.savePart(night.id, 2, new Blob(["def"]), 30);
  await store.finishRecording({ ...night, status: "interrupted" });

  const exported = await store.exportRecording(night.id);
  assert.equal(await exported.blob.text(), "abcdef");
  assert.equal(exported.blob.type, "audio/mp4");
  assert.deepEqual(exported.audioIntegrity, {
    partCount: 2,
    actualSize: 6,
    actualDuration: 30,
    missingPartCount: 1,
    missingPartIndexes: [1],
    sizeMismatch: false,
    durationMismatch: false,
    isIncomplete: true,
  });
});

test("export does not let a generic part MIME mask the audio container", async () => {
  const store = await import("../src/lib/recordings");
  const metadataMimeNight = makeRecording("metadata-audio-mime");
  await store.createRecording(metadataMimeNight);
  await store.savePart(
    metadataMimeNight.id,
    0,
    new Blob(["audio"], { type: "application/octet-stream" }),
    10,
  );
  await store.finishRecording({
    ...metadataMimeNight,
    status: "ready",
    duration: 10,
    size: 5,
  });
  assert.equal(
    (await store.exportRecording(metadataMimeNight.id)).blob.type,
    "audio/mp4",
  );

  const partMimeNight = makeRecording("part-audio-mime", {
    mimeType: "application/octet-stream",
  });
  await store.createRecording(partMimeNight);
  await store.savePart(
    partMimeNight.id,
    0,
    new Blob(["audio"], { type: "audio/webm;codecs=opus" }),
    10,
  );
  await store.finishRecording({
    ...partMimeNight,
    status: "ready",
    duration: 10,
    size: 5,
  });
  assert.equal(
    (await store.exportRecording(partMimeNight.id)).blob.type,
    "audio/webm;codecs=opus",
  );

  const staleMetadataNight = makeRecording("stale-metadata-audio-mime", {
    mimeType: "audio/webm",
  });
  await store.createRecording(staleMetadataNight);
  await store.savePart(
    staleMetadataNight.id,
    0,
    new Blob(["audio"], { type: "audio/mp4" }),
    10,
  );
  await store.finishRecording({
    ...staleMetadataNight,
    status: "ready",
    duration: 10,
    size: 5,
  });
  assert.equal(
    (await store.exportRecording(staleMetadataNight.id)).blob.type,
    "audio/mp4",
  );
});

test("export counts and identifies missing trailing chunks without deleting available audio", async () => {
  const store = await import("../src/lib/recordings");
  const night = makeRecording("missing-trailing-audio", {
    duration: 20,
    status: "recording",
  });
  await store.createRecording(night);
  await store.savePart(night.id, 0, new Blob(["first"]), 10);
  await store.savePart(night.id, 1, new Blob(["last"]), 20);
  await store.finishRecording({ ...night, status: "ready", duration: 20 });

  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, 2);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction("parts", "readwrite");
    tx.objectStore("parts").delete(`${night.id}:1`);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error);
  });
  db.close();

  const exported = await store.exportRecording(night.id);
  assert.equal(await exported.blob.text(), "first");
  assert.equal(exported.audioIntegrity.isIncomplete, true);
  assert.equal(exported.audioIntegrity.missingPartCount, 1);
  assert.deepEqual(exported.audioIntegrity.missingPartIndexes, [1]);
  assert.equal((await store.getRecordingBlob(night.id)).size, 5);
});

test("savePart cannot mutate a finalized recording but a pending recovery may resume", async () => {
  const store = await import("../src/lib/recordings");
  const ready = makeRecording("immutable-ready", { status: "ready" });
  await store.createRecording(ready);
  await assert.rejects(
    store.savePart(ready.id, 0, new Blob(["late"]), 10),
    /окончательно завершённую запись/,
  );
  assert.equal((await store.getRecording(ready.id))?.size, 0);

  const recovering = makeRecording("pending-resume", {
    status: "interrupted",
    recoveryPending: true,
    endedAt: Date.now(),
  });
  await store.createRecording(recovering);
  await store.savePart(recovering.id, 0, new Blob(["resumed"]), 10);
  assert.equal((await store.getRecording(recovering.id))?.status, "recording");
  assert.equal((await store.getRecordingBlob(recovering.id)).size, 7);
});

test("late finalization cannot overwrite an already-ready recording", async () => {
  const store = await import("../src/lib/recordings");
  const night = makeRecording("late-finalizer", { duration: 10 });
  await store.createRecording(night);
  await store.savePart(night.id, 0, new Blob(["audio"]), 10);
  await store.finishRecording({ ...night, status: "ready", duration: 10 });
  await store.finishRecording({ ...night, status: "interrupted", duration: 1 });

  const saved = await store.getRecording(night.id);
  assert.equal(saved?.status, "ready");
  assert.equal(saved?.duration, 10);
  assert.equal(saved?.size, 5);
});

test("finishRecording clips stored and new acoustic events at final duration", async () => {
  const store = await import("../src/lib/recordings");
  const night = makeRecording("clip-events", {
    duration: 10,
    size: 0,
    status: "recording",
    snoreEvents: [
      { id: "inside", startSecond: 2, endSecond: 4, score: 0.6, model: "test" },
      {
        id: "crossing",
        startSecond: 8,
        endSecond: 13,
        score: 0.7,
        model: "test",
      },
      {
        id: "outside",
        startSecond: 11,
        endSecond: 12,
        score: 0.5,
        model: "test",
      },
    ],
    respiratoryAcousticEvents: [
      {
        id: "resp-crossing",
        kind: "gasp-like-sound",
        startSecond: 9,
        endSecond: 12,
        score: 0.7,
        model: "test",
      },
      {
        id: "resp-outside",
        kind: "gasp-like-sound",
        startSecond: 10,
        endSecond: 12,
        score: 0.7,
        model: "test",
      },
    ],
  });
  await store.createRecording(night);
  await store.finishRecording({ ...night, status: "ready", duration: 10 });

  const saved = await store.getRecording(night.id);
  assert.deepEqual(
    saved?.snoreEvents?.map(({ id, endSecond }) => [id, endSecond]),
    [
      ["inside", 4],
      ["crossing", 10],
    ],
  );
  assert.deepEqual(
    saved?.respiratoryAcousticEvents?.map(({ id, endSecond }) => [
      id,
      endSecond,
    ]),
    [["resp-crossing", 10]],
  );
});

test("replacing the last chunk with a shorter duration recalculates metadata from remaining parts", async () => {
  const store = await import("../src/lib/recordings");
  const night = makeRecording("replace-last-duration");
  await store.createRecording(night);
  await store.savePart(night.id, 0, new Blob(["first"]), 10);
  await store.savePart(night.id, 1, new Blob(["second"]), 20);
  await store.savePart(night.id, 1, new Blob(["x"]), 5);

  const saved = await store.getRecording(night.id);
  assert.equal(saved?.size, 6);
  assert.equal(saved?.duration, 10);
  const exported = await store.exportRecording(night.id);
  assert.equal(exported.audioIntegrity.sizeMismatch, false);
  assert.equal(exported.audioIntegrity.durationMismatch, false);
});

test("export diagnostic reports declared size and duration drift without deleting parts", async () => {
  const store = await import("../src/lib/recordings");
  const night = makeRecording("audio-metadata-drift", {
    duration: 18,
    size: 99,
    status: "recording",
  });
  await store.createRecording(night);
  await store.savePart(night.id, 0, new Blob(["abc"]), 10);
  await store.savePart(night.id, 1, new Blob(["de"]), 20);
  await store.finishRecording({ ...night, status: "interrupted" });

  const exported = await store.exportRecording(night.id);
  assert.equal(exported.audioIntegrity.actualSize, 5);
  assert.equal(exported.audioIntegrity.actualDuration, 20);
  assert.equal(exported.audioIntegrity.sizeMismatch, true);
  assert.equal(exported.audioIntegrity.durationMismatch, true);
  assert.equal(exported.audioIntegrity.isIncomplete, true);
  assert.equal((await store.getRecordingBlob(night.id)).size, 5);
});
