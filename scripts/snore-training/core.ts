import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { open } from "node:fs/promises";
import { createInterface } from "node:readline";
import path from "node:path";

export type TrainingLabel = "snore" | "other" | "uncertain";
export type AnnotationStrength = "strong" | "weak";
export type DatasetManifestRow = {
  audio: string;
  startSeconds: number;
  label: TrainingLabel;
  subjectId: string;
  source: string;
  sourceUrl: string;
  license: string;
  rightsReference: string;
  rightsCleared: true;
  annotation: AnnotationStrength;
  auxiliaryTargets?: {
    respiratoryAcousticPattern?: boolean | null;
    annotationSource?: string;
    rmlEventLabel?: string | null;
  };
};
export type LabelledRow = DatasetManifestRow & { label: "snore" | "other" };
export type DatasetSplit = "train" | "validation" | "test";

const TRAINING_WINDOW_SAMPLES = 15_600;
const TRAINING_SAMPLE_RATE = 16_000;
const SUPPORTED_WAVE_FORMATS = new Set([1, 3]);

export function deterministicHash(value: string): number {
  const bytes = createHash("sha256").update(value).digest();
  return bytes.readUInt32BE(0) / 0x1_0000_0000;
}

/** Split by source and participant/recording, never by individual clips. */
export function splitForGroup(
  source: string,
  subjectId: string,
  seed = 42,
): DatasetSplit {
  const hash = deterministicHash(
    `${seed}:${source.trim()}:${subjectId.trim()}`,
  );
  if (hash < 0.7) return "train";
  if (hash < 0.85) return "validation";
  return "test";
}

function requiredString(value: unknown, field: string, lineNumber: number) {
  if (typeof value !== "string" || value.trim().length === 0)
    throw new Error(
      `manifest line ${lineNumber}: ${field} must be a non-empty string`,
    );
  return value.trim();
}

export function validateManifestRow(
  value: unknown,
  lineNumber: number,
): DatasetManifestRow {
  if (!value || typeof value !== "object" || Array.isArray(value))
    throw new Error(`manifest line ${lineNumber}: expected a JSON object`);
  const row = value as Record<string, unknown>;
  const audio = requiredString(row.audio, "audio", lineNumber);
  const source = requiredString(row.source, "source", lineNumber);
  const sourceUrl = requiredString(row.sourceUrl, "sourceUrl", lineNumber);
  const license = requiredString(row.license, "license", lineNumber);
  const rightsReference = requiredString(
    row.rightsReference,
    "rightsReference",
    lineNumber,
  );
  const subjectId = requiredString(row.subjectId, "subjectId", lineNumber);
  if (row.rightsCleared !== true)
    throw new Error(
      `manifest line ${lineNumber}: rightsCleared must be true before training`,
    );
  if (
    row.label !== "snore" &&
    row.label !== "other" &&
    row.label !== "uncertain"
  )
    throw new Error(
      `manifest line ${lineNumber}: label must be snore, other, or uncertain`,
    );
  if (row.annotation !== "strong" && row.annotation !== "weak")
    throw new Error(
      `manifest line ${lineNumber}: annotation must be strong or weak`,
    );
  if (
    typeof row.startSeconds !== "number" ||
    !Number.isFinite(row.startSeconds) ||
    row.startSeconds < 0
  )
    throw new Error(
      `manifest line ${lineNumber}: startSeconds must be a finite non-negative number`,
    );
  let auxiliaryTargets: DatasetManifestRow["auxiliaryTargets"];
  if (row.auxiliaryTargets !== undefined) {
    if (
      !row.auxiliaryTargets ||
      typeof row.auxiliaryTargets !== "object" ||
      Array.isArray(row.auxiliaryTargets)
    )
      throw new Error(
        `manifest line ${lineNumber}: auxiliaryTargets must be an object`,
      );
    const target = row.auxiliaryTargets as Record<string, unknown>;
    const respiratory = target.respiratoryAcousticPattern;
    if (
      respiratory !== undefined &&
      respiratory !== null &&
      typeof respiratory !== "boolean"
    )
      throw new Error(
        `manifest line ${lineNumber}: respiratoryAcousticPattern must be boolean or null`,
      );
    auxiliaryTargets = {
      ...(respiratory !== undefined
        ? { respiratoryAcousticPattern: respiratory as boolean | null }
        : {}),
      ...(typeof target.annotationSource === "string"
        ? { annotationSource: target.annotationSource.slice(0, 120) }
        : {}),
      ...(typeof target.rmlEventLabel === "string"
        ? { rmlEventLabel: target.rmlEventLabel.slice(0, 120) }
        : {}),
    };
  }
  return {
    audio,
    startSeconds: row.startSeconds,
    label: row.label,
    subjectId,
    source,
    sourceUrl,
    license,
    rightsReference,
    rightsCleared: true,
    annotation: row.annotation,
    ...(auxiliaryTargets ? { auxiliaryTargets } : {}),
  };
}

