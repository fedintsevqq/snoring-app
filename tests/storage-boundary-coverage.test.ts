import { beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import {
  IDBDatabase,
  IDBFactory,
  IDBKeyRange,
  IDBObjectStore,
} from "fake-indexeddb";
import * as store from "../src/lib/recordings";
import type {
  Recording,
  SnoreEvent,
  NightJournal,
} from "../src/lib/recordings";

const DB_NAME = "hrapnet-local";
let factory: IDBFactory;
beforeEach(() => {
  factory = new IDBFactory();
  Object.defineProperty(globalThis, "indexedDB", {
    value: factory,
    configurable: true,
    writable: true,
  });
  Object.defineProperty(globalThis, "IDBKeyRange", {
    value: IDBKeyRange,
    configurable: true,
    writable: true,
  });
});

const night = (overrides: Partial<Recording> = {}): Recording => ({
  id: "synthetic-night",
  startedAt: 1000,
  duration: 60,
  size: 0,
  mimeType: "audio/webm",
  status: "ready",
  samples: [],
  ...overrides,
});
const event = (overrides: Partial<SnoreEvent> = {}): SnoreEvent => ({
  id: "evt",
  startSecond: 0,
  endSecond: 5,
  score: 0.9,
  model: "fixture",
  ...overrides,
});
const journal = (overrides: Partial<NightJournal> = {}): NightJournal => ({
  recordingId: "synthetic-night",
  alcohol: false,
  caffeine: false,
  lateMeal: false,
  congestion: false,
  position: "unknown",
  rested: 3,
  note: "synthetic",
  updatedAt: 1000,
  ...overrides,
});
const vector = (dim: number) =>
  Array.from({ length: 768 }, (_, i) => (i === dim ? 1 : 0));
const partner = (id = "partner-night") =>
  night({
    id,
    bedroomMode: "partner",
    snoreEvents: Array.from({ length: 8 }, (_, i) =>
      event({
        id: "speaker-" + i,
        startSecond: i * 5,
        endSecond: i * 5 + 5,
        partnerEmbedding: vector(i % 2),
        medianDbfs: -20 - (i % 2) * 15,
      }),
    ),
  });

function open(
  version = 3,
  upgrade?: (db: IDBDatabase) => void,
): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = factory.open(DB_NAME, version);
    request.onupgradeneeded = () => upgrade?.(request.result);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}
async function write(stores: string[], work: (tx: IDBTransaction) => void) {
  const db = await open();
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(stores, "readwrite");
      tx.oncomplete = () => resolve();
      tx.onabort = tx.onerror = () => reject(tx.error);
      work(tx);
    });
  } finally {
    db.close();
  }
}

// Exercise actual IndexedDB rollback, not a rejected mock of a public API.
async function abortNextPut(action: () => Promise<unknown>, storeName: string) {
  const original = IDBObjectStore.prototype.put;
  let injected = false;
  IDBObjectStore.prototype.put = function (
    this: IDBObjectStore,
    ...args: Parameters<typeof original>
  ) {
    const request = original.apply(this, args);
    if (!injected && this.name === storeName) {
      injected = true;
      request.addEventListener("success", () => this.transaction.abort());
    }
    return request;
  };
  try {
    await assert.rejects(action());
    assert.equal(injected, true);
  } finally {
    IDBObjectStore.prototype.put = original;
  }
}

test("IndexedDB unavailable, newer incompatible schema, then fresh database", async () => {
  Reflect.deleteProperty(globalThis, "indexedDB");
  await assert.rejects(store.getSettings(), /хранилище недоступно/);
  Object.defineProperty(globalThis, "indexedDB", {
    value: factory,
    configurable: true,
    writable: true,
  });
  const newer = await open(4);
  newer.close();
  await assert.rejects(store.getSettings(), { name: "VersionError" });
  factory = new IDBFactory();
  globalThis.indexedDB = factory;
  assert.deepEqual(await store.getSettings(), store.DEFAULT_SETTINGS);
});

