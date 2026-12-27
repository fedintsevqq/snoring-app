import assert from "node:assert/strict";
import test from "node:test";
import {
  buildNightQualityPassport,
  type QualityEvidence,
} from "../src/lib/night-quality-passport";
const id = "native-night-synthetic";
const samples = [
  { second: 0, rms: 0.1, peak: 0.3 },
  { second: 1, rms: 0.2, peak: 0.7 },
  { second: 2, rms: 0.4, peak: 0.9 },
];
const row = {
  id,
  status: "ready",
  duration: 2.5,
  size: 80044,
  mimeType: "audio/wav",
  startedAt: 1700000000000,
  endedAt: 1700000002500,
  audioClockDiscontinuous: true,
  recoveryPending: false,
  samples,
  snoreAnalysisStatus: "ready",
  snoreAnalysisCoverage: 1,
  snoreAnalysisModelVersion: "v6.2",
  rhythmModelAvailable: true,
};
const evidence: QualityEvidence = {
  capture: {
    source: "verified-part-manifest",
    recordingId: id,
    size: row.size,
    duration: row.duration,
    expectedChunks: 4,
    verifiedChunks: 3,
    stopReason: "insufficient-storage",
  },
  analysis: {
    source: "verified-window-intervals",
    recordingId: id,
    size: row.size,
    duration: row.duration,
    modelVersion: "v6.2",
    intervals: [
      { startSecond: 0, endSecond: 1 },
      { startSecond: 0.5, endSecond: 1.75 },
      { startSecond: 2, endSecond: 2.5 },
    ],
  },
};

test("metadata records 2.5 seconds and partial last envelope bucket without pretending the exact audio was read", () => {
  const p = buildNightQualityPassport(row);
  assert.deepEqual(p.capture.recordedSeconds, {
    value: 2.5,
    source: "native-pcm-metadata-check",
  });
  assert.equal(p.envelope.expectedBuckets.value, 3);
  assert.equal(p.envelope.measuredBuckets.value, 3);
  assert.equal(p.envelope.bucketCoverage.value, 1);
  assert.equal(p.envelope.medianRms.value, 0.2);
  assert.equal(p.envelope.peakMax.value, 0.9);
  assert.equal(p.capture.clock.value, "discontinuous");
  assert.ok(p.issues.includes("rhythm-window-too-short"));
});
test("window ratio is not analyzed seconds; no event-count based inference", () => {
  const p = buildNightQualityPassport({
    ...row,
    snoreAnalysisCoverage: 0.75,
    snoreAnalysisStatus: "incomplete",
    snoreEvents: [{ model: "v6.2" }],
  });
  assert.deepEqual(p.analysis.windowCoverage, {
    value: 0.75,
    source: "detector-window-counter",
  });
  assert.equal(p.analysis.analyzedSeconds.value, null);
  assert.ok(p.issues.includes("analysis-incomplete"));
});
test("verified interval overlaps union, not the sum or ratio of duration", () => {
  const p = buildNightQualityPassport(row, evidence);
  assert.deepEqual(p.analysis.analyzedSeconds, {
    value: 2.25,
    source: "verified-window-intervals",
  });
  assert.equal(p.capture.expectedChunks.value, 4);
  assert.equal(p.capture.verifiedChunks.value, 3);
  assert.equal(p.capture.missingChunks.value, 1);
  assert.equal(p.capture.stopReason.value, "insufficient-storage");
  assert.ok(p.issues.includes("capture-status-conflict"));
});
test("no audit persisted: interrupted status never invents missing chunk count or low-storage reason from note", () => {
  const p = buildNightQualityPassport({
    ...row,
    status: "interrupted",
    note: "insufficient_storage",
    snoreAnalysisStatus: "incomplete",
    snoreAnalysisCoverage: undefined,
  });
  assert.equal(p.capture.status.value, "interrupted");
  assert.equal(p.capture.missingChunks.value, null);
  assert.equal(p.capture.stopReason.value, null);
  assert.equal(p.analysis.windowCoverage.value, null);
  assert.ok(p.issues.includes("recording-interrupted"));
});
test("known verified chunks with absent expected count stays unknown even if recovered prefix is complete", () => {
  const p = buildNightQualityPassport(
    { ...row, status: "interrupted" },
    {
      capture: {
        ...evidence.capture!,
        expectedChunks: null,
        stopReason: "interruption",
      },
    },
  );
  assert.equal(p.capture.verifiedChunks.value, 3);
  assert.equal(p.capture.missingChunks.value, null);
  assert.equal(p.capture.expectedChunks.value, null);
  assert.equal(p.capture.stopReason.value, "interruption");
});
for (const field of ["recordingId", "size", "duration"] as const)
  test(`stale evidence identity ${field} rejects both capture and inference`, () => {
    const p = buildNightQualityPassport(row, {
      capture: { ...evidence.capture!, [field]: -1 },
      analysis: { ...evidence.analysis!, [field]: -1 },
    });
    assert.equal(p.capture.verifiedChunks.value, null);
    assert.equal(p.analysis.analyzedSeconds.value, null);
    assert.ok(p.issues.includes("chunk-audit-invalid"));
    assert.ok(p.issues.includes("analysis-intervals-invalid"));
  });
