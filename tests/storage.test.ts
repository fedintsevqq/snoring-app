import { afterEach, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { IDBDatabase, IDBKeyRange, indexedDB } from "fake-indexeddb";
import { getStorageEstimate } from "../src/lib/recordings";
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

test("storage estimates degrade safely on rejected or inconsistent browser reports", async () => {
  const originalStorage = Object.getOwnPropertyDescriptor(
    globalThis.navigator,
    "storage",
  );
  try {
    Object.defineProperty(globalThis.navigator, "storage", {
      configurable: true,
      value: { estimate: async () => ({ usage: 150, quota: 100 }) },
    });
    assert.deepEqual(await getStorageEstimate(), { used: 100, quota: 100 });

    Object.defineProperty(globalThis.navigator, "storage", {
      configurable: true,
      value: {
        estimate: async () => {
          throw new Error("permission denied");
        },
      },
    });
    assert.deepEqual(await getStorageEstimate(), { used: null, quota: null });

    Object.defineProperty(globalThis.navigator, "storage", {
      configurable: true,
      value: undefined,
    });
    assert.deepEqual(await getStorageEstimate(), { used: null, quota: null });
  } finally {
    if (originalStorage)
      Object.defineProperty(globalThis.navigator, "storage", originalStorage);
    else Reflect.deleteProperty(globalThis.navigator, "storage");
  }
});

test("normalizes malformed recording metadata before returning it to the interface", async () => {
  const store = await import("../src/lib/recordings");
  await store.createRecording({
    id: "malformed-metadata",
    startedAt: Number.MAX_VALUE,
    lastActivityAt: Number.NaN,
    duration: Number.NaN,
    snoreAnalysisCoverage: Number.NaN,
    size: Number.POSITIVE_INFINITY,
    mimeType: "audio/webm",
    status: "unknown" as Recording["status"],
    samples: [
      null,
      { second: Number.NaN, rms: 0.1, peak: 0.2 },
      { second: 3, rms: 1.2, peak: 1.5 },
      { second: 2, rms: 0.2, peak: 0.3 },
    ] as unknown as Recording["samples"],
    snoreEvents: [
      null,
      { id: "bad", startSecond: 3, endSecond: 2, score: 0.5, model: "test" },
      {
        id: "bad-score",
        startSecond: 1,
        endSecond: 2,
        score: 1.5,
        model: "test",
      },
      {
        id: "negative-start",
        startSecond: -1,
        endSecond: 2,
        score: 0.5,
        model: "test",
      },
    ] as unknown as NonNullable<Recording["snoreEvents"]>,
  });

  const [recording] = await store.listRecordings();
  assert.equal(recording.startedAt, 0);
  assert.equal(recording.lastActivityAt, undefined);
  assert.equal(recording.duration, 0);
  assert.equal(recording.snoreAnalysisCoverage, undefined);
  assert.equal(recording.size, 0);
  assert.equal(
    recording.status,
    "interrupted",
    "unknown storage status must never be presented as a completed recording",
  );
  assert.deepEqual(recording.samples, [{ second: 2, rms: 0.2, peak: 0.3 }]);
  assert.deepEqual(recording.snoreEvents, []);
});

test("normalizes malformed journal fields before returning them to the interface", async () => {
  const store = await import("../src/lib/recordings");
  await store.createRecording({
    id: "malformed-journal",
    startedAt: Date.now(),
    duration: 0,
    size: 0,
    mimeType: "audio/webm",
    status: "ready",
    samples: [],
  });
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, 3);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction("journal", "readwrite");
    tx.objectStore("journal").put({
      recordingId: "malformed-journal",
      alcohol: "yes",
      caffeine: null,
      lateMeal: true,
      congestion: 1,
      gaspingOrChoking: true,
      devicesUsed: ["nasal_aid", "unknown", 7, "nasal_aid"],
      position: "floating",
      rested: 99,
      note: { private: "object" },
      remedies: "x".repeat(1_500),
      updatedAt: Number.NaN,
    });
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error);
  });
  db.close();

  const journal = await store.getJournal("malformed-journal");
  assert.deepEqual(journal, {
    recordingId: "malformed-journal",
    alcohol: false,
    caffeine: false,
    lateMeal: true,
    congestion: false,
    gaspingOrChoking: true,
    position: "unknown",
    devicesUsed: ["nasal_aid"],
    rested: 3,
    note: "",
    remedies: "x".repeat(1_000),
    updatedAt: 0,
  });
});

test("legacy journal entries keep device use unknown instead of implying no device", async () => {
  const store = await import("../src/lib/recordings");
  const recordingId = "legacy-journal-device-state";
  await store.createRecording({
    id: recordingId,
    startedAt: Date.now(),
    duration: 60,
    size: 0,
    mimeType: "audio/webm",
    status: "ready",
    samples: [],
  });
  await store.saveJournal({
    recordingId,
    alcohol: false,
    caffeine: false,
    lateMeal: false,
    congestion: false,
    position: "unknown",
    rested: 3,
    note: "",
    updatedAt: Date.now(),
  });
  assert.equal((await store.getJournal(recordingId))?.devicesUsed, undefined);
});

test("persists validated wearable samples and borderline review vectors locally", async () => {
  const store = await import("../src/lib/recordings");
  const embedding = Array.from({ length: 1_024 }, (_, index) => index / 1_024);
  const recording: Recording = {
    id: "wearable-review",
    startedAt: 1_700_000_000_000,
    duration: 60,
    size: 0,
    mimeType: "audio/webm",
    status: "ready",
    samples: [],
    biometrics: [
      {
        timestamp: 1_700_000_001_000,
        heartRate: 68,
        spo2: 97,
        motion: 0.2,
        sleepStage: "REM",
      },
      { timestamp: Number.NaN, heartRate: 70 } as never,
      { timestamp: 1_700_000_002_000, spo2: 96 },
    ],
    snoreReviewCandidates: [
      {
        id: "borderline",
        startSecond: 4,
        endSecond: 5,
        score: 0.65,
        model: "v4",
        personalizationEmbedding: embedding,
      },
    ],
  };
  await store.createRecording(recording);
  const saved = await store.getRecording(recording.id);
  assert.equal(saved?.biometrics?.length, 2);
  assert.equal(saved?.biometrics?.[0].sleepStage, "REM");
  assert.equal(saved?.biometrics?.[1].heartRate, undefined);
  assert.equal(
    saved?.snoreReviewCandidates?.[0].personalizationEmbedding.length,
    1_024,
  );
  await store.saveSnoreEventReview(
    recording.id,
    "borderline",
    "other_sound",
    "",
  );
  const reviewed = await store.getRecording(recording.id);
  assert.equal(reviewed?.snoreReviewCandidates?.[0].userReview, "other_sound");
  assert.equal(reviewed?.snoreEvents?.length ?? 0, 0);
});

