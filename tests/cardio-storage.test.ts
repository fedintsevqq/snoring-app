import { afterEach, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { IDBKeyRange, indexedDB } from "fake-indexeddb";
import * as store from "../src/lib/recordings";
import { parseAbpmCsv } from "../src/lib/abpm";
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
