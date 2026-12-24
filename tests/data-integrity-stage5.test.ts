import assert from "node:assert/strict";
import { performance } from "node:perf_hooks";
import { afterEach, beforeEach, test } from "node:test";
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
const PERSONAL_DB_NAME = "hrapanet-personalization";
const deleteDatabase = (name: string) =>
  new Promise<void>((resolve, reject) => {
    const request = indexedDB.deleteDatabase(name);
    request.onsuccess = () => resolve();
    request.onerror = () => reject(request.error);
    request.onblocked = () => reject(new Error("Test database is still open"));
  });

beforeEach(async () => {
  await deleteDatabase(DB_NAME);
  await deleteDatabase(PERSONAL_DB_NAME);
});
afterEach(async () => {
  await deleteDatabase(DB_NAME);
  await deleteDatabase(PERSONAL_DB_NAME);
});

test("an aborted schema upgrade rolls back and leaves the previous database readable", async () => {
  const legacyRequest = indexedDB.open(DB_NAME, 1);
  await new Promise<void>((resolve, reject) => {
    legacyRequest.onupgradeneeded = () => {
      const db = legacyRequest.result;
      db.createObjectStore("recordings", { keyPath: "id" }).put({
        id: "legacy-before-abort",
        startedAt: 10,
        duration: 0,
        size: 0,
        mimeType: "audio/webm",
        status: "ready",
        samples: [],
      });
      const parts = db.createObjectStore("parts", { keyPath: "key" });
      parts.createIndex("by-recording", "recordingId", { unique: false });
    };
    legacyRequest.onsuccess = () => {
      legacyRequest.result.close();
      resolve();
    };
    legacyRequest.onerror = () => reject(legacyRequest.error);
  });

  const originalOpen = indexedDB.open.bind(indexedDB);
  Object.defineProperty(indexedDB, "open", {
    configurable: true,
    value: (name: string, version?: number) => {
      const request = originalOpen(name, version);
      if (name === DB_NAME && version === 2)
        request.addEventListener("upgradeneeded", () =>
          request.transaction?.abort(),
        );
      return request;
    },
  });
  try {
    const store = await import("../src/lib/recordings");
    await assert.rejects(store.listRecordings());
  } finally {
    Object.defineProperty(indexedDB, "open", {
      configurable: true,
      value: originalOpen,
    });
  }

  const previousVersion = indexedDB.open(DB_NAME, 1);
  const previousDb = await new Promise<IDBDatabase>((resolve, reject) => {
    previousVersion.onsuccess = () => resolve(previousVersion.result);
    previousVersion.onerror = () => reject(previousVersion.error);
  });
  assert.equal(previousDb.version, 1);
  const row = await new Promise<Recording>((resolve, reject) => {
    const request = previousDb
      .transaction("recordings", "readonly")
      .objectStore("recordings")
      .get("legacy-before-abort");
    request.onsuccess = () => resolve(request.result as Recording);
    request.onerror = () => reject(request.error);
  });
  assert.equal(row.id, "legacy-before-abort");
  previousDb.close();
});

test("deleting a night also removes only its linked personal examples and retrains the local layer", async () => {
  const store = await import("../src/lib/recordings");
  const personal = await import("../src/lib/personalization");
  const night: Recording = {
    id: "night-with-reviews",
    startedAt: 100,
    duration: 10,
    size: 0,
    mimeType: "audio/webm",
    status: "recording",
    samples: [],
  };
  await store.createRecording(night);
  await store.savePart(night.id, 0, new Blob(["night-audio"]), 10);
  await store.finishRecording({ ...night, status: "ready" });
  await store.saveJournal({
    recordingId: night.id,
    alcohol: false,
    caffeine: false,
    lateMeal: false,
    congestion: false,
    position: "unknown",
    rested: 3,
    note: "synthetic review fixture",
    updatedAt: 101,
  });

  const makeExample = (
    id: string,
    recordingId: string,
    label: "sounds_like_snore" | "other_sound",
    sign: number,
  ) => ({
    id,
    recordingId,
    createdAt: 100 + id.length,
    label,
    score: 0.6,
    embedding: Array.from({ length: 1_024 }, (_, index) =>
      index === 0 ? sign : 0,
    ),
  });
  await personal.savePersonalExample(
    makeExample("target-positive", night.id, "sounds_like_snore", 1),
  );
  await personal.savePersonalExample(
    makeExample("target-negative", night.id, "other_sound", -1),
  );
  await personal.savePersonalExample(
    makeExample("other-positive", "another-night", "sounds_like_snore", 2),
  );
  await personal.savePersonalExample(
    makeExample("other-negative", "another-night", "other_sound", -2),
  );
  assert.ok(await personal.getPersonalLayer());

  await store.removeRecording(night.id);
  assert.equal(await store.getRecording(night.id), undefined);
  assert.equal(await store.getJournal(night.id), undefined);
  assert.equal((await store.getRecordingBlob(night.id)).size, 0);
  assert.deepEqual(
    (await personal.getPersonalExamples()).map(({ id }) => id).sort(),
    ["other-negative", "other-positive"],
  );
  assert.equal(await personal.getPersonalLayer(), null);
});