test("normalizes event review metadata without discarding valid model detections", async () => {
  const store = await import("../src/lib/recordings");
  await store.createRecording({
    id: "malformed-review-metadata",
    startedAt: Date.now(),
    duration: 60,
    size: 0,
    mimeType: "audio/webm",
    status: "ready",
    samples: [],
    snoreAnalysisStatus: "unexpected" as Recording["snoreAnalysisStatus"],
    snoreEvents: [
      {
        id: "invalid-review",
        startSecond: 1,
        endSecond: 2,
        score: 0.7,
        model: "test-model",
        userReview: "diagnosis" as never,
        userNote: { unsafe: true } as never,
      },
      {
        id: "long-review-note",
        startSecond: 3,
        endSecond: 4,
        score: 0.8,
        model: "test-model",
        userReview: "sounds_like_snore",
        userNote: "x".repeat(600),
      },
    ],
  });

  const [recording] = await store.listRecordings();
  assert.equal(recording.snoreAnalysisStatus, undefined);
  assert.deepEqual(recording.snoreEvents, [
    {
      id: "invalid-review",
      startSecond: 1,
      endSecond: 2,
      score: 0.7,
      model: "test-model",
    },
    {
      id: "long-review-note",
      startSecond: 3,
      endSecond: 4,
      score: 0.8,
      model: "test-model",
      userReview: "sounds_like_snore",
      userNote: "x".repeat(500),
    },
  ]);
});

test("normalizes duplicate model event ids without discarding human review", async () => {
  const store = await import("../src/lib/recordings");
  await store.createRecording({
    id: "duplicate-model-event-ids",
    startedAt: 100,
    duration: 60,
    size: 0,
    mimeType: "audio/webm",
    status: "ready",
    samples: [],
    snoreEvents: [
      {
        id: "same-event",
        startSecond: 1,
        endSecond: 2,
        score: 0.7,
        model: "test",
        userReview: "other_sound",
      },
      {
        id: "same-event",
        startSecond: 1,
        endSecond: 3,
        score: 0.8,
        model: "test",
      },
    ],
  });

  assert.deepEqual(
    (await store.getRecording("duplicate-model-event-ids"))?.snoreEvents,
    [
      {
        id: "same-event",
        startSecond: 1,
        endSecond: 3,
        score: 0.8,
        model: "test",
        userReview: "other_sound",
      },
    ],
  );
});

test("read-only storage queries use IndexedDB readonly transactions", async () => {
  const store = await import("../src/lib/recordings");
  const originalTransaction = IDBDatabase.prototype.transaction;
  const modes: IDBTransactionMode[] = [];
  IDBDatabase.prototype.transaction = function (
    this: IDBDatabase,
    ...args: Parameters<typeof originalTransaction>
  ) {
    modes.push(args[1] ?? "readonly");
    return originalTransaction.apply(this, args);
  };
  try {
    await store.getSettings();
    await store.listRecordings();
    await store.createRecording({
      id: "transaction-mode-check",
      startedAt: 1,
      duration: 0,
      size: 0,
      mimeType: "audio/webm",
      status: "recording",
      samples: [],
    });
    await store.exportRecording("transaction-mode-check");
    const backup = await store.getLocalBackupSnapshot();
    assert.deepEqual(
      backup.recordings.map(({ recording }) => recording.id),
      ["transaction-mode-check"],
    );
    assert.deepEqual(modes, [
      "readonly",
      "readonly",
      "readwrite",
      "readonly",
      "readonly",
    ]);
  } finally {
    IDBDatabase.prototype.transaction = originalTransaction;
  }
});

test("a denied persistent-storage status check does not become a startup failure", async () => {
  const originalNavigator = Object.getOwnPropertyDescriptor(
    globalThis,
    "navigator",
  );
  Object.defineProperty(globalThis, "navigator", {
    configurable: true,
    value: {
      storage: { persisted: async () => Promise.reject(new Error("denied")) },
    },
  });
  try {
    const store = await import("../src/lib/recordings");
    assert.equal(await store.getPersistentStorageStatus(), null);
  } finally {
    if (originalNavigator)
      Object.defineProperty(globalThis, "navigator", originalNavigator);
    else Reflect.deleteProperty(globalThis, "navigator");
  }
});

test("normalizes invalid storage quota estimates rather than returning NaN or Infinity", async () => {
  const originalNavigator = Object.getOwnPropertyDescriptor(
    globalThis,
    "navigator",
  );
  Object.defineProperty(globalThis, "navigator", {
    configurable: true,
    value: {
      storage: {
        estimate: async () => ({
          usage: Number.NaN,
          quota: Number.POSITIVE_INFINITY,
        }),
      },
    },
  });
  try {
    const store = await import("../src/lib/recordings");
    assert.deepEqual(await store.getStorageEstimate(), {
      used: null,
      quota: null,
    });
  } finally {
    if (originalNavigator)
      Object.defineProperty(globalThis, "navigator", originalNavigator);
    else Reflect.deleteProperty(globalThis, "navigator");
  }
});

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
  const exported = await store.exportRecording(night.id);
  assert.equal(exported.recording.id, night.id);
  assert.equal(await exported.blob.text(), "firstsecond");
  assert.equal(exported.journal?.position, "side");
  const backup = await store.getLocalBackupSnapshot();
  assert.deepEqual(
    backup.recordings.map(({ recording }) => recording.id),
    ["night-b", "night-a"],
    "backup entries should retain the same newest-first order as the recording history",
  );

  await store.removeRecording(night.id);
  assert.deepEqual(
    (await store.listRecordings()).map((row) => row.id),
    ["night-b"],
  );
  assert.equal(await store.getJournal(night.id), undefined);
  assert.equal((await store.getRecordingBlob(night.id)).size, 0);
});