test("blocked legacy upgrade rejects promptly and recovers after old connection closes", async () => {
  const legacy = await open(1, (db) => {
    db.createObjectStore("recordings", { keyPath: "id" });
  });
  try {
    await assert.rejects(store.getSettings(), /Закройте другие вкладки/);
  } finally {
    legacy.close();
  }
  assert.equal((await store.getSettings()).bedroomMode, "solo");
  await store.createRecording(night());
  assert.equal((await store.listRecordings()).length, 1);
});

test("v2 upgrade removes pre-consent speaker profile even without saved app settings", async () => {
  const legacy = await open(2, (db) => {
    db.createObjectStore("recordings", { keyPath: "id" });
    db.createObjectStore("parts", { keyPath: "key" }).createIndex(
      "by-recording",
      "recordingId",
    );
    db.createObjectStore("journal", { keyPath: "recordingId" });
    db.createObjectStore("settings", { keyPath: "key" });
  });
  await new Promise<void>((resolve, reject) => {
    const tx = legacy.transaction(
      ["recordings", "settings", "journal", "parts"],
      "readwrite",
    );
    tx.oncomplete = () => resolve();
    tx.onabort = tx.onerror = () => reject(tx.error);
    tx.objectStore("settings").put({
      key: "local-speaker-profile-v1",
      value: { embedding: vector(0), createdAt: 1000 },
    });
    tx.objectStore("recordings").put(partner());
    tx.objectStore("journal").put(journal({ recordingId: "partner-night" }));
    tx.objectStore("parts").put({
      key: "partner-night:0",
      recordingId: "partner-night",
      index: 0,
      data: new Blob(["fixture"]),
    });
  });
  legacy.close();
  assert.equal(await store.getSpeakerProfile(), null);
  assert.equal((await store.getSettings()).bedroomMode, "solo");
  const exported = await store.exportRecording("partner-night");
  assert.equal(exported.recording.bedroomMode, "solo");
  assert.equal(exported.recording.snoreEvents?.[0].partnerEmbedding, undefined);
  assert.equal(exported.journal?.note, "synthetic");
  assert.equal(await exported.blob.text(), "fixture");
});

test("duplicate recording IDs preserve original rows and storage remains usable", async () => {
  await store.createRecording(night({ note: "original" }));
  await assert.rejects(store.createRecording(night({ note: "replacement" })), {
    name: "ConstraintError",
  });
  await assert.rejects(
    store.createRecording(night({ status: "recording" })),
    /Не удалось создать запись|ConstraintError/,
  );
  assert.equal((await store.getRecording("synthetic-night"))?.note, "original");
  await store.createRecording(night({ id: "another" }));
  assert.equal((await store.listRecordings()).length, 2);
});

test("strict durability compatibility fallback handles save and native import", async () => {
  const original = IDBDatabase.prototype.transaction;
  let unsupported = 0;
  IDBDatabase.prototype.transaction = function (
    this: IDBDatabase,
    ...args: Parameters<typeof original>
  ) {
    if (args[2]?.durability === "strict") {
      unsupported++;
      throw new TypeError("durability option unsupported");
    }
    return original.apply(this, args);
  };
  try {
    await store.createRecording(night());
    await store.savePart("synthetic-night", 0, new Blob(["a"]));
    const native = night({ id: "native-night-compat", mimeType: "audio/wav" });
    await store.saveNativeImportPart(native.id, 1, new Blob(["b"]));
    await store.commitNativeImport(native, new Blob(["c"]));
    assert.equal(await (await store.getRecordingBlob(native.id)).text(), "cb");
    assert.equal(
      await (await store.getRecordingBlob("synthetic-night")).text(),
      "a",
    );
    assert.equal(unsupported, 3);
  } finally {
    IDBDatabase.prototype.transaction = original;
  }
});

test("aborted chunk write rolls back both blob and byte count; retry succeeds", async () => {
  await store.createRecording(night());
  await store.savePart("synthetic-night", 0, new Blob(["original"]));
  const before = await store.getRecording("synthetic-night");
  await abortNextPut(
    () => store.savePart("synthetic-night", 0, new Blob(["different bytes"])),
    "parts",
  );
  assert.deepEqual(await store.getRecording("synthetic-night"), before);
  assert.equal(
    await (await store.getRecordingBlob("synthetic-night")).text(),
    "original",
  );
  await store.savePart("synthetic-night", 0, new Blob(["retry"]));
  assert.equal((await store.getRecording("synthetic-night"))?.size, 5);
});

