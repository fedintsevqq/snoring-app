import test from "node:test";
import assert from "node:assert/strict";
import {
  parseAbpmCsv,
  parseAbpmInstant,
  isAbpmSession,
  duringSleep,
  summarizeAbpm,
  beforeAbpm,
  type AbpmSession,
} from "../src/lib/abpm";
import type { Recording } from "../src/lib/recordings";
const minute = 60_000,
  hour = 60 * minute;
const start = Date.parse("2026-03-03T22:00:00+03:00");
const recording: Recording = {
  id: "synthetic",
  startedAt: start,
  endedAt: start + 8 * hour,
  duration: 8 * 3600,
  status: "ready",
  mimeType: "audio/webm",
  size: 0,
  samples: [],
  snoreAnalysisStatus: "ready",
  snoreAnalysisCoverage: 1,
  snoreEvents: [],
};
const reading = (timestamp: number, sys = 120, dia = 80) => ({
  timestamp,
  sys,
  dia,
});
const session = (readings: AbpmSession["readings"]): AbpmSession => ({
  sleepStart: start,
  sleepEnd: start + 8 * hour,
  readings,
});
test("CSV date and explicit offset are strict; order normalized in epoch milliseconds", () => {
  const s = parseAbpmCsv(
    "timestamp;sys;dia;hr\n2026-03-04T00:00:00+03:00;120;80;\n2026-03-03T20:00:00Z;130;85;65",
    recording,
  );
  assert.equal(s.readings[0].timestamp, start + hour);
  assert.equal(s.readings[1].timestamp, start + 2 * hour);
  assert.equal(s.readings[0].hr, 65);
  for (const invalid of [
    "2026-02-30T22:00:00+03:00",
    "2026-03-03T22:00:00",
    "2026-03-03T22:00:00-00:00",
    "23:00",
    "2026-03-03T22:00:00+14:30",
  ]) {
    assert.ok(Number.isNaN(parseAbpmInstant(invalid)));
  }
  assert.throws(() =>
    parseAbpmCsv(
      "timestamp,sys,dia\n2026-03-03T22:00:00+03:00,120,80\n2026-03-03T19:00:00Z,130,80",
      recording,
    ),
  );
  assert.throws(() =>
    parseAbpmCsv(
      "timestamp,sys,dia\n2026-03-03T22:00:00+03:00,80,120",
      recording,
    ),
  );
  assert.throws(() =>
    parseAbpmCsv(
      "timestamp,sys,dia\n2026-02-01T22:00:00+03:00,120,80",
      recording,
    ),
  );
});
test("sleep uses explicit half-open bounds and adequate samples; no exaggerated night estimate", () => {
  const rows = Array.from({ length: 24 }, (_, i) =>
    reading(start - 8 * hour + i * 20 * minute, 130, 80),
  ).concat(
    Array.from({ length: 8 }, (_, i) =>
      reading(start + i * 30 * minute, 100, 60),
    ),
  );
  const s = session(rows);
  assert.equal(duringSleep(s, start), true);
  assert.equal(duringSleep(s, start + 8 * hour), false);
  assert.ok(isAbpmSession(s, recording));
  const report = summarizeAbpm(s);
  assert.equal(report.day?.sys, 130);
  assert.equal(report.night?.sys, 100);
  assert.ok(Math.abs(report.sysDip! - (100 * 30) / 130) < 1e-10);
  assert.equal(
    summarizeAbpm(session([reading(start), reading(start + minute)])).night,
    null,
  );
  assert.equal(
    isAbpmSession({ ...s, sleepEnd: start + 9 * hour }, recording),
    false,
  );
});
test("match actual measurement only; cut prior cuff guard and current guard", () => {
  const t = start + 10 * minute;
  const s = session([reading(t - 3 * minute), reading(t)]);
  const result = beforeAbpm(
    s,
    {
      ...recording,
      snoreEvents: [
        {
          id: "safe",
          model: "v",
          score: 0.9,
          startSecond: 490,
          endSecond: 500,
        },
        {
          id: "cuff",
          model: "v",
          score: 0.9,
          startSecond: 420,
          endSecond: 430,
        },
        {
          id: "after",
          model: "v",
          score: 0.9,
          startSecond: 550,
          endSecond: 560,
        },
      ],
    },
    t,
  );
  assert.deepEqual(result.clip, { startSecond: 480, endSecond: 540 });
  assert.equal(result.snores, 1);
  assert.equal(beforeAbpm(s, recording, t + 1).clip, null);
  assert.equal(
    beforeAbpm(session([reading(start + minute)]), recording, start + minute)
      .clip,
    null,
  );
});
test("partner unidentified events or discontinuous audio cannot produce a personal count", () => {
  const t = start + 10 * minute,
    s = session([reading(t)]);
  const e = {
    id: "snore",
    model: "v",
    score: 0.9,
    startSecond: 400,
    endSecond: 410,
    speakerLabel: "likely_user" as const,
  };
  assert.equal(
    beforeAbpm(s, { ...recording, bedroomMode: "partner", snoreEvents: [e] }, t)
      .snores,
    null,
  );
  assert.equal(
    beforeAbpm(
      s,
      {
        ...recording,
        bedroomMode: "partner",
        snoreEvents: [{ ...e, speakerLabel: "user" }],
      },
      t,
    ).snores,
    1,
  );
  const broken = {
    ...recording,
    audioClockDiscontinuous: true,
    duration: 7 * 3600,
  };
  assert.ok(isAbpmSession(s, broken));
  assert.equal(beforeAbpm(s, broken, t).clip, null);
  assert.equal(
    beforeAbpm(s, { ...recording, snoreAnalysisCoverage: 0.5 }, t).snores,
    null,
  );
});