test("removing a recording atomically refuses while its live lease is active", async () => {
  const store = await import("../src/lib/recordings");
  const night: Recording = {
    id: "live-recording-removal-guard",
    startedAt: Date.now(),
    duration: 0,
    size: 0,
    mimeType: "audio/webm",
    status: "recording",
    samples: [],
  };
  await store.createRecording(night);
  await store.savePart(night.id, 0, new Blob(["keep me"]), 5);
  await store.saveJournal({
    recordingId: night.id,
    alcohol: false,
    caffeine: false,
    lateMeal: false,
    congestion: false,
    position: "unknown",
    rested: 3,
    note: "keep this too",
    updatedAt: Date.now(),
  });

  await assert.rejects(store.removeRecording(night.id), /активную запись/);
  assert.equal((await store.getRecording(night.id))?.status, "recording");
  assert.equal((await store.getRecordingBlob(night.id)).size, 7);
  assert.equal((await store.getJournal(night.id))?.note, "keep this too");
});

test("a stale journal editor cannot overwrite a newer note from another tab", async () => {
  const store = await import("../src/lib/recordings");
  const night: Recording = {
    id: "journal-cross-tab-conflict",
    startedAt: Date.now(),
    duration: 0,
    size: 0,
    mimeType: "audio/webm",
    status: "ready",
    samples: [],
  };
  await store.createRecording(night);
  const original = {
    recordingId: night.id,
    alcohol: false,
    caffeine: false,
    lateMeal: false,
    congestion: false,
    position: "unknown" as const,
    rested: 3,
    note: "original",
    updatedAt: 100,
  };
  await store.saveJournal(original, 100);
  await store.saveJournal(
    { ...original, note: "saved in tab A", updatedAt: 200 },
    100,
  );

  await assert.rejects(
    store.saveJournal(
      { ...original, note: "stale save from tab B", updatedAt: 300 },
      100,
    ),
    /Дневник изменён в другой вкладке/,
  );
  assert.equal((await store.getJournal(night.id))?.note, "saved in tab A");
});

test("journal version timestamps advance when consecutive saves share the same millisecond", async () => {
  const store = await import("../src/lib/recordings");
  const night: Recording = {
    id: "journal-same-millisecond",
    startedAt: Date.now(),
    duration: 0,
    size: 0,
    mimeType: "audio/webm",
    status: "ready",
    samples: [],
  };
  await store.createRecording(night);
  const original = {
    recordingId: night.id,
    alcohol: false,
    caffeine: false,
    lateMeal: false,
    congestion: false,
    position: "unknown" as const,
    rested: 3,
    note: "original",
    updatedAt: 100,
  };
  await store.saveJournal(original, 100);
  await store.saveJournal({ ...original, note: "newer", updatedAt: 100 }, 100);
  await assert.rejects(
    store.saveJournal({ ...original, note: "stale", updatedAt: 100 }, 100),
    /Дневник изменён в другой вкладке/,
  );
  assert.equal((await store.getJournal(night.id))?.note, "newer");
  assert.equal((await store.getJournal(night.id))?.updatedAt, 101);
});

test("a stale journal editor cannot recreate a note after its recording is deleted", async () => {
  const store = await import("../src/lib/recordings");
  await assert.rejects(
    store.saveJournal({
      recordingId: "already-deleted-night",
      alcohol: false,
      caffeine: false,
      lateMeal: false,
      congestion: false,
      position: "unknown",
      rested: 3,
      note: "orphan",
      updatedAt: 100,
    }),
    /Запись удалена до сохранения заметки/,
  );
  assert.equal(await store.getJournal("already-deleted-night"), undefined);
});

test("replacing a saved audio chunk keeps recording byte counts accurate", async () => {
  const store = await import("../src/lib/recordings");
  const recording: Recording = {
    id: "replace-audio-chunk",
    startedAt: 100,
    duration: 0,
    size: 0,
    mimeType: "audio/webm",
    status: "recording",
    samples: [],
  };
  await store.createRecording(recording);
  await store.savePart(recording.id, 0, new Blob(["old"]), 2);
  await store.savePart(recording.id, 0, new Blob(["newer"]), 3);

  const saved = await store.getRecording(recording.id);
  assert.equal(saved?.size, 5);
  assert.equal((await store.getRecordingBlob(recording.id)).size, 5);
});

test("finalizing a long recording retains signal samples saved in earlier batches", async () => {
  const store = await import("../src/lib/recordings");
  const recording: Recording = {
    id: "long-recording-samples",
    startedAt: 100,
    duration: 0,
    size: 0,
    mimeType: "audio/webm",
    status: "recording",
    samples: [],
  };
  await store.createRecording(recording);
  await store.appendSamples(recording.id, [
    { second: 10, rms: 0.1, peak: 0.2 },
    { second: 20, rms: 0.2, peak: 0.3 },
  ]);
  await store.finishRecording({
    ...recording,
    duration: 35,
    status: "ready",
    samples: [{ second: 30, rms: 0.3, peak: 0.4 }],
  });

  assert.deepEqual(
    (await store.getRecording(recording.id))?.samples.map(
      (sample) => sample.second,
    ),
    [10, 20, 30],
  );
});

test("normalizes legacy duplicate samples to one signal point per second", async () => {
  const store = await import("../src/lib/recordings");
  await store.createRecording({
    id: "legacy-duplicate-samples",
    startedAt: 100,
    duration: 30,
    size: 0,
    mimeType: "audio/webm",
    status: "ready",
    samples: [
      { second: 10, rms: 0.1, peak: 0.2 },
      { second: 10, rms: 0.3, peak: 0.4 },
    ],
  });

  assert.deepEqual(
    (await store.getRecording("legacy-duplicate-samples"))?.samples,
    [{ second: 10, rms: 0.3, peak: 0.4 }],
  );
});

test("replaces duplicate signal samples for the same second across batches", async () => {
  const store = await import("../src/lib/recordings");
  const recording: Recording = {
    id: "duplicate-signal-samples",
    startedAt: 100,
    duration: 0,
    size: 0,
    mimeType: "audio/webm",
    status: "recording",
    samples: [],
  };
  await store.createRecording(recording);
  await store.appendSamples(recording.id, [
    { second: 10, rms: 0.1, peak: 0.2 },
  ]);
  await store.appendSamples(recording.id, [
    { second: 10, rms: 0.3, peak: 0.4 },
  ]);

  assert.deepEqual((await store.getRecording(recording.id))?.samples, [
    { second: 10, rms: 0.3, peak: 0.4 },
  ]);
});

