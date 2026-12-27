import assert from "node:assert/strict";
import { test } from "node:test";
import { buildAudioTimeline, timelineLabel } from "../src/lib/audio-timeline";
import type { Recording } from "../src/lib/recordings";
const row: Recording = {
  id: "qa",
  startedAt: 0,
  duration: 3600,
  size: 0,
  mimeType: "audio/wav",
  status: "ready",
  samples: [
    { second: 125, rms: 0.1, peak: 0.2 },
    { second: 130, rms: 0.2, peak: 0.8 },
  ],
  snoreEvents: [
    { id: "test", startSecond: 120, endSecond: 135, score: 0.95, model: "qa" },
  ],
};
test("long timeline clips peak rather than an entire aggregated bucket", () => {
  const bins = buildAudioTimeline(row, 12);
  const peak = bins[0];
  assert.equal(peak.peakSecond, 130);
  assert.equal(peak.peak, 0.8);
  assert.ok(peak.clip);
  assert.ok(peak.clip.endSecond - peak.clip.startSecond <= 12);
  assert.ok(peak.clip.startSecond <= 130 && peak.clip.endSecond > 130);
  assert.match(timelineLabel(peak), /Предполагаемый храп/);
});
test("loud sound alone is not model-labelled and clips never leave audio", () => {
  const x = buildAudioTimeline({
    ...row,
    duration: 3,
    samples: [{ second: 2, rms: 0.4, peak: 0.9 }],
    snoreEvents: [],
  });
  const peak = x.find((b) => b.peak === 0.9)!;
  assert.equal(peak.event, null);
  assert.equal(peak.clip?.endSecond, 3);
  assert.match(timelineLabel(peak), /Пик звука/);
  assert.equal(x[0].clip, null);
});
