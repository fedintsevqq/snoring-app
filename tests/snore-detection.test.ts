import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { createServer } from "node:http";
import { basename, join } from "node:path";
import { test } from "node:test";
import {
  YAMNET_SNORING_CLASS_INDEX,
  DEFAULT_AUDIO_ENCODER_CONFIG,
  V6_ONNX_ENCODER_CONFIG,
  type AudioEncoderConfig,
} from "../src/lib/audio-encoder";
import {
  AstSnoreHysteresisTracker,
  hasV6OnnxBundle,
  selectAudioBackend,
  V62_HEAD_SHA256,
  isValidModelScore,
  parseYamnetHeadArtifact,
  resolveActiveSnoreThreshold,
  scoreSnoreEmbedding,
  SnoreEventTracker,
  startWorkletPort,
  StreamingResampler,
  YAMNET_HOP_SAMPLES,
  YAMNET_RATE,
  YAMNET_SCORE_THRESHOLD,
  YAMNET_WINDOW_SAMPLES,
} from "../src/lib/snore-detection";

test("streaming resampler keeps phase continuous across audio worklet blocks", () => {
  const sourceRate = 48_000;
  const input = Float32Array.from(
    { length: sourceRate },
    (_, index) => index / sourceRate,
  );
  const oneBlock = new StreamingResampler(sourceRate);
  const expected = oneBlock.process(input);
  const splitBlock = new StreamingResampler(sourceRate);
  const first = splitBlock.process(input.slice(0, 17_003));
  const second = splitBlock.process(input.slice(17_003));
  const actual = Float32Array.from([...first, ...second]);

  assert.equal(actual.length, YAMNET_RATE);
  assert.deepEqual(actual, expected);
  assert.ok(Math.abs(actual[1] - 3 / sourceRate) < 1e-7);
});

test("streaming resampling is identical regardless of worklet block boundaries", () => {
  const input = Float32Array.from({ length: 20_000 }, (_, index) =>
    Math.sin(index / 31),
  );
  for (const sourceRate of [8_000, 44_100, 48_000, 96_000]) {
    const wholeStream = new StreamingResampler(sourceRate).process(input);
    const chunkedResampler = new StreamingResampler(sourceRate);
    const output: number[] = [];
    for (let offset = 0; offset < input.length; offset += 127)
      output.push(
        ...chunkedResampler.process(input.slice(offset, offset + 127)),
      );
    assert.deepEqual(
      Float32Array.from(output),
      wholeStream,
      `sample values at ${sourceRate} Hz must not depend on where worklet blocks split`,
    );
  }
});

test("event tracker requires consecutive windows and merges one sound into one marker", () => {
  const events: Array<{
    id: string;
    startSecond: number;
    endSecond: number;
    score: number;
    model: string;
  }> = [];
  let nextId = 0;
  const tracker = new SnoreEventTracker(
    (event) => events.push(event),
    YAMNET_SCORE_THRESHOLD,
    () => `event-${++nextId}`,
  );
  const hopSeconds = YAMNET_HOP_SAMPLES / YAMNET_RATE;

  tracker.add(0.8, 0);
  tracker.add(0.86, hopSeconds);
  tracker.add(0.92, hopSeconds * 2);
  tracker.add(0.1, hopSeconds * 3);
  assert.equal(events.length, 0, "one quiet window should not split a sound");
  tracker.add(0.1, hopSeconds * 4);

  assert.equal(events.length, 1);
  assert.equal(events[0].startSecond, hopSeconds);
  assert.equal(events[0].score, 0.92);
  assert.equal(events[0].model, "approved-snore-head-v4");
  assert.ok(events[0].endSecond > events[0].startSecond);
  assert.equal(YAMNET_WINDOW_SAMPLES, 15_600);
});

