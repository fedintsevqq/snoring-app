#!/usr/bin/env node
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import process from "node:process";
import * as tf from "@tensorflow/tfjs";
import "@tensorflow/tfjs-backend-wasm";
import { readTrainingWaveform, sampleManifest, type SampledRow } from "./core";

const PSG_SOURCE = "Samuelsantos777/psg-audio-v3-unofficial-mirror";
const WINDOW_SAMPLES = 15_600;
const WINDOW_HOP_SAMPLES = 7_680;

type Head = {
  featureMean: number[];
  featureScale: number[];
  weights: number[];
  bias: number;
  threshold: number;
};
type MultiTaskArtifact = {
  format: string;
  baseModel: string;
  embeddingNode: string;
  embeddingDimensions: number;
  modelVersion: string;
  outputs: {
    snore: Head;
    respiratoryAcousticPattern: Head & { targetDefinition?: string };
  };
};
type MetricRow = { score: number; label: number };

function sigmoid(value: number) {
  return 1 / (1 + Math.exp(-Math.max(-30, Math.min(30, value))));
}

function scoreEmbedding(feature: Float32Array, head: Head) {
  let logit = head.bias;
  for (let i = 0; i < feature.length; i++)
    logit +=
      ((feature[i] - head.featureMean[i]) / head.featureScale[i]) *
      head.weights[i];
  return sigmoid(logit);
}

function metrics(rows: MetricRow[], threshold: number) {
  let tp = 0;
  let fp = 0;
  let fn = 0;
  let tn = 0;
  for (const row of rows) {
    const predicted = row.score >= threshold ? 1 : 0;
    if (predicted && row.label) tp++;
    else if (predicted) fp++;
    else if (row.label) fn++;
    else tn++;
  }
  const precision = tp + fp ? tp / (tp + fp) : 0;
  const recall = tp + fn ? tp / (tp + fn) : 0;
  return {
    threshold,
    windows: rows.length,
    positiveWindows: tp + fn,
    negativeWindows: tn + fp,
    truePositive: tp,
    falsePositive: fp,
    falseNegative: fn,
    trueNegative: tn,
    precision,
    recall,
    f1:
      precision + recall ? (2 * precision * recall) / (precision + recall) : 0,
    falsePositiveRate: tn + fp ? fp / (tn + fp) : null,
    specificity: tn + fp ? tn / (tn + fp) : null,
  };
}

