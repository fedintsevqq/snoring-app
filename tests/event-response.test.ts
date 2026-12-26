import { test } from "node:test";
import assert from "node:assert/strict";
import { analyzeEventResponse } from "../src/lib/event-response";
import type { Recording, SnoreEvent } from "../src/lib/recordings";

const startedAt = 1720000000000;
function event(startSecond: number): SnoreEvent {
  return {
    id: String(startSecond),
    startSecond,
    endSecond: startSecond + 2,
    score: 0.9,
    model: "test",
  };
}
function night(): Recording {
  return {
    id: "test",
    startedAt,
    status: "ready",
    duration: 192,
    size: 0,
    mimeType: "audio/webm",
    samples: [],
    cardioRms: Array(192).fill(0.001),
    snoreEvents: [event(40)],
    biometrics: Array.from({ length: 192 }, (_, i) => ({
      timestamp: startedAt + i * 1000,
      heartRate: i >= 42 && i < 102 ? 66 : 60,
      spo2: i >= 52 && i < 72 ? 95 : 98,
      motion: 0,
    })),
  };
}
test("Площадь и длительность снижения учитывают только секунды после конца эпизода", () => {
  const recording = night();
  recording.biometrics![40].spo2 = 70;
  const row = analyzeEventResponse(recording);
  assert.equal(row.count, 1);
  assert.equal(row.meanHrDelta, 6);
  assert.equal(row.meanSpo2Delta, -1);
  assert.equal(row.meanSeconds, 20);
  assert.equal(row.meanArea, 60);
  assert.equal(row.curve[40].oxygen, -3);
  assert.equal(row.control.count, 1);
  assert.equal(row.control.meanArea, 0);
});
test("Тишину подтверждают звук и замеры движения", () => {
  const recording = night();
  recording.biometrics![132].motion = 1;
  assert.equal(analyzeEventResponse(recording).control.count, 0);
  delete recording.cardioRms;
  recording.biometrics = night().biometrics;
  assert.equal(analyzeEventResponse(recording).control.count, 0);
  recording.cardioRms = night().cardioRms;
  recording.biometrics = recording.biometrics?.map(
    ({ heartRate, spo2, timestamp }) => ({ heartRate, spo2, timestamp }),
  );
  assert.equal(analyzeEventResponse(recording).control.count, 0);
});
test("Разреженные или неполные ряды не дают ложных нулей", () => {
  const recording = night();
  for (const series of [
    recording.biometrics?.filter((_, i) => i % 6 === 0),
    recording.biometrics?.map((row, i) =>
      i >= 77 && i < 85 ? { ...row, spo2: undefined } : row,
    ),
    undefined,
  ]) {
    const row = analyzeEventResponse({ ...recording, biometrics: series });
    assert.equal(row.count, 0);
    assert.equal(row.meanArea, null);
    assert.equal(row.meanHrDelta, null);
    assert.equal(row.excluded.sparse, 1);
  }
  const regular = recording.biometrics?.filter((_, i) => i % 5 === 0);
  assert.equal(
    analyzeEventResponse({ ...recording, biometrics: regular }).count,
    1,
  );
});
test("Партнёр, другие события, край записи и манжета исключают эпизод", () => {
  const recording = night();
  const partner = { ...event(70), speakerLabel: "partner" as const };
  assert.equal(
    analyzeEventResponse({ ...recording, snoreEvents: [partner] }).total,
    0,
  );
  assert.equal(
    analyzeEventResponse({ ...recording, bedroomMode: "partner" }).total,
    0,
  );
  assert.equal(
    analyzeEventResponse({ ...recording, snoreEvents: [event(40), partner] })
      .excluded.overlap,
    1,
  );
  assert.equal(
    analyzeEventResponse({ ...recording, snoreEvents: [event(5)] }).excluded
      .edge,
    1,
  );
  assert.equal(
    analyzeEventResponse({
      ...recording,
      respiratoryAcousticEvents: [{ ...event(27), kind: "gasp-like-sound" }],
    }).count,
    0,
  );
  recording.abpm = {
    sleepStart: startedAt,
    sleepEnd: startedAt + 192000,
    readings: [{ timestamp: startedAt + 162000, sys: 115, dia: 75 }],
  };
  assert.equal(analyzeEventResponse(recording).count, 0);
  recording.abpm.readings[0].timestamp += 1;
  assert.equal(analyzeEventResponse(recording).count, 1);
  assert.equal(analyzeEventResponse(recording).control.count, 0);
});