test("partial personal-store deletion failure is explicit and leaves local review data available for retry", async () => {
  const store = await import("../src/lib/recordings");
  const personal = await import("../src/lib/personalization");
  const night: Recording = {
    id: "partial-personal-delete",
    startedAt: 10,
    duration: 0,
    size: 0,
    mimeType: "audio/webm",
    status: "ready",
    samples: [],
  };
  await store.createRecording(night);
  await personal.savePersonalExample({
    id: "kept-during-failure",
    recordingId: night.id,
    createdAt: 10,
    label: "other_sound",
    score: 0.6,
    embedding: new Array(1_024).fill(0),
  });
  const originalOpen = indexedDB.open.bind(indexedDB);
  Object.defineProperty(indexedDB, "open", {
    configurable: true,
    value: (name: string, version?: number) => {
      if (name === PERSONAL_DB_NAME) throw new Error("synthetic blocked store");
      return originalOpen(name, version);
    },
  });
  try {
    await assert.rejects(
      store.removeRecording(night.id),
      /аудио и дневник уже удалены.*персональные примеры не очищены/i,
    );
  } finally {
    Object.defineProperty(indexedDB, "open", {
      configurable: true,
      value: originalOpen,
    });
  }
  assert.equal(await store.getRecording(night.id), undefined);
  assert.equal((await personal.getPersonalExamples()).length, 1);
  await store.removeRecording(night.id);
  assert.deepEqual(await personal.getPersonalExamples(), []);
});

test("history remains readable across six compact synthetic retention horizons", async (t) => {
  const store = await import("../src/lib/recordings");
  await store.getRecordingHistory();
  const now = Date.UTC(2026, 11, 18, 12);
  const horizons = [
    { label: "7 days", nights: 7 },
    { label: "30 days", nights: 30 },
    { label: "90 days", nights: 90 },
    { label: "180 days", nights: 180 },
    { label: "365 days", nights: 365 },
    { label: "3 years", nights: 1_095 },
  ];
  const startedAt = performance.now();
  const dbRequest = indexedDB.open(DB_NAME, 2);
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    dbRequest.onsuccess = () => resolve(dbRequest.result);
    dbRequest.onerror = () => reject(dbRequest.error);
  });
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction("recordings", "readwrite");
    const recordings = tx.objectStore("recordings");
    for (let index = 0; index < 1_095; index += 1) {
      recordings.put({
        id: `retention-${index.toString().padStart(4, "0")}`,
        startedAt: now - (index + 1) * 86_400_000,
        duration: 8 * 3_600,
        size: 0,
        mimeType: "audio/webm",
        status: "ready",
        samples: [],
      } satisfies Recording);
    }
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error);
  });
  db.close();

  const history = await store.getRecordingHistory();
  const uniqueIds = new Set(history.recordings.map(({ id }) => id));
  assert.equal(history.recordings.length, 1_095);
  assert.equal(uniqueIds.size, 1_095);
  for (const horizon of horizons) {
    const retained = history.recordings.filter(
      (recording) => recording.startedAt >= now - horizon.nights * 86_400_000,
    );
    assert.equal(retained.length, horizon.nights, horizon.label);
  }
  t.diagnostic(
    `1,095 metadata-only nights; seed + list + horizon checks: ${(performance.now() - startedAt).toFixed(1)} ms in fake-indexeddb (not a browser/disk benchmark)`,
  );
});