export type SamplingOptions = { seed: number; maxPerSourceLabelSplit: number };
export type SampledRow = { row: LabelledRow; split: DatasetSplit };

type Reservoir = { seen: number; values: SampledRow[]; state: number };
function nextRandom(bucket: Reservoir) {
  let x = bucket.state >>> 0;
  x ^= x << 13;
  x ^= x >>> 17;
  x ^= x << 5;
  bucket.state = x >>> 0;
  return bucket.state / 0x1_0000_0000;
}

/** Bounded, deterministic per-source/class reservoirs keep large corpora manageable. */
export async function sampleManifest(
  manifestPath: string,
  options: SamplingOptions,
): Promise<{ samples: SampledRow[]; counts: Record<string, number> }> {
  if (
    !Number.isInteger(options.maxPerSourceLabelSplit) ||
    options.maxPerSourceLabelSplit < 1
  )
    throw new Error("maxPerSourceLabelSplit must be a positive integer");
  const buckets = new Map<string, Reservoir>();
  const counts: Record<string, number> = {
    total: 0,
    uncertain: 0,
    weakHeldOutExcluded: 0,
    weakTrainingDownsampled: 0,
    selected: 0,
  };
  const lines = createInterface({
    input: createReadStream(manifestPath),
    crlfDelay: Infinity,
  });
  let lineNumber = 0;
  for await (const line of lines) {
    lineNumber++;
    if (!line.trim()) continue;
    let parsed: unknown;
    try {
      parsed = JSON.parse(line);
    } catch {
      throw new Error(`manifest line ${lineNumber}: invalid JSON`);
    }
    const row = validateManifestRow(parsed, lineNumber);
    counts.total++;
    if (row.label === "uncertain") {
      counts.uncertain++;
      continue;
    }
    const split = splitForGroup(row.source, row.subjectId, options.seed);
    if (row.annotation === "weak") {
      if (split !== "train") {
        counts.weakHeldOutExcluded++;
        continue;
      }
      const keepWeakExample =
        deterministicHash(
          `${options.seed}:weak:${row.source}:${row.subjectId}:${row.audio}:${row.startSeconds}`,
        ) < 0.35;
      if (!keepWeakExample) {
        counts.weakTrainingDownsampled++;
        continue;
      }
    }
    const key = `${split}\u0000${row.source}\u0000${row.label}`;
    let bucket = buckets.get(key);
    if (!bucket) {
      const seed =
        Math.floor(deterministicHash(`${options.seed}:${key}`) * 0xffff_ffff) ||
        1;
      bucket = { seen: 0, values: [], state: seed };
      buckets.set(key, bucket);
    }
    bucket.seen++;
    const sample: SampledRow = { row: row as LabelledRow, split };
    if (bucket.values.length < options.maxPerSourceLabelSplit) {
      bucket.values.push(sample);
      counts.selected++;
    } else {
      const index = Math.floor(nextRandom(bucket) * bucket.seen);
      if (index < options.maxPerSourceLabelSplit) bucket.values[index] = sample;
    }
  }
  const samples = [...buckets.values()].flatMap((bucket) => bucket.values);
  samples.sort((a, b) =>
    `${a.split}:${a.row.source}:${a.row.label}:${a.row.audio}:${a.row.startSeconds}`.localeCompare(
      `${b.split}:${b.row.source}:${b.row.label}:${b.row.audio}:${b.row.startSeconds}`,
    ),
  );
  counts.selected = samples.length;
  return { samples, counts };
}