for (const expectedChunks of [-1, 0, 2, 1.5, NaN])
  test(`invalid expected chunk count ${expectedChunks} cannot become missing count`, () => {
    const p = buildNightQualityPassport(row, {
      capture: { ...evidence.capture!, expectedChunks },
    });
    assert.equal(p.capture.missingChunks.value, null);
    assert.ok(p.issues.includes("chunk-audit-invalid"));
  });
for (const interval of [
  { startSecond: -1, endSecond: 1 },
  { startSecond: 1, endSecond: 1 },
  { startSecond: 1, endSecond: 3 },
  { startSecond: NaN, endSecond: 1 },
  { startSecond: 1, endSecond: Infinity },
])
  test(`reject invalid interval ${JSON.stringify(interval)}`, () => {
    const p = buildNightQualityPassport(row, {
      analysis: {
        ...evidence.analysis!,
        intervals: [{ startSecond: 0, endSecond: 1 }, interval],
      },
    });
    assert.equal(p.analysis.analyzedSeconds.value, null);
    assert.ok(p.issues.includes("analysis-intervals-invalid"));
  });
test("known AST and YAMNet fallback attribution are distinct; YAMNet legacy is not necessarily a fallback", () => {
  const ast = buildNightQualityPassport(row).analysis.model.value;
  assert.deepEqual(ast, { family: "ast", version: "v6.2", fallback: false });
  const fallback = buildNightQualityPassport({
    ...row,
    snoreAnalysisModelVersion: "yamnet-audioset-fallback",
  });
  assert.deepEqual(fallback.analysis.model.value, {
    family: "yamnet",
    version: "yamnet-audioset-fallback",
    fallback: true,
  });
  assert.ok(fallback.issues.includes("model-fallback"));
  assert.equal(
    buildNightQualityPassport({
      ...row,
      snoreAnalysisModelVersion: "v5-clinical",
    }).analysis.model.value?.fallback,
    false,
  );
});
test("unknown old version and event-only metadata never substitute current model or leak arbitrary text", () => {
  for (const version of [undefined, "other-private-note", null]) {
    const p = buildNightQualityPassport({
      ...row,
      snoreAnalysisModelVersion: version,
      snoreEvents: [{ model: "v6.2" }],
    });
    assert.equal(p.analysis.model.value, null);
    assert.ok(p.issues.includes("model-unknown"));
  }
});
test("unavailable analysis with stale model/coverage is not presented as analyzed", () => {
  const p = buildNightQualityPassport(
    { ...row, snoreAnalysisStatus: "unavailable" },
    evidence,
  );
  assert.equal(p.analysis.status.value, "unavailable");
  assert.equal(p.analysis.windowCoverage.value, null);
  assert.equal(p.analysis.model.value, null);
  assert.equal(p.analysis.analyzedSeconds.value, null);
  assert.ok(p.issues.includes("analysis-metadata-conflict"));
});
for (const coverage of [-0.1, 1.01, Infinity, NaN, "1"])
  test(`invalid coverage ${String(coverage)} remains unknown`, () => {
    const p = buildNightQualityPassport({
      ...row,
      snoreAnalysisCoverage: coverage,
    });
    assert.equal(p.analysis.windowCoverage.value, null);
    assert.ok(p.issues.includes("coverage-invalid"));
  });
test("ready with less than 95% windows is flagged, not upgraded to 100%", () => {
  const p = buildNightQualityPassport({ ...row, snoreAnalysisCoverage: 0.94 });
  assert.equal(p.analysis.windowCoverage.value, 0.94);
  assert.ok(p.issues.includes("analysis-metadata-conflict"));
});
test("legacy metadata does not turn missing timestamps and coverage into valid continuity or full analysis", () => {
  const p = buildNightQualityPassport({
    id: "legacy",
    status: "ready",
    duration: 30,
    size: 12345,
    mimeType: "audio/webm",
    samples: [],
  });
  assert.equal(p.capture.recordedSeconds.value, 30);
  assert.equal(p.capture.clock.value, null);
  assert.equal(p.analysis.windowCoverage.value, null);
  assert.equal(p.analysis.status.value, null);
  assert.equal(p.envelope.missingBuckets.value, 30);
  assert.equal(p.capture.missingChunks.value, null);
});
test("active recording never claims finalized completeness", () => {
  const p = buildNightQualityPassport({
    ...row,
    status: "recording",
    size: 44,
    duration: 0,
    samples: [],
    snoreAnalysisStatus: undefined,
    snoreAnalysisCoverage: undefined,
  });
  assert.equal(p.capture.status.value, "recording");
  assert.ok(p.issues.includes("recording-active"));
  assert.equal(p.envelope.bucketCoverage.value, null);
});
test("physical WAV size consistency is not chunk integrity", () => {
  const p = buildNightQualityPassport({ ...row, size: row.size + 2 });
  assert.equal(p.capture.recordedSeconds.value, null);
  assert.ok(p.issues.includes("native-size-mismatch"));
  assert.equal(p.capture.missingChunks.value, null);
  assert.equal(p.envelope.bucketCoverage.value, null);
});
for (const input of [
  null,
  undefined,
  [],
  {},
  { duration: NaN, size: 1 },
  { duration: 2, size: 0 },
])
  test(`invalid metadata ${JSON.stringify(input)} stays unknown`, () => {
    const p = buildNightQualityPassport(input);
    assert.equal(p.capture.recordedSeconds.value, null);
    assert.ok(p.issues.includes("metadata-invalid"));
  });
