#!/usr/bin/env node
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import process from "node:process";
import * as tf from "@tensorflow/tfjs";
import "@tensorflow/tfjs-backend-wasm";
import { decodeWave, resampleWaveToTrainingRate } from "./core";
import { BreathingCycleGate } from "../../src/lib/breathing-cycle-gate";

type CandidateModel = {
  format: string;
  baseModel: string;
  embeddingNode: string;
  embeddingDimensions: number;
  featureMean: number[];
  featureScale: number[];
  weights: number[];
  bias: number;
  threshold: number;
};
type MetadataRow = {
  filename: string;
  category: string;
  fold: string;
  src_file: string;
};
type ScoredClip = MetadataRow & { windowScores: number[] };

const THRESHOLDS = [0.5, 0.6, 0.65, 0.7, 0.75, 0.8, 0.85];
const WINDOW_SAMPLES = 15_600;
const HOP_SAMPLES = 7_680;
const DEFAULT_REPOSITORY = "karolpiczak/ESC-50";

function parseCsvLine(line: string) {
  const fields: string[] = [];
  let current = "";
  let quoted = false;
  for (let index = 0; index < line.length; index++) {
    const character = line[index];
    if (character === '"') {
      if (quoted && line[index + 1] === '"') {
        current += '"';
        index++;
      } else quoted = !quoted;
    } else if (character === "," && !quoted) {
      fields.push(current);
      current = "";
    } else current += character;
  }
  fields.push(current);
  return fields;
}

function sigmoid(value: number) {
  return 1 / (1 + Math.exp(-Math.max(-30, Math.min(30, value))));
}

function scoreEmbedding(feature: Float32Array, model: CandidateModel) {
  if (
    feature.length !== model.embeddingDimensions ||
    model.featureMean.length !== feature.length ||
    model.featureScale.length !== feature.length ||
    model.weights.length !== feature.length
  )
    throw new Error("candidate model and YAMNet embedding dimensions differ");
  let logit = model.bias;
  for (let index = 0; index < feature.length; index++)
    logit +=
      ((feature[index] - model.featureMean[index]) /
        model.featureScale[index]) *
      model.weights[index];
  return sigmoid(logit);
}

async function loadYamnet(modelDirectory: string) {
  const modelJson = JSON.parse(
    await readFile(path.join(modelDirectory, "model.json"), "utf8"),
  );
  const weightSpecs = [];
  const weightBuffers: Buffer[] = [];
  for (const group of modelJson.weightsManifest ?? []) {
    weightSpecs.push(...group.weights);
    for (const relativePath of group.paths)
      weightBuffers.push(
        await readFile(path.join(modelDirectory, relativePath)),
      );
  }
  if (!weightSpecs.length || !weightBuffers.length)
    throw new Error(`YAMNet weights not found in ${modelDirectory}`);
  const weightBuffer = Buffer.concat(weightBuffers);
  const weightData = weightBuffer.buffer.slice(
    weightBuffer.byteOffset,
    weightBuffer.byteOffset + weightBuffer.byteLength,
  );
  return tf.loadGraphModel(
    tf.io.fromMemory({
      modelTopology: modelJson.modelTopology,
      weightSpecs,
      weightData,
    }),
  );
}

async function readMetadata(metadataPath: string) {
  const lines = (await readFile(metadataPath, "utf8"))
    .split(/\r?\n/)
    .filter(Boolean);
  if (lines.length < 2) throw new Error("ESC-50 metadata CSV is empty");
  const headers = parseCsvLine(lines[0]);
  const indexes = Object.fromEntries(
    headers.map((header, index) => [header, index]),
  );
  for (const header of ["filename", "category", "fold", "src_file"])
    if (indexes[header] === undefined)
      throw new Error(`ESC-50 metadata is missing column ${header}`);
  return lines.slice(1).map((line) => {
    const fields = parseCsvLine(line);
    return {
      filename: fields[indexes.filename],
      category: fields[indexes.category],
      fold: fields[indexes.fold],
      src_file: fields[indexes.src_file],
    };
  });
}

function hasConsecutiveDetection(scores: number[], threshold: number) {
  let previousHit = false;
  for (const score of scores) {
    const hit = score >= threshold;
    if (previousHit && hit) return true;
    previousHit = hit;
  }
  return false;
}

