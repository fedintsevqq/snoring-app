#!/usr/bin/env node
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import process from "node:process";
import * as tf from "@tensorflow/tfjs";
import "@tensorflow/tfjs-backend-wasm";
import { BreathingCycleGate } from "../../src/lib/breathing-cycle-gate";
import {
  decodeWave,
  readTrainingWaveform,
  resampleWaveToTrainingRate,
  sampleManifest,
  type SampledRow,
} from "./core";

const RATE = 16_000;
const SERIES_SECONDS = 15;
const SERIES_SAMPLES = RATE * SERIES_SECONDS;
const WINDOW_SAMPLES = 15_600;
const HOP_SAMPLES = 7_680;
const EN_SOURCE = "openslr/librispeech_asr";
const RU_SOURCE = "google/fleurs";
type Head = {
  embeddingDimensions: number;
  embeddingNode: string;
  featureMean: number[];
  featureScale: number[];
  weights: number[];
  bias: number;
};
type Clip = { id: string; samples: Float32Array; scores: number[] };
type Series = {
  id: string;
  sourceClipIds: string[];
  samples: Float32Array;
  scores: number[];
  expected: boolean;
};

function parseCsvLine(line: string): string[] {
  const result: string[] = [];
  let field = "";
  let quoted = false;
  for (let i = 0; i < line.length; i++) {
    const char = line[i];
    if (char === '"') {
      if (quoted && line[i + 1] === '"') {
        field += '"';
        i++;
      } else quoted = !quoted;
    } else if (char === "," && !quoted) {
      result.push(field);
      field = "";
    } else field += char;
  }
  result.push(field);
  return result;
}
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
async function loadYamnet() {
  const directory = path.resolve("public/models/yamnet");
  const modelJson = JSON.parse(
    await readFile(path.join(directory, "model.json"), "utf8"),
  );
  const weightSpecs = [];
  const buffers: Buffer[] = [];
  for (const group of modelJson.weightsManifest ?? []) {
    weightSpecs.push(...group.weights);
    for (const relative of group.paths)
      buffers.push(await readFile(path.join(directory, relative)));
  }
  const weights = Buffer.concat(buffers);
  return tf.loadGraphModel(
    tf.io.fromMemory({
      modelTopology: modelJson.modelTopology,
      weightSpecs,
      weightData: weights.buffer.slice(
        weights.byteOffset,
        weights.byteOffset + weights.byteLength,
      ),
    }),
  );
}
async function scoreWaveform(
  model: tf.GraphModel,
  samples: Float32Array,
  head: Head,
): Promise<number[]> {
  const tensor = tf.tensor1d(samples);
  let output: tf.Tensor | tf.Tensor[] | undefined;
  try {
    output = model.execute(tensor, [head.embeddingNode]);
    const embeddings = Array.isArray(output) ? output[0] : output;
    if (
      !embeddings ||
      embeddings.shape.length !== 2 ||
      embeddings.shape[1] !== head.embeddingDimensions
    )
      throw new Error("Malformed YAMNet embedding output.");
    const count =
      Math.floor((samples.length - WINDOW_SAMPLES) / HOP_SAMPLES) + 1;
    if (count < 1 || embeddings.shape[0] < count)
      throw new Error("Series is shorter than a complete YAMNet window.");
    const data = embeddings.dataSync();
    return Array.from({ length: count }, (_, frame) =>
      scoreEmbedding(
        Float32Array.from(
          data.slice(
            frame * head.embeddingDimensions,
            (frame + 1) * head.embeddingDimensions,
          ),
        ),
        head,
      ),
    );
  } finally {
    tensor.dispose();
    if (Array.isArray(output)) output.forEach((item) => item.dispose());
    else output?.dispose();
  }
}
function fitFiveSeconds(input: Float32Array): Float32Array {
  const length = RATE * 5;
  if (input.length === length) return input;
  if (input.length < length) {
    const out = new Float32Array(length);
    out.set(input);
    return out;
  }
  const start = Math.floor((input.length - length) / 2);
  return input.slice(start, start + length);
}
function rhythmSnippet(clip: Clip): Float32Array {
  const peakFrame = clip.scores.reduce(
    (best, score, i) => (score > clip.scores[best] ? i : best),
    0,
  );
  const length = Math.round(1.2 * RATE);
  const peakCenter = peakFrame * HOP_SAMPLES + WINDOW_SAMPLES / 2;
  const start = Math.max(
    0,
    Math.min(clip.samples.length - length, Math.round(peakCenter - length / 2)),
  );
  const result = new Float32Array(length);
  result.set(clip.samples.slice(start, start + length));
  return result;
}
function makePositiveSeries(clips: Clip[], background: Float32Array): Series[] {
  const positions = [0.5, 4.3, 8.1, 11.9];
  return clips.map((_, seriesIndex) => {
    const samples = new Float32Array(SERIES_SAMPLES);
    for (let i = 0; i < samples.length; i++)
      samples[i] = background[i % background.length] * 0.025;
    const sourceClipIds: string[] = [];
    for (let burst = 0; burst < positions.length; burst++) {
      const clip = clips[(seriesIndex + burst) % clips.length];
      sourceClipIds.push(clip.id);
      const snippet = rhythmSnippet(clip);
      const start = Math.round(positions[burst] * RATE);
      for (let i = 0; i < snippet.length && start + i < samples.length; i++)
        samples[start + i] += snippet[i];
    }
    return {
      id: `synthetic-snore-${seriesIndex + 1}`,
      sourceClipIds,
      samples,
      scores: [],
      expected: true,
    };
  });
}
function makeNegativeSeries(
  clips: Clip[],
  source: string,
  maximum = 8,
): Series[] {
  const count = Math.min(maximum, Math.floor(clips.length / 3));
  return Array.from({ length: count }, (_, i) => {
    const selected = [0, 1, 2].map((offset) => clips[i * 3 + offset]);
    const samples = new Float32Array(SERIES_SAMPLES);
    selected.forEach((clip, offset) =>
      samples.set(fitFiveSeconds(clip.samples), offset * RATE * 5),
    );
    return {
      id: `${source}-series-${i + 1}`,
      sourceClipIds: selected.map((clip) => clip.id),
      samples,
      scores: [],
      expected: false,
    };
  });
}
function selectSpeakerDisjoint(rows: SampledRow[]) {
  const seen = new Set<string>();
  return rows.filter((sample) => {
    const id = sample.row.subjectId;
    if (seen.has(id)) return false;
    seen.add(id);
    return true;
  });
}
function runGate(scores: number[]) {
  let detected = false;
  const gate = new BreathingCycleGate(() => {
    detected = true;
  });
  scores.forEach((score, i) => gate.add(score, (i * HOP_SAMPLES) / RATE));
  gate.flush();
  return detected;
}
function summarize(series: Series[]) {
  const positives = series.filter((item) => item.expected);
  const negatives = series.filter((item) => !item.expected);
  const tp = positives.filter((item) => runGate(item.scores)).length;
  const fp = negatives.filter((item) => runGate(item.scores)).length;
  const clipTp = positives.filter((item) =>
    item.scores.some((score) => score >= 0.6),
  ).length;
  const clipFp = negatives.filter((item) =>
    item.scores.some((score) => score >= 0.6),
  ).length;
  return {
    seriesCount: series.length,
    positiveSeries: positives.length,
    negativeSeries: negatives.length,
    breathingCycle: {
      threshold: 0.65,
      minPeaks: 2,
      intervalSeconds: [1.8, 6.5],
      windowSeconds: 12,
      truePositive: tp,
      recall: positives.length ? tp / positives.length : null,
      falsePositive: fp,
      fpr: negatives.length ? fp / negatives.length : null,
    },
    singleClip060: {
      threshold: 0.6,
      truePositive: clipTp,
      recall: positives.length ? clipTp / positives.length : null,
      falsePositive: clipFp,
      fpr: negatives.length ? clipFp / negatives.length : null,
    },
    series: series.map(({ id, sourceClipIds, scores, expected }) => ({
      id,
      sourceClipIds,
      expected,
      positiveWindowsAt060: scores.filter((score) => score >= 0.6).length,
      gateDetected: runGate(scores),
    })),
  };
}
async function decodeEscClip(root: string, filename: string) {
  const decoded = decodeWave(
    await readFile(path.join(root, "audio", filename)),
  );
  return resampleWaveToTrainingRate(decoded);
}