export type DecodedWave = { sampleRate: number; samples: Float32Array };

/** Decodes uncompressed PCM/IEEE-float WAV and averages channels to mono. */
export function decodeWave(buffer: Buffer): DecodedWave {
  if (
    buffer.length < 44 ||
    buffer.toString("ascii", 0, 4) !== "RIFF" ||
    buffer.toString("ascii", 8, 12) !== "WAVE"
  )
    throw new Error("expected a RIFF/WAVE file");
  let cursor = 12;
  let format: number | undefined;
  let channels: number | undefined;
  let sampleRate: number | undefined;
  let bitsPerSample: number | undefined;
  let dataStart: number | undefined;
  let dataLength: number | undefined;
  while (cursor + 8 <= buffer.length) {
    const name = buffer.toString("ascii", cursor, cursor + 4);
    const size = buffer.readUInt32LE(cursor + 4);
    const start = cursor + 8;
    const end = start + size;
    if (end > buffer.length) throw new Error("truncated WAV chunk");
    if (name === "fmt ") {
      if (size < 16) throw new Error("invalid WAV format chunk");
      format = buffer.readUInt16LE(start);
      channels = buffer.readUInt16LE(start + 2);
      sampleRate = buffer.readUInt32LE(start + 4);
      bitsPerSample = buffer.readUInt16LE(start + 14);
    } else if (name === "data") {
      dataStart = start;
      dataLength = size;
    }
    cursor = end + (size % 2);
  }
  if (
    !format ||
    !channels ||
    !sampleRate ||
    !bitsPerSample ||
    dataStart === undefined ||
    dataLength === undefined
  )
    throw new Error("WAV is missing required format or audio data");
  if (!SUPPORTED_WAVE_FORMATS.has(format))
    throw new Error(`unsupported WAV encoding ${format}`);
  const bytesPerSample = bitsPerSample / 8;
  if (
    ![1, 2, 3, 4].includes(bytesPerSample) ||
    (format === 3 && bytesPerSample !== 4)
  )
    throw new Error(`unsupported ${bitsPerSample}-bit WAV format`);
  const frameBytes = bytesPerSample * channels;
  if (dataLength % frameBytes !== 0)
    throw new Error("WAV data is not aligned to complete audio frames");
  const frameCount = dataLength / frameBytes;
  const mono = new Float32Array(frameCount);
  for (let frame = 0; frame < frameCount; frame++) {
    let sum = 0;
    for (let channel = 0; channel < channels; channel++) {
      const offset = dataStart + frame * frameBytes + channel * bytesPerSample;
      let sample: number;
      if (format === 3) sample = buffer.readFloatLE(offset);
      else if (bitsPerSample === 8)
        sample = (buffer.readUInt8(offset) - 128) / 128;
      else if (bitsPerSample === 16)
        sample = buffer.readInt16LE(offset) / 32768;
      else if (bitsPerSample === 24) {
        let integer = buffer.readUIntLE(offset, 3);
        if (integer & 0x800000) integer -= 0x1000000;
        sample = integer / 8388608;
      } else sample = buffer.readInt32LE(offset) / 2147483648;
      if (!Number.isFinite(sample))
        throw new Error("WAV contains a non-finite sample");
      sum += Math.max(-1, Math.min(1, sample));
    }
    mono[frame] = sum / channels;
  }
  return { sampleRate, samples: mono };
}

