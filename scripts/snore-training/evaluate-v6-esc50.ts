#!/usr/bin/env node
import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import process from "node:process";
import * as ort from "onnxruntime-web";
import { decodeWave, resampleWaveToTrainingRate } from "./core";

const RATE = 16_000;
const WINDOW_SAMPLES = 5 * RATE;
const HELD_OUT_FOLD = "3";

type Esc50Row = {
  filename: string;
  fold: string;
  category: string;
};

function parseCsvLine(line: string): string[] {
  const values: string[] = [];
  let value = "";
  let quoted = false;
  for (let index = 0; index < line.length; index++) {
    const character = line[index];
    if (character === '"') {
      if (quoted && line[index + 1] === '"') {
        value += '"';
        index++;
      } else quoted = !quoted;
    } else if (character === "," && !quoted) {
      values.push(value);
      value = "";
    } else value += character;
  }
  if (quoted)
    throw new Error("ESC-50 metadata contains an unterminated CSV quote");
  values.push(value);
  return values;
}

function parseMetadata(text: string): Esc50Row[] {
  const lines = text.split(/\r?\n/).filter(Boolean);
  if (!lines.length) throw new Error("ESC-50 metadata is empty");
  const header = parseCsvLine(lines[0]);
  const column = (name: string) => {
    const index = header.indexOf(name);
    if (index < 0) throw new Error(`ESC-50 metadata is missing ${name}`);
    return index;
  };
  const filename = column("filename");
  const fold = column("fold");
  const category = column("category");
  return lines.slice(1).map((line) => {
    const fields = parseCsvLine(line);
    return {
      filename: fields[filename],
      fold: fields[fold],
      category: fields[category],
    };
  });
}

function fixedWindow(wave: Float32Array) {
  const samples = new Float32Array(WINDOW_SAMPLES);
  if (wave.length >= WINDOW_SAMPLES) {
    const start = Math.floor((wave.length - WINDOW_SAMPLES) / 2);
    samples.set(wave.subarray(start, start + WINDOW_SAMPLES));
  } else samples.set(wave);
  return samples;
}

function probabilityFromLogit(logit: number) {
  const bounded = Math.max(-30, Math.min(30, logit));
  return 1 / (1 + Math.exp(-bounded));
}

function deterministicRank(filename: string) {
  return createHash("sha256").update(`ast-v6-esc50:${filename}`).digest("hex");
}