test("uses measured chunk end times to recover short paused recordings accurately", async () => {
  const store = await import("../src/lib/recordings");
  const recording: Recording = {
    id: "short-paused-recording",
    startedAt: Date.now(),
    duration: 0,
    size: 0,
    mimeType: "audio/webm",
    status: "recording",
    samples: [],
  };
  await store.createRecording(recording);
  await store.savePart(recording.id, 0, new Blob(["short"]), 2);

  assert.equal((await store.getRecording(recording.id))?.duration, 2);
});

test("does not create orphan audio chunks or resurrect recordings deleted in another tab", async () => {
  const store = await import("../src/lib/recordings");
  const missing: Recording = {
    id: "removed-before-save",
    startedAt: Date.now(),
    duration: 0,
    size: 0,
    mimeType: "audio/webm",
    status: "recording",
    samples: [],
  };

  await assert.rejects(
    store.savePart(missing.id, 0, new Blob(["orphan"])),
    /Запись удалена до сохранения аудиофрагмента/,
  );
  await assert.rejects(
    store.finishRecording({ ...missing, status: "ready" }),
    /Запись не найдена в локальном хранилище/,
  );
  assert.deepEqual(await store.listRecordings(), []);
  assert.equal((await store.getRecordingBlob(missing.id)).size, 0);
});

test("stores human review separately without changing the model score", async () => {
  const store = await import("../src/lib/recordings");
  const night: Recording = {
    id: "reviewed-night",
    startedAt: 100,
    duration: 60,
    size: 0,
    mimeType: "audio/webm",
    status: "ready",
    samples: [],
    snoreEvents: [
      {
        id: "review-event",
        startSecond: 12,
        endSecond: 14,
        score: 0.42,
        model: "yamnet-tfjs-v1",
      },
    ],
  };
  await store.createRecording(night);
  await store.saveSnoreEventReview(
    night.id,
    "review-event",
    "other_sound",
    "Проверено вручную",
  );

  await store.saveSnoreEvent(night.id, {
    ...night.snoreEvents![0],
    endSecond: 15,
    score: 0.51,
  });
  const event = (await store.getRecording(night.id))?.snoreEvents?.[0];
  assert.equal(event?.score, 0.51);
  assert.equal(event?.endSecond, 15);
  assert.equal(event?.userReview, "other_sound");
  assert.equal(event?.userNote, "Проверено вручную");
  await assert.rejects(
    store.saveSnoreEventReview(
      night.id,
      "review-event",
      "sounds_like_snore",
      "Устаревшая оценка из другой вкладки",
      { userReview: undefined, userNote: undefined },
    ),
    /изменена в другой вкладке/,
  );
  assert.equal(
    (await store.getRecording(night.id))?.snoreEvents?.[0].userReview,
    "other_sound",
  );
  await assert.rejects(
    store.saveSnoreEventReview(night.id, "deleted-event", "other_sound", ""),
    /Метка звука больше не найдена/,
  );
});

test("finalizing preserves model events and reviews added by another tab", async () => {
  const store = await import("../src/lib/recordings");
  const firstEvent = {
    id: "shared-event-1",
    startSecond: 10,
    endSecond: 12,
    score: 0.4,
    model: "yamnet-tfjs-v1",
  };
  const night: Recording = {
    id: "finalize-shared-events",
    startedAt: 100,
    duration: 60,
    size: 0,
    mimeType: "audio/webm",
    status: "recording",
    samples: [],
    snoreEvents: [firstEvent],
  };
  await store.createRecording(night);
  await store.saveSnoreEventReview(
    night.id,
    firstEvent.id,
    "other_sound",
    "Вторая вкладка проверила этот звук",
  );
  await store.saveSnoreEvent(night.id, {
    id: "shared-event-2",
    startSecond: 30,
    endSecond: 32,
    score: 0.6,
    model: "yamnet-tfjs-v1",
  });

  await store.finishRecording({
    ...night,
    status: "ready",
    snoreEvents: [{ ...firstEvent, endSecond: 13 }],
  });

  const events = (await store.getRecording(night.id))?.snoreEvents ?? [];
  assert.equal(events.length, 2);
  assert.equal(events[0].endSecond, 13);
  assert.equal(events[0].userReview, "other_sound");
  assert.equal(events[0].userNote, "Вторая вкладка проверила этот звук");
  assert.equal(events[1].id, "shared-event-2");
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

test("analysis readiness cannot reverse a prior incomplete result", async () => {
  const store = await import("../src/lib/recordings");
  await store.createRecording({
    id: "analysis-status-regression",
    startedAt: 100,
    duration: 0,
    size: 0,
    mimeType: "audio/webm",
    status: "recording",
    samples: [],
  });
  await store.updateSnoreAnalysisStatus("analysis-status-regression", "ready");
  await store.updateSnoreAnalysisStatus(
    "analysis-status-regression",
    "incomplete",
  );
  await store.updateSnoreAnalysisStatus("analysis-status-regression", "ready");

  assert.equal(
    (await store.getRecording("analysis-status-regression"))
      ?.snoreAnalysisStatus,
    "incomplete",
  );
});

test("late analysis readiness cannot overwrite the finalized incomplete status", async () => {
  const store = await import("../src/lib/recordings");
  const night: Recording = {
    id: "late-ready-analysis-update",
    startedAt: 100,
    duration: 10,
    size: 0,
    mimeType: "audio/webm",
    status: "recording",
    samples: [],
    snoreAnalysisStatus: "incomplete",
  };
  await store.createRecording(night);
  await store.finishRecording({
    ...night,
    status: "ready",
    snoreAnalysisStatus: "incomplete",
  });

  await store.updateSnoreAnalysisStatus(night.id, "ready");

  assert.equal(
    (await store.getRecording(night.id))?.snoreAnalysisStatus,
    "incomplete",
  );
});

test("recovery rechecks staleness before committing over a concurrent audio chunk", async () => {
  const store = await import("../src/lib/recordings");
  const id = "recovery-write-race";
  await store.createRecording({
    id,
    startedAt: Date.now() - 60_000,
    lastActivityAt: Date.now(),
    duration: 5,
    size: 0,
    mimeType: "audio/webm",
    status: "recording",
    samples: [],
  });
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, 3);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction("recordings", "readwrite");
    const store = tx.objectStore("recordings");
    const request = store.get(id);
    request.onsuccess = () => {
      const recording = request.result as Recording;
      recording.lastActivityAt = Date.now() - 60_000;
      store.put(recording);
    };
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error);
  });
  db.close();

  const now = Date.now();
  const recovery = store.recoverInterruptedRecordings(now, 30_000);
  const chunk = store.savePart(id, 0, new Blob(["new audio"]), 50);
  await Promise.all([recovery, chunk]);

  const recording = await store.getRecording(id);
  assert.equal(recording?.status, "recording");
  assert.equal(recording?.duration, 50);
  assert.equal(recording?.size, new Blob(["new audio"]).size);
  assert.equal(
    (await store.getRecordingBlob(id)).size,
    new Blob(["new audio"]).size,
  );
});