test("missing or inaccessible local v6 assets quietly select the fallback detector", async () => {
  const missingBundle = await hasV6OnnxBundle(
    "https://demo.example",
    async (input) =>
      new Response(null, {
        status: new URL(input as URL).pathname.endsWith(".onnx") ? 404 : 200,
      }),
  );
  assert.equal(missingBundle, false);

  const inaccessibleBundle = await hasV6OnnxBundle(
    "https://demo.example",
    async () => {
      throw new Error("network unavailable");
    },
  );
  assert.equal(inaccessibleBundle, false);

  const completeBundle = await hasV6OnnxBundle(
    "https://demo.example",
    async () => new Response(null, { status: 200 }),
  );
  assert.equal(completeBundle, true);
});

test("calibrated head threshold is the default unless a user or personal threshold overrides it", () => {
  assert.equal(YAMNET_SCORE_THRESHOLD, 0.84);
  assert.equal(resolveActiveSnoreThreshold(0.84, 0.95), 0.95);
  assert.equal(resolveActiveSnoreThreshold(0.72, 0.95), 0.72);
  assert.equal(resolveActiveSnoreThreshold(0.84, 0.95, 0.68), 0.68);
  assert.equal(resolveActiveSnoreThreshold(0.84), 0.84);
});

test("model confidence values must be finite probabilities before marking inference complete", () => {
  assert.equal(isValidModelScore(0), true);
  assert.equal(isValidModelScore(1), true);
  assert.equal(isValidModelScore(Number.NaN), false);
  assert.equal(isValidModelScore(Number.POSITIVE_INFINITY), false);
  assert.equal(isValidModelScore(-0.01), false);
  assert.equal(isValidModelScore(1.01), false);
});

test("v4 linear head scores normalized YAMNet embeddings", () => {
  const score = scoreSnoreEmbedding([2, 1], {
    format: "xrapa.yamnet-linear-head.v1",
    baseModel: "yamnet-tfjs-v1",
    embeddingNode: "Identity_1",
    embeddingDimensions: 2,
    featureMean: [1, 0],
    featureScale: [1, 2],
    weights: [1, 2],
    bias: -0.5,
  });
  assert.ok(Math.abs(score - 1 / (1 + Math.exp(-1.5))) < 1e-12);
  assert.throws(
    () =>
      scoreSnoreEmbedding([1], {
        format: "xrapa.yamnet-linear-head.v1",
        baseModel: "yamnet-tfjs-v1",
        embeddingNode: "Identity_1",
        embeddingDimensions: 2,
        featureMean: [0, 0],
        featureScale: [1, 1],
        weights: [1, 1],
        bias: 0,
      }),
    /неверные размеры признаков/,
  );
});

test("YAMNet head parser retains its calibrated threshold without bundling trained weights", () => {
  const head = {
    format: "xrapa.yamnet-linear-head.v1",
    baseModel: "yamnet-tfjs-v1",
    embeddingNode: "Identity_1",
    embeddingDimensions: 1_024,
    featureMean: Array.from({ length: 1_024 }, () => 0),
    featureScale: Array.from({ length: 1_024 }, () => 1),
    weights: Array.from({ length: 1_024 }, () => 0),
    bias: 0,
    threshold: 0.95,
  };
  const parsed = parseYamnetHeadArtifact(head);
  const score = scoreSnoreEmbedding(new Float32Array(1_024), parsed.snore!);
  assert.equal(isValidModelScore(score), true);
  assert.equal(parsed.threshold, 0.95);
  assert.equal(YAMNET_SCORE_THRESHOLD, 0.84);
});