function lowPassForRuntime(samples: Float32Array, sampleRate: number) {
  const frequency = Math.min(7_600, sampleRate * 0.4);
  const omega = (2 * Math.PI * frequency) / sampleRate;
  const cosine = Math.cos(omega);
  const alpha = Math.sin(omega) / (2 * Math.SQRT1_2);
  const a0 = 1 + alpha;
  const b0 = (1 - cosine) / 2 / a0;
  const b1 = (1 - cosine) / a0;
  const b2 = b0;
  const a1 = (-2 * cosine) / a0;
  const a2 = (1 - alpha) / a0;
  const output = new Float32Array(samples.length);
  let x1 = 0;
  let x2 = 0;
  let y1 = 0;
  let y2 = 0;
  for (let index = 0; index < samples.length; index++) {
    const x0 = samples[index];
    const y0 = b0 * x0 + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2;
    output[index] = y0;
    x2 = x1;
    x1 = x0;
    y2 = y1;
    y1 = y0;
  }
  return output;
}

/** Low-pass filters and resamples a whole recording for batched YAMNet windows. */
export function resampleWaveToTrainingRate(wave: DecodedWave) {
  if (
    !wave.samples.length ||
    !Number.isFinite(wave.sampleRate) ||
    wave.sampleRate <= 0
  )
    throw new Error("wave must contain samples and a valid sample rate");
  const filtered = lowPassForRuntime(wave.samples, wave.sampleRate);
  const outputLength =
    Math.floor(
      ((filtered.length - 1) * TRAINING_SAMPLE_RATE) / wave.sampleRate,
    ) + 1;
  const output = new Float32Array(outputLength);
  for (let index = 0; index < output.length; index++) {
    const position = (index * wave.sampleRate) / TRAINING_SAMPLE_RATE;
    const left = Math.floor(position);
    const fraction = position - left;
    const right = Math.min(left + 1, filtered.length - 1);
    output[index] =
      filtered[left] * (1 - fraction) + filtered[right] * fraction;
  }
  return output;
}

export function extractYamnetWindow(
  wave: DecodedWave,
  startSeconds: number,
): Float32Array {
  if (!Number.isFinite(startSeconds) || startSeconds < 0)
    throw new Error("startSeconds must be finite and non-negative");
  const source = lowPassForRuntime(wave.samples, wave.sampleRate);
  const output = new Float32Array(TRAINING_WINDOW_SAMPLES);
  const sourceStart = startSeconds * wave.sampleRate;
  const sourceEnd =
    sourceStart +
    ((TRAINING_WINDOW_SAMPLES - 1) * wave.sampleRate) / TRAINING_SAMPLE_RATE;
  if (sourceEnd > source.length - 1)
    throw new Error(
      "audio segment is too short for a complete 0.975-second YAMNet window",
    );
  for (let index = 0; index < output.length; index++) {
    const position =
      sourceStart + (index * wave.sampleRate) / TRAINING_SAMPLE_RATE;
    const left = Math.floor(position);
    const right = Math.min(left + 1, source.length - 1);
    const fraction = position - left;
    output[index] = source[left] * (1 - fraction) + source[right] * fraction;
  }
  return output;
}

async function readManifestWave(manifestPath: string, row: DatasetManifestRow) {
  const manifestDirectory = path.dirname(path.resolve(manifestPath));
  const wavePath = path.isAbsolute(row.audio)
    ? row.audio
    : path.resolve(manifestDirectory, row.audio);
  const file = await open(wavePath, "r");
  try {
    const stat = await file.stat();
    if (stat.size > 128 * 1024 * 1024)
      throw new Error(
        `WAV too large (>128 MiB); pre-cut it into short windows: ${row.audio}`,
      );
    return decodeWave(await file.readFile());
  } finally {
    await file.close();
  }
}

export async function readTrainingWave(
  manifestPath: string,
  row: DatasetManifestRow,
) {
  return extractYamnetWindow(
    await readManifestWave(manifestPath, row),
    row.startSeconds,
  );
}