test("two tabs cannot start overlapping live recordings", async () => {
  const store = await import("../src/lib/recordings");
  const active: Recording = {
    id: "already-recording",
    startedAt: Date.now(),
    duration: 5,
    size: 0,
    mimeType: "audio/webm",
    status: "recording",
    samples: [],
  };
  await store.createRecording(active);
  await assert.rejects(
    store.createRecording({ ...active, id: "second-recording" }),
    /уже выполняется в другой вкладке/,
  );
  assert.deepEqual(
    (await store.listRecordings()).map((row) => row.id),
    [active.id],
  );
});

test("a recently recovered recording blocks a second tab until its owner heartbeats", async () => {
  const store = await import("../src/lib/recordings");
  const active: Recording = {
    id: "recovered-active-recording",
    startedAt: Date.now() - 60_000,
    duration: 50,
    size: 0,
    mimeType: "audio/webm",
    status: "recording",
    samples: [],
  };
  await store.createRecording(active);
  const recovered = await store.recoverInterruptedRecordings(
    Date.now() + 31_000,
  );
  assert.equal(recovered[0]?.recoveryPending, true);

  await assert.rejects(
    store.createRecording({ ...active, id: "competing-recording" }),
    /уже выполняется в другой вкладке/,
  );

  const now = Date.now();
  await store.touchRecording(active.id, now);
  assert.equal((await store.getRecording(active.id))?.status, "recording");
  assert.deepEqual(await store.recoverInterruptedRecordings(now), []);
});

test("a heartbeat outside the recovery grace period cannot restore an old lease", async () => {
  const store = await import("../src/lib/recordings");
  const night: Recording = {
    id: "expired-recovery-pending",
    startedAt: Date.now() - 60_000,
    duration: 30,
    size: 0,
    mimeType: "audio/webm",
    status: "recording",
    samples: [],
  };
  await store.createRecording(night);
  await store.recoverInterruptedRecordings(Date.now() + 31_000);

  await store.touchRecording(night.id, Date.now() + 31_000);

  assert.equal((await store.getRecording(night.id))?.status, "interrupted");
});

test("does not recover a recording that is still active in another tab", async () => {
  const store = await import("../src/lib/recordings");
  const night: Recording = {
    id: "active-in-another-tab",
    startedAt: Date.now() - 60_000,
    duration: 50,
    size: 5,
    mimeType: "audio/webm",
    status: "recording",
    samples: [],
  };
  await store.createRecording(night);
  await store.savePart(night.id, 5, new Blob(["active"]), 60);

  assert.deepEqual(await store.recoverInterruptedRecordings(), []);
  assert.equal((await store.getRecording(night.id))?.status, "recording");
});

test("a heartbeat cannot reactivate a recently finalized interrupted recording", async () => {
  const store = await import("../src/lib/recordings");
  const night: Recording = {
    id: "heartbeat-after-interrupted-finalize",
    startedAt: Date.now() - 60_000,
    lastActivityAt: Date.now(),
    duration: 30,
    size: 1,
    mimeType: "audio/webm",
    status: "recording",
    samples: [],
  };
  await store.createRecording(night);
  await store.finishRecording({
    ...night,
    status: "interrupted",
    endedAt: Date.now(),
  });

  await store.touchRecording(night.id);

  assert.equal((await store.getRecording(night.id))?.status, "interrupted");
});

test("a delayed heartbeat cannot revive a long-finalized interrupted recording", async () => {
  const store = await import("../src/lib/recordings");
  const night: Recording = {
    id: "delayed-heartbeat-finalized-interruption",
    startedAt: Date.now() - 120_000,
    duration: 30,
    size: 1,
    mimeType: "audio/webm",
    status: "recording",
    samples: [],
  };
  await store.createRecording(night);
  await store.finishRecording({
    ...night,
    lastActivityAt: Date.now() - 90_000,
    status: "interrupted",
    endedAt: Date.now() - 60_000,
  });

  await store.touchRecording(night.id, Date.now());

  assert.equal((await store.getRecording(night.id))?.status, "interrupted");
});

test("a late heartbeat cannot resurrect a finalized recording", async () => {
  const store = await import("../src/lib/recordings");
  const night: Recording = {
    id: "heartbeat-after-finalize",
    startedAt: Date.now() - 60_000,
    duration: 30,
    size: 1,
    mimeType: "audio/webm",
    status: "recording",
    samples: [],
  };
  await store.createRecording(night);
  await store.finishRecording({
    ...night,
    status: "ready",
    endedAt: Date.now(),
  });

  await store.touchRecording(night.id);

  assert.equal((await store.getRecording(night.id))?.status, "ready");
});

test("a live tab heartbeat restores recording status after a false stale recovery", async () => {
  const store = await import("../src/lib/recordings");
  const night: Recording = {
    id: "heartbeat-after-recovery",
    startedAt: Date.now() - 60_000,
    duration: 20,
    size: 0,
    mimeType: "audio/webm",
    status: "recording",
    samples: [],
  };
  await store.createRecording(night);
  const recoveryNow = Date.now() + 31_000;
  const recovered = await store.recoverInterruptedRecordings(recoveryNow);
  assert.equal(recovered[0]?.status, "interrupted");

  await store.touchRecording(night.id);
  assert.equal((await store.getRecording(night.id))?.status, "recording");
  assert.deepEqual(await store.recoverInterruptedRecordings(), []);
});

