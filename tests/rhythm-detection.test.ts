import assert from "node:assert/strict";
import { test } from "node:test";
import {
  highLowEnergyRatio,
  RhythmRolling,
  probeRhythm,
  loadRhythm,
  isExactRhythmBase,
  V62_SHA256,
  dbfs,
} from "../src/lib/rhythm-detection";
import { AstSnoreHysteresisTracker } from "../src/lib/snore-detection";
import type { SnoreEvent } from "../src/lib/recordings";

test("exact 80k Hann DFT band ratios agree with synthetic NumPy golden", () => {
  const wave = Float32Array.from(
    { length: 80000 },
    (_, i) =>
      Math.sin((2 * Math.PI * 200 * i) / 16000) * 0.4 +
      Math.sin((2 * Math.PI * 1600 * i) / 16000) * 0.2,
  );
  assert.ok(Math.abs(highLowEnergyRatio(wave) - 0.25) < 1e-6);
  assert.equal(highLowEnergyRatio(new Float32Array(80000)), 0);
});

test("rhythm emits only after twelve contiguous windows, rolls and resets", () => {
  const rolling = new RhythmRolling(),
    wave = new Float32Array(80000),
    emb = new Float32Array(768);
  emb[0] = 1;
  for (let i = 0; i < 11; i++)
    assert.equal(rolling.add(i * 80000, wave, emb, 0.25), undefined);
  const a = rolling.add(11 * 80000, wave, emb, 0.25)!;
  assert.equal(a.length, 12 * 772);
  assert.equal(a[768], 0.25);
  assert.equal(a[769], 0);
  assert.equal(a[11 * 772 + 769], 55);
  assert.equal(a[11 * 772 + 770], 0);
  assert.equal(a[11 * 772 + 771], 0);
  const b = rolling.add(12 * 80000, wave, emb, 0.5)!;
  assert.equal(b[769], 0);
  assert.equal(b[11 * 772 + 768], 0.5);
  assert.equal(b[11 * 772 + 769], 55);
  assert.equal(rolling.add(14 * 80000, wave, emb, 0.5), undefined);
  for (let i = 15; i < 25; i++)
    assert.equal(rolling.add(i * 80000, wave, emb, 0.5), undefined);
  assert.ok(rolling.add(25 * 80000, wave, emb, 0.5));
});

test("optional rhythm missing asset does not load ORT or GET", async () => {
  const methods: string[] = [];
  const request = (async (_: RequestInfo | URL, init?: RequestInit) => {
    methods.push(init?.method ?? "GET");
    return new Response(null, { status: 404 });
  }) as typeof fetch;
  assert.equal(await probeRhythm("http://localhost", request), false);
  assert.equal(await loadRhythm("http://localhost", request, true), null);
  assert.deepEqual(methods, ["HEAD", "HEAD"]);
});

test("optional rhythm absent at build never calls HTTP", async () => {
  let calls = 0;
  const request = (async () => {
    calls++;
    throw new Error("unexpected request");
  }) as typeof fetch;
  assert.equal(await loadRhythm("http://localhost", request, false), null);
  const old = process.env.NEXT_PUBLIC_SNORE_RHYTHM_V72_PRESENT;
  try {
    process.env.NEXT_PUBLIC_SNORE_RHYTHM_V72_PRESENT = "0";
    assert.equal(await loadRhythm("http://localhost", request), null);
  } finally {
    if (old === undefined)
      delete process.env.NEXT_PUBLIC_SNORE_RHYTHM_V72_PRESENT;
    else process.env.NEXT_PUBLIC_SNORE_RHYTHM_V72_PRESENT = old;
  }
  assert.equal(calls, 0);
});

test("rhythm and partner capture require true pinned v6.2 AST model", () => {
  const valid = {
    kind: "onnx",
    embeddingDimensions: 768,
    windowSamples: 80000,
    hopSamples: 80000,
    modelSha256: V62_SHA256,
  };
  assert.equal(isExactRhythmBase(valid, "v6.2", "onnx-logits", true), true);
  assert.equal(
    isExactRhythmBase(
      { ...valid, modelSha256: undefined },
      "v6.2",
      "onnx-logits",
      true,
    ),
    false,
  );
  assert.equal(
    isExactRhythmBase(
      { ...valid, kind: "yamnet" },
      "v6.2",
      "onnx-logits",
      true,
    ),
    false,
  );
  assert.equal(isExactRhythmBase(valid, "v6.2", "onnx-logits", false), false);
});

test("partner metadata averages unit embeddings and uses median measured level", () => {
  const events: SnoreEvent[] = [];
  const tracker = new AstSnoreHysteresisTracker(
    (e) => events.push(e),
    0.84,
    5,
    () => "a",
    "v6.2",
    true,
  );
  const a = new Float32Array(768),
    b = new Float32Array(768);
  a[0] = 2;
  b[1] = 3;
  tracker.add(0.9, 0, a, -30);
  tracker.add(0.9, 5, b, -10);
  tracker.add(0.85, 10, a, -20);
  assert.equal(events.at(-1)?.medianDbfs, -20);
  assert.ok(
    Math.abs(events.at(-1)!.partnerEmbedding![0] - 2 / Math.sqrt(5)) < 1e-6,
  );
  assert.ok(
    Math.abs(events.at(-1)!.partnerEmbedding![1] - 1 / Math.sqrt(5)) < 1e-6,
  );
  assert.equal(dbfs(new Float32Array(10).fill(0.1)).toFixed(4), "-20.0000");
  const solo: SnoreEvent[] = [];
  const s = new AstSnoreHysteresisTracker(
    (e) => solo.push(e),
    0.84,
    5,
    () => "s",
  );
  s.add(0.9, 0, a, -20);
  s.add(0.9, 5, b, -10);
  assert.equal(solo[0].partnerEmbedding, undefined);
  assert.equal(solo[0].medianDbfs, undefined);
});