test("aborted journal and recording analysis writes leave previous values", async () => {
  await store.createRecording(night());
  await store.saveJournal(journal());
  const current = await store.getJournal("synthetic-night");
  assert.ok(current);
  await abortNextPut(
    () => store.saveJournal({ ...current, note: "replacement" }),
    "journal",
  );
  assert.deepEqual(await store.getJournal("synthetic-night"), current);
  await abortNextPut(
    () => store.saveSnoreEvent("synthetic-night", event()),
    "recordings",
  );
  assert.equal(
    (await store.getRecording("synthetic-night"))?.snoreEvents,
    undefined,
  );
  await store.saveSnoreEvent("synthetic-night", event());
  assert.equal(
    (await store.getRecording("synthetic-night"))?.snoreEvents?.length,
    1,
  );
});

test("aborted settings write does not change consent; retry does", async () => {
  await store.saveSettings({ bedroomMode: "solo" });
  await abortNextPut(
    () => store.saveSettings({ bedroomMode: "partner" }),
    "settings",
  );
  assert.equal((await store.getSettings()).bedroomMode, "solo");
  await store.saveSettings({ bedroomMode: "partner" });
  assert.equal((await store.getSettings()).bedroomMode, "partner");
});

test("native commit collision does not replace existing audio header or recording", async () => {
  const native = night({
    id: "native-night-collision",
    mimeType: "audio/wav",
    note: "original",
  });
  await store.saveNativeImportPart(native.id, 1, new Blob(["body"]));
  assert.equal(await store.getRecording(native.id), undefined);
  await store.commitNativeImport(native, new Blob(["header"]));
  await assert.rejects(
    store.commitNativeImport(
      { ...native, note: "discard me" },
      new Blob(["bad"]),
    ),
    /Native import commit failed|ConstraintError/,
  );
  assert.equal((await store.getRecording(native.id))?.note, "original");
  assert.equal(
    await (await store.getRecordingBlob(native.id)).text(),
    "headerbody",
  );
});

test("missing recording and missing native part do not produce fabricated export", async () => {
  assert.equal(await store.getNativeImportPart("absent", 1), undefined);
  await assert.rejects(store.exportRecording("absent"), /Запись не найдена/);
  await assert.rejects(
    store.appendSamples("absent", [{ second: 0, peak: 0.1, rms: 0.1 }]),
    /Запись не найдена/,
  );
  await store.appendSamples("absent", []);
  await assert.rejects(
    store.saveSnoreEvent("absent", event()),
    /Запись не найдена/,
  );
  assert.deepEqual(await store.listRecordings(), []);
});

test("speaker confirmation rejects invalid and ambiguous clustering without creating identity", async () => {
  const row = partner();
  await store.createRecording({
    ...row,
    snoreEvents: row.snoreEvents?.map((e) => ({
      ...e,
      partnerEmbedding: vector(0),
    })),
  });
  await assert.rejects(
    store.confirmSpeakerProfile(row.id, 2 as never),
    /Invalid speaker cluster/,
  );
  await assert.rejects(
    store.confirmSpeakerProfile(row.id, 0),
    /ambiguous clusters/,
  );
  assert.equal(await store.getSpeakerProfile(), null);
});

test("invalid local profile data is rejected including malformed timestamp and dimensions", async () => {
  await store.getSettings();
  for (const value of [
    null,
    { embedding: [1], createdAt: 1000 },
    { embedding: vector(0), createdAt: Infinity },
    { embedding: vector(0), createdAt: "yesterday" },
  ]) {
    await write(["settings"], (tx) => {
      tx.objectStore("settings").put({
        key: "local-speaker-profile-v1",
        value,
      });
    });
    assert.equal(await store.getSpeakerProfile(), null);
  }
  await write(["settings"], (tx) => {
    tx.objectStore("settings").put({
      key: "local-speaker-profile-v1",
      value: { embedding: vector(1).map((v) => 2 * v), createdAt: 1000 },
    });
  });
  assert.deepEqual(await store.getSpeakerProfile(), {
    embedding: vector(1),
    createdAt: 1000,
  });
});