test("recovery clips signal samples and model events to the last saved audio fragment", async () => {
  const store = await import("../src/lib/recordings");
  const night: Recording = {
    id: "recovery-clips-metadata",
    startedAt: Date.now() - 60_000,
    duration: 0,
    size: 0,
    mimeType: "audio/webm",
    status: "recording",
    samples: [],
    snoreEvents: [],
  };
  await store.createRecording(night);
  await store.savePart(night.id, 0, new Blob(["fragment"]), 10);
  await store.appendSamples(night.id, [
    { second: 5, rms: 0.1, peak: 0.2 },
    { second: 12, rms: 0.3, peak: 0.4 },
  ]);
  await store.saveSnoreEvent(night.id, {
    id: "crosses-end",
    startSecond: 8,
    endSecond: 14,
    score: 0.7,
    model: "test",
  });
  await store.saveSnoreEvent(night.id, {
    id: "after-end",
    startSecond: 12,
    endSecond: 14,
    score: 0.8,
    model: "test",
  });

  const recovered = await store.recoverInterruptedRecordings(
    Date.now() + 31_000,
  );
  assert.equal(recovered.length, 1);
  assert.deepEqual(recovered[0].samples, [{ second: 5, rms: 0.1, peak: 0.2 }]);
  assert.deepEqual(recovered[0].snoreEvents, [
    {
      id: "crosses-end",
      startSecond: 8,
      endSecond: 10,
      score: 0.7,
      model: "test",
    },
  ]);
  const stored = await store.getRecording(night.id);
  assert.deepEqual(stored?.samples, recovered[0].samples);
  assert.deepEqual(stored?.snoreEvents, recovered[0].snoreEvents);
});

test("recovers stale recordings after the system clock moves backwards", async () => {
  const store = await import("../src/lib/recordings");
  const night: Recording = {
    id: "clock-rollback-recording",
    startedAt: Date.now(),
    duration: 0,
    size: 0,
    mimeType: "audio/webm",
    status: "recording",
    samples: [],
  };
  await store.createRecording(night);

  const recovered = await store.recoverInterruptedRecordings(
    Date.now() - 60_000,
    30_000,
  );
  assert.equal(recovered.length, 1);
  assert.equal(recovered[0].status, "interrupted");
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

  const recovered = await store.recoverInterruptedRecordings(
    Date.now() + 31_000,
  );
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

test("normalizes corrupted alarm settings and drops unusable extra schedules", async () => {
  const store = await import("../src/lib/recordings");
  await store.getSettings();
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, 3);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction("settings", "readwrite");
    tx.objectStore("settings").put({
      key: "app",
      value: {
        alarm: {
          ...store.DEFAULT_SETTINGS.alarm,
          time: "29:90",
          repeatDays: [-1, 1, 1, 7],
          volume: Number.NaN,
          sound: "custom",
          customAudioData: { malformed: true },
          customAudioName: { malformed: true },
          extraSchedules: [
            null,
            { id: "missing-time", label: "Broken", enabled: true },
            {
              id: "main",
              label: "Conflicts with primary alarm",
              enabled: true,
              time: "05:30",
            },
            {
              id: "valid",
              label: "Valid",
              enabled: true,
              time: "06:15",
              bedtime: "not-a-time",
              repeatDays: [2, 2, 9],
              wakeWindowMinutes: 99,
            },
            {
              id: "daily-empty-days",
              label: "Every day",
              enabled: true,
              time: "07:00",
              bedtime: "22:00",
              repeatDays: [],
              wakeWindowMinutes: 0,
            },
            {
              id: "valid",
              label: "Duplicate ID",
              enabled: true,
              time: "07:00",
            },
          ],
        },
      },
    });
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error);
  });
  db.close();

  const { alarm } = await store.getSettings();
  assert.equal(alarm.time, store.DEFAULT_SETTINGS.alarm.time);
  assert.deepEqual(alarm.repeatDays, [1]);
  assert.equal(alarm.volume, store.DEFAULT_SETTINGS.alarm.volume);
  assert.equal(alarm.sound, store.DEFAULT_SETTINGS.alarm.sound);
  assert.equal(alarm.customAudioData, undefined);
  assert.equal(alarm.customAudioName, undefined);
  assert.deepEqual(alarm.extraSchedules, [
    {
      id: "valid",
      label: "Valid",
      enabled: true,
      time: "06:15",
      bedtime: store.DEFAULT_SETTINGS.alarm.bedtime,
      repeatDays: [2],
      wakeWindowMinutes: store.DEFAULT_SETTINGS.alarm.wakeWindowMinutes,
    },
    {
      id: "daily-empty-days",
      label: "Every day",
      enabled: true,
      time: "07:00",
      bedtime: "22:00",
      repeatDays: [1, 2, 3, 4, 5, 6, 0],
      wakeWindowMinutes: 0,
    },
  ]);
});

test("preserves valid custom alarm audio data URLs with MIME parameters", async () => {
  const store = await import("../src/lib/recordings");
  const audioData = "data:audio/ogg;codecs=opus;base64,d2FrZQ==";
  await store.saveSettings({
    alarm: {
      ...store.DEFAULT_SETTINGS.alarm,
      sound: "custom",
      customAudioData: audioData,
      customAudioName: "wake.ogg",
    },
  });
  const { alarm } = await store.getSettings();
  assert.equal(alarm.sound, "custom");
  assert.equal(alarm.customAudioData, audioData);
  assert.equal(alarm.customAudioName, "wake.ogg");
});

test("normalizes malformed profile and recorder preferences before returning settings", async () => {
  const store = await import("../src/lib/recordings");
  await store.getSettings();
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, 3);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction("settings", "readwrite");
    tx.objectStore("settings").put({
      key: "app",
      value: {
        deviceId: 42,
        bitrate: 999_999,
        keepAwake: "false",
        profile: {
          name: 23,
          birthDate: null,
          sex: "other",
          weightKg: Number.POSITIVE_INFINITY,
          heightCm: 20,
          knownConditions: {},
          setupComplete: "false",
        },
      },
    });
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error);
  });
  db.close();

  const settings = await store.getSettings();
  assert.equal(settings.deviceId, store.DEFAULT_SETTINGS.deviceId);
  assert.equal(settings.bitrate, store.DEFAULT_SETTINGS.bitrate);
  assert.equal(settings.keepAwake, store.DEFAULT_SETTINGS.keepAwake);
  assert.equal(settings.snoreThreshold, 0.84);
  assert.deepEqual(settings.profile, store.DEFAULT_SETTINGS.profile);
});

