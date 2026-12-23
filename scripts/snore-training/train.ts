#!/usr/bin/env node
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import process from "node:process";
import * as tf from "@tensorflow/tfjs";
import "@tensorflow/tfjs-backend-wasm";
import {
  chooseF1Threshold,
  computeNormalization,
  deterministicHash,
  evaluateAtThreshold,
  predictLogistic,
  readTrainingWaveform,
  sampleManifest,
  type DatasetSplit,
  type SampledRow,
} from "./core";

const WINDOW_SAMPLES = 15_600;
const WINDOW_HOP_SAMPLES = 7_680;
const SAMPLE_RATE = 16_000;
const YAMNET_BASELINE_THRESHOLD = 0.3;
const MAX_SOURCE_LABEL_SPLIT = 1_000;

function parseArgs(argv: string[]) {
  const options: Record<string, string> = {};
  for (let index = 0; index < argv.length; index++) {
    const key = argv[index];
    if (!key.startsWith("--")) throw new Error(`unexpected argument: ${key}`);
    const value = argv[index + 1];
    if (!value || value.startsWith("--"))
      throw new Error(`missing value for ${key}`);
    options[key.slice(2)] = value;
    index++;
  }
  const manifest = options.manifest;
  if (!manifest) {
    throw new Error(
      "usage: npm run train:snore -- --manifest <path.jsonl> [--output training-artifacts/snore-head.json] [--report training-artifacts/report.json] [--seed 42] [--max-per-source-label-split 1000] [--max-negative-per-positive 3] [--format v4|v5-clinical]",
    );
  }
  const seed = Number(options.seed ?? 42);
  const limit = Number(
    options["max-per-source-label-split"] ?? MAX_SOURCE_LABEL_SPLIT,
  );
  const maxNegativePerPositive = Number(
    options["max-negative-per-positive"] ?? 3,
  );
  const format = options.format ?? "v4";
  if (format !== "v4" && format !== "v5-clinical")
    throw new Error("--format must be v4 or v5-clinical");
  if (!Number.isInteger(seed) || !Number.isInteger(limit) || limit < 1)
    throw new Error(
      "seed and max-per-source-label-split must be integers; sample limit must be positive",
    );
  if (!(maxNegativePerPositive >= 1 && maxNegativePerPositive <= 4))
    throw new Error(
      "max-negative-per-positive must be between 1 and 4 to keep the positive class weight at or below 2.5",
    );
  return {
    manifest: path.resolve(manifest),
    output: path.resolve(
      options.output ?? "training-artifacts/snore-head.json",
    ),
    report: path.resolve(options.report ?? "training-artifacts/report.json"),
    seed,
    limit,
    maxNegativePerPositive,
    format,
  };
}

async function loadYamnet(modelDirectory: string) {
  const modelPath = path.join(modelDirectory, "model.json");
  const modelJson = JSON.parse(await readFile(modelPath, "utf8"));
  const weightBuffers: Buffer[] = [];
  const weightSpecs = [];
  for (const group of modelJson.weightsManifest ?? []) {
    weightSpecs.push(...group.weights);
    for (const relativePath of group.paths) {
      weightBuffers.push(
        await readFile(path.join(modelDirectory, relativePath)),
      );
    }
  }
  if (!weightSpecs.length || !weightBuffers.length)
    throw new Error(`YAMNet weights not found next to ${modelPath}`);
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

function numericArray(tensor: tf.Tensor) {
  return Float32Array.from(tensor.dataSync());
}

function augmentTrainSnore(samples: Float32Array, key: string) {
  const gainDb = -6 + deterministicHash(`${key}:gain`) * 12;
  const gain = 10 ** (gainDb / 20);
  let sumSquares = 0;
  for (const value of samples) sumSquares += value * value;
  const signalRms = Math.sqrt(sumSquares / Math.max(samples.length, 1)) * gain;
  const noiseStd = signalRms * 0.01; // quiet synthetic ambient bed, about -40 dB RMS
  let state =
    (Math.floor(deterministicHash(`${key}:noise`) * 0xffff_ffff) || 1) >>> 0;
  const uniform = () => {
    state = (Math.imul(state, 1_664_525) + 1_013_904_223) >>> 0;
    return (state + 0.5) / 0x1_0000_0000;
  };
  const augmented = new Float32Array(samples.length);
  for (let index = 0; index < samples.length; index++) {
    const u1 = Math.max(uniform(), 1e-12);
    const u2 = uniform();
    const noise = Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2);
    augmented[index] = Math.max(
      -1,
      Math.min(1, samples[index] * gain + noise * noiseStd),
    );
  }
  return { samples: augmented, gainDb };
}