async function main() {
  const dataRoot = path.resolve(
    process.argv[2] ?? "training-data/external-test/esc50-repo",
  );
  const modelPath = path.resolve(
    process.argv[3] ?? "public/models/snore-ast-v6.onnx",
  );
  const headPath = path.resolve(
    process.argv[4] ?? "public/models/snore-ast-v6-head.json",
  );
  const reportPath = path.resolve(
    process.argv[5] ?? "training-artifacts/snore-v6-esc50-fold3.json",
  );
  const manifestPath = path.resolve(
    process.argv[6] ?? "training-data/approved/manifest-v5-clinical.jsonl",
  );
  const requestedPerCategory = Number(process.env.AST_EVAL_PER_CATEGORY ?? 0);
  if (!Number.isInteger(requestedPerCategory) || requestedPerCategory < 0)
    throw new Error(
      "AST_EVAL_PER_CATEGORY must be zero or a positive integer.",
    );
  const [metadataText, manifestText, headText, modelBuffer, provenance] =
    await Promise.all([
      readFile(path.join(dataRoot, "meta/esc50.csv"), "utf8"),
      readFile(manifestPath, "utf8"),
      readFile(headPath, "utf8"),
      readFile(modelPath),
      readFile("training-data/approved/esc50-provenance.txt", "utf8"),
    ]);

  const head = JSON.parse(headText) as {
    format?: string;
    modelVersion?: string;
    baseModel?: string;
    sampleRate?: number;
    windowSeconds?: number;
    outputs?: { snore?: { threshold?: number } };
  };
  if (
    head.format !== "xrapa.audio-encoder-linear-head.v1" ||
    head.baseModel !== "ast-audioset-finetuned" ||
    head.sampleRate !== RATE ||
    head.windowSeconds !== 5
  )
    throw new Error("The v6.2 head has an unsupported model contract.");
  const threshold = head.outputs?.snore?.threshold;
  if (
    typeof threshold !== "number" ||
    !Number.isFinite(threshold) ||
    threshold < 0 ||
    threshold > 1
  )
    throw new Error("The v6.2 head does not provide a valid snore threshold.");

  // Fold 3 is reserved outside the manifest used to train this candidate.
  const manifestRows = manifestText
    .split(/\r?\n/)
    .filter(Boolean)
    .map((line) => JSON.parse(line) as { source?: string; subjectId?: string });
  if (
    manifestRows.some(
      (row) =>
        row.source === "ESC-50" && row.subjectId === `fold-${HELD_OUT_FOLD}`,
    )
  )
    throw new Error(
      "ESC-50 fold 3 appears in the training manifest; refusing a contaminated holdout.",
    );
  if (
    !/Included: 1,960 non-snoring clips only; 40 category=snoring clips excluded\./.test(
      provenance,
    )
  )
    throw new Error(
      "ESC-50 provenance does not match the expected snoring-excluded corpus.",
    );

  const fullHoldout = parseMetadata(metadataText)
    .filter((row) => row.fold === HELD_OUT_FOLD && row.category !== "snoring")
    .sort((left, right) => left.filename.localeCompare(right.filename));
  const clips = requestedPerCategory
    ? [...Map.groupBy(fullHoldout, (row) => row.category).values()].flatMap(
        (categoryRows) =>
          [...categoryRows]
            .sort((left, right) =>
              deterministicRank(left.filename).localeCompare(
                deterministicRank(right.filename),
              ),
            )
            .slice(0, requestedPerCategory),
      )
    : fullHoldout;
  if (clips.length === 0)
    throw new Error("No non-snoring clips found in held-out fold 3.");
  const modelDigest = createHash("sha256").update(modelBuffer).digest("hex");
  const modelData = modelBuffer.buffer.slice(
    modelBuffer.byteOffset,
    modelBuffer.byteOffset + modelBuffer.byteLength,
  );
  const session = await ort.InferenceSession.create(modelData, {
    executionProviders: ["wasm"],
  });
  if (
    !session.inputNames.includes("waveform") ||
    !session.outputNames.includes("logits")
  ) {
    await session.release();
    throw new Error(
      "AST ONNX model is missing waveform/logits inputs or outputs.",
    );
  }

  const scored: { filename: string; category: string; score: number }[] = [];
  try {
    for (const [index, clip] of clips.entries()) {
      const wave = decodeWave(
        await readFile(path.join(dataRoot, "audio", clip.filename)),
      );
      const samples = fixedWindow(resampleWaveToTrainingRate(wave));
      const input = new ort.Tensor("float32", samples, [1, WINDOW_SAMPLES]);
      try {
        const outputs = await session.run({ waveform: input }, ["logits"]);
        const logits = outputs.logits;
        if (!logits || logits.dims.length !== 1 || logits.dims[0] !== 1)
          throw new Error(
            `AST returned unexpected logits for ${clip.filename}`,
          );
        const logit = Number(logits.data[0]);
        if (!Number.isFinite(logit))
          throw new Error(
            `AST returned a non-finite logit for ${clip.filename}`,
          );
        scored.push({
          filename: clip.filename,
          category: clip.category,
          score: probabilityFromLogit(logit),
        });
      } finally {
        input.dispose();
      }
      if ((index + 1) % 25 === 0 || index + 1 === clips.length)
        console.log(`AST inference: ${index + 1}/${clips.length}`);
    }
  } finally {
    await session.release();
  }

  const falsePositives = scored.filter((row) => row.score >= threshold);
  const byCategory = Object.fromEntries(
    [...new Set(scored.map((row) => row.category))].sort().map((category) => {
      const rows = scored.filter((row) => row.category === category);
      const detections = rows.filter((row) => row.score >= threshold).length;
      return [
        category,
        {
          clips: rows.length,
          falsePositiveClips: detections,
          falsePositiveClipRate: detections / rows.length,
          medianScore: [...rows.map((row) => row.score).sort((a, b) => a - b)][
            Math.floor(rows.length / 2)
          ],
        },
      ];
    }),
  );
  const report = {
    format: "xrapa.ast-v6-esc50-holdout-report.v1",
    mode: "inference-only; no training or threshold tuning was performed",
    model: {
      version: head.modelVersion,
      sha256: modelDigest,
      headSha256: createHash("sha256").update(headText).digest("hex"),
      threshold,
    },
    dataset: {
      name: "ESC-50",
      heldOutFold: HELD_OUT_FOLD,
      clips: scored.length,
      fullHeldOutClips: fullHoldout.length,
      samplePerCategory: requestedPerCategory || null,
      categories: new Set(scored.map((row) => row.category)).size,
      positiveSnoringClipsExcludedByProvenance: 8,
      truth:
        "negative-only; estimates false-positive behavior only, not snore recall",
    },
    metrics: {
      falsePositiveClips: falsePositives.length,
      negativeClips: scored.length,
      falsePositiveClipRate: falsePositives.length / scored.length,
      naiveIidFalsePositiveRateUpper95IfZero:
        falsePositives.length === 0 ? 1 - 0.05 ** (1 / scored.length) : null,
      threshold,
      byCategory,
    },
    methodology: {
      preprocessing:
        "decode PCM WAV to mono, low-pass, resample to 16 kHz, center-crop or zero-pad to 5 seconds",
      score: "sigmoid of the ONNX logits output",
      caveats: [
        "This is an environmental-noise proxy benchmark, not a clinical or home-recording validation.",
        "A zero false-positive result includes a naive IID upper bound; clips may be correlated, so it is not a formal population confidence interval.",
        ...(requestedPerCategory
          ? [
              `Only ${requestedPerCategory} deterministic hash-selected clips/category were evaluated; use the exhaustive mode for a full-fold result.`,
            ]
          : []),
        "ESC-50 fold 3 contains no positive snoring examples in this approved corpus; recall cannot be computed.",
        "The report assesses one five-second score per clip, not app episode-level gating.",
        "The threshold is read from the shipped head and is not tuned on this holdout.",
      ],
    },
    scoredClips: scored,
  };
  await mkdir(path.dirname(reportPath), { recursive: true });
  await writeFile(reportPath, `${JSON.stringify(report, null, 2)}\n`);
  console.log(JSON.stringify(report.metrics, null, 2));
  console.log(`Wrote holdout report: ${reportPath}`);
}

main().catch((error: unknown) => {
  console.error(
    error instanceof Error ? (error.stack ?? error.message) : error,
  );
  process.exitCode = 1;
});
