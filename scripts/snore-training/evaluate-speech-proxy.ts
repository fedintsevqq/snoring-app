#!/usr/bin/env node
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import process from "node:process";
import * as tf from "@tensorflow/tfjs";
import "@tensorflow/tfjs-backend-wasm";
import { readTrainingWaveform, sampleManifest, type SampledRow } from "./core";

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

const SPEECH_SOURCE =
  "Google Speech Commands v0.02 mirror@a63daa32beb2294ed8bfe9bb30b0b3e41c77860d";
const THRESHOLDS = [0.5, 0.65, 0.8];
const WINDOW_SAMPLES = 15_600;
const WINDOW_HOP_SAMPLES = 7_680;
const SEED = 3;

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

function metrics(rows: { score: number }[], threshold: number) {
  const falsePositives = rows.filter((row) => row.score >= threshold).length;
  return {
    threshold,
    recordings: rows.length,
    falsePositiveRecordings: falsePositives,
    singleWindowClipFalsePositiveRate: rows.length
      ? falsePositives / rows.length
      : null,
    singleWindowClipFalsePositivePercent: rows.length
      ? (100 * falsePositives) / rows.length
      : null,
    trueNegativeRecordings: rows.length - falsePositives,
  };
}

async function main() {
  const manifestPath = path.resolve(
    process.argv[2] ?? "training-data/approved/manifest-v3.jsonl",
  );
  const candidatePath = path.resolve(
    process.argv[3] ?? "training-artifacts/approved-snore-head-v3.json",
  );
  const reportPath = path.resolve(
    process.argv[4] ?? "training-data/external-test/speech-proxy-v3.json",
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
  const { samples } = await sampleManifest(manifestPath, {
    seed: SEED,
    maxPerSourceLabelSplit: 1_000,
  });
  const heldOut: SampledRow[] = samples.filter(
    (sample) => sample.row.source === SPEECH_SOURCE && sample.split === "test",
  );
  if (!heldOut.length)
    throw new Error("no held-out speech proxy recordings found");
  const speakerSplits = new Map<string, Set<string>>();
  for (const sample of samples.filter(
    (item) => item.row.source === SPEECH_SOURCE,
  )) {
    const splits = speakerSplits.get(sample.row.subjectId) ?? new Set<string>();
    splits.add(sample.split);
    speakerSplits.set(sample.row.subjectId, splits);
  }
  if ([...speakerSplits.values()].some((splits) => splits.size !== 1))
    throw new Error("a Speech Commands speaker hash crossed splits");

  await tf.setBackend("wasm");
  await tf.ready();
  const yamnet = await loadYamnet(path.resolve("public/models/yamnet"));
  const scores: {
    audio: string;
    speakerId: string;
    command: string;
    score: number;
  }[] = [];
  try {
    for (const [index, sample] of heldOut.entries()) {
      const samples16k = await readTrainingWaveform(manifestPath, sample.row);
      const windowCount =
        Math.floor((samples16k.length - WINDOW_SAMPLES) / WINDOW_HOP_SAMPLES) +
        1;
      if (windowCount !== 1)
        throw new Error(
          `expected a single complete one-second window in ${sample.row.audio}, got ${windowCount}`,
        );
      const input = tf.tensor1d(samples16k);
      let output: tf.Tensor | tf.Tensor[] | undefined;
      try {
        output = yamnet.execute(input, [candidate.embeddingNode]);
        const embeddingTensor = Array.isArray(output) ? output[0] : output;
        if (!embeddingTensor || embeddingTensor.shape.length !== 2)
          throw new Error(
            `YAMNet returned malformed embeddings: ${sample.row.audio}`,
          );
        const [, dimensions] = embeddingTensor.shape;
        if (dimensions !== candidate.embeddingDimensions)
          throw new Error(
            `YAMNet output dimensions differ for ${sample.row.audio}`,
          );
        const embedding = Float32Array.from(
          embeddingTensor.dataSync().slice(0, dimensions),
        );
        scores.push({
          audio: sample.row.audio,
          speakerId: sample.row.subjectId,
          command: sample.row.audio.split("/")[2],
          score: scoreEmbedding(embedding, candidate),
        });
      } finally {
        input.dispose();
        if (Array.isArray(output)) output.forEach((tensor) => tensor.dispose());
        else output?.dispose();
      }
      if ((index + 1) % 100 === 0 || index + 1 === heldOut.length)
        console.log(`Speech proxy inference: ${index + 1}/${heldOut.length}`);
    }
  } finally {
    yamnet.dispose();
  }

  const thresholds = [...new Set([...THRESHOLDS, candidate.threshold])].sort(
    (a, b) => a - b,
  );
  const report = {
    format: "xrapa.snore-speech-proxy-report.v1",
    evaluation:
      "held-out, speaker-hash-grouped, single-window speech false-positive proxy",
    dataset: SPEECH_SOURCE,
    sourceUrl: "https://github.com/synesthesiam/google-speech-commands",
    license:
      "CC BY 4.0 per mirror repository LICENSE; original dataset attribution retained",
    speechProxyCaveat:
      "Google Speech Commands contains short keyword utterances (here, yes/no), not sleep-talking or conversational speech. This result is only a speech false-positive proxy, not evidence of sleep-talking performance.",
    grouping:
      "hashed speaker ID parsed from <speaker-hash>_nohash_<index>.wav; deterministic seed 3; no speaker hash crosses splits",
    heldOutRecordingCount: heldOut.length,
    heldOutSpeakerHashCount: new Set(heldOut.map((row) => row.row.subjectId))
      .size,
    heldOutCommandCounts: Object.fromEntries(
      ["yes", "no"].map((command) => [
        command,
        scores.filter((row) => row.command === command).length,
      ]),
    ),
    evaluationWindow:
      "one complete 0.975-second YAMNet window per approximately one-second recording",
    eventRuleCaveat:
      "The app requires two consecutive positive windows to emit an event. One-second recordings contain only one complete window, so deployment event FPR is not estimable here; reported rates are per-recording single-window false-positive fractions, not two-window event FPR.",
    thresholds: Object.fromEntries(
      thresholds.map((threshold) => [
        threshold,
        {
          all: metrics(scores, threshold),
          byCommand: Object.fromEntries(
            ["yes", "no"].map((command) => [
              command,
              metrics(
                scores.filter((row) => row.command === command),
                threshold,
              ),
            ]),
          ),
        },
      ]),
    ),
    recordings: scores,
  };
  await mkdir(path.dirname(reportPath), { recursive: true });
  await writeFile(reportPath, `${JSON.stringify(report, null, 2)}\n`);
  console.log(
    JSON.stringify(
      Object.fromEntries(
        Object.entries(report.thresholds).map(([threshold, result]) => [
          threshold,
          (result as (typeof report.thresholds)[number]).all,
        ]),
      ),
      null,
      2,
    ),
  );
  console.log(`Wrote speech proxy report: ${reportPath}`);
}

main().catch((error: unknown) => {
  console.error(
    error instanceof Error ? (error.stack ?? error.message) : error,
  );
  process.exitCode = 1;
});