test("saveSettings normalizes malformed stored preferences before returning and persisting them", async () => {
  const store = await import("../src/lib/recordings");
  await store.getSettings();
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, 3);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction("settings", "readwrite");
    tx.objectStore("settings").put({
      key: "app",
      value: { bitrate: 99_999, keepAwake: "yes", snoreThreshold: 2 },
    });
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error);
  });
  db.close();

  const saved = await store.saveSettings({ keepAwake: false });
  assert.equal(saved.bitrate, store.DEFAULT_SETTINGS.bitrate);
  assert.equal(saved.keepAwake, false);
  assert.equal(saved.snoreThreshold, 0.84);
  const reread = await store.getSettings();
  assert.equal(reread.bitrate, store.DEFAULT_SETTINGS.bitrate);
  assert.equal(reread.keepAwake, false);
  assert.equal(reread.snoreThreshold, 0.84);
});

test("saveSettings returns the same normalized profile that later reads expose", async () => {
  const store = await import("../src/lib/recordings");
  await store.getSettings();
  const saved = await store.saveSettings({
    profile: {
      name: 42,
      birthDate: null,
      sex: "unknown",
      weightKg: Number.NaN,
      heightCm: 20,
      knownConditions: "",
      setupComplete: "yes",
    } as never,
  });

  assert.deepEqual(saved.profile, store.DEFAULT_SETTINGS.profile);
  assert.deepEqual((await store.getSettings()).profile, saved.profile);
});

test("settings snapshots do not share mutable default alarm arrays", async () => {
  const store = await import("../src/lib/recordings");
  const first = await store.getSettings();
  first.alarm.repeatDays.pop();
  first.alarm.extraSchedules?.push({
    id: "caller-owned",
    label: "Extra",
    enabled: true,
    time: "06:00",
    bedtime: "22:00",
    repeatDays: [1],
    wakeWindowMinutes: 0,
  });

  const second = await store.getSettings();
  assert.deepEqual(second.alarm.repeatDays, [1, 2, 3, 4, 5, 6, 0]);
  assert.deepEqual(second.alarm.extraSchedules, []);

  const saved = await store.saveSettings({});
  saved.alarm.repeatDays.pop();
  saved.alarm.extraSchedules?.push({
    id: "saved-caller-owned",
    label: "Extra",
    enabled: true,
    time: "06:00",
    bedtime: "22:00",
    repeatDays: [1],
    wakeWindowMinutes: 0,
  });
  const stored = await store.getSettings();
  assert.deepEqual(stored.alarm.repeatDays, [1, 2, 3, 4, 5, 6, 0]);
  assert.deepEqual(stored.alarm.extraSchedules, []);
});

test("partial settings updates retain unrelated and nested saved preferences", async () => {
  const store = await import("../src/lib/recordings");
  await store.saveSettings({
    deviceId: "persistent-mic",
    bitrate: 32_000,
    profile: { ...store.DEFAULT_SETTINGS.profile, name: "Alex" },
    alarm: { ...store.DEFAULT_SETTINGS.alarm, enabled: true, time: "06:45" },
  });
  await store.saveSettings({ keepAwake: false, profile: { name: "Sam" } });

  const settings = await store.getSettings();
  assert.equal(settings.deviceId, "persistent-mic");
  assert.equal(settings.bitrate, 32_000);
  assert.equal(settings.keepAwake, false);
  assert.equal(settings.profile.name, "Sam");
  assert.equal(settings.profile.sex, "unspecified");
  assert.equal(settings.alarm.enabled, true);
  assert.equal(settings.alarm.time, "06:45");
});