test("speaker profile removal is tied to source recording, not other nights", async () => {
  await store.createRecording(partner("origin"));
  await store.createRecording(partner("independent"));
  await store.confirmSpeakerProfile("origin", 1);
  const profile = await store.getSpeakerProfile();
  assert.equal(profile?.sourceRecordingId, "origin");
  await store.removeRecording("independent");
  assert.deepEqual(await store.getSpeakerProfile(), profile);
  await store.removeRecording("origin");
  assert.equal(await store.getSpeakerProfile(), null);
});

test("native analysis cancellation and stale metadata do not change preserved recording", async () => {
  const native = night({ id: "native-night-analysis", mimeType: "audio/wav" });
  await store.createRecording(native);
  const current = await store.getRecording(native.id);
  assert.ok(current);
  const signal = AbortSignal.abort();
  const sample = { second: 0, rms: 0.1, peak: 0.2 };
  const result = {
    samples: [sample],
    snoreAnalysisStatus: "ready" as const,
    snoreEvents: [event()],
  };
  await assert.rejects(
    store.commitNativeSoundSamples(native, [sample], signal),
    /отменён/,
  );
  await assert.rejects(
    store.commitNativeNightAnalysis(native, result, signal),
    /отменён/,
  );
  await assert.rejects(
    store.commitNativeSoundSamples({ ...native, size: 999 }, [sample]),
    /изменилась/,
  );
  await assert.rejects(
    store.commitNativeNightAnalysis({ ...native, duration: 999 }, result),
    /изменилась/,
  );
  assert.deepEqual(await store.getRecording(native.id), current);
  await store.commitNativeSoundSamples(native, [sample]);
  await store.commitNativeNightAnalysis(native, { ...result, samples: [] });
  assert.deepEqual((await store.getRecording(native.id))?.samples, [sample]);
  await assert.rejects(
    store.commitNativeNightAnalysis(native, result),
    /уже содержит результаты/,
  );
  await store.commitNativeSoundSamples(native, []);
  assert.deepEqual((await store.getRecording(native.id))?.samples, [sample]);
});

test("persistence APIs handle granted, denied, unavailable and failing platform storage", async () => {
  const original = Object.getOwnPropertyDescriptor(
    globalThis.navigator,
    "storage",
  );
  try {
    for (const granted of [true, false]) {
      Object.defineProperty(globalThis.navigator, "storage", {
        configurable: true,
        value: { persist: async () => granted, persisted: async () => granted },
      });
      assert.equal(await store.requestPersistentStorage(), granted);
      assert.equal(await store.getPersistentStorageStatus(), granted);
    }
    Object.defineProperty(globalThis.navigator, "storage", {
      configurable: true,
      value: {
        persist: async () => {
          throw new Error("denied");
        },
      },
    });
    assert.equal(await store.requestPersistentStorage(), false);
    assert.equal(await store.getPersistentStorageStatus(), null);
    Reflect.deleteProperty(globalThis.navigator, "storage");
    assert.equal(await store.requestPersistentStorage(), false);
  } finally {
    if (original)
      Object.defineProperty(globalThis.navigator, "storage", original);
    else Reflect.deleteProperty(globalThis.navigator, "storage");
  }
});

test("aborted level batches retain old samples, then retry replaces by timestamp", async () => {
  const sample = { second: 1, peak: 0.2, rms: 0.1 };
  await store.createRecording(night({ samples: [sample] }));
  const next = { ...sample, peak: 0.5 };
  await abortNextPut(
    () => store.appendSamples("synthetic-night", [next]),
    "recordings",
  );
  assert.deepEqual((await store.getRecording("synthetic-night"))?.samples, [
    sample,
  ]);
  await store.appendSamples("synthetic-night", [next]);
  assert.deepEqual((await store.getRecording("synthetic-night"))?.samples, [
    next,
  ]);
});

test("aborted stale recovery cannot change lease or truncate existing samples", async () => {
  const live = night({
    status: "recording",
    duration: 10,
    samples: [{ second: 1, rms: 0.1, peak: 0.2 }],
  });
  await store.createRecording(live);
  const initial = await store.getRecording(live.id);
  assert.ok(initial);
  const recoveryTime = (initial.lastActivityAt ?? Date.now()) + 31_000;
  await abortNextPut(
    () => store.recoverInterruptedRecordings(recoveryTime),
    "recordings",
  );
  assert.deepEqual(await store.getRecording(live.id), initial);
  const [recovered] = await store.recoverInterruptedRecordings(recoveryTime);
  assert.equal(recovered.status, "interrupted");
  assert.equal(recovered.recoveryPending, true);
  assert.deepEqual(recovered.samples, live.samples);
});