async function extractFeatures(samples: SampledRow[], manifest: string) {
  await tf.setBackend("wasm");
  await tf.ready();
  const modelDirectory = path.resolve("public/models/yamnet");
  const [yamnet, labels] = await Promise.all([
    loadYamnet(modelDirectory),
    readFile(path.join(modelDirectory, "labels.json"), "utf8").then(
      (json) => JSON.parse(json) as string[],
    ),
  ]);
  const snoreIndex = labels.indexOf("Snoring");
  if (snoreIndex < 0) {
    yamnet.dispose();
    throw new Error('YAMNet class labels do not contain "Snoring"');
  }
  const features: Float32Array[] = [];
  const baselineScores: number[] = [];
  const targetLabels: number[] = [];
  const respiratoryTargetLabels: Array<number | null> = [];
  const windowSamples: SampledRow[] = [];
  let augmentedSnoreRecordings = 0;
  let augmentedSnoreWindows = 0;
  try {
    for (const [index, sample] of samples.entries()) {
      const inputSamples = await readTrainingWaveform(manifest, sample.row);
      if (inputSamples.length < WINDOW_SAMPLES)
        throw new Error(`audio is too short for YAMNet: ${sample.row.audio}`);
      const rowKey = `${sample.row.source}:${sample.row.subjectId}:${sample.row.audio}:${sample.row.startSeconds}`;
      const views: Array<{ samples: Float32Array; augmentation?: string }> = [
        { samples: inputSamples },
      ];
      if (sample.split === "train" && sample.row.label === "snore") {
        views.push({
          samples: augmentTrainSnore(inputSamples, rowKey).samples,
          augmentation: "gain-6-to-6db-plus-quiet-synthetic-ambient-noise",
        });
        augmentedSnoreRecordings++;
      }
      for (const view of views) {
        const windowCount =
          Math.floor(
            (view.samples.length - WINDOW_SAMPLES) / WINDOW_HOP_SAMPLES,
          ) + 1;
        const input = tf.tensor1d(view.samples);
        let output: tf.Tensor | tf.Tensor[] | undefined;
        try {
          output = yamnet.execute(input, ["Identity_1", "Identity"]);
          if (!Array.isArray(output) || output.length !== 2)
            throw new Error(
              "YAMNet did not return embeddings and class scores",
            );
          const [embeddingTensor, scoreTensor] = output;
          const [frameCount, dimensions] = embeddingTensor.shape;
          const [scoreFrameCount, classCount] = scoreTensor.shape;
          if (
            dimensions !== 1_024 ||
            frameCount < windowCount ||
            scoreFrameCount < windowCount ||
            classCount !== labels.length
          )
            throw new Error(
              `YAMNet output dimensions do not cover ${sample.row.audio}`,
            );
          const embeddingValues = embeddingTensor.dataSync();
          const scoreValues = scoreTensor.dataSync();
          for (let frame = 0; frame < windowCount; frame++) {
            const embeddingStart = frame * dimensions;
            const scoreStart = frame * classCount;
            features.push(
              Float32Array.from(
                embeddingValues.slice(
                  embeddingStart,
                  embeddingStart + dimensions,
                ),
              ),
            );
            baselineScores.push(scoreValues[scoreStart + snoreIndex]);
            targetLabels.push(sample.row.label === "snore" ? 1 : 0);
            const respiratoryTarget =
              sample.row.auxiliaryTargets?.respiratoryAcousticPattern;
            respiratoryTargetLabels.push(
              respiratoryTarget === undefined || respiratoryTarget === null
                ? null
                : respiratoryTarget
                  ? 1
                  : 0,
            );
            windowSamples.push({
              split: sample.split,
              row: {
                ...sample.row,
                startSeconds:
                  sample.row.startSeconds +
                  (frame * WINDOW_HOP_SAMPLES) / SAMPLE_RATE,
              },
            });
            if (view.augmentation) augmentedSnoreWindows++;
          }
        } finally {
          input.dispose();
          if (Array.isArray(output))
            output.forEach((tensor) => tensor.dispose());
          else output?.dispose();
        }
      }
      if ((index + 1) % 100 === 0 || index + 1 === samples.length)
        console.log(
          `YAMNet recordings: ${index + 1}/${samples.length}; windows: ${features.length}`,
        );
    }
  } finally {
    yamnet.dispose();
  }
  return {
    features,
    baselineScores,
    targetLabels,
    respiratoryTargetLabels,
    windowSamples,
    augmentationCounts: {
      snoreRecordings: augmentedSnoreRecordings,
      snoreWindows: augmentedSnoreWindows,
    },
  };
}