async function main() {
  const manifest = path.resolve(
    process.argv[2] ?? "training-data/approved/manifest-v5-clinical.jsonl",
  );
  const headPath = path.resolve(
    process.argv[3] ?? "training-artifacts/approved-snore-head-v4.json",
  );
  const escDirectory = path.resolve(
    process.argv[4] ?? "training-data/external-test/esc50-repo",
  );
  const reportPath = path.resolve(
    process.argv[5] ??
      "training-data/external-test/v4-breathing-cycle-15s-series.json",
  );
  const seed = Number(process.argv[6] ?? 42);
  const head = JSON.parse(await readFile(headPath, "utf8")) as Head;
  const { samples: manifestSamples } = await sampleManifest(manifest, {
    seed,
    maxPerSourceLabelSplit: 1_000,
  });
  const heldOutSpeech = manifestSamples.filter(
    (item) =>
      item.split === "test" && [EN_SOURCE, RU_SOURCE].includes(item.row.source),
  );
  const metadataLines = (
    await readFile(path.join(escDirectory, "meta/esc50.csv"), "utf8")
  )
    .trim()
    .split(/\r?\n/);
  const headers = parseCsvLine(metadataLines[0]);
  const indexes = Object.fromEntries(headers.map((key, i) => [key, i]));
  const fold3 = metadataLines
    .slice(1)
    .map((line) => {
      const fields = parseCsvLine(line);
      return {
        filename: fields[indexes.filename],
        category: fields[indexes.category],
        fold: fields[indexes.fold],
      };
    })
    .filter((row) => row.fold === "3");
  const snoringRows = fold3.filter((row) => row.category === "snoring");
  const householdRows = fold3.filter((row) => row.category !== "snoring");
  if (snoringRows.length !== 8 || householdRows.length !== 392)
    throw new Error("Unexpected ESC-50 fold-3 composition.");

  await tf.setBackend("wasm");
  await tf.ready();
  const model = await loadYamnet();
  try {
    const positiveClips: Clip[] = [];
    for (const row of snoringRows) {
      const samples16k = await decodeEscClip(escDirectory, row.filename);
      positiveClips.push({
        id: `esc50:${row.filename}`,
        samples: samples16k,
        scores: await scoreWaveform(model, samples16k, head),
      });
    }
    const noiseClips: Clip[] = [];
    for (let i = 0; i < 24; i++) {
      const row = householdRows[i];
      const samples16k = await decodeEscClip(escDirectory, row.filename);
      noiseClips.push({
        id: `esc50:${row.filename}`,
        samples: samples16k,
        scores: [],
      });
    }
    const speechSets = new Map<string, Clip[]>();
    for (const language of ["en", "ru"] as const) {
      const source = language === "en" ? EN_SOURCE : RU_SOURCE;
      const selected = selectSpeakerDisjoint(
        heldOutSpeech.filter((item) => item.row.source === source),
      );
      const clips: Clip[] = [];
      const required = Math.min(24, Math.floor(selected.length / 3) * 3);
      for (const sample of selected.slice(0, required)) {
        const samples16k = await readTrainingWaveform(manifest, sample.row);
        clips.push({
          id: `${language}:${sample.row.subjectId}:${sample.row.audio}`,
          samples: samples16k,
          scores: [],
        });
      }
      speechSets.set(language, clips);
    }
    let seedState = seed >>> 0;
    const background = new Float32Array(RATE * 5);
    for (let i = 0; i < background.length; i++) {
      seedState = (1664525 * seedState + 1013904223) >>> 0;
      background[i] = ((seedState / 0xffffffff) * 2 - 1) * 0.001;
    }
    const suites: Record<string, unknown> = {};
    const tests: Series[] = makePositiveSeries(positiveClips, background);
    tests.push(...makeNegativeSeries(noiseClips, "household-noise"));
    for (const [language, clips] of speechSets) {
      const negative = makeNegativeSeries(clips, `${language}-speech`);
      if (!negative.length)
        throw new Error(
          `Not enough speaker-disjoint ${language} speech recordings for 15-second series.`,
        );
      tests.push(...negative);
    }
    for (const series of tests) {
      series.scores = await scoreWaveform(model, series.samples, head);
      console.log(`Scored ${series.id}: ${series.scores.length} windows`);
    }
    const labels = [
      "synthetic-snore",
      "household-noise",
      "en-speech",
      "ru-speech",
    ];
    for (const label of labels)
      suites[label] = summarize(
        tests.filter(
          (item) =>
            item.id.startsWith(label) ||
            (label === "household-noise" &&
              item.id.startsWith("household-noise")) ||
            (label === "en-speech" && item.id.startsWith("en-speech")) ||
            (label === "ru-speech" && item.id.startsWith("ru-speech")),
        ),
      );
    const report = {
      format: "xrapa.v4-breathing-cycle-15s-series-report.v1",
      model: headPath,
      manifest,
      seed,
      seriesSeconds: SERIES_SECONDS,
      candidateGroupRule:
        "Speech inputs are from deterministic test split; at most one recording per subjectId is selected before concatenation.",
      breathingCycleConfig: {
        threshold: 0.65,
        minPeaks: 2,
        minIntervalSeconds: 1.8,
        maxIntervalSeconds: 6.5,
        analysisWindowSeconds: 12,
      },
      seriesConstruction:
        "Four 1.2-second snippets from held-out ESC-50 fold-3 snore clips placed 3.8 seconds apart over very low deterministic synthetic background; negative series concatenate three distinct 5-second household-noise or speaker-disjoint speech recordings.",
      warning:
        "Controlled synthetic stress test only. Positive snippets are intentionally placed rhythmically and do not estimate natural-night recall or production accuracy; source clips are reused between positive series. Report single-clip and gate metrics together.",
      suites,
    };
    await mkdir(path.dirname(reportPath), { recursive: true });
    await writeFile(reportPath, `${JSON.stringify(report, null, 2)}\n`);
    console.log(JSON.stringify(suites, null, 2));
    console.log(`Wrote synthetic-series report: ${reportPath}`);
  } finally {
    model.dispose();
  }
}

main().catch((error: unknown) => {
  console.error(
    error instanceof Error ? (error.stack ?? error.message) : error,
  );
  process.exitCode = 1;
});