test("aborted speaker confirmation rolls back profile and event labels together", async () => {
  const row = partner();
  await store.createRecording(row);
  const original = await store.getRecording(row.id);
  await abortNextPut(() => store.confirmSpeakerProfile(row.id, 0), "settings");
  assert.equal(await store.getSpeakerProfile(), null);
  assert.deepEqual(await store.getRecording(row.id), original);
  await store.confirmSpeakerProfile(row.id, 0);
  assert.equal((await store.getSpeakerProfile())?.sourceRecordingId, row.id);
});

test("aborted backup and export transactions reject rather than report success", async () => {
  await store.createRecording(night());
  await store.saveJournal(journal());
  const original = IDBObjectStore.prototype.get;
  let failures = 0;
  IDBObjectStore.prototype.get = function (
    this: IDBObjectStore,
    ...args: Parameters<typeof original>
  ) {
    const request = original.apply(this, args);
    if (this.name === "journal" && this.transaction.mode === "readonly") {
      failures++;
      request.addEventListener("success", () => this.transaction.abort());
    }
    return request;
  };
  try {
    await assert.rejects(store.exportRecording("synthetic-night"), /прервано/);
  } finally {
    IDBObjectStore.prototype.get = original;
  }
  const originalAll = IDBObjectStore.prototype.getAll;
  IDBObjectStore.prototype.getAll = function (
    this: IDBObjectStore,
    ...args: Parameters<typeof originalAll>
  ) {
    const request = originalAll.apply(this, args);
    if (this.name === "journal" && this.transaction.mode === "readonly") {
      failures++;
      request.addEventListener("success", () => this.transaction.abort());
    }
    return request;
  };
  try {
    await assert.rejects(store.getLocalBackupSnapshot(), /прервано/);
  } finally {
    IDBObjectStore.prototype.getAll = originalAll;
  }
  assert.equal(failures, 2);
  assert.equal(
    (await store.getLocalBackupSnapshot()).recordings[0].journal?.note,
    "synthetic",
  );
});

test("persistent respiratory rhythm events can be corrected by ID without duplication", async () => {
  await store.createRecording(night());
  const rhythm = {
    id: "r1",
    kind: "rhythm-cycle" as const,
    model: "fixture",
    score: 0.8,
    startSecond: 0,
    endSecond: 60,
  };
  await store.saveRespiratoryAcousticEvent("synthetic-night", rhythm);
  const edited = { ...rhythm, score: 0.7 };
  await store.saveRespiratoryAcousticEvent("synthetic-night", edited);
  assert.deepEqual(
    (await store.getRecording("synthetic-night"))?.respiratoryAcousticEvents,
    [edited],
  );
});

test("corrupt respiratory event rejects invalid values on read while keeping valid event", async () => {
  const good = {
    id: "r1",
    kind: "rhythm-cycle" as const,
    model: "fixture",
    score: 0.8,
    startSecond: 0,
    endSecond: 60,
  };
  await store.createRecording(
    night({
      respiratoryAcousticEvents: [
        good,
        null,
        { ...good, id: "negative", startSecond: -1 },
        { ...good, id: "reversed", endSecond: 0 },
        { ...good, id: "invalid-score", score: NaN },
        { ...good, id: "invalid-kind", kind: "fake" },
        { ...good, id: "", score: 1 },
      ] as unknown as Recording["respiratoryAcousticEvents"],
    }),
  );
  assert.deepEqual(
    (await store.getRecording("synthetic-night"))?.respiratoryAcousticEvents,
    [good],
  );
});