test("wall gap is a timing limitation not a missing-chunk estimate", () => {
  const p = buildNightQualityPassport({
    ...row,
    id: "web",
    mimeType: "audio/webm",
    audioClockDiscontinuous: false,
    endedAt: row.endedAt + 11000,
  });
  assert.equal(p.capture.clock.value, "discontinuous");
  assert.equal(p.capture.missingChunks.value, null);
});
test("timestamp consistency does not prove continuity for an interrupted unknown-clock row", () => {
  const p = buildNightQualityPassport({
    ...row,
    status: "interrupted",
    audioClockDiscontinuous: undefined,
  });
  assert.equal(p.capture.clock.value, null);
  assert.ok(p.issues.includes("recording-interrupted"));
});
test("envelope duplicate, invalid and missing buckets are distinct from lost audio chunks", () => {
  const p = buildNightQualityPassport({
    ...row,
    samples: [
      samples[0],
      samples[0],
      samples[1],
      { second: 2, rms: 0.8, peak: 0.1 },
      { second: 3, rms: 0.3, peak: 0.9 },
    ],
  });
  assert.equal(p.envelope.invalidRows.value, 4);
  assert.equal(p.envelope.measuredBuckets.value, 1);
  assert.equal(p.envelope.missingBuckets.value, 2);
  assert.equal(p.capture.missingChunks.value, null);
  assert.ok(p.issues.includes("envelope-invalid"));
  assert.ok(p.issues.includes("envelope-partial"));
});
test("digital maximum envelope peaks are not clipped samples, noise level or a clinical grade", () => {
  const p = buildNightQualityPassport({
    ...row,
    samples: [
      { second: 0, rms: 0.2, peak: 32767 / 32768 },
      { second: 1, rms: 0.5, peak: 1 },
      { second: 2, rms: 0, peak: 0 },
    ],
  });
  assert.equal(p.envelope.fullScalePeakBuckets.value, 2);
  assert.equal(p.envelope.clippedSampleFraction.value, null);
  assert.equal(p.envelope.signalToNoiseDb.value, null);
  assert.ok(p.issues.includes("possible-full-scale-peak"));
});
test("silent measured envelope distinguishes known zero from absent data", () => {
  const silent = buildNightQualityPassport({
    ...row,
    samples: [{ second: 0, rms: 0, peak: 0 }],
  });
  const absent = buildNightQualityPassport({ ...row, samples: [] });
  assert.equal(silent.envelope.peakMax.value, 0);
  assert.equal(silent.envelope.fullScalePeakBuckets.value, 0);
  assert.equal(absent.envelope.peakMax.value, null);
  assert.equal(absent.envelope.medianRms.value, null);
});
test("false rhythm availability and missing historical availability remain distinct", () => {
  assert.equal(
    buildNightQualityPassport({ ...row, rhythmModelAvailable: false }).analysis
      .rhythmAvailable.value,
    false,
  );
  assert.equal(
    buildNightQualityPassport({ ...row, rhythmModelAvailable: undefined })
      .analysis.rhythmAvailable.value,
    null,
  );
  assert.ok(
    buildNightQualityPassport(row).issues.includes(
      "rhythm-windows-unconfirmed",
    ),
  );
});
test("evidence is identity-bound and input remains untouched", () => {
  const frozen = Object.freeze({
    ...row,
    samples: Object.freeze(samples.map((s) => Object.freeze({ ...s }))),
  });
  const before = JSON.stringify(frozen);
  buildNightQualityPassport(frozen, evidence);
  assert.equal(JSON.stringify(frozen), before);
});

test("header-only or zero-byte completed audio is invalid, not complete", () => {
  for (const blank of [
    { ...row, duration: 0, size: 44 },
    { ...row, id: "web", mimeType: "audio/webm", duration: 0, size: 0 },
  ]) {
    const p = buildNightQualityPassport(blank);
    assert.equal(p.capture.recordedSeconds.value, null);
    assert.ok(p.issues.includes("metadata-invalid"));
  }
});