test("clear-all refuses to erase data while a live recording exists in another tab", async () => {
  const store = await import("../src/lib/recordings");
  const live: Recording = {
    id: "live-during-clear",
    startedAt: Date.now(),
    duration: 10,
    size: 0,
    mimeType: "audio/webm",
    status: "recording",
    samples: [],
  };
  await store.createRecording(live);
  await store.saveSettings({ bitrate: 32_000 });

  await assert.rejects(
    store.clearAllData(),
    /Завершите запись в другой вкладке/,
  );
  assert.equal((await store.getRecording(live.id))?.status, "recording");
  assert.equal((await store.getSettings()).bitrate, 32_000);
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

test("partner metadata is opt-in, local, confirmable and resettable", async () => {
  const store = await import("../src/lib/recordings");
  const vector = (dim: number) =>
    Array.from({ length: 768 }, (_, i) => (i === dim ? 1 : 0));
  const events = Array.from({ length: 8 }, (_, i) => ({
    id: "e" + i,
    startSecond: i * 5,
    endSecond: i * 5 + 5,
    score: 0.9,
    model: "v6.2",
    partnerEmbedding: vector(i % 2),
    medianDbfs: i % 2 ? -35 : -20,
  }));
  const recording: Recording = {
    id: "partner",
    startedAt: 1,
    duration: 40,
    size: 0,
    mimeType: "audio/webm",
    status: "ready",
    samples: [],
    bedroomMode: "partner",
    snoreEvents: events,
  };
  await store.createRecording(recording);
  await store.createRecording({
    ...recording,
    id: "legacy",
    bedroomMode: undefined,
  });
  assert.ok(
    (await store.getRecording("legacy"))?.snoreEvents?.every(
      (e) => e.partnerEmbedding === undefined,
    ),
  );
  await assert.rejects(store.confirmSpeakerProfile("legacy", 0));
  assert.equal(await store.getSpeakerProfile(), null);
  await store.confirmSpeakerProfile("partner", 0);
  assert.deepEqual((await store.getSpeakerProfile())?.embedding, vector(0));
  assert.equal(
    (await store.getRecording("partner"))?.snoreEvents?.[0].speakerLabel,
    "user",
  );
  const backup = await store.getLocalBackupSnapshot();
  assert.ok(
    backup.recordings.every(({ recording }) =>
      recording.snoreEvents?.every((e) => e.partnerEmbedding === undefined),
    ),
  );
  assert.ok(
    (await store.exportRecording("partner")).recording.snoreEvents?.every(
      (e) => e.partnerEmbedding === undefined,
    ),
  );
  await store.resetSpeakerProfile();
  assert.equal(await store.getSpeakerProfile(), null);
  assert.ok(
    (await store.getRecording("partner"))?.snoreEvents?.every(
      (e) => e.speakerLabel === "unknown",
    ),
  );
  await store.confirmSpeakerProfile("partner", 0);
  await store.clearAllData();
  assert.equal(await store.getSpeakerProfile(), null);
  assert.equal((await store.getSettings()).bedroomMode, "solo");
});
test("bedroom setting explicitly opt-in and preserved in settings patch", async () => {
  const store = await import("../src/lib/recordings");
  assert.equal((await store.getSettings()).bedroomMode, "solo");
  await store.saveSettings({ bedroomMode: "partner" });
  assert.equal((await store.getSettings()).bedroomMode, "partner");
  await store.saveSettings({ bitrate: 16000 });
  assert.equal((await store.getSettings()).bedroomMode, "partner");
  await store.saveSettings({ bedroomMode: "bad" as never });
  assert.equal((await store.getSettings()).bedroomMode, "solo");
});

test("v2 migration drops partner fields without deleting legacy personalization", async () => {
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, 2);
    request.onupgradeneeded = () => {
      request.result.createObjectStore("recordings", { keyPath: "id" });
      request.result
        .createObjectStore("parts", { keyPath: "key" })
        .createIndex("by-recording", "recordingId");
      request.result.createObjectStore("journal", { keyPath: "recordingId" });
      request.result.createObjectStore("settings", { keyPath: "key" });
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(["recordings", "settings"], "readwrite");
    tx.objectStore("settings").put({
      key: "app",
      value: { bedroomMode: "partner" },
    });
    tx.objectStore("recordings").put({
      id: "old",
      startedAt: 1,
      duration: 5,
      size: 0,
      mimeType: "audio/webm",
      status: "ready",
      samples: [],
      bedroomMode: "partner",
      snoreEvents: [
        {
          id: "old-e",
          startSecond: 0,
          endSecond: 5,
          model: "test",
          score: 0.6,
          partnerEmbedding: Array(768).fill(1),
          personalizationEmbedding: Array(1024).fill(0.1),
          speakerLabel: "user",
          speakerClusterId: 0,
        },
      ],
    });
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
  db.close();
  const store = await import("../src/lib/recordings");
  assert.equal((await store.getSettings()).bedroomMode, "solo");
  const row = await store.getRecording("old");
  assert.equal(row?.bedroomMode, "solo");
  assert.equal(row?.snoreEvents?.[0].partnerEmbedding, undefined);
  assert.equal(row?.snoreEvents?.[0].personalizationEmbedding?.length, 1024);
  const upgraded = await new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, 3);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  await new Promise<void>((resolve, reject) => {
    const tx = upgraded.transaction("recordings", "readonly");
    const request = tx.objectStore("recordings").get("old");
    request.onsuccess = () => {
      assert.equal(request.result.snoreEvents[0].partnerEmbedding, undefined);
    };
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
  upgraded.close();
});

test("audio export prefers a stored audio chunk MIME and safely falls back to metadata", async () => {
  const store = await import("../src/lib/recordings");
  const cases = [
    {
      metadata: "audio/mp4",
      parts: ["application/octet-stream", "audio/webm;codecs=opus"],
      expected: "audio/webm;codecs=opus",
    },
    {
      metadata: "audio/mp4",
      parts: ["application/octet-stream", ""],
      expected: "audio/mp4",
    },
    {
      metadata: null as unknown as string,
      parts: ["", "application/octet-stream"],
      expected: "audio/webm",
    },
    {
      metadata: "application/octet-stream",
      parts: ["", "application/octet-stream"],
      expected: "audio/webm",
    },
  ];
  for (const [index, item] of cases.entries()) {
    const id = "mime-export-" + index;
    await store.createRecording({
      id,
      startedAt: 1,
      duration: 10,
      size: 2,
      mimeType: item.metadata,
      status: "ready",
      samples: [],
    });
    for (const [part, type] of item.parts.entries()) {
      await store.savePart(id, part, new Blob([String(part)], { type }));
    }
    const result = await store.exportRecording(id);
    assert.equal(result.blob.type, item.expected);
    assert.equal(await result.blob.text(), "01");
  }
});

test("journal keeps explicit check-in evidence across reload and an unrelated save", async () => {
  const store = await import("../src/lib/recordings");
  const id = "explicit-check-in-evidence";
  await store.createRecording({
    id,
    startedAt: 1,
    duration: 10,
    size: 2,
    mimeType: "audio/webm",
    status: "ready",
    samples: [],
  });
  const observed = {
    version: 1 as const,
    recordingId: id,
    updatedAt: 100,
    answers: { alcohol: false, rested: 3 as const, congestion: null },
  };
  const journal = {
    recordingId: id,
    alcohol: false,
    caffeine: false,
    lateMeal: false,
    congestion: false,
    rested: 3,
    position: "unknown" as const,
    note: "",
    updatedAt: 100,
    observationsV1: observed,
  };
  await store.saveJournal(journal, 0);
  const saved = await store.getJournal(id);
  assert.deepEqual(
    (saved as typeof journal | undefined)?.observationsV1,
    observed,
  );
  assert.ok(saved);
  const legacyDraft = { ...saved };
  delete legacyDraft.observationsV1;
  await store.saveJournal(
    { ...legacyDraft, note: "unrelated edit", updatedAt: 101 },
    saved.updatedAt,
  );
  assert.deepEqual(
    ((await store.getJournal(id)) as typeof journal | undefined)
      ?.observationsV1,
    observed,
  );
});

test("explicit empty check-in question list stays disabled after settings reload", async () => {
  const store = await import("../src/lib/recordings");
  const patch = { morningCheckInQuestions: [] };
  await store.saveSettings(patch as Partial<typeof store.DEFAULT_SETTINGS>);
  assert.deepEqual(
    (
      (await store.getSettings()) as typeof store.DEFAULT_SETTINGS &
        typeof patch
    ).morningCheckInQuestions,
    [],
  );
});
