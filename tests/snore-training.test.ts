import assert from "node:assert/strict";
import test from "node:test";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import {
  computeNormalization,
  decodeWave,
  evaluateAtThreshold,
  extractYamnetWindow,
  predictLogistic,
  resampleWaveToTrainingRate,
  sampleManifest,
  splitForGroup,
  validateManifestRow,
} from "../scripts/snore-training/core";

const manifestRow = (overrides: Record<string, unknown> = {}) => ({
  audio: "unused.wav",
  startSeconds: 0,
  label: "snore",
  subjectId: "participant-1",
  source: "test-corpus",
  sourceUrl: "https://example.test/corpus",
  license: "test-only permission",
  rightsReference: "https://example.test/terms",
  rightsCleared: true,
  annotation: "strong",
  ...overrides,
});

function monoPcmWave(samples: number[], sampleRate = 16_000) {
  const dataLength = samples.length * 2;
  const buffer = Buffer.alloc(44 + dataLength);
  buffer.write("RIFF", 0);
  buffer.writeUInt32LE(36 + dataLength, 4);
  buffer.write("WAVE", 8);
  buffer.write("fmt ", 12);
  buffer.writeUInt32LE(16, 16);
  buffer.writeUInt16LE(1, 20);
  buffer.writeUInt16LE(1, 22);
  buffer.writeUInt32LE(sampleRate, 24);
  buffer.writeUInt32LE(sampleRate * 2, 28);
  buffer.writeUInt16LE(2, 32);
  buffer.writeUInt16LE(16, 34);
  buffer.write("data", 36);
  buffer.writeUInt32LE(dataLength, 40);
  samples.forEach((sample, index) =>
    buffer.writeInt16LE(sample, 44 + index * 2),
  );
  return buffer;
}

test("manifest requires rights clearance and retains annotation provenance", () => {
  const row = validateManifestRow(manifestRow({ annotation: "weak" }), 1);
  assert.equal(row.annotation, "weak");
  assert.equal(row.rightsReference, "https://example.test/terms");
  assert.throws(
    () => validateManifestRow(manifestRow({ rightsCleared: false }), 2),
    /rightsCleared must be true/,
  );
  assert.throws(
    () => validateManifestRow(manifestRow({ label: "apnea" }), 3),
    /label must be snore, other, or uncertain/,
  );
});

test("manifest preserves validated auxiliary respiratory pattern targets", () => {
  const row = validateManifestRow(
    manifestRow({
      auxiliaryTargets: {
        respiratoryAcousticPattern: true,
        annotationSource: "reviewed-RML-TSV",
        rmlEventLabel: "annotated-event",
      },
    }),
    1,
  );
  assert.equal(row.auxiliaryTargets?.respiratoryAcousticPattern, true);
  assert.equal(row.auxiliaryTargets?.annotationSource, "reviewed-RML-TSV");
  assert.throws(
    () =>
      validateManifestRow(
        manifestRow({
          auxiliaryTargets: { respiratoryAcousticPattern: "yes" },
        }),
        2,
      ),
    /must be boolean or null/,
  );
});

test("group split is repeatable and keeps every fragment of a person together", () => {
  const expected = splitForGroup("dataset-a", "person-0", 42);
  assert.equal(splitForGroup("dataset-a", "person-0", 42), expected);
  assert.notEqual(splitForGroup("dataset-a", "person-0", 43), expected);
  assert.notEqual(
    splitForGroup("dataset-a", "person-0", 42),
    splitForGroup("dataset-b", "person-0", 42),
  );
});