test("biometrics writes normalize by timestamp and preserve valid optional measurements", async () => {
  await store.createRecording(night());
  const first = { timestamp: 1000, heartRate: 62, spo2: 97 };
  const second = { timestamp: 2000, motion: 0.2, sleepStage: "fixture" };
  await store.saveRecordingBiometrics("synthetic-night", [
    second,
    { ...first, spo2: 99 },
    first,
    { timestamp: 3000, heartRate: 300 },
    { timestamp: 4000, spo2: 49 },
    { timestamp: 5000, motion: Infinity },
    { timestamp: 6000, sleepStage: "x".repeat(101) },
    { timestamp: NaN },
  ]);
  assert.deepEqual((await store.getRecording("synthetic-night"))?.biometrics, [
    first,
    second,
  ]);
});

test("journal rejects invalid vitals and blank identity before changing stored data", async () => {
  await store.createRecording(night());
  await store.saveJournal(journal());
  const before = await store.getJournal("synthetic-night");
  assert.ok(before);
  await assert.rejects(
    store.saveJournal({ ...before, recordingId: "" }),
    /Не указана запись/,
  );
  await assert.rejects(
    store.saveJournal({
      ...before,
      morningVitals: { sys: 0, dia: 0, time: "07:00" },
    }),
    /Проверьте давление/,
  );
  assert.deepEqual(await store.getJournal("synthetic-night"), before);
});

test("recovery clips rhythm cycles to committed audio and is idempotent on repeat", async () => {
  const row = night({
    id: "recovery-rhythm",
    status: "recording",
    duration: 0,
  });
  await store.createRecording(row);
  await store.savePart(row.id, 0, new Blob(["fixture"]), 100);
  const rhythm = {
    kind: "rhythm-cycle" as const,
    model: "fixture",
    score: 0.8,
  };
  const valid = { ...rhythm, id: "saved", startSecond: 20, endSecond: 80 };
  const crossing = {
    ...rhythm,
    id: "crossing",
    startSecond: 60,
    endSecond: 120,
  };
  const outside = {
    ...rhythm,
    id: "outside",
    startSecond: 101,
    endSecond: 161,
  };
  const exactBoundary = {
    ...rhythm,
    id: "boundary",
    startSecond: 100,
    endSecond: 160,
  };
  for (const item of [valid, crossing, outside, exactBoundary])
    await store.saveRespiratoryAcousticEvent(row.id, item);
  const now = Date.now() + 31_000;
  const [recovered] = await store.recoverInterruptedRecordings(now);
  const expected = [valid, { ...crossing, endSecond: 100 }];
  assert.deepEqual(recovered.respiratoryAcousticEvents, expected);
  assert.deepEqual(
    (await store.getRecording(row.id))?.respiratoryAcousticEvents,
    expected,
  );
  assert.equal(await (await store.getRecordingBlob(row.id)).text(), "fixture");
  assert.deepEqual(await store.recoverInterruptedRecordings(now), []);
  assert.deepEqual(
    (await store.getRecording(row.id))?.respiratoryAcousticEvents,
    expected,
  );
});

test("recovery bounds review candidates without losing valid review metadata or saved RMS", async () => {
  const candidate = {
    score: 0.7,
    personalizationEmbedding: Array<number>(1024).fill(0.1),
    userReview: "sounds_like_snore" as const,
    userNote: "keep review",
  };
  const valid = {
    ...event({ id: "saved", startSecond: 1, endSecond: 6 }),
    ...candidate,
  };
  const crossing = {
    ...event({ id: "crossing", startSecond: 8, endSecond: 13 }),
    ...candidate,
  };
  const outside = {
    ...event({ id: "outside", startSecond: 10, endSecond: 15 }),
    ...candidate,
  };
  const row = night({
    id: "recovery-review",
    status: "recording",
    duration: 10,
    cardioRms: Array<number>(10).fill(0.1),
    snoreReviewCandidates: [valid, crossing, outside],
  });
  await store.createRecording(row);
  await store.savePart(row.id, 0, new Blob(["fixture"]), 10);
  const [recovered] = await store.recoverInterruptedRecordings(
    Date.now() + 31_000,
  );
  assert.deepEqual(recovered.snoreReviewCandidates, [
    valid,
    { ...crossing, endSecond: 10 },
  ]);
  assert.deepEqual(recovered.cardioRms, row.cardioRms);
  assert.deepEqual(
    (await store.getRecording(row.id))?.snoreReviewCandidates,
    recovered.snoreReviewCandidates,
  );
});
