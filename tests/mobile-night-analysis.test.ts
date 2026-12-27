import assert from "node:assert/strict";
import { test } from "node:test";
import { analyzeMobileNight } from "../src/lib/mobile-night-analysis";
import { parseYamnetHeadArtifact } from "../src/lib/snore-detection";
import type { AudioEncoderProvider } from "../src/lib/audio-encoder";
import { V62_SHA256 } from "../src/lib/rhythm-detection";
function pcm(n: number, value = 16384) {
  const a = new Uint8Array(n * 2);
  const v = new DataView(a.buffer);
  for (let i = 0; i < n; i++) v.setInt16(i * 2, value, true);
  return a;
}
async function* parts(a: Uint8Array, size: number) {
  for (let i = 0; i < a.length; i += size) yield a.subarray(i, i + size);
}
function yamnetHead() {
  const arr = (x: number) => new Array(1024).fill(x);
  return parseYamnetHeadArtifact({
    format: "xrapa.yamnet-linear-head.v1",
    baseModel: "yamnet-tfjs-v1",
    embeddingNode: "Identity_1",
    embeddingDimensions: 1024,
    featureMean: arr(0),
    featureScale: arr(1),
    weights: arr(0),
    bias: 3,
    threshold: 0.84,
  });
}
function backend(score = 0.1) {
  let calls = 0,
    disposed = false;
  const observed: number[] = [];
  const encoder: AudioEncoderProvider = {
    kind: "yamnet",
    embeddingDimensions: 1024,
    windowSamples: 15600,
    hopSamples: 7680,
    windowSeconds: 0.975,
    async encode(x) {
      calls++;
      assert.equal(x.length, 15600);
      observed.push(x[0], x.at(-1)!);
      return { embedding: new Float32Array(1024), snoreProbability: score };
    },
    dispose() {
      disposed = true;
    },
  };
  return {
    encoder,
    headArtifact: yamnetHead(),
    stats: () => ({ calls, disposed, observed }),
  };
}
test("mobile PCM chunk splits preserve overlapping windows and approved linear head", async () => {
  const p = pcm(15600 + 2 * 7680);
  const a = backend(),
    b = backend();
  const opts = { mode: "single-clip" as const, makeId: () => "e" };
  const whole = await analyzeMobileNight(parts(p, p.length), {
    ...opts,
    loadBackend: async () => a,
  });
  const split = await analyzeMobileNight(parts(p, 257), {
    ...opts,
    loadBackend: async () => b,
  });
  assert.equal(whole.status, "ready");
  assert.equal(split.status, "ready");
  assert.equal(split.coverage, 1);
  assert.deepEqual(split.samples, whole.samples);
  assert.deepEqual(split.samples[0], { second: 0, rms: 0.5, peak: 0.5 });
  assert.deepEqual(split.snoreEvents, whole.snoreEvents);
  assert.equal(whole.snoreEvents.length, 1);
  assert.equal(whole.snoreEvents[0].model, "approved-snore-head-v4");
  assert.equal(a.stats().calls, 3);
  assert.deepEqual(a.stats(), b.stats());
  assert.ok(a.stats().observed.every((x) => x === 0.5));
  assert.equal(a.stats().disposed, true);
});
test("mobile waits for inference before pulling next chunk; handles truncated PCM", async () => {
  const a = backend();
  let pulled = 0,
    release!: () => void;
  const first = new Promise<void>((r) => (release = r));
  const original = a.encoder.encode;
  a.encoder.encode = async (x) => {
    await first;
    return original(x);
  };
  async function* stream() {
    pulled++;
    yield pcm(15600);
    pulled++;
    yield new Uint8Array([0]);
  }
  const run = analyzeMobileNight(stream(), {
    loadBackend: async () => a,
    mode: "single-clip",
  });
  await new Promise((r) => setTimeout(r, 15));
  assert.equal(pulled, 1);
  release();
  const result = await run;
  assert.equal(pulled, 2);
  assert.equal(result.status, "incomplete");
  assert.equal(a.stats().disposed, true);
});
test("mobile exact AST supports partner-only metadata and does not change threshold", async () => {
  const headArtifact = parseYamnetHeadArtifact({
    format: "xrapa.audio-encoder-linear-head.v1",
    modelVersion: "v6.2-ast-finetuned",
    baseModel: "ast-audioset-finetuned",
    embeddingDimensions: 768,
    threshold: 0.84,
  });
  const encoder: AudioEncoderProvider = {
    kind: "onnx",
    embeddingDimensions: 768,
    windowSamples: 80000,
    hopSamples: 80000,
    windowSeconds: 5,
    modelSha256: V62_SHA256,
    async encode() {
      const e = new Float32Array(768);
      e[0] = 1;
      return { embedding: e, snoreProbability: 0.9 };
    },
    dispose() {},
  };
  const p = pcm(160000);
  const partner = await analyzeMobileNight(parts(p, 8192), {
    bedroomMode: "partner",
    loadBackend: async () => ({ encoder, headArtifact }),
    makeId: () => "p",
  });
  assert.equal(partner.status, "ready");
  assert.equal(partner.snoreEvents.length, 1);
  assert.equal(partner.snoreEvents[0].partnerEmbedding?.[0], 1);
  assert.ok(Math.abs(partner.snoreEvents[0].medianDbfs! + 6.020599913) < 1e-6);
  const solo = await analyzeMobileNight(parts(p, 8192), {
    loadBackend: async () => ({ encoder, headArtifact }),
    makeId: () => "p",
  });
  assert.equal(solo.snoreEvents[0].partnerEmbedding, undefined);
  const bad = await analyzeMobileNight(parts(p, 8192), {
    loadBackend: async () => ({
      encoder: { ...encoder, modelSha256: undefined },
      headArtifact,
    }),
  });
  assert.equal(bad.status, "unavailable");
});
test("mobile inference failure returns incomplete coverage and releases encoder", async () => {
  const a = backend();
  let count = 0;
  a.encoder.encode = async () => {
    if (++count === 2) throw Error("test");
    return { embedding: new Float32Array(1024), snoreProbability: 0.9 };
  };
  const r = await analyzeMobileNight(parts(pcm(15600 + 2 * 7680), 1000), {
    loadBackend: async () => a,
    expectedDurationSeconds: (15600 + 2 * 7680) / 16000,
  });
  assert.equal(r.status, "incomplete");
  assert.equal(r.coverage, 1 / 3);
  assert.equal(a.stats().disposed, true);
});