test("head parser accepts the v5 dual-output artifact while preserving the v4 adapter", () => {
  const output = {
    featureMean: Array.from({ length: 1_024 }, () => 0),
    featureScale: Array.from({ length: 1_024 }, () => 1),
    weights: Array.from({ length: 1_024 }, () => 0),
    bias: 0,
    threshold: 0.6,
  };
  const common = {
    baseModel: "yamnet-tfjs-v1",
    embeddingNode: "Identity_1",
    embeddingDimensions: 1_024,
  };
  const loaded = parseYamnetHeadArtifact({
    ...common,
    format: "xrapa.yamnet-multitask-linear-head.v1",
    modelVersion: "v5-clinical",
    outputs: { snore: output, respiratoryAcousticPattern: output },
  });
  assert.equal(loaded.modelVersion, "v5-clinical");
  assert.equal(loaded.threshold, 0.6);
  assert.ok(loaded.respiratoryAcousticPattern);
  assert.ok(loaded.snore);
  assert.equal(scoreSnoreEmbedding(new Float32Array(1_024), loaded.snore), 0.5);
  assert.throws(
    () =>
      parseYamnetHeadArtifact({
        ...common,
        format: "xrapa.yamnet-multitask-linear-head.v1",
        modelVersion: "v5-clinical",
        outputs: {
          snore: output,
          respiratoryAcousticPattern: { ...output, threshold: 2 },
        },
      }),
    /некорректные веса/,
  );
});

test("v6.2 head uses the calibrated threshold and ONNX logits as the score source", () => {
  const parsed = parseYamnetHeadArtifact({
    format: "xrapa.audio-encoder-linear-head.v1",
    modelVersion: "v6.2-ast-finetuned",
    baseModel: "ast-audioset-finetuned",
    embeddingDimensions: 768,
    windowSeconds: 5,
    sampleRate: 16_000,
    outputs: { snore: { threshold: 0.84 } },
  });
  assert.equal(parsed.modelVersion, "v6.2");
  assert.equal(parsed.embeddingDimensions, 768);
  assert.equal(parsed.threshold, 0.84);
  assert.equal(parsed.scoreSource, "onnx-logits");
  assert.equal(parsed.snore, null);
  assert.equal(parsed.respiratoryAcousticPattern, null);

  const defaultThreshold = parseYamnetHeadArtifact({
    format: "xrapa.audio-encoder-linear-head.v1",
    modelVersion: "v6.2",
    baseModel: "ast-audioset-finetuned",
    embeddingDimensions: 768,
  });
  assert.equal(defaultThreshold.threshold, 0.84);
  assert.throws(
    () =>
      parseYamnetHeadArtifact({
        format: "xrapa.audio-encoder-linear-head.v1",
        modelVersion: "v6.2",
        baseModel: "ast-audioset-finetuned",
        embeddingDimensions: 768,
        threshold: 1.2,
      }),
    /неверный порог/,
  );
});

test("AST hysteresis requires two strong adjacent windows and holds events at 80% threshold", () => {
  const events: Array<{ id: string; startSecond: number; endSecond: number }> =
    [];
  const tracker = new AstSnoreHysteresisTracker(
    (event) => events.push(event),
    0.84,
    5,
    () => "ast-event",
  );
  tracker.add(0.95, 0);
  assert.equal(
    events.length,
    0,
    "an isolated strong window must not create an event",
  );
  tracker.add(0.84, 5);
  assert.equal(events.length, 1);
  assert.deepEqual(events[0], {
    id: "ast-event",
    startSecond: 0,
    endSecond: 10,
    score: 0.95,
    model: "v6.2",
  });
  tracker.add(0.68, 10);
  assert.equal(events.at(-1)?.endSecond, 15);
  tracker.add(0.67, 15);
  tracker.flush();
  assert.equal(events.length, 2);
  assert.equal(events.at(-1)?.endSecond, 15);
});

test("event tracker ignores scores outside the model probability range", () => {
  const events: Array<{ startSecond: number; endSecond: number }> = [];
  const tracker = new SnoreEventTracker((event) => events.push(event));

  tracker.add(1.2, 0);
  tracker.add(1.1, 0.48);
  tracker.add(-0.1, 0.96);
  tracker.flush();

  assert.deepEqual(events, []);
});

test("event tracker rejects negative relative offsets before they reach persistence", () => {
  const events: Array<{ startSecond: number; endSecond: number }> = [];
  const tracker = new SnoreEventTracker((event) => events.push(event));

  tracker.add(0.8, -1);
  tracker.add(0.9, -0.52);
  tracker.flush();

  assert.deepEqual(events, []);
});

