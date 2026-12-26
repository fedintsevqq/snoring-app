import { afterEach, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { IDBKeyRange, indexedDB } from "fake-indexeddb";
import * as store from "../src/lib/recordings";
import { parseAbpmCsv, beforeAbpm, summarizeAbpm } from "../src/lib/abpm";
import { buildCardioHistory } from "../src/lib/cardio-history";
import { analyzeEventResponse } from "../src/lib/event-response";
import { meanPressure } from "../src/lib/bp-correlation";
import type { Recording, NightJournal } from "../src/lib/recordings";

Object.assign(globalThis, { indexedDB, IDBKeyRange });
const clearDatabase = () =>
  new Promise<void>((resolve, reject) => {
    const request = indexedDB.deleteDatabase("hrapnet-local");
    request.onsuccess = () => resolve();
    request.onerror = () => reject(request.error);
    request.onblocked = () => reject(new Error("Database remained open"));
  });
beforeEach(clearDatabase);
afterEach(clearDatabase);

const startedAt = Date.parse("2026-03-03T23:00:00Z");
function night(id = "cardio"): Recording {
  return {
    id,
    startedAt,
    status: "ready",
    duration: 192,
    size: 0,
    mimeType: "audio/webm",
    samples: [],
    snoreAnalysisStatus: "ready",
    cardioRms: Array(192).fill(0.001),
    snoreEvents: [
      {
        id: "snore",
        startSecond: 40,
        endSecond: 42,
        score: 0.9,
        model: "test",
      },
    ],
    biometrics: Array.from({ length: 192 }, (_, i) => ({
      timestamp: startedAt + i * 1000,
      heartRate: i >= 42 && i < 102 ? 66 : 60,
      spo2: i >= 52 && i < 72 ? 95 : 98,
      motion: 0,
    })),
  };
}
function journal(recordingId: string): NightJournal {
  return {
    recordingId,
    alcohol: false,
    caffeine: false,
    lateMeal: false,
    congestion: false,
    position: "unknown",
    rested: 3,
    note: "",
    updatedAt: 0,
    morningVitals: {
      sys: 120,
      dia: 80,
      time: "07:00",
      sys2: 124,
      dia2: 84,
      time2: "07:01",
    },
  };
}

test("ABPM roundtrip, optimistic lock, invalid replacement and deletion", async () => {
  const recording = night();
  await store.createRecording(recording);
  await store.createRecording(night("other"));
  const csv = "timestamp,sys,dia,hr\n2026-03-03T23:02:42Z,120,79,67";
  const session = parseAbpmCsv(csv, recording);
  await store.saveRecordingAbpm(recording.id, session, null);
  const loaded = await store.getRecording(recording.id);
  assert.ok(loaded);
  assert.deepEqual(loaded.abpm, session);
  assert.equal(analyzeEventResponse(loaded).count, 0);
  const replacement = {
    ...session,
    readings: [
      {
        ...session.readings[0],
        timestamp: session.readings[0].timestamp + 1000,
      },
    ],
  };
  await assert.rejects(
    store.saveRecordingAbpm(recording.id, replacement, null),
  );
  await assert.rejects(
    store.saveRecordingAbpm(
      recording.id,
      { ...session, sleepEnd: startedAt - 1 },
      session,
    ),
  );
  assert.deepEqual((await store.getRecording(recording.id))?.abpm, session);
  await store.saveRecordingAbpm(recording.id, replacement, session);
  const replaced = await store.getRecording(recording.id);
  assert.ok(replaced);
  assert.equal(analyzeEventResponse(replaced).count, 1);
  assert.deepEqual((await store.getRecording("other"))?.abpm, undefined);
  await store.saveRecordingAbpm(recording.id, null, replacement);
  assert.equal((await store.getRecording(recording.id))?.abpm, undefined);
});

test("paired pressure measurements persist with timestamps and reject partial replacement", async () => {
  const recording = night();
  await store.createRecording(recording);
  await store.saveJournal(journal(recording.id));
  const saved = await store.getJournal(recording.id);
  assert.ok(saved);
  assert.deepEqual(saved.morningVitals, journal(recording.id).morningVitals);
  assert.deepEqual(meanPressure(saved.morningVitals), { sys: 122, dia: 82 });
  await assert.rejects(
    store.saveJournal({
      ...saved,
      morningVitals: { ...saved.morningVitals, time2: "07:04" },
    }),
  );
  assert.deepEqual(await store.getJournal(recording.id), saved);
});

test("audio discontinuity metadata survives storage and blocks time alignment", async () => {
  const recording = { ...night(), audioClockDiscontinuous: true };
  await store.createRecording(recording);
  const saved = await store.getRecording(recording.id);
  assert.ok(saved);
  assert.equal(saved.audioClockDiscontinuous, true);
  assert.equal(store.hasContinuousAudioClock(saved), false);
  assert.equal(analyzeEventResponse(saved).count, 0);
  const legacy = { ...night("legacy"), endedAt: startedAt + 220000 };
  await store.createRecording(legacy);
  const loadedLegacy = await store.getRecording(legacy.id);
  assert.ok(loadedLegacy);
  assert.equal(store.hasContinuousAudioClock(loadedLegacy), false);
  assert.equal(store.hasContinuousAudioClock(night()), true);
});

test("cuff guard is analysis-only and keeps real snore three minutes before measurement", async () => {
  const recording: Recording = {
    ...night(),
    duration: 600,
    endedAt: startedAt + 600000,
    cardioRms: Array(600).fill(0.001),
    snoreEvents: [
      {
        id: "real-three-min",
        startSecond: 300,
        endSecond: 305,
        score: 0.9,
        model: "test",
      },
      {
        id: "cuff-before",
        startSecond: 420,
        endSecond: 423,
        score: 0.95,
        model: "test",
      },
      {
        id: "cuff-during",
        startSecond: 480,
        endSecond: 482,
        score: 0.98,
        model: "test",
      },
      {
        id: "cuff-after",
        startSecond: 540,
        endSecond: 541,
        score: 0.96,
        model: "test",
      },
      {
        id: "outside-guard",
        startSecond: 541.5,
        endSecond: 545.5,
        score: 0.88,
        model: "test",
      },
    ],
  };
  await store.createRecording(recording);
  const rawAudio = new Blob(["synthetic-not-an-actual-recording"], {
    type: "audio/webm",
  });
  await store.savePart(recording.id, 0, rawAudio, 600);
  const session = {
    sleepStart: startedAt,
    sleepEnd: startedAt + 600000,
    readings: [{ timestamp: startedAt + 480000, sys: 120, dia: 80 }],
  };
  await store.saveRecordingAbpm(recording.id, session, null);
  const loaded = await store.getRecording(recording.id);
  assert.ok(loaded);
  assert.deepEqual(
    loaded.snoreEvents?.map((e) => e.id),
    recording.snoreEvents?.map((e) => e.id),
  );
  const raw = await store.getRecordingBlob(recording.id);
  assert.equal(await raw.text(), await rawAudio.text());
  const result = beforeAbpm(session, loaded, session.readings[0].timestamp);
  assert.deepEqual(result.clip, { startSecond: 180, endSecond: 420 });
  assert.equal(result.snores, 1);
  await store.saveJournal(journal(recording.id));
  const oneJournal = await store.getJournal(recording.id);
  assert.ok(oneJournal);
  const history = buildCardioHistory([loaded], { [recording.id]: oneJournal });
  assert.equal(history.count, 1);
  assert.deepEqual(
    history.rows[0].episodes.map((e) => e.id),
    ["real-three-min", "outside-guard"],
  );
  assert.equal(history.mode, "insufficient");
  assert.deepEqual(history.insights, []);
  await store.saveRecordingAbpm(recording.id, null, session);
  const restored = await store.getRecording(recording.id);
  assert.ok(restored);
  assert.deepEqual(
    restored.snoreEvents?.map((e) => e.id),
    recording.snoreEvents?.map((e) => e.id),
  );
  assert.equal(
    await (await store.getRecordingBlob(recording.id)).text(),
    await rawAudio.text(),
  );
});

test("partial blood pressure, wearable signals and ABPM stay unavailable rather than becoming zero", async () => {
  const recording = {
    ...night(),
    biometrics: Array.from({ length: 192 }, (_, i) => ({
      timestamp: startedAt + i * 1000,
      heartRate: 64,
    })),
  };
  await store.createRecording(recording);
  await store.saveJournal({
    ...journal(recording.id),
    morningVitals: { hr: 72 },
  });
  const savedJournal = await store.getJournal(recording.id);
  assert.ok(savedJournal);
  assert.equal(meanPressure(savedJournal.morningVitals), null);
  const session = {
    sleepStart: startedAt,
    sleepEnd: startedAt + 192000,
    readings: [{ timestamp: startedAt + 180000, sys: 126, dia: 82 }],
  };
  await store.saveRecordingAbpm(recording.id, session, null);
  const loaded = await store.getRecording(recording.id);
  assert.ok(loaded);
  const history = buildCardioHistory([loaded], {
    [recording.id]: savedJournal,
  });
  assert.equal(history.mode, "insufficient");
  assert.equal(history.count, 0);
  assert.deepEqual(history.insights, []);
  assert.equal(history.rows[0].hr, 64);
  assert.equal(history.rows[0].spo2, undefined);
  assert.equal(analyzeEventResponse(loaded).excluded.sparse, 1);
  assert.equal(analyzeEventResponse(loaded).meanArea, null);
  assert.equal(analyzeEventResponse(loaded).meanHrDelta, null);
  assert.equal(summarizeAbpm(session).night, null);
  assert.equal(summarizeAbpm(session).day, null);
  assert.equal(summarizeAbpm(session).sysDip, null);
});

test("legacy v2 IndexedDB preserves old audio and journal while enabling new cardio data", async () => {
  const legacy = {
    ...night("legacy-v2"),
    cardioRms: undefined,
    biometrics: undefined,
    snoreAnalysisStatus: undefined,
  };
  const oldJournal = {
    ...journal(legacy.id),
    morningVitals: undefined,
    note: "synthetic legacy diary",
  };
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open("hrapnet-local", 2);
    request.onupgradeneeded = () => {
      const database = request.result;
      database.createObjectStore("recordings", { keyPath: "id" }).put(legacy);
      const parts = database.createObjectStore("parts", { keyPath: "key" });
      parts.createIndex("by-recording", "recordingId");
      parts.put({
        key: legacy.id + ":0",
        recordingId: legacy.id,
        index: 0,
        data: new Blob(["legacy synthetic"]),
      });
      database
        .createObjectStore("journal", { keyPath: "recordingId" })
        .put(oldJournal);
      database.createObjectStore("settings", { keyPath: "key" });
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  db.close();
  const loaded = await store.getRecording(legacy.id);
  assert.ok(loaded);
  assert.equal(loaded.abpm, undefined);
  assert.equal(loaded.cardioRms, undefined);
  assert.equal(
    await (await store.getRecordingBlob(legacy.id)).text(),
    "legacy synthetic",
  );
  const savedJournal = await store.getJournal(legacy.id);
  assert.ok(savedJournal);
  assert.equal(savedJournal.note, oldJournal.note);
  assert.equal(savedJournal.morningVitals, undefined);
  const session = {
    sleepStart: startedAt,
    sleepEnd: startedAt + 192000,
    readings: [{ timestamp: startedAt + 150000, sys: 120, dia: 80 }],
  };
  await store.saveRecordingAbpm(legacy.id, session, null);
  await store.saveJournal({
    ...savedJournal,
    morningVitals: journal(legacy.id).morningVitals,
  });
  assert.deepEqual((await store.getRecording(legacy.id))?.abpm, session);
  assert.equal((await store.getJournal(legacy.id))?.note, oldJournal.note);
  assert.equal(
    await (await store.getRecordingBlob(legacy.id)).text(),
    "legacy synthetic",
  );
});
