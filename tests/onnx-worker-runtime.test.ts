import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { test } from "node:test";
import * as ort from "onnxruntime-web/wasm";
import type { AudioEncoderConfig } from "../src/lib/audio-encoder";

type Config = Extract<AudioEncoderConfig, { kind: "onnx" }>;
type Feed = Record<string, ort.Tensor>;
type Message = {
  id: number;
  error?: string;
  modelSha256?: string;
  embedding?: Float32Array;
  logit?: number;
};
type Request =
  | { id: number; type: "init"; config: Config }
  | { id: number; type: "encode"; samples: Float32Array };
const bytes = Uint8Array.of(17, 0, 255, 91);
const digest = createHash("sha256").update(bytes).digest("hex");
const config: Config = {
  kind: "onnx",
  modelUrl: "https://synthetic.invalid/model.onnx",
  embeddingDimensions: 768,
  expectedModelSha256: digest,
};
const samples = Float32Array.of(0, -0.5, 0.125, 1);
function output(dims: number[], data: Float32Array) {
  let disposals = 0;
  return {
    dims,
    data,
    dispose() {
      disposals++;
    },
    get disposals() {
      return disposals;
    },
  };
}
type Output = ReturnType<typeof output>;
const vector = () =>
  Float32Array.from({ length: 768 }, (_, i) => ((i % 7) - 3) / 8);
const goodEmbedding = () => output([1, 768], vector());
const goodLogits = (value = -2.25) => output([1], Float32Array.of(value));