test("event tracker closes a marker across a missing inference interval", () => {
  const events: Array<{ startSecond: number; endSecond: number }> = [];
  const tracker = new SnoreEventTracker((event) => events.push(event), 0.3);
  tracker.add(0.42, 0);
  tracker.add(0.42, 0.48);
  tracker.add(0.42, 0.96);
  tracker.add(0.42, 5);
  tracker.add(0.42, 5.48);
  tracker.flush();

  assert.equal(events.length, 2);
  assert.ok(events[0].endSecond < 3);
  assert.ok(events[1].startSecond >= 5);
});

test("worklet port startup failure removes its listener and cleans the audio graph", () => {
  class MockPort extends EventTarget {
    closeCount = 0;
    start() {
      throw new Error("simulated port start failure");
    }
    close() {
      this.closeCount += 1;
    }
  }
  const port = new MockPort();
  let messages = 0;
  let cleanups = 0;
  const worklet = { port } as unknown as AudioWorkletNode;
  const onMessage = () => messages++;

  assert.throws(
    () => startWorkletPort(worklet, onMessage, () => cleanups++),
    /simulated port start failure/,
  );
  port.dispatchEvent(new MessageEvent("message", { data: new Float32Array() }));
  assert.equal(
    messages,
    0,
    "the failed port must not retain its message listener",
  );
  assert.equal(port.closeCount, 1);
  assert.equal(cleanups, 1);
});

test("bundled YAMNet runs locally and returns the expected sound-class scores", async () => {
  const directory = join(process.cwd(), "public", "models", "yamnet");
  const server = createServer(async (request, response) => {
    try {
      const file = basename(
        new URL(request.url ?? "/", "http://localhost").pathname,
      );
      const data = await readFile(join(directory, file));
      response.setHeader(
        "Content-Type",
        file.endsWith(".json")
          ? "application/json"
          : "application/octet-stream",
      );
      response.end(data);
    } catch {
      response.statusCode = 404;
      response.end();
    }
  });
  server.listen(0, "127.0.0.1");
  await new Promise<void>((resolve, reject) => {
    server.once("listening", resolve);
    server.once("error", reject);
  });
  try {
    const tf = await import("@tensorflow/tfjs");
    await tf.setBackend("cpu");
    await tf.ready();
    const address = server.address();
    assert.ok(address && typeof address !== "string");
    const model = await tf.loadGraphModel(
      `http://127.0.0.1:${address.port}/model.json`,
    );
    const input = tf.zeros([YAMNET_WINDOW_SAMPLES]);
    const output = model.execute(input, ["Identity_1", "Identity"]);
    assert.ok(Array.isArray(output));
    const [embedding, scores] = output;
    assert.deepEqual(embedding.shape, [1, 1_024]);
    assert.deepEqual(scores.shape, [1, 521]);
    const values = await scores.data();
    const labels = JSON.parse(
      await readFile(join(directory, "labels.json"), "utf8"),
    ) as string[];
    const snoring = labels.indexOf("Snoring");
    assert.ok(snoring >= 0);
    assert.equal(YAMNET_SNORING_CLASS_INDEX, snoring);
    assert.ok(values.every(Number.isFinite));
    assert.ok(values[snoring] < YAMNET_SCORE_THRESHOLD);
    input.dispose();
    output.forEach((tensor) => tensor.dispose());
    model.dispose();
  } finally {
    await new Promise<void>((resolve, reject) =>
      server.close((error) => (error ? reject(error) : resolve())),
    );
  }
});

test("bundled YAMNet files match their pinned SHA-256 provenance", async () => {
  const directory = join(process.cwd(), "public", "models", "yamnet");
  const provenance = JSON.parse(
    await readFile(join(directory, "provenance.json"), "utf8"),
  ) as { files: Record<string, { sha256: string }> };
  for (const [file, expected] of Object.entries(provenance.files)) {
    const data = await readFile(join(directory, file));
    const actual = createHash("sha256").update(data).digest("hex");
    assert.equal(actual, expected.sha256, `${file} must match provenance`);
  }
});

