#!/usr/bin/env node
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import process from "node:process";
import * as tf from "@tensorflow/tfjs";
import "@tensorflow/tfjs-backend-wasm";
import { readTrainingWaveform, sampleManifest, type SampledRow } from "./core";
import { BreathingCycleGate } from "../../src/lib/breathing-cycle-gate";

type Candidate = {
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

const WINDOW_SAMPLES = 15_600;
const WINDOW_HOP_SAMPLES = 7_680;
const LANGUAGES = {
  en: "openslr/librispeech_asr",
  ru: "google/fleurs",
} as const;

function sigmoid(value: number) {
  return 1 / (1 + Math.exp(-Math.max(-30, Math.min(30, value))));
}

function scoreEmbedding(feature: Float32Array, candidate: Candidate) {
  if (
    feature.length !== candidate.embeddingDimensions ||
    candidate.featureMean.length !== feature.length ||
    candidate.featureScale.length !== feature.length ||
    candidate.weights.length !== feature.length
  )
    throw new Error("candidate model and YAMNet embedding dimensions differ");
  let logit = candidate.bias;
  for (let index = 0; index < feature.length; index++)
    logit +=
      ((feature[index] - candidate.featureMean[index]) /
        candidate.featureScale[index]) *
      candidate.weights[index];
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

function breathingCycleFpr(rows: Array<{ windowScores: number[] }>) {
  let falsePositiveRecordings = 0;
  for (const row of rows) {
    let detected = false;
    const gate = new BreathingCycleGate(() => {
      detected = true;
    });
    row.windowScores.forEach((score, index) =>
      gate.add(score, (index * WINDOW_HOP_SAMPLES) / 16_000),
    );
    gate.flush();
    if (detected) falsePositiveRecordings++;
  }
  return {
    threshold: 0.65,
    minPeaks: 2,
    rule: "2 smoothed bursts in 12 seconds; 1.8–6.5 seconds between peaks",
    heldOutRecordings: rows.length,
    eventFalsePositiveRecordings: falsePositiveRecordings,
    eventFpr: rows.length ? falsePositiveRecordings / rows.length : null,
    eventFprPercent: rows.length
      ? (100 * falsePositiveRecordings) / rows.length
      : null,
  };
}

function fpr(rows: Array<{ windowScores: number[] }>, threshold: number) {
  const singleClipFalsePositives = rows.filter((row) =>
    row.windowScores.some((score) => score >= threshold),
  ).length;
  const eventFalsePositives = rows.filter((row) =>
    row.windowScores.some(
      (score, index) =>
        score >= threshold &&
        index + 1 < row.windowScores.length &&
        row.windowScores[index + 1] >= threshold,
    ),
  ).length;
  const windowFalsePositives = rows.reduce(
    (sum, row) =>
      sum + row.windowScores.filter((score) => score >= threshold).length,
    0,
  );
  const totalWindows = rows.reduce(
    (sum, row) => sum + row.windowScores.length,
    0,
  );
  return {
    heldOutRecordings: rows.length,
    singleClipFalsePositiveRecordings: singleClipFalsePositives,
    singleClipFpr: rows.length ? singleClipFalsePositives / rows.length : null,
    eventFalsePositiveRecordings: eventFalsePositives,
    eventFpr: rows.length ? eventFalsePositives / rows.length : null,
    eventFprPercent: rows.length
      ? (100 * eventFalsePositives) / rows.length
      : null,
    falsePositiveWindows: windowFalsePositives,
    totalWindows,
    windowFpr: totalWindows ? windowFalsePositives / totalWindows : null,
  };
}

async function scoreLanguage(
  yamnet: tf.GraphModel,
  candidate: Candidate,
  rows: SampledRow[],
  language: "en" | "ru",
) {
  const scores: Array<{ windowScores: number[] }> = [];
  const groupSplits = new Map<string, Set<string>>();
  for (const row of rows) {
    const key = `${row.row.source}:${row.row.subjectId}`;
    const splits = groupSplits.get(key) ?? new Set<string>();
    splits.add(row.split);
    groupSplits.set(key, splits);
  }
  if ([...groupSplits.values()].some((splits) => splits.size !== 1))
    throw new Error(
      `${language.toUpperCase()} group identifiers crossed splits`,
    );

  for (const [index, sample] of rows.entries()) {
    const waveform = await readTrainingWaveform(
      path.resolve("training-data/approved/manifest-v4.jsonl"),
      sample.row,
    );
    if (waveform.length < WINDOW_SAMPLES)
      throw new Error(`speech clip too short: ${sample.row.audio}`);
    const windowCount =
      Math.floor((waveform.length - WINDOW_SAMPLES) / WINDOW_HOP_SAMPLES) + 1;
    const input = tf.tensor1d(waveform);
    let output: tf.Tensor | tf.Tensor[] | undefined;
    try {
      output = yamnet.execute(input, [candidate.embeddingNode]);
      const embeddings = Array.isArray(output) ? output[0] : output;
      if (!embeddings || embeddings.shape.length !== 2)
        throw new Error(`malformed YAMNet output for ${sample.row.audio}`);
      const [frameCount, dimensions] = embeddings.shape;
      if (
        dimensions !== candidate.embeddingDimensions ||
        frameCount < windowCount
      )
        throw new Error(`embedding frames do not cover ${sample.row.audio}`);
      const values = embeddings.dataSync();
      const windowScores: number[] = [];
      for (let frame = 0; frame < windowCount; frame++) {
        const start = frame * dimensions;
        windowScores.push(
          scoreEmbedding(
            Float32Array.from(values.slice(start, start + dimensions)),
            candidate,
          ),
        );
      }
      scores.push({ windowScores });
    } finally {
      input.dispose();
      if (Array.isArray(output)) output.forEach((tensor) => tensor.dispose());
      else output?.dispose();
    }
    if ((index + 1) % 100 === 0 || index + 1 === rows.length)
      console.log(
        `${language.toUpperCase()} held-out speech: ${index + 1}/${rows.length}`,
      );
  }
  return {
    scores,
    clipIds: new Set(rows.map((row) => row.row.subjectId)).size,
    threshold: candidate.threshold,
  };
}

async function main() {
  const manifest = path.resolve(
    process.argv[2] ?? "training-data/approved/manifest-v4.jsonl",
  );
  const v3Path = path.resolve(
    process.argv[3] ?? "training-artifacts/approved-snore-head-v3.json",
  );
  const v4Path = path.resolve(
    process.argv[4] ?? "training-artifacts/approved-snore-head-v4.json",
  );
  const reportPath = path.resolve(
    process.argv[5] ?? "training-data/external-test/speech-ru-en-v3-v4.json",
  );
  const seed = Number(process.argv[6] ?? 3);
  if (!Number.isInteger(seed)) throw new Error("seed must be an integer");
  const candidateALabel = process.argv[7] ?? "v3";
  const candidateBLabel = process.argv[8] ?? "v4";
  const v3 = JSON.parse(await readFile(v3Path, "utf8")) as Candidate;
  const v4 = JSON.parse(await readFile(v4Path, "utf8")) as Candidate;
  for (const candidate of [v3, v4]) {
    if (
      candidate.format !== "xrapa.yamnet-linear-head.v1" ||
      candidate.baseModel !== "yamnet-tfjs-v1" ||
      candidate.embeddingNode !== "Identity_1"
    )
      throw new Error("unsupported candidate artifact format/base model");
  }
  const { samples } = await sampleManifest(manifest, {
    seed,
    maxPerSourceLabelSplit: 1_000,
  });
  await tf.setBackend("wasm");
  await tf.ready();
  const yamnet = await loadYamnet(path.resolve("public/models/yamnet"));
  const results: Record<string, unknown> = {};
  try {
    for (const language of ["en", "ru"] as const) {
      const source = LANGUAGES[language];
      const heldOut = samples.filter(
        (sample) => sample.row.source === source && sample.split === "test",
      );
      if (!heldOut.length)
        throw new Error(`no held-out ${language.toUpperCase()} speech found`);
      const v3Scores = await scoreLanguage(yamnet, v3, heldOut, language);
      const v4Scores = await scoreLanguage(yamnet, v4, heldOut, language);
      const metadata = heldOut[0].row as SampledRow["row"] & {
        groupingQuality?: string;
      };
      const thresholds = [
        ...new Set([
          0.5,
          0.6,
          0.65,
          0.7,
          0.75,
          0.8,
          0.85,
          v3.threshold,
          v4.threshold,
        ]),
      ].sort((a, b) => a - b);
      results[language] = {
        source,
        grouping:
          metadata.groupingQuality ??
          (language === "en"
            ? `source speaker_id grouped by deterministic seed ${seed} split`
            : "clip-ID proxy only; not verified as participant speaker IDs"),
        heldOutGroupCount: new Set(
          heldOut.map((sample) => sample.row.subjectId),
        ).size,
        heldOutClipIdCount: v4Scores.clipIds,
        [candidateALabel]: {
          selectedThreshold: v3.threshold,
          selected: fpr(v3Scores.scores, v3.threshold),
          thresholdSweep: Object.fromEntries(
            thresholds.map((threshold) => [
              threshold,
              fpr(v3Scores.scores, threshold),
            ]),
          ),
          breathingCycleGateDefault: breathingCycleFpr(v3Scores.scores),
        },
        [candidateBLabel]: {
          selectedThreshold: v4.threshold,
          selected: fpr(v4Scores.scores, v4.threshold),
          thresholdSweep: Object.fromEntries(
            thresholds.map((threshold) => [
              threshold,
              fpr(v4Scores.scores, threshold),
            ]),
          ),
          breathingCycleGateDefault: breathingCycleFpr(v4Scores.scores),
        },
      };
    }
  } finally {
    yamnet.dispose();
  }
  const report = {
    format: "xrapa.snore-speech-ru-en-report.v1",
    evaluation:
      "speaker-group test partition; event FP requires two consecutive windows above model threshold",
    seed,
    manifest,
    candidates: {
      [candidateALabel]: v3Path,
      [candidateBLabel]: v4Path,
    },
    notes: [
      "FLEURS manifest speaker_id equals sourceRecordingId for all supplied RU rows; the selected RU evaluation is a clip-ID proxy, not a verified speaker-disjoint test.",
      "Speech false-positive results are proxy measurements, not sleep-talking-specific clinical performance.",
    ],
    byLanguage: results,
  };
  await mkdir(path.dirname(reportPath), { recursive: true });
  await writeFile(reportPath, `${JSON.stringify(report, null, 2)}\n`);
  console.log(JSON.stringify(results, null, 2));
  console.log(`Wrote speech FPR report: ${reportPath}`);
}

main().catch((error: unknown) => {
  console.error(
    error instanceof Error ? (error.stack ?? error.message) : error,
  );
  process.exitCode = 1;
});