/** Reads one recording once for efficient, consecutive YAMNet window extraction. */
export async function readTrainingWaveform(
  manifestPath: string,
  row: DatasetManifestRow,
) {
  const wave = await readManifestWave(manifestPath, row);
  const samples = resampleWaveToTrainingRate(wave);
  const startSample = Math.round(row.startSeconds * TRAINING_SAMPLE_RATE);
  if (startSample >= samples.length)
    throw new Error(`startSeconds is beyond audio duration: ${row.audio}`);
  return samples.subarray(startSample);
}

export function computeNormalization(
  features: Float32Array[],
  trainIndexes: number[],
) {
  if (!trainIndexes.length) throw new Error("no training samples");
  const dimensions = features[trainIndexes[0]]?.length;
  if (!dimensions || features.some((row) => row.length !== dimensions))
    throw new Error("feature dimensions do not match");
  const mean = new Float32Array(dimensions);
  const variance = new Float64Array(dimensions);
  for (const index of trainIndexes) {
    const row = features[index];
    for (let column = 0; column < dimensions; column++)
      mean[column] += row[column] / trainIndexes.length;
  }
  for (const index of trainIndexes) {
    const row = features[index];
    for (let column = 0; column < dimensions; column++) {
      const delta = row[column] - mean[column];
      variance[column] += (delta * delta) / trainIndexes.length;
    }
  }
  const scale = Float32Array.from(variance, (value) =>
    Math.max(Math.sqrt(value), 1e-4),
  );
  return { mean, scale };
}

export function predictLogistic(
  feature: Float32Array,
  mean: number[] | Float32Array,
  scale: number[] | Float32Array,
  weights: number[] | Float32Array,
  bias: number,
) {
  if (
    feature.length !== mean.length ||
    feature.length !== scale.length ||
    feature.length !== weights.length
  )
    throw new Error("classifier feature dimensions do not match");
  let logit = bias;
  for (let index = 0; index < feature.length; index++)
    logit += ((feature[index] - mean[index]) / scale[index]) * weights[index];
  return 1 / (1 + Math.exp(-Math.max(-30, Math.min(30, logit))));
}

export function evaluateAtThreshold(
  labels: number[],
  scores: number[],
  threshold: number,
) {
  if (labels.length !== scores.length || labels.length === 0)
    throw new Error("evaluation labels/scores are empty or mismatched");
  if (!Number.isFinite(threshold) || threshold < 0 || threshold > 1)
    throw new Error("evaluation threshold must be a probability from 0 to 1");
  for (let index = 0; index < labels.length; index++)
    if (
      (labels[index] !== 0 && labels[index] !== 1) ||
      !Number.isFinite(scores[index]) ||
      scores[index] < 0 ||
      scores[index] > 1
    )
      throw new Error(
        `invalid evaluation label or probability at index ${index}`,
      );
  let tp = 0;
  let fp = 0;
  let fn = 0;
  let tn = 0;
  for (let index = 0; index < labels.length; index++) {
    const predicted = scores[index] >= threshold;
    if (predicted && labels[index] === 1) tp++;
    else if (predicted) fp++;
    else if (labels[index] === 1) fn++;
    else tn++;
  }
  const precision = tp + fp ? tp / (tp + fp) : 0;
  const recall = tp + fn ? tp / (tp + fn) : 0;
  return {
    threshold,
    truePositive: tp,
    falsePositive: fp,
    falseNegative: fn,
    trueNegative: tn,
    precision,
    recall,
    f1:
      precision + recall ? (2 * precision * recall) / (precision + recall) : 0,
    accuracy: (tp + tn) / labels.length,
  };
}

export function chooseF1Threshold(labels: number[], scores: number[]) {
  const candidates = Array.from(
    { length: 91 },
    (_, index) => 0.05 + index * 0.01,
  );
  return candidates
    .map((threshold) => evaluateAtThreshold(labels, scores, threshold))
    .sort(
      (a, b) =>
        b.f1 - a.f1 || b.precision - a.precision || a.threshold - b.threshold,
    )[0];
}