function assertSplitHasBothLabels(
  samples: SampledRow[],
  split: DatasetSplit,
  targetLabels?: number[],
) {
  const labels = new Set(
    samples.flatMap((sample, index) =>
      sample.split === split
        ? [
            targetLabels
              ? targetLabels[index]
              : sample.row.label === "snore"
                ? 1
                : 0,
          ]
        : [],
    ),
  );
  if (labels.size !== 2)
    throw new Error(
      `${split} split must contain both snore and other examples. Add more independent participant/recording groups or choose another --seed.`,
    );
}

function packedFeatures(
  features: Float32Array[],
  indexes: number[],
  mean: Float32Array,
  scale: Float32Array,
) {
  const output = new Float32Array(indexes.length * mean.length);
  for (let row = 0; row < indexes.length; row++) {
    const feature = features[indexes[row]];
    for (let column = 0; column < feature.length; column++)
      output[row * feature.length + column] =
        (feature[column] - mean[column]) / scale[column];
  }
  return tf.tensor2d(output, [indexes.length, mean.length]);
}

async function trainHead(
  features: Float32Array[],
  samples: SampledRow[],
  targetLabels: number[],
  seed: number,
  maxNegativePerPositive: number,
) {
  const indexesFor = (split: DatasetSplit) =>
    samples.flatMap((sample, index) => (sample.split === split ? [index] : []));
  const allTrainIndexes = indexesFor("train");
  const positiveTrainIndexes = allTrainIndexes.filter(
    (index) => targetLabels[index] === 1,
  );
  const negativeTrainIndexes = allTrainIndexes.filter(
    (index) => targetLabels[index] === 0,
  );
  const negativeLimit = Number.isFinite(maxNegativePerPositive)
    ? Math.floor(positiveTrainIndexes.length * maxNegativePerPositive)
    : negativeTrainIndexes.length;
  const selectedNegativeIndexes =
    negativeTrainIndexes.length <= negativeLimit
      ? negativeTrainIndexes
      : negativeTrainIndexes
          .sort((a, b) => {
            const rowKey = (index: number) => {
              const row = samples[index].row;
              return `${seed}:train-negative:${row.source}:${row.subjectId}:${row.audio}:${row.startSeconds}`;
            };
            return deterministicHash(rowKey(a)) - deterministicHash(rowKey(b));
          })
          .slice(0, negativeLimit);
  const trainIndexes = [...positiveTrainIndexes, ...selectedNegativeIndexes];
  const validationIndexes = indexesFor("validation");
  const testIndexes = indexesFor("test");
  for (const split of ["train", "validation", "test"] as const)
    assertSplitHasBothLabels(samples, split, targetLabels);
  const { mean, scale } = computeNormalization(features, trainIndexes);
  const trainX = packedFeatures(features, trainIndexes, mean, scale);
  const validationX = packedFeatures(features, validationIndexes, mean, scale);
  const trainY = tf.tensor2d(
    trainIndexes.map((index) => targetLabels[index]),
    [trainIndexes.length, 1],
  );
  const validationY = tf.tensor2d(
    validationIndexes.map((index) => targetLabels[index]),
    [validationIndexes.length, 1],
  );
  const input = tf.input({ shape: [mean.length] });
  const output = tf.layers
    .dense({
      units: 1,
      activation: "sigmoid",
      kernelInitializer: tf.initializers.glorotUniform({ seed }),
      kernelRegularizer: tf.regularizers.l2({ l2: 0.0001 }),
      biasInitializer: "zeros",
      name: "snore_probability",
    })
    .apply(input) as tf.SymbolicTensor;
  const classifier = tf.model({ inputs: input, outputs: output });
  const positiveCount = trainIndexes.filter(
    (index) => targetLabels[index] === 1,
  ).length;
  const negativeCount = trainIndexes.length - positiveCount;
  if (positiveCount === 0 || negativeCount === 0)
    throw new Error("training split must contain both classes");
  const positiveClassWeight = trainIndexes.length / (2 * positiveCount);
  const negativeClassWeight = trainIndexes.length / (2 * negativeCount);
  const balancedBinaryCrossentropy = (
    targets: tf.Tensor,
    predictions: tf.Tensor,
  ) =>
    tf.tidy(() => {
      const clipped = tf.clipByValue(predictions, 1e-7, 1 - 1e-7);
      const one = tf.scalar(1);
      const positiveLoss = targets.mul(tf.log(clipped));
      const negativeLoss = one.sub(targets).mul(tf.log(one.sub(clipped)));
      const perExampleLoss = positiveLoss.add(negativeLoss).neg();
      const weights = targets
        .mul(positiveClassWeight)
        .add(one.sub(targets).mul(negativeClassWeight));
      return tf.mean(perExampleLoss.mul(weights));
    });
  classifier.compile({
    optimizer: tf.train.adam(0.001),
    loss: balancedBinaryCrossentropy,
  });
  try {
    await classifier.fit(trainX, trainY, {
      epochs: 35,
      batchSize: 64,
      shuffle: true,
      validationData: [validationX, validationY],
      verbose: 0,
    });
    const [kernel, biasTensor] = classifier.layers[1].getWeights();
    const weights = numericArray(kernel);
    const bias = numericArray(biasTensor)[0];
    const validationScores = validationIndexes.map((index) =>
      predictLogistic(features[index], mean, scale, weights, bias),
    );
    const testScores = testIndexes.map((index) =>
      predictLogistic(features[index], mean, scale, weights, bias),
    );
    const validationLabels = validationIndexes.map(
      (index) => targetLabels[index],
    );
    const testLabels = testIndexes.map((index) => targetLabels[index]);
    const threshold = chooseF1Threshold(
      validationLabels,
      validationScores,
    ).threshold;
    const metrics = {
      validation: evaluateAtThreshold(
        validationLabels,
        validationScores,
        threshold,
      ),
      test: evaluateAtThreshold(testLabels, testScores, threshold),
    };
    classifier.dispose();
    return {
      mean: Array.from(mean),
      scale: Array.from(scale),
      weights: Array.from(weights),
      bias,
      threshold,
      metrics,
      classBalance: {
        trainPositiveWindows: positiveCount,
        trainNegativeWindows: negativeCount,
        unbalancedTrainNegativeWindows: negativeTrainIndexes.length,
        negativeWindowsDropped: negativeTrainIndexes.length - negativeCount,
        negativeToPositiveRatio: negativeCount / positiveCount,
        positiveWeight: positiveClassWeight,
        negativeWeight: negativeClassWeight,
      },
      splitCounts: {
        train: trainIndexes.length,
        validation: validationIndexes.length,
        test: testIndexes.length,
      },
      testIndexes,
    };
  } finally {
    trainX.dispose();
    validationX.dispose();
    trainY.dispose();
    validationY.dispose();
  }
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  const { samples, counts } = await sampleManifest(options.manifest, {
    seed: options.seed,
    maxPerSourceLabelSplit: options.limit,
  });
  if (samples.length < 12)
    throw new Error("not enough eligible labeled samples to train");
  for (const split of ["train", "validation", "test"] as const)
    assertSplitHasBothLabels(samples, split);
  console.log(
    `Manifest rows: ${counts.total}; uncertain: ${counts.uncertain}; weak held-out excluded: ${counts.weakHeldOutExcluded}; weak training downsampled: ${counts.weakTrainingDownsampled}; selected: ${counts.selected}`,
  );
  const {
    features,
    baselineScores,
    targetLabels,
    respiratoryTargetLabels,
    windowSamples,
    augmentationCounts,
  } = await extractFeatures(samples, options.manifest);
  const trained = await trainHead(
    features,
    windowSamples,
    targetLabels,
    options.seed,
    options.maxNegativePerPositive,
  );
  let respiratoryTrained: Awaited<ReturnType<typeof trainHead>> | null = null;
  let respiratoryMetrics:
    Awaited<ReturnType<typeof trainHead>>["metrics"] | null = null;
  if (options.format === "v5-clinical") {
    const respiratoryIndexes = respiratoryTargetLabels.flatMap(
      (label, index) => (label === null ? [] : [index]),
    );
    const respiratorySamples = respiratoryIndexes.map(
      (index) => windowSamples[index],
    );
    const respiratoryFeatures = respiratoryIndexes.map(
      (index) => features[index],
    );
    const labels = respiratoryIndexes.map(
      (index) => respiratoryTargetLabels[index]!,
    );
    if (respiratorySamples.length < 12)
      throw new Error(
        "v5-clinical requires at least 12 curated windows with respiratoryAcousticPattern labels",
      );
    for (const split of ["train", "validation", "test"] as const)
      assertSplitHasBothLabels(respiratorySamples, split, labels);
    respiratoryTrained = await trainHead(
      respiratoryFeatures,
      respiratorySamples,
      labels,
      options.seed + 1,
      options.maxNegativePerPositive,
    );
    respiratoryMetrics = respiratoryTrained.metrics;
  }
  const baselineTestScores = trained.testIndexes.map(
    (index) => baselineScores[index],
  );
  const metrics = {
    ...trained.metrics,
    yamnetWindowBaselineTest: evaluateAtThreshold(
      trained.testIndexes.map((index) => targetLabels[index]),
      baselineTestScores,
      YAMNET_BASELINE_THRESHOLD,
    ),
  };
  const esc50FoldAssignments = new Map<string, DatasetSplit>();
  for (const sample of samples) {
    if (sample.row.source !== "ESC-50") continue;
    const previous = esc50FoldAssignments.get(sample.row.subjectId);
    if (previous && previous !== sample.split)
      throw new Error(`ESC-50 group ${sample.row.subjectId} crossed splits`);
    esc50FoldAssignments.set(sample.row.subjectId, sample.split);
  }
  const sourceRows = new Map<
    string,
    {
      source: string;
      sourceUrl: string;
      license: string;
      rightsReference: string;
      selectedWindows: number;
    }
  >();
  for (const sample of windowSamples) {
    const key = `${sample.row.source}\u0000${sample.row.sourceUrl}\u0000${sample.row.license}\u0000${sample.row.rightsReference}`;
    const existing = sourceRows.get(key);
    if (existing) existing.selectedWindows++;
    else
      sourceRows.set(key, {
        source: sample.row.source,
        sourceUrl: sample.row.sourceUrl,
        license: sample.row.license,
        rightsReference: sample.row.rightsReference,
        selectedWindows: 1,
      });
  }
  const v4ModelArtifact = {
    format: "xrapa.yamnet-linear-head.v1",
    baseModel: "yamnet-tfjs-v1",
    embeddingNode: "Identity_1",
    embeddingDimensions: trained.weights.length,
    sampleRate: SAMPLE_RATE,
    windowSamples: WINDOW_SAMPLES,
    featureMean: trained.mean,
    featureScale: trained.scale,
    weights: trained.weights,
    bias: trained.bias,
    threshold: trained.threshold,
    training: {
      seed: options.seed,
      epochs: 35,
      weakLabelSamplingFraction: 0.35,
      augmentation: {
        trainOnly: true,
        augmentedSnoreRecordings: augmentationCounts.snoreRecordings,
        augmentedSnoreWindows: augmentationCounts.snoreWindows,
        gainDbRange: [-6, 6],
        syntheticAmbientNoiseRmsFraction: 0.01,
        note: "synthetic low-level ambient noise; no measured room-tone recording was supplied",
      },
      maxNegativePerPositive: options.maxNegativePerPositive,
      selectedExamples: trained.splitCounts,
      classBalance: trained.classBalance,
      groupAssignments: {
        ESC50FoldToSplit: Object.fromEntries(
          [...esc50FoldAssignments.entries()].sort(([a], [b]) =>
            a.localeCompare(b),
          ),
        ),
      },
      sources: [...sourceRows.values()],
      groupSplit:
        "source + subjectId; deterministic 70/15/15 train/validation/test; ESC-50 subjectId is fold-N",
    },
    metrics,
  };
  if (
    options.format === "v5-clinical" &&
    (!respiratoryTrained || !respiratoryMetrics)
  )
    throw new Error("v5-clinical respiratory head was not trained");
  const modelArtifact =
    options.format === "v5-clinical"
      ? {
          format: "xrapa.yamnet-multitask-linear-head.v1",
          modelVersion: "v5-clinical",
          baseModel: "yamnet-tfjs-v1",
          embeddingNode: "Identity_1",
          embeddingDimensions: trained.weights.length,
          sampleRate: SAMPLE_RATE,
          windowSamples: WINDOW_SAMPLES,
          outputs: {
            snore: {
              featureMean: trained.mean,
              featureScale: trained.scale,
              weights: trained.weights,
              bias: trained.bias,
              threshold: trained.threshold,
            },
            respiratoryAcousticPattern: {
              featureMean: respiratoryTrained!.mean,
              featureScale: respiratoryTrained!.scale,
              weights: respiratoryTrained!.weights,
              bias: respiratoryTrained!.bias,
              threshold: respiratoryTrained!.threshold,
              targetDefinition:
                "acoustic window aligned with reviewed PSG respiratory annotation; not a clinical apnea/hypopnea output",
            },
          },
          training: {
            ...v4ModelArtifact.training,
            snoreHeadClassBalance: trained.classBalance,
            respiratoryHeadClassBalance: respiratoryTrained!.classBalance,
            respiratoryHeadSplitCounts: respiratoryTrained!.splitCounts,
            groupSplit:
              "Both heads retain source + participant grouping; no window-level random split.",
          },
          metrics: {
            snore: metrics,
            respiratoryAcousticPattern: respiratoryMetrics,
          },
        }
      : v4ModelArtifact;
  const report = {
    format:
      options.format === "v5-clinical"
        ? "xrapa.v5-clinical-training-report.v1"
        : "xrapa.snore-training-report.v1",
    manifestRows: counts.total,
    uncertainRowsExcluded: counts.uncertain,
    weakValidationAndTestRowsExcluded: counts.weakHeldOutExcluded,
    weakTrainingRowsDownsampled: counts.weakTrainingDownsampled,
    selectedRows: counts.selected,
    selectedWindows:
      trained.splitCounts.train +
      trained.splitCounts.validation +
      trained.splitCounts.test,
    sourceRows: [...sourceRows.values()],
    classBalance: trained.classBalance,
    groupAssignments: {
      ESC50FoldToSplit: Object.fromEntries(
        [...esc50FoldAssignments.entries()].sort(([a], [b]) =>
          a.localeCompare(b),
        ),
      ),
    },
    splitCounts: trained.splitCounts,
    thresholdSelectedOnValidation: trained.threshold,
    metrics:
      options.format === "v5-clinical"
        ? { snore: metrics, respiratoryAcousticPattern: respiratoryMetrics }
        : metrics,
    auxiliaryRespiratoryWindows: respiratoryTargetLabels.filter(
      (label) => label !== null,
    ).length,
    modelArtifact: options.output,
    note: "Model artifact is not automatically deployed. Review data rights and held-out test performance first.",
  };
  await mkdir(path.dirname(options.output), { recursive: true });
  await mkdir(path.dirname(options.report), { recursive: true });
  const temporaryOutput = `${options.output}.tmp`;
  const temporaryReport = `${options.report}.tmp`;
  await writeFile(temporaryOutput, `${JSON.stringify(modelArtifact)}\n`);
  await writeFile(temporaryReport, `${JSON.stringify(report, null, 2)}\n`);
  await rename(temporaryOutput, options.output);
  await rename(temporaryReport, options.report);
  console.log(JSON.stringify(report.metrics, null, 2));
  console.log(`Wrote candidate head: ${options.output}`);
  console.log(`Wrote evaluation report: ${options.report}`);
}

main().catch((error: unknown) => {
  console.error(
    error instanceof Error ? (error.stack ?? error.message) : error,
  );
  process.exitCode = 1;
});