test("isolated ONNX worker runtime with real tensor and digest", async (t) => {
  const replies: { message: Message; transfer?: Transferable[] }[] = [];
  const scope = {
    crossOriginIsolated: false,
    navigator: { hardwareConcurrency: 24 },
    onmessage: null as null | ((event: { data: Request }) => Promise<void>),
    postMessage(message: Message, transfer?: Transferable[]) {
      replies.push({ message, transfer });
    },
  };
  const oldSelf = Object.getOwnPropertyDescriptor(globalThis, "self");
  Object.defineProperty(globalThis, "self", {
    configurable: true,
    value: scope,
  });
  t.after(() =>
    oldSelf
      ? Object.defineProperty(globalThis, "self", oldSelf)
      : Reflect.deleteProperty(globalThis, "self"),
  );
  const oldProxy = ort.env.wasm.proxy,
    oldThreads = ort.env.wasm.numThreads;
  t.after(() => {
    ort.env.wasm.proxy = oldProxy;
    ort.env.wasm.numThreads = oldThreads;
  });
  const fetchCalls: unknown[] = [];
  let responseStatus = 200;
  let fetchError: unknown;
  t.mock.method(globalThis, "fetch", async (url: unknown) => {
    fetchCalls.push(url);
    if (fetchError !== undefined) throw fetchError;
    return new Response(bytes.slice(), { status: responseStatus });
  });
  let names = {
    inputNames: ["waveform"],
    outputNames: ["embedding", "logits"],
  };
  let inference: (
    feed: Feed,
    names: string[],
  ) => Promise<Record<string, Output>> = async () => ({
    embedding: goodEmbedding(),
    logits: goodLogits(),
  });
  const created: { model: unknown; options: unknown }[] = [];
  let createError: unknown;
  const calls: {
    feed: Feed;
    names: string[];
    dims: readonly number[];
    values: number[];
  }[] = [];
  const sessions: { releases: number }[] = [];
  let deferCreate: undefined | ((ready: () => void) => void);
  function makeSession() {
    const record = { releases: 0 };
    sessions.push(record);
    return {
      inputNames: [...names.inputNames],
      outputNames: [...names.outputNames],
      async run(feed: Feed, outputNames: string[]) {
        const tensor = Object.values(feed)[0];
        calls.push({
          feed,
          names: outputNames,
          dims: [...tensor.dims],
          values: Array.from(tensor.data as Float32Array),
        });
        return inference(feed, outputNames);
      },
      async release() {
        record.releases++;
        assert.equal(record.releases, 1);
      },
    };
  }
  t.mock.method(
    ort.InferenceSession,
    "create",
    async (model: unknown, options: unknown) => {
      created.push({ model, options });
      if (createError !== undefined) throw createError;
      const session = makeSession();
      if (deferCreate) await new Promise<void>(deferCreate);
      return session as unknown as Awaited<
        ReturnType<typeof ort.InferenceSession.create>
      >;
    },
  );
  await import("../src/lib/onnx-audio.worker");
  assert.ok(scope.onmessage);
  let nextId = 0;
  async function send(
    request:
      | Omit<Extract<Request, { type: "init" }>, "id">
      | Omit<Extract<Request, { type: "encode" }>, "id">,
  ) {
    const id = ++nextId;
    await scope.onmessage!({ data: { id, ...request } });
    const reply = replies.filter((x) => x.message.id === id);
    assert.equal(reply.length, 1);
    return reply[0];
  }
  const init = (overrides: Partial<Config> = {}) =>
    send({ type: "init", config: { ...config, ...overrides } });
  const encode = () => send({ type: "encode", samples });

  await t.test("encode before init fails without ORT invocation", async () => {
    assert.match((await encode()).message.error ?? "", /session unavailable/);
    assert.equal(calls.length, 0);
  });
  await t.test("HTTP failure blocks model construction", async () => {
    responseStatus = 404;
    assert.match((await init()).message.error ?? "", /could not be loaded/);
    assert.equal(created.length, 0);
    responseStatus = 200;
  });
  await t.test("fetch exception returns request-correlated error", async () => {
    fetchError = new Error("synthetic transport abort");
    assert.equal((await init()).message.error, "synthetic transport abort");
    fetchError = undefined;
  });
  await t.test(
    "incorrect SHA-256 blocks construction using actual synthetic digest",
    async () => {
      assert.match(
        (await init({ expectedModelSha256: "0".repeat(64) })).message.error ??
          "",
        /checksum mismatch/,
      );
      assert.equal(created.length, 0);
    },
  );
  await t.test(
    "non Error factory exception becomes stable error text",
    async () => {
      createError = "synthetic exception";
      assert.equal((await init()).message.error, "Local ONNX worker error.");
      createError = undefined;
    },
  );
  await t.test(
    "successful init returns digest and uses synthetic bytes, WASM only, no nested proxy",
    async () => {
      assert.equal((await init()).message.modelSha256, digest);
      assert.equal(fetchCalls.at(-1), config.modelUrl);
      assert.deepEqual(
        new Uint8Array(created.at(-1)?.model as ArrayBuffer),
        bytes,
      );
      assert.deepEqual(created.at(-1)?.options, {
        executionProviders: ["wasm"],
      });
      assert.equal(ort.env.wasm.proxy, false);
      assert.equal(ort.env.wasm.numThreads, 1);
    },
  );
  await t.test(
    "isolated worker caps hardware concurrency to four threads",
    async () => {
      scope.crossOriginIsolated = true;
      assert.equal((await init()).message.modelSha256, digest);
      assert.equal(ort.env.wasm.numThreads, 4);
      scope.navigator.hardwareConcurrency = 0;
      assert.equal((await init()).message.modelSha256, digest);
      assert.equal(ort.env.wasm.numThreads, 1);
    },
  );
  await t.test(
    "real input tensor, copied 768-vector, raw logit, and transfer list",
    async () => {
      const embedding = goodEmbedding(),
        logits = goodLogits();
      inference = async () => ({ embedding, logits });
      const result = await encode();
      assert.equal(result.message.error, undefined);
      assert.deepEqual(result.message.embedding, vector());
      assert.notEqual(result.message.embedding?.buffer, embedding.data.buffer);
      assert.equal(result.message.logit, -2.25);
      assert.deepEqual(result.transfer, [result.message.embedding?.buffer]);
      assert.deepEqual(calls.at(-1)?.dims, [1, samples.length]);
      assert.deepEqual(calls.at(-1)?.values, Array.from(samples));
      assert.deepEqual(calls.at(-1)?.names, ["embedding", "logits"]);
      assert.deepEqual([embedding.disposals, logits.disposals], [1, 1]);
      assert.throws(() => calls.at(-1)?.feed.waveform.data, /disposed/i);
    },
  );
  for (const [label, make] of [
    ["missing embedding", () => ({ logits: goodLogits() })],
    ["missing logits", () => ({ embedding: goodEmbedding() })],
    [
      "embedding rank",
      () => ({ embedding: output([768], vector()), logits: goodLogits() }),
    ],
    [
      "embedding batch",
      () => ({ embedding: output([2, 768], vector()), logits: goodLogits() }),
    ],
    [
      "embedding width",
      () => ({ embedding: output([1, 767], vector()), logits: goodLogits() }),
    ],
    [
      "embedding data length",
      () => ({
        embedding: output([1, 768], Float32Array.of(0)),
        logits: goodLogits(),
      }),
    ],
    [
      "logits rank",
      () => ({
        embedding: goodEmbedding(),
        logits: output([1, 1], Float32Array.of(0)),
      }),
    ],
    [
      "logits batch",
      () => ({
        embedding: goodEmbedding(),
        logits: output([2], Float32Array.of(0, 1)),
      }),
    ],
    [
      "logits data length",
      () => ({
        embedding: goodEmbedding(),
        logits: output([1], Float32Array.of(0, 1)),
      }),
    ],
  ] as const) {
    await t.test(
      `malformed ${label} rejects and disposes allocated tensors`,
      async () => {
        const tensors = make() as Record<string, Output>;
        inference = async () => tensors;
        assert.match((await encode()).message.error ?? "", /unexpected shapes/);
        assert.ok(Object.values(tensors).every((x) => x.disposals === 1));
        assert.throws(() => calls.at(-1)?.feed.waveform.data, /disposed/i);
      },
    );
  }
  await t.test("run rejection releases input, returns one error", async () => {
    inference = async () => {
      throw new Error("synthetic inference cancellation");
    };
    assert.equal(
      (await encode()).message.error,
      "synthetic inference cancellation",
    );
    assert.throws(() => calls.at(-1)?.feed.waveform.data, /disposed/i);
  });
  await t.test(
    "concurrent requests finishing out of order retain IDs and tensor ownership",
    async () => {
      const pending: ((x: Record<string, Output>) => void)[] = [];
      inference = () => new Promise((resolve) => pending.push(resolve));
      const first = encode(),
        second = encode();
      assert.equal(pending.length, 2);
      pending[1]({ embedding: goodEmbedding(), logits: goodLogits(4) });
      assert.equal((await second).message.logit, 4);
      pending[0]({ embedding: goodEmbedding(), logits: goodLogits(-4) });
      assert.equal((await first).message.logit, -4);
      for (const call of calls.slice(-2))
        assert.throws(() => call.feed.waveform.data, /disposed/i);
    },
  );
  await t.test(
    "custom names requested rather than hardcoded defaults",
    async () => {
      names = { inputNames: ["audio"], outputNames: ["vector", "score"] };
      assert.equal(
        (
          await init({
            inputName: "audio",
            outputName: "vector",
            logitsOutputName: "score",
          })
        ).message.modelSha256,
        digest,
      );
      inference = async () => ({
        vector: goodEmbedding(),
        score: goodLogits(0),
      });
      assert.equal((await encode()).message.logit, 0);
      assert.deepEqual(Object.keys(calls.at(-1)!.feed), ["audio"]);
      assert.deepEqual(calls.at(-1)?.names, ["vector", "score"]);
    },
  );
  await t.test(
    "failed model name validation must not leave a usable unvalidated session",
    async () => {
      names = { inputNames: ["wrong"], outputNames: ["embedding", "logits"] };
      assert.match((await init()).message.error ?? "", /must expose waveform/);
      inference = async () => ({
        embedding: goodEmbedding(),
        logits: goodLogits(),
      });
      const before = calls.length;
      const reply = await encode();
      assert.equal(
        calls.length,
        before,
        "failed init must not invoke unvalidated session",
      );
      assert.match(reply.message.error ?? "", /session unavailable/);
      assert.deepEqual(
        sessions.slice(-2).map((x) => x.releases),
        [1, 1],
      );
    },
  );
  await t.test(
    "failed checksum or HTTP re-init retires previous session and valid retry restores readiness",
    async () => {
      names = {
        inputNames: ["waveform"],
        outputNames: ["embedding", "logits"],
      };
      for (const failure of ["checksum", "http", "factory"]) {
        assert.equal((await init()).message.modelSha256, digest);
        const previous = sessions.at(-1)!;
        assert.equal(previous.releases, 0);
        if (failure === "http") responseStatus = 404;
        if (failure === "factory")
          createError = new Error("synthetic factory failure");
        const reply = await init(
          failure === "checksum" ? { expectedModelSha256: "f".repeat(64) } : {},
        );
        responseStatus = 200;
        createError = undefined;
        assert.ok(reply.message.error);
        assert.equal(previous.releases, 1);
        const before = calls.length;
        assert.match(
          (await encode()).message.error ?? "",
          /session unavailable/,
        );
        assert.equal(calls.length, before);
      }
      assert.equal((await init()).message.modelSha256, digest);
      assert.equal((await encode()).message.logit, -2.25);
    },
  );
  await t.test(
    "in-flight inference owns its session until disposal while fresh init blocks other use",
    async () => {
      let resolve!: (value: Record<string, Output>) => void;
      inference = () =>
        new Promise((done) => {
          resolve = done;
        });
      const previous = sessions.at(-1)!;
      const running = encode();
      const next = init();
      assert.match((await encode()).message.error ?? "", /session unavailable/);
      assert.equal((await next).message.modelSha256, digest);
      assert.equal(previous.releases, 0);
      const embedding = goodEmbedding(),
        logits = goodLogits(5);
      resolve({ embedding, logits });
      assert.equal((await running).message.logit, 5);
      assert.equal(previous.releases, 1);
      assert.equal(embedding.disposals, 1);
      assert.equal(logits.disposals, 1);
    },
  );
  await t.test(
    "superseded factory completion cannot replace newer valid session",
    async () => {
      let ready!: () => void;
      let started!: () => void;
      const factoryStarted = new Promise<void>((done) => {
        started = done;
      });
      deferCreate = (done) => {
        ready = done;
        started();
      };
      const old = init();
      await factoryStarted;
      const stale = sessions.at(-1)!;
      deferCreate = undefined;
      assert.equal((await init()).message.modelSha256, digest);
      const current = sessions.at(-1)!;
      ready();
      assert.match((await old).message.error ?? "", /superseded/);
      assert.equal(stale.releases, 1);
      assert.equal(current.releases, 0);
      inference = async () => ({
        embedding: goodEmbedding(),
        logits: goodLogits(8),
      });
      assert.equal((await encode()).message.logit, 8);
    },
  );
});
