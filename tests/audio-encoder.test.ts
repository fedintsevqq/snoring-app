import assert from "node:assert/strict";
import { test } from "node:test";
import {
  createAudioEncoderProvider,
  DEFAULT_AUDIO_ENCODER_CONFIG,
  probabilityFromLogit,
  V6_ONNX_ENCODER_CONFIG,
  YAMNET_SNORING_CLASS_INDEX,
  yamnetSnoreProbability,
} from "../src/lib/audio-encoder";

test("AST v6.2 uses non-overlapping five-second mono windows at 16 kHz", () => {
  assert.equal(V6_ONNX_ENCODER_CONFIG.kind, "onnx");
  if (V6_ONNX_ENCODER_CONFIG.kind !== "onnx") return;
  assert.equal(V6_ONNX_ENCODER_CONFIG.windowSeconds, 5);
  assert.equal(V6_ONNX_ENCODER_CONFIG.hopSeconds, 5);
  assert.equal(V6_ONNX_ENCODER_CONFIG.sampleRate ?? 16_000, 16_000);
  assert.equal(V6_ONNX_ENCODER_CONFIG.inputName, "waveform");
  assert.equal(V6_ONNX_ENCODER_CONFIG.outputName, "embedding");
  assert.equal(V6_ONNX_ENCODER_CONFIG.logitsOutputName, "logits");
  assert.equal(V6_ONNX_ENCODER_CONFIG.embeddingDimensions, 768);
});

test("YAMNet requires TensorFlow only when its fallback encoder is selected", async () => {
  await assert.rejects(
    createAudioEncoderProvider(null, DEFAULT_AUDIO_ENCODER_CONFIG),
    /TensorFlow runtime is required/,
  );
});

test("YAMNet fallback reads a finite snoring class probability", () => {
  const scores = new Float32Array(521);
  scores[YAMNET_SNORING_CLASS_INDEX] = 0.91;
  assert.ok(Math.abs(yamnetSnoreProbability(scores) - 0.91) < 1e-6);
  assert.throws(
    () => yamnetSnoreProbability(new Float32Array(38)),
    /invalid snoring score/,
  );
  scores[YAMNET_SNORING_CLASS_INDEX] = Number.NaN;
  assert.throws(() => yamnetSnoreProbability(scores), /invalid snoring score/);
});

test("AST classifier converts ONNX logits to a stable probability", () => {
  assert.equal(probabilityFromLogit(0), 0.5);
  const calibratedLogit = Math.log(0.84 / (1 - 0.84));
  assert.ok(Math.abs(probabilityFromLogit(calibratedLogit) - 0.84) < 1e-12);
  assert.ok(probabilityFromLogit(1_000) < 1);
  assert.ok(probabilityFromLogit(-1_000) > 0);
  assert.throws(() => probabilityFromLogit(Number.NaN), /non-finite/);
});
