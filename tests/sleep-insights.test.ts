import assert from "node:assert/strict";
import test from "node:test";
import type { Recording } from "../src/lib/recordings";
import {
  ageInYears,
  calculateBmi,
  canUseAcousticWakeWindow,
  chooseQuietWakeDelay,
  getNightAudioMetrics,
  toRelativeDbfs,
} from "../src/lib/sleep-insights";

const baseRecording: Recording = {
  id: "metrics-night",
  startedAt: 0,
  duration: 3_600,
  size: 0,
  mimeType: "audio/webm",
  status: "ready",
  samples: [
    { second: 10, rms: 0.1, peak: 0.2 },
    { second: 20, rms: 0.01, peak: 0.5 },
  ],
  snoreEvents: [
    { id: "a", startSecond: 10, endSecond: 20, score: 0.4, model: "test" },
    { id: "b", startSecond: 30, endSecond: 45, score: 0.6, model: "test" },
  ],
  snoreAnalysisCoverage: 0.8,
};

test("reports acoustic metrics as relative levels, never calibrated dB SPL", () => {
  const metrics = getNightAudioMetrics(baseRecording);
  assert.equal(metrics.eventCount, 2);
  assert.equal(metrics.estimatedEventMinutes, 25 / 60);
  assert.equal(metrics.eventsPerHour, 2);
  assert.ok(metrics.averageSignalDbfs !== null);
  assert.ok(metrics.averageSignalDbfs! < 0);
  assert.equal(metrics.peakSignalDbfs, 20 * Math.log10(0.5));
  assert.ok(metrics.averageCandidateEventDbfs !== null);
  assert.equal(metrics.peakCandidateEventDbfs, 20 * Math.log10(0.5));
  assert.equal(metrics.meanModelScore, 0.5);
  assert.equal(metrics.candidateSnoreSharePercent, (25 / 3_600) * 100);
  assert.equal(metrics.analysisCoveragePercent, 80);
  assert.equal(toRelativeDbfs(0), -100);
  assert.equal(toRelativeDbfs(-1), null);
});

test("clips and merges overlapping candidate markers for a transparent night-share score", () => {
  const metrics = getNightAudioMetrics({
    ...baseRecording,
    duration: 1_000,
    snoreEvents: [
      { id: "a", startSecond: -10, endSecond: 100, score: 0.6, model: "test" },
      { id: "b", startSecond: 80, endSecond: 150, score: 0.7, model: "test" },
      {
        id: "outside",
        startSecond: 2_000,
        endSecond: 2_100,
        score: 0.9,
        model: "test",
      },
    ],
  });
  assert.equal(metrics.estimatedEventMinutes, 2.5);
  assert.equal(metrics.candidateSnoreSharePercent, 15);
});

test("does not fabricate rates or levels for empty, invalid or zero-duration nights", () => {
  const metrics = getNightAudioMetrics({
    ...baseRecording,
    duration: 0,
    samples: [{ second: 0, rms: Number.NaN, peak: -1 }],
    snoreEvents: [],
  });
  assert.equal(metrics.eventsPerHour, null);
  assert.equal(metrics.averageSignalDbfs, null);
  assert.equal(metrics.peakSignalDbfs, null);
  assert.equal(calculateBmi(null, 170), null);
});

test("calculates adult-only profile helpers and chooses a quiet wake moment only by audio level", () => {
  assert.equal(ageInYears("2000-06-01", new Date("2026-06-02T12:00:00")), 26);
  assert.equal(ageInYears("2000-06-03", new Date("2026-06-02T12:00:00")), 25);
  assert.equal(ageInYears("2040-01-01", new Date("2026-06-02T12:00:00")), null);
  assert.equal(calculateBmi(70, 175), 70 / 1.75 ** 2);
  assert.equal(calculateBmi(0, 175), null);
  assert.equal(canUseAcousticWakeWindow(20, true, true), true);
  assert.equal(canUseAcousticWakeWindow(20, false, true), false);
  assert.equal(canUseAcousticWakeWindow(20, true, false), false);
  assert.equal(canUseAcousticWakeWindow(0, true, true), false);
  assert.equal(chooseQuietWakeDelay(0.02, 90), true);
  assert.equal(chooseQuietWakeDelay(0.04, 200), false);
  assert.equal(chooseQuietWakeDelay(0.01, 30), false);
});