test("build without verified AST skips probing and never attempts AST", async () => {
  const calls: unknown[] = [];
  const result = await selectAudioBackend(
    async (config, exact) => {
      calls.push([config, exact]);
      return config.kind;
    },
    undefined,
    "0",
    async () => {
      throw new Error("probe must not run");
    },
  );
  assert.equal(result, "yamnet");
  assert.deepEqual(calls, [[DEFAULT_AUDIO_ENCODER_CONFIG, false]]);
});

test("build includes exact AST and falls back only if load rejects", async () => {
  const calls: unknown[] = [];
  const probe = async () => {
    throw new Error("probe must not run");
  };
  const load = async (config: AudioEncoderConfig, exact: boolean) => {
    calls.push([config, exact]);
    return config.kind;
  };
  assert.equal(await selectAudioBackend(load, undefined, "1", probe), "onnx");
  assert.deepEqual(calls, [[V6_ONNX_ENCODER_CONFIG, true]]);
  calls.length = 0;
  assert.equal(
    await selectAudioBackend(
      async (config, exact) => {
        await load(config, exact);
        if (config.kind === "onnx") throw new Error("checksum rejected");
        return config.kind;
      },
      undefined,
      "1",
      probe,
    ),
    "yamnet",
  );
  assert.deepEqual(calls, [
    [V6_ONNX_ENCODER_CONFIG, true],
    [DEFAULT_AUDIO_ENCODER_CONFIG, false],
  ]);
});

test("explicit encoders bypass build default and never switch on failure", async () => {
  const explicit: AudioEncoderConfig = {
    ...V6_ONNX_ENCODER_CONFIG,
    modelUrl: "/test/custom.onnx",
  };
  const probe = async () => {
    throw new Error("probe must not run");
  };
  const calls: unknown[] = [];
  await assert.rejects(
    selectAudioBackend(
      async (config, exact) => {
        calls.push([config, exact]);
        throw new Error("explicit load failed");
      },
      explicit,
      "0",
      probe,
    ),
    /explicit load failed/,
  );
  assert.deepEqual(calls, [[explicit, false]]);
});

test("unknown build probes once and defaults to fallback when assets absent", async () => {
  for (const present of [false, true]) {
    let probes = 0;
    const calls: unknown[] = [];
    const result = await selectAudioBackend(
      async (config, exact) => {
        calls.push([config, exact]);
        return config.kind;
      },
      undefined,
      "unknown",
      async () => {
        probes++;
        return present;
      },
    );
    assert.equal(probes, 1);
    assert.equal(result, present ? "onnx" : "yamnet");
    assert.deepEqual(
      calls,
      present
        ? [[V6_ONNX_ENCODER_CONFIG, true]]
        : [[DEFAULT_AUDIO_ENCODER_CONFIG, false]],
    );
  }
});

test("unknown build falls back when probe rejects", async () => {
  const calls: unknown[] = [];
  let probes = 0;
  const result = await selectAudioBackend(
    async (config, exact) => {
      calls.push([config, exact]);
      return config.kind;
    },
    undefined,
    "unknown",
    async () => {
      probes++;
      throw new Error("probe failed");
    },
  );
  assert.equal(probes, 1);
  assert.equal(result, "yamnet");
  assert.deepEqual(calls, [[DEFAULT_AUDIO_ENCODER_CONFIG, false]]);
});

test("optional local AST v6.2 head matches pinned checksum when present", async (t) => {
  const path = join(
    process.cwd(),
    "public",
    "models",
    "snore-ast-v6-head.json",
  );
  let bytes: Buffer;
  try {
    bytes = await readFile(path);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      t.skip("Optional local AST head not included");
      return;
    }
    throw error;
  }
  assert.equal(
    createHash("sha256").update(bytes).digest("hex"),
    V62_HEAD_SHA256,
  );
});