function evaluateSingleClip(clips: ScoredClip[], threshold = 0.6) {
  const detected = (clip: ScoredClip) =>
    clip.windowScores.some((score) => score >= threshold);
  const positives = clips.filter((clip) => clip.category === "snoring");
  const negatives = clips.filter((clip) => clip.category !== "snoring");
  const truePositiveClips = positives.filter(detected).length;
  const falsePositiveClips = negatives.filter(detected).length;
  return {
    mode: "single-clip",
    threshold,
    truePositiveClips,
    positiveClips: positives.length,
    recall: positives.length ? truePositiveClips / positives.length : null,
    falsePositiveClips,
    negativeClips: negatives.length,
    eventFalsePositiveRate: negatives.length
      ? falsePositiveClips / negatives.length
      : null,
  };
}

function evaluateBreathingCycle(clips: ScoredClip[]) {
  const events = new Map<string, boolean>();
  for (const clip of clips) {
    const gate = new BreathingCycleGate(() => events.set(clip.filename, true));
    clip.windowScores.forEach((score, index) =>
      gate.add(score, (index * HOP_SAMPLES) / 16_000),
    );
    gate.flush();
  }
  const positives = clips.filter((clip) => clip.category === "snoring");
  const negatives = clips.filter((clip) => clip.category !== "snoring");
  const falsePositiveClips = negatives.filter((clip) =>
    events.has(clip.filename),
  );
  const truePositiveClips = positives.filter((clip) =>
    events.has(clip.filename),
  );
  return {
    threshold: 0.65,
    minPeaks: 2,
    rule: "2 smoothed bursts in 12 seconds; each interval 1.8–6.5 seconds",
    truePositiveClips: truePositiveClips.length,
    positiveClips: positives.length,
    recall: positives.length
      ? truePositiveClips.length / positives.length
      : null,
    falsePositiveClips: falsePositiveClips.length,
    negativeClips: negatives.length,
    eventFalsePositiveRate: negatives.length
      ? falsePositiveClips.length / negatives.length
      : null,
    falsePositiveSounds: falsePositiveClips.map((clip) => ({
      filename: clip.filename,
      category: clip.category,
    })),
  };
}

function evaluateFalsePositives(clips: ScoredClip[], threshold: number) {
  const positiveClips = clips.filter((clip) => clip.category === "snoring");
  const negativeClips = clips.filter((clip) => clip.category !== "snoring");
  const detected = (clip: ScoredClip) =>
    hasConsecutiveDetection(clip.windowScores, threshold);
  const truePositives = positiveClips.filter(detected);
  const missedSnoring = positiveClips.filter((clip) => !detected(clip));
  const falsePositiveClips = negativeClips.filter(detected);
  const trueNegativeClips = negativeClips.filter((clip) => !detected(clip));
  const anyWindowFalsePositiveClips = negativeClips.filter((clip) =>
    clip.windowScores.some((score) => score >= threshold),
  );
  const categories = [
    ...new Set(negativeClips.map((clip) => clip.category)),
  ].sort();
  const byCategory = Object.fromEntries(
    categories.map((category) => {
      const rows = negativeClips.filter((clip) => clip.category === category);
      const eventFalsePositives = rows.filter(detected).length;
      const anyWindowFalsePositives = rows.filter((clip) =>
        clip.windowScores.some((score) => score >= threshold),
      ).length;
      const totalWindows = rows.reduce(
        (count, clip) => count + clip.windowScores.length,
        0,
      );
      const positiveWindows = rows.reduce(
        (count, clip) =>
          count +
          clip.windowScores.filter((score) => score >= threshold).length,
        0,
      );
      return [
        category,
        {
          totalClips: rows.length,
          eventFalsePositives,
          eventFalsePositiveRate: eventFalsePositives / rows.length,
          anyWindowFalsePositiveClips: anyWindowFalsePositives,
          anyWindowClipRate: anyWindowFalsePositives / rows.length,
          positiveWindows,
          totalWindows,
          windowFalsePositiveRate: positiveWindows / totalWindows,
        },
      ];
    }),
  );
  const positiveWindows = negativeClips.reduce(
    (count, clip) =>
      count + clip.windowScores.filter((score) => score >= threshold).length,
    0,
  );
  const totalWindows = negativeClips.reduce(
    (count, clip) => count + clip.windowScores.length,
    0,
  );
  const precisionDenominator = truePositives.length + falsePositiveClips.length;
  const recall = positiveClips.length
    ? truePositives.length / positiveClips.length
    : null;
  const precision = precisionDenominator
    ? truePositives.length / precisionDenominator
    : null;
  return {
    threshold,
    positiveClips: positiveClips.length,
    negativeClips: negativeClips.length,
    truePositiveClips: truePositives.length,
    missedSnoringClips: missedSnoring.length,
    falsePositiveClips: falsePositiveClips.length,
    trueNegativeClips: trueNegativeClips.length,
    eventFalsePositiveRate: falsePositiveClips.length / negativeClips.length,
    eventFalsePositivePercent:
      (100 * falsePositiveClips.length) / negativeClips.length,
    recall,
    precision,
    f1:
      precision === null || recall === null || precision + recall === 0
        ? null
        : (2 * precision * recall) / (precision + recall),
    anyWindowFalsePositiveClips: anyWindowFalsePositiveClips.length,
    anyWindowClipRate:
      anyWindowFalsePositiveClips.length / negativeClips.length,
    positiveWindows,
    totalWindows,
    windowFalsePositiveRate: positiveWindows / totalWindows,
    byCategory,
    falsePositiveSounds: falsePositiveClips.map((clip) => ({
      filename: clip.filename,
      category: clip.category,
      fold: clip.fold,
      sourceRecording: clip.src_file,
      peakScore: Math.max(...clip.windowScores),
      windowsAboveThreshold: clip.windowScores.filter(
        (score) => score >= threshold,
      ).length,
      windowScores: clip.windowScores,
    })),
    missedSnoringSounds: missedSnoring.map((clip) => ({
      filename: clip.filename,
      fold: clip.fold,
      peakScore: Math.max(...clip.windowScores),
      windowsAboveThreshold: clip.windowScores.filter(
        (score) => score >= threshold,
      ).length,
    })),
    singleWindowOnlyClips: anyWindowFalsePositiveClips
      .filter((clip) => !detected(clip))
      .map((clip) => ({
        filename: clip.filename,
        category: clip.category,
        fold: clip.fold,
        peakScore: Math.max(...clip.windowScores),
        windowsAboveThreshold: clip.windowScores.filter(
          (score) => score >= threshold,
        ).length,
      })),
  };
}