test("manifest sampling is capped per source, class and group-based split", async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), "snore-manifest-"));
  const manifest = path.join(directory, "manifest.jsonl");
  try {
    const rows = Array.from({ length: 160 }, (_, index) =>
      JSON.stringify(
        manifestRow({
          audio: `clip-${index}.wav`,
          label: index % 2 ? "other" : "snore",
          subjectId: `subject-${Math.floor(index / 2)}`,
        }),
      ),
    );
    rows.push(
      JSON.stringify(
        manifestRow({ label: "uncertain", subjectId: "uncertain" }),
      ),
    );
    await writeFile(manifest, `${rows.join("\n")}\n`);
    const result = await sampleManifest(manifest, {
      seed: 42,
      maxPerSourceLabelSplit: 3,
    });
    assert.equal(result.counts.total, 161);
    assert.equal(result.counts.uncertain, 1);
    assert.ok(result.samples.length <= 18);
    const bucketCounts = new Map<string, number>();
    for (const sample of result.samples) {
      const key = `${sample.split}:${sample.row.source}:${sample.row.label}`;
      bucketCounts.set(key, (bucketCounts.get(key) ?? 0) + 1);
    }
    assert.ok([...bucketCounts.values()].every((count) => count <= 3));
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("weak labels are never sampled for validation or test", async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), "snore-weak-labels-"));
  const manifest = path.join(directory, "manifest.jsonl");
  try {
    const rows = Array.from({ length: 100 }, (_, index) => {
      const subjectId = `weak-subject-${index}`;
      return [
        manifestRow({
          audio: `${subjectId}-strong-snore.wav`,
          subjectId,
          label: "snore",
        }),
        manifestRow({
          audio: `${subjectId}-strong-other.wav`,
          subjectId,
          label: "other",
        }),
        manifestRow({
          audio: `${subjectId}-weak-snore.wav`,
          subjectId,
          label: "snore",
          annotation: "weak",
        }),
        manifestRow({
          audio: `${subjectId}-weak-other.wav`,
          subjectId,
          label: "other",
          annotation: "weak",
        }),
      ];
    }).flat();
    await writeFile(
      manifest,
      `${rows.map((row) => JSON.stringify(row)).join("\n")}\n`,
    );
    const result = await sampleManifest(manifest, {
      seed: 42,
      maxPerSourceLabelSplit: 1_000,
    });
    assert.ok(result.counts.weakHeldOutExcluded > 0);
    assert.ok(result.counts.weakTrainingDownsampled > 0);
    assert.ok(
      result.samples
        .filter(({ row }) => row.annotation === "weak")
        .every(({ split }) => split === "train"),
    );
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("decodes WAV and extracts the exact YAMNet 16 kHz input window", () => {
  const exactWindowWave = decodeWave(
    monoPcmWave(Array.from({ length: 15_600 }, (_, index) => index % 100)),
  );
  const exactWindow = extractYamnetWindow(exactWindowWave, 0);
  assert.equal(exactWindow.length, 15_600);
  assert.ok(exactWindow.every((sample) => Number.isFinite(sample)));

  const samples = Array.from({ length: 16_000 }, (_, index) =>
    Math.round(Math.sin(index / 8) * 12_000),
  );
  const wave = decodeWave(monoPcmWave(samples));
  assert.equal(wave.sampleRate, 16_000);
  assert.equal(wave.samples.length, 16_000);
  assert.ok(Math.abs(wave.samples[100] - samples[100] / 32768) < 0.00001);
  const window = extractYamnetWindow(wave, 0);
  assert.equal(window.length, 15_600);
  assert.ok(window.every((sample) => Number.isFinite(sample)));
  assert.throws(() => extractYamnetWindow(wave, 0.1), /too short/);
  assert.throws(() => decodeWave(Buffer.from("not a wave")), /RIFF\/WAVE/);
});

test("whole-wave resampling matches the streaming YAMNet window grid", () => {
  const samples = Array.from({ length: 220_500 }, (_, index) =>
    Math.round(Math.sin(index / 9) * 12_000),
  );
  const wave = decodeWave(monoPcmWave(samples, 44_100));
  const resampled = resampleWaveToTrainingRate(wave);
  assert.equal(resampled.length, 80_000);
  for (const startSample of [0, 7_680]) {
    const window = extractYamnetWindow(wave, startSample / 16_000);
    for (let index = 0; index < window.length; index++)
      assert.ok(
        Math.abs(window[index] - resampled[startSample + index]) < 1e-6,
      );
  }
});

test("classifier normalization, prediction and threshold metrics are transparent", () => {
  const { mean, scale } = computeNormalization(
    [Float32Array.from([1, 2]), Float32Array.from([3, 4])],
    [0, 1],
  );
  assert.deepEqual(Array.from(mean), [2, 3]);
  assert.deepEqual(Array.from(scale), [1, 1]);
  assert.equal(
    predictLogistic(Float32Array.from([2, 3]), mean, scale, [0, 0], 0),
    0.5,
  );
  assert.deepEqual(evaluateAtThreshold([1, 0], [0.8, 0.2], 0.5), {
    threshold: 0.5,
    truePositive: 1,
    falsePositive: 0,
    falseNegative: 0,
    trueNegative: 1,
    precision: 1,
    recall: 1,
    f1: 1,
    accuracy: 1,
  });
  assert.throws(
    () => evaluateAtThreshold([1, 2], [0.8, 0.2], 0.5),
    /invalid evaluation/,
  );
  assert.throws(
    () => evaluateAtThreshold([1, 0], [Number.NaN, 0.2], 0.5),
    /invalid evaluation/,
  );
  assert.throws(
    () => evaluateAtThreshold([1, 0], [0.8, 0.2], 1.1),
    /threshold/,
  );
});