test("coverage reports measured seconds, not filled estimates", () => {
  const recording = night();
  recording.biometrics = recording.biometrics!.filter((_, i) => i % 5 === 0);
  const row = analyzeEventResponse(recording);
  assert.equal(row.count, 1);
  assert.deepEqual(row.observed, {
    hrBeforePercent: 20,
    hrAfterPercent: 20,
    spo2BeforePercent: 20,
    spo2AfterPercent: 20,
    motionPercent: null,
  });
  assert.equal(row.control.count, 1);
  assert.equal(row.control.observed.motionPercent, 20);
  assert.equal(row.curve.length, 90);
});

test("same-second duplicates cannot inflate coverage; latest timestamp wins regardless of ordering", () => {
  const recording = night();
  recording.biometrics!.push(
    { timestamp: startedAt + 42100, heartRate: 66 },
    { timestamp: startedAt + 42050, heartRate: 200 },
  );
  const row = analyzeEventResponse(recording);
  assert.equal(row.meanHrDelta, 6);
  assert.equal(row.observed.hrAfterPercent, 100);
});

test("controls avoid the response guard of even another speaker's unselected event", () => {
  const recording = night();
  recording.snoreEvents!.push({ ...event(105), speakerLabel: "partner" });
  const result = analyzeEventResponse(recording);
  assert.equal(result.count, 1);
  assert.equal(result.control.count, 0);
});

test("clock discontinuities prohibit temporal alignment", () => {
  const recording = night();
  for (const bad of [
    { ...recording, audioClockDiscontinuous: true },
    { ...recording, endedAt: startedAt + 220000 },
  ]) {
    const row = analyzeEventResponse(bad);
    assert.equal(row.total, 1);
    assert.equal(row.count, 0);
    assert.equal(row.clockDiscontinuous, true);
    assert.equal(row.excluded.sync, 1);
    assert.equal(row.meanArea, null);
    assert.equal(row.observed.spo2AfterPercent, null);
  }
  assert.equal(analyzeEventResponse(recording).clockDiscontinuous, false);
});

test("partner analysis requires confirmed own identity", () => {
  const recording = night();
  for (const speakerLabel of ["unknown", "likely_user", "partner"] as const) {
    const row = analyzeEventResponse({
      ...recording,
      bedroomMode: "partner",
      snoreEvents: [{ ...event(40), speakerLabel }],
    });
    assert.equal(row.total, 0);
  }
  assert.equal(
    analyzeEventResponse({
      ...recording,
      bedroomMode: "partner",
      snoreEvents: [{ ...event(40), speakerLabel: "user" }],
    }).count,
    1,
  );
});

test("rhythm screening windows are not counted as discrete sounds but guard controls", () => {
  const recording = night();
  recording.respiratoryAcousticEvents = [
    { ...event(20), endSecond: 100, kind: "rhythm-cycle" },
  ];
  const row = analyzeEventResponse(recording);
  assert.equal(row.count, 1);
  assert.equal(row.control.count, 0);
});

test("cuff guard has separate exclusion count and includes exact boundary", () => {
  const recording = night();
  recording.abpm = {
    sleepStart: startedAt,
    sleepEnd: startedAt + 192000,
    readings: [{ timestamp: startedAt + 162000, sys: 110, dia: 70 }],
  };
  const row = analyzeEventResponse(recording);
  assert.deepEqual(row.excluded, {
    edge: 0,
    overlap: 0,
    cuff: 1,
    sparse: 0,
    sync: 0,
  });
});
