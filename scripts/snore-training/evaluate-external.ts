#!/usr/bin/env node
import { mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import path from "node:path";
import process from "node:process";
import * as tf from "@tensorflow/tfjs";
import "@tensorflow/tfjs-backend-wasm";
import { decodeWave, extractYamnetWindow } from "./core";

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

type Example = { file: string; group: "female" | "male"; score: number };
const THRESHOLDS = [0.3, 0.5, 0.65, 0.7, 0.75, 0.8, 0.85];
const WINDOW_SAMPLES = 15_600;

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

async function listExamples(datasetDirectory: string) {
  const examples: { file: string; group: "female" | "male" }[] = [];
  for (const group of ["female", "male"] as const) {
    const directory = path.join(datasetDirectory, group);
    const files = (await readdir(directory, { withFileTypes: true }))
      .filter(
        (entry) => entry.isFile() && entry.name.toLowerCase().endsWith(".wav"),
      )
      .map((entry) => path.join(directory, entry.name))
      .sort();
    if (!files.length) throw new Error(`no WAV files found in ${directory}`);
    examples.push(...files.map((file) => ({ file, group })));
  }
  return examples;
}

function positiveOnlyMetrics(examples: Example[], threshold: number) {
  const groups = ["all", "female", "male"] as const;
  return Object.fromEntries(
    groups.map((group) => {
      const rows =
        group === "all"
          ? examples
          : examples.filter((row) => row.group === group);
      const predictedPositive = rows.filter(
        (row) => row.score >= threshold,
      ).length;
      const total = rows.length;
      const recall = predictedPositive / total;
      // There are no labelled non-snore clips, so this precision is only the
      // vacuous positive-only value and cannot estimate false alarms.
      const precisionWithinPositiveOnlySet = predictedPositive ? 1 : null;
      const f1WithinPositiveOnlySet = predictedPositive
        ? (2 * recall) / (1 + recall)
        : 0;
      return [
        group,
        {
          totalPositiveExamples: total,
          predictedSnore: predictedPositive,
          missedSnore: total - predictedPositive,
          falsePositivesMeasurable: false,
          precisionWithinPositiveOnlySet,
          recall,
          f1WithinPositiveOnlySet,
        },
      ];
    }),
  );
}

async function main() {
  const datasetDirectory = path.resolve(
    process.argv[2] ?? "training-data/external-test/kaggle-data",
  );
  const candidatePath = path.resolve(
    process.argv[3] ?? "training-artifacts/approved-snore-head.json",
  );
  const reportPath = path.resolve(
    process.argv[4] ?? "training-data/external-test/inference-report.json",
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
  const files = await listExamples(datasetDirectory);
  await tf.setBackend("wasm");
  await tf.ready();
  const yamnet = await loadYamnet(path.resolve("public/models/yamnet"));
  const examples: Example[] = [];
  try {
    for (const [index, example] of files.entries()) {
      const wave = decodeWave(await readFile(example.file));
      const samples = extractYamnetWindow(wave, 0);
      if (samples.length !== WINDOW_SAMPLES)
        throw new Error(`unexpected YAMNet window length: ${example.file}`);
      const input = tf.tensor1d(samples);
      let output: tf.Tensor | tf.Tensor[] | undefined;
      try {
        output = yamnet.execute(input, [candidate.embeddingNode]);
        const embeddingTensor = Array.isArray(output) ? output[0] : output;
        if (!embeddingTensor) throw new Error("YAMNet returned no embedding");
        const embedding = Float32Array.from(embeddingTensor.dataSync());
        examples.push({
          file: path.relative(datasetDirectory, example.file),
          group: example.group,
          score: scoreEmbedding(embedding, candidate),
        });
      } finally {
        input.dispose();
        if (Array.isArray(output)) output.forEach((tensor) => tensor.dispose());
        else output?.dispose();
      }
      if ((index + 1) % 100 === 0 || index + 1 === files.length)
        console.log(`Inference: ${index + 1}/${files.length}`);
    }
  } finally {
    yamnet.dispose();
  }

  const scores = examples.map((example) => example.score).sort((a, b) => a - b);
  const thresholds = [...new Set([candidate.threshold, ...THRESHOLDS])];
  const report = {
    format: "xrapa.snore-external-inference-report.v1",
    mode: "inference-only; candidate artifact was not changed",
    datasetDirectory,
    candidateArtifact: candidatePath,
    baseModel: candidate.baseModel,
    examples: {
      total: examples.length,
      folderGroups: {
        female: examples.filter((row) => row.group === "female").length,
        male: examples.filter((row) => row.group === "male").length,
      },
      groundTruth: { snore: examples.length, other: 0 },
    },
    scoreSummary: {
      min: scores[0],
      median: scores[Math.floor(scores.length / 2)],
      max: scores[scores.length - 1],
    },
    thresholds: Object.fromEntries(
      thresholds.map((threshold) => [
        threshold,
        positiveOnlyMetrics(examples, threshold),
      ]),
    ),
    limitation:
      "The archive contains female/ and male/ folders but no labelled non-snore examples. Recall is measured against the positive-only set. Precision/F1 shown are positive-only conditional values and cannot estimate false alarms or general binary-classifier precision/F1. Folder names are gender categories, not verified participant IDs.",
    scoredFiles: examples,
  };
  await mkdir(path.dirname(reportPath), { recursive: true });
  await writeFile(reportPath, `${JSON.stringify(report, null, 2)}\n`);
  console.log(JSON.stringify(report.thresholds, null, 2));
  console.log(`Wrote inference-only report: ${reportPath}`);
}

main().catch((error: unknown) => {
  console.error(
    error instanceof Error ? (error.stack ?? error.message) : error,
  );
  process.exitCode = 1;
});