async function main() {
  const repositoryDirectory = path.resolve(
    process.argv[2] ?? "training-data/external-test/esc50-repo",
  );
  const candidatePath = path.resolve(
    process.argv[3] ?? "training-artifacts/approved-snore-head.json",
  );
  const reportPath = path.resolve(
    process.argv[4] ??
      "training-data/external-test/esc50-false-positive-report.json",
  );
  const candidate = JSON.parse(
    await readFile(candidatePath, "utf8"),
  ) as CandidateModel;
  if (
    candidate.format !== "xrapa.yamnet-linear-head.v1" ||
    candidate.baseModel !== "yamnet-tfjs-v1" ||
    candidate.embeddingNode !== "Identity_1"
  )
    throw new Error("unsupported candidate artifact format/base model");
  const metadata = await readMetadata(
    path.join(repositoryDirectory, "meta/esc50.csv"),
  );
  const snoringPositiveExamples = metadata.filter(
    (row) => row.category === "snoring",
  );
  const negatives = metadata.filter((row) => row.category !== "snoring");
  if (metadata.length !== 2_000 || snoringPositiveExamples.length !== 40)
    throw new Error(
      `unexpected ESC-50 metadata: ${metadata.length} rows, ${snoringPositiveExamples.length} snoring samples`,
    );
  const foldArgument = process.argv[5];
  const heldOutFold =
    foldArgument === undefined ? undefined : Number(foldArgument);
  if (
    heldOutFold !== undefined &&
    (!Number.isInteger(heldOutFold) || heldOutFold < 1 || heldOutFold > 5)
  )
    throw new Error("fold argument must be an integer from 1 to 5");
  const evaluationRows =
    heldOutFold === undefined
      ? negatives
      : metadata.filter((row) => row.fold === String(heldOutFold));
  if (!evaluationRows.length)
    throw new Error("no clips found for the requested ESC-50 evaluation");

  await tf.setBackend("wasm");
  await tf.ready();
  const yamnet = await loadYamnet(path.resolve("public/models/yamnet"));
  const clips: ScoredClip[] = [];
  try {
    for (const [index, row] of evaluationRows.entries()) {
      const file = path.join(repositoryDirectory, "audio", row.filename);
      const wave = decodeWave(await readFile(file));
      const samples = resampleWaveToTrainingRate(wave);
      if (samples.length < WINDOW_SAMPLES)
        throw new Error(`audio is too short for YAMNet: ${row.filename}`);
      const completeWindows =
        Math.floor((samples.length - WINDOW_SAMPLES) / HOP_SAMPLES) + 1;
      const input = tf.tensor1d(samples);
      let output: tf.Tensor | tf.Tensor[] | undefined;
      try {
        output = yamnet.execute(input, [candidate.embeddingNode]);
        const embeddingTensor = Array.isArray(output) ? output[0] : output;
        if (!embeddingTensor || embeddingTensor.shape.length !== 2)
          throw new Error(
            `YAMNet returned malformed embeddings: ${row.filename}`,
          );
        const [frameCount, dimensions] = embeddingTensor.shape;
        if (
          dimensions !== candidate.embeddingDimensions ||
          frameCount < completeWindows
        )
          throw new Error(
            `YAMNet output shape ${embeddingTensor.shape} does not cover ${row.filename} windows`,
          );
        const embeddingValues = embeddingTensor.dataSync();
        const windowScores: number[] = [];
        for (let frame = 0; frame < completeWindows; frame++) {
          const start = frame * dimensions;
          windowScores.push(
            scoreEmbedding(
              Float32Array.from(
                embeddingValues.slice(start, start + dimensions),
              ),
              candidate,
            ),
          );
        }
        clips.push({ ...row, windowScores });
      } finally {
        input.dispose();
        if (Array.isArray(output)) output.forEach((tensor) => tensor.dispose());
        else output?.dispose();
      }
      if ((index + 1) % 100 === 0 || index + 1 === evaluationRows.length)
        console.log(
          `Inference: ${index + 1}/${evaluationRows.length} fold clips`,
        );
    }
  } finally {
    yamnet.dispose();
  }

  const thresholds = [...new Set([candidate.threshold, ...THRESHOLDS])];
  const report = {
    format: "xrapa.snore-esc50-false-positive-report.v1",
    mode: "inference-only; approved candidate artifact was not changed",
    dataset: DEFAULT_REPOSITORY,
    datasetRevision: process.env.ESC50_COMMIT ?? "unknown",
    datasetDirectory: repositoryDirectory,
    candidateArtifact: candidatePath,
    sourceAudioCount: metadata.length,
    totalSnoringExamplesInSource: snoringPositiveExamples.length,
    heldOutFold: heldOutFold ?? null,
    snoringExamplesIncludedInEvaluation: evaluationRows.filter(
      (row) => row.category === "snoring",
    ).length,
    negativeClips: evaluationRows.filter((row) => row.category !== "snoring")
      .length,
    positiveClips: evaluationRows.filter((row) => row.category === "snoring")
      .length,
    classCount: new Set(
      evaluationRows
        .filter((row) => row.category !== "snoring")
        .map((row) => row.category),
    ).size,
    windowsPerClip: "complete 0.975-second windows at 0.48-second hop",
    fileLevelRule:
      "count clip as an event FP if any two consecutive windows exceed threshold, matching the app's two-window event gate",
    note: "ESC-50 has 40 clips labelled snoring. When a fold is specified, its snoring clips are included as positive examples for recall/F1, while remaining excluded from the false-positive denominator. A separate any-window rate is included as a conservative screening measure.",
    singleClipAt060: evaluateSingleClip(clips),
    breathingCycleGateDefault: evaluateBreathingCycle(clips),
    thresholds: Object.fromEntries(
      thresholds.map((threshold) => [
        threshold,
        evaluateFalsePositives(clips, threshold),
      ]),
    ),
  };
  await mkdir(path.dirname(reportPath), { recursive: true });
  await writeFile(reportPath, `${JSON.stringify(report, null, 2)}\n`);
  console.log(
    JSON.stringify(
      Object.fromEntries(
        Object.entries(report.thresholds).map(([threshold, result]) => {
          const entry = result as ReturnType<typeof evaluateFalsePositives>;
          return [
            threshold,
            {
              truePositiveClips: entry.truePositiveClips,
              positiveClips: entry.positiveClips,
              missedSnoringClips: entry.missedSnoringClips,
              recall: entry.recall,
              precision: entry.precision,
              f1: entry.f1,
              falsePositiveClips: entry.falsePositiveClips,
              negativeClips: entry.negativeClips,
              eventFalsePositivePercent: entry.eventFalsePositivePercent,
              anyWindowFalsePositiveClips: entry.anyWindowFalsePositiveClips,
              windowFalsePositiveRate: entry.windowFalsePositiveRate,
              eventFalsePositiveClasses: Object.entries(entry.byCategory)
                .filter(([, stats]) => stats.eventFalsePositives > 0)
                .map(([category, stats]) => ({
                  category,
                  count: stats.eventFalsePositives,
                })),
              falsePositiveSoundCount: entry.falsePositiveSounds.length,
            },
          ];
        }),
      ),
      null,
      2,
    ),
  );
  console.log(`Wrote false-positive report: ${reportPath}`);
}

main().catch((error: unknown) => {
  console.error(
    error instanceof Error ? (error.stack ?? error.message) : error,
  );
  process.exitCode = 1;
});