async function loadYamnet(directory: string) {
  const modelJson = JSON.parse(
    await readFile(path.join(directory, "model.json"), "utf8"),
  );
  const weightSpecs = [];
  const weightBuffers: Buffer[] = [];
  for (const group of modelJson.weightsManifest ?? []) {
    weightSpecs.push(...group.weights);
    for (const relative of group.paths)
      weightBuffers.push(await readFile(path.join(directory, relative)));
  }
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

async function main() {
  const manifest = path.resolve(
    process.argv[2] ?? "training-data/approved/manifest-v5-clinical.jsonl",
  );
  const modelPath = path.resolve(
    process.argv[3] ?? "training-artifacts/snore-head-v5-clinical.json",
  );
  const reportPath = path.resolve(
    process.argv[4] ??
      "training-data/external-test/v5-clinical-psg-heldout-patients.json",
  );
  const seed = Number(process.argv[5] ?? 42);
  const model = JSON.parse(
    await readFile(modelPath, "utf8"),
  ) as MultiTaskArtifact;
  if (
    model.format !== "xrapa.yamnet-multitask-linear-head.v1" ||
    model.modelVersion !== "v5-clinical"
  )
    throw new Error("unsupported v5-clinical artifact");
  const { samples } = await sampleManifest(manifest, {
    seed,
    maxPerSourceLabelSplit: 1_000,
  });
  const heldOut: SampledRow[] = samples.filter(
    (sample) => sample.row.source === PSG_SOURCE && sample.split === "test",
  );
  if (!heldOut.length) throw new Error("No held-out PSG subjects selected.");

  await tf.setBackend("wasm");
  await tf.ready();
  const yamnet = await loadYamnet(path.resolve("public/models/yamnet"));
  const perSubject = new Map<
    string,
    { snore: MetricRow[]; respiratory: MetricRow[]; sourceRows: number }
  >();
  try {
    for (const [index, sample] of heldOut.entries()) {
      const subjectId = sample.row.subjectId;
      const current = perSubject.get(subjectId) ?? {
        snore: [],
        respiratory: [],
        sourceRows: 0,
      };
      current.sourceRows++;
      const audio = await readTrainingWaveform(manifest, sample.row);
      const frameCount =
        Math.floor((audio.length - WINDOW_SAMPLES) / WINDOW_HOP_SAMPLES) + 1;
      if (frameCount < 1)
        throw new Error(
          `Audio shorter than a YAMNet frame: ${sample.row.audio}`,
        );
      const input = tf.tensor1d(audio);
      let output: tf.Tensor | tf.Tensor[] | undefined;
      try {
        output = yamnet.execute(input, [model.embeddingNode]);
        const embeddingTensor = Array.isArray(output) ? output[0] : output;
        if (!embeddingTensor || embeddingTensor.shape.length !== 2)
          throw new Error(`Invalid YAMNet embeddings for ${sample.row.audio}`);
        const [actualFrames, dimensions] = embeddingTensor.shape;
        if (
          dimensions !== model.embeddingDimensions ||
          actualFrames < frameCount
        )
          throw new Error(
            `Unexpected YAMNet frame shape for ${sample.row.audio}: ${embeddingTensor.shape}`,
          );
        const values = embeddingTensor.dataSync();
        const snoreLabel = sample.row.label === "snore" ? 1 : 0;
        const respiratoryLabel =
          sample.row.auxiliaryTargets?.respiratoryAcousticPattern;
        for (let frame = 0; frame < frameCount; frame++) {
          const feature = Float32Array.from(
            values.slice(frame * dimensions, (frame + 1) * dimensions),
          );
          current.snore.push({
            score: scoreEmbedding(feature, model.outputs.snore),
            label: snoreLabel,
          });
          if (respiratoryLabel !== undefined && respiratoryLabel !== null)
            current.respiratory.push({
              score: scoreEmbedding(
                feature,
                model.outputs.respiratoryAcousticPattern,
              ),
              label: respiratoryLabel ? 1 : 0,
            });
        }
      } finally {
        input.dispose();
        if (Array.isArray(output)) output.forEach((tensor) => tensor.dispose());
        else output?.dispose();
      }
      perSubject.set(subjectId, current);
      if ((index + 1) % 100 === 0 || index + 1 === heldOut.length)
        console.log(`Held-out PSG segments: ${index + 1}/${heldOut.length}`);
    }
  } finally {
    yamnet.dispose();
  }

  const subjects = Object.fromEntries(
    [...perSubject.entries()]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([subjectId, rows]) => [
        subjectId,
        {
          sourceSegmentRows: rows.sourceRows,
          snore: metrics(rows.snore, model.outputs.snore.threshold),
          respiratoryAcousticPattern: metrics(
            rows.respiratory,
            model.outputs.respiratoryAcousticPattern.threshold,
          ),
        },
      ]),
  );
  const allSnore = [...perSubject.values()].flatMap((rows) => rows.snore);
  const allRespiratory = [...perSubject.values()].flatMap(
    (rows) => rows.respiratory,
  );
  const report = {
    format: "xrapa.v5-clinical-psg-heldout-report.v1",
    model: modelPath,
    manifest,
    seed,
    groupRule:
      "splitForGroup(source, subjectId, seed); one PSG subject remains entirely within one partition",
    heldOutPatientCount: perSubject.size,
    heldOutPatients: Object.keys(subjects),
    windowing:
      "YAMNet 0.975-second embeddings at 0.48-second hop; five-second labeled segments expanded to complete windows",
    snoreHeadThreshold: model.outputs.snore.threshold,
    respiratoryHeadThreshold:
      model.outputs.respiratoryAcousticPattern.threshold,
    respiratoryTargetCaveat:
      model.outputs.respiratoryAcousticPattern.targetDefinition,
    aggregate: {
      snore: metrics(allSnore, model.outputs.snore.threshold),
      respiratoryAcousticPattern: metrics(
        allRespiratory,
        model.outputs.respiratoryAcousticPattern.threshold,
      ),
    },
    byPatient: subjects,
    clinicalLimit:
      "The respiratory target is a PSG-aligned acoustic proxy only; these metrics do not establish apnea/hypopnea diagnosis, AHI, or clinical validity.",
  };
  await mkdir(path.dirname(reportPath), { recursive: true });
  await writeFile(reportPath, `${JSON.stringify(report, null, 2)}\n`);
  console.log(
    JSON.stringify(
      {
        heldOutPatientCount: report.heldOutPatientCount,
        aggregate: report.aggregate,
        byPatient: report.byPatient,
      },
      null,
      2,
    ),
  );
  console.log(`Wrote patient-level report: ${reportPath}`);
}

main().catch((error: unknown) => {
  console.error(
    error instanceof Error ? (error.stack ?? error.message) : error,
  );
  process.exitCode = 1;
});
