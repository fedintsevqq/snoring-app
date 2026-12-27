import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { test, type TestContext } from "node:test";
import {
  createAudioEncoderProvider,
  probabilityFromLogit,
  yamnetSnoreProbability,
  type AudioEncoderConfig,
} from "../src/lib/audio-encoder";

const origin = "https://local-audio.invalid";
const modelPath = "/models/test-only.onnx";
const embedding = [0.25, -0.5];
const audio = Float32Array.of(0, 0.125, -0.25, 0.5);
const baseOnnx = {
  kind: "onnx",
  modelUrl: modelPath,
  embeddingDimensions: 2,
  windowSeconds: 0.00025,
  hopSeconds: 0.000125,
} as const satisfies AudioEncoderConfig;

function temporaryGlobal(context: TestContext, name: string, value: unknown) {
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, name);
  Object.defineProperty(globalThis, name, {
    configurable: true,
    writable: true,
    value,
  });
  context.after(() => {
    if (descriptor) Object.defineProperty(globalThis, name, descriptor);
    else Reflect.deleteProperty(globalThis, name);
  });
}

function installBrowserGlobals(context: TestContext, WorkerClass?: unknown) {
  temporaryGlobal(context, "window", { location: { origin } });
  temporaryGlobal(context, "Worker", WorkerClass);
}

function fakeTensor(shape: number[], values: number[], dataFailure?: Error) {
  let disposals = 0;
  return {
    shape,
    async data() {
      if (dataFailure) throw dataFailure;
      return Float32Array.from(values);
    },
    dispose() {
      disposals++;
    },
    get disposals() {
      return disposals;
    },
  };
}

function scoreTensor(score = 0.875) {
  const values = new Array<number>(521).fill(0);
  values[38] = score;
  return fakeTensor([1, 521], values);
}

function fakeYamnet(
  context: TestContext,
  run: unknown,
  { throwExecute = false, failLoad = false } = {},
) {
  installBrowserGlobals(context);
  const input = fakeTensor([audio.length], Array.from(audio));
  const calls: { url?: string; waveform?: Float32Array; nodes?: string[] } = {};
  let disposed = 0;
  const graph = {
    execute(tensor: unknown, nodes: string[]) {
      assert.equal(tensor, input);
      calls.nodes = nodes;
      if (throwExecute) throw new Error("synthetic execution error");
      return run;
    },
    dispose() {
      disposed++;
    },
  };
  const runtime = {
    tensor1d(samples: Float32Array) {
      calls.waveform = samples;
      return input;
    },
    async loadGraphModel(url: string) {
      calls.url = url;
      if (failLoad) throw new Error("synthetic load error");
      return graph;
    },
  };
  return {
    runtime: runtime as unknown as NonNullable<
      Parameters<typeof createAudioEncoderProvider>[0]
    >,
    calls,
    input,
    get disposed() {
      return disposed;
    },
  };
}

test("YAMNet adapter copies first patch, reads snore class and disposes every tensor", async (t) => {
  const vectors = fakeTensor([2, 2], [...embedding, 9, 10]);
  const probabilities = scoreTensor();
  const fake = fakeYamnet(t, [vectors, probabilities]);
  const provider = await createAudioEncoderProvider(fake.runtime, {
    kind: "yamnet",
    modelUrl: "/test/yamnet.json",
    embeddingNode: "custom-embedding",
    embeddingDimensions: 2,
    windowSeconds: 0.00025,
    hopSeconds: 0.000125,
  });
  assert.equal(fake.calls.url, origin + "/test/yamnet.json");
  assert.deepEqual(
    [
      provider.kind,
      provider.embeddingDimensions,
      provider.windowSamples,
      provider.hopSamples,
    ],
    ["yamnet", 2, 4, 2],
  );
  try {
    const result = await provider.encode(audio);
    assert.deepEqual(Array.from(result.embedding), embedding);
    assert.equal(result.snoreProbability, 0.875);
    assert.equal(fake.calls.waveform, audio);
    assert.deepEqual(fake.calls.nodes, ["custom-embedding", "Identity"]);
    assert.deepEqual(
      [fake.input.disposals, vectors.disposals, probabilities.disposals],
      [1, 1, 1],
    );
  } finally {
    provider.dispose();
  }
  assert.equal(fake.disposed, 1);
});

test("YAMNet defaults retain the expected local URL, output node and sample geometry", async (t) => {
  const values = fakeTensor([1, 1024], new Array<number>(1024).fill(0.125));
  const scores = scoreTensor(0.5);
  const fake = fakeYamnet(t, [values, scores]);
  const provider = await createAudioEncoderProvider(fake.runtime, {
    kind: "yamnet",
  });
  try {
    const result = await provider.encode(new Float32Array(15600));
    assert.equal(result.embedding.length, 1024);
    assert.equal(result.embedding[1023], 0.125);
    assert.equal(result.snoreProbability, 0.5);
    assert.equal(fake.calls.url, origin + "/models/yamnet/model.json");
    assert.deepEqual(fake.calls.nodes, ["Identity_1", "Identity"]);
    assert.deepEqual(
      [provider.windowSamples, provider.hopSamples],
      [15600, 7680],
    );
  } finally {
    provider.dispose();
  }
});

const malformedYamnetCases = [
  ["missing score tensor", [1, 2], undefined],
  ["one-dimensional embedding", [2], [1, 521]],
  ["wrong embedding width", [1, 3], [1, 521]],
  ["zero embedding rows", [0, 2], [1, 521]],
  ["one-dimensional score tensor", [1, 2], [521]],
  ["zero score rows", [1, 2], [0, 521]],
  ["snore index outside tensor", [1, 2], [1, 38]],
] as const;
for (const [label, vectorShape, scoreShape] of malformedYamnetCases) {
  test(`YAMNet rejects ${label} and releases all allocated tensors`, async (t) => {
    const vector = fakeTensor([...vectorShape], embedding);
    const scores = scoreShape
      ? fakeTensor([...scoreShape], new Array<number>(521).fill(0.5))
      : undefined;
    const fake = fakeYamnet(t, scores ? [vector, scores] : vector);
    const provider = await createAudioEncoderProvider(fake.runtime, {
      kind: "yamnet",
      embeddingDimensions: 2,
    });
    try {
      await assert.rejects(
        provider.encode(audio),
        /invalid embedding or score tensors/,
      );
      assert.equal(fake.input.disposals, 1);
      assert.equal(vector.disposals, 1);
      if (scores) assert.equal(scores.disposals, 1);
    } finally {
      provider.dispose();
    }
  });
}

for (const [label, vectorFailure, scoreFailure] of [
  ["embedding data read", new Error("embedding data failed"), undefined],
  ["score data read", undefined, new Error("score data failed")],
] as const) {
  test(`YAMNet releases tensors even when ${label} rejects`, async (t) => {
    const vector = fakeTensor([1, 2], embedding, vectorFailure);
    const scores = fakeTensor(
      [1, 521],
      new Array<number>(521).fill(0.5),
      scoreFailure,
    );
    const fake = fakeYamnet(t, [vector, scores]);
    const provider = await createAudioEncoderProvider(fake.runtime, {
      kind: "yamnet",
      embeddingDimensions: 2,
    });
    try {
      await assert.rejects(provider.encode(audio), /data failed/);
      assert.deepEqual(
        [fake.input.disposals, vector.disposals, scores.disposals],
        [1, 1, 1],
      );
    } finally {
      provider.dispose();
    }
  });
}

test("YAMNet execution error disposes the input, without accessing an absent output", async (t) => {
  const fake = fakeYamnet(t, undefined, { throwExecute: true });
  const provider = await createAudioEncoderProvider(fake.runtime, {
    kind: "yamnet",
  });
  try {
    await assert.rejects(provider.encode(audio), /synthetic execution error/);
    assert.equal(fake.input.disposals, 1);
  } finally {
    provider.dispose();
  }
});

test("YAMNet model loading errors propagate without running inference", async (t) => {
  const fake = fakeYamnet(t, undefined, { failLoad: true });
  await assert.rejects(
    createAudioEncoderProvider(fake.runtime),
    /synthetic load error/,
  );
  assert.equal(fake.calls.waveform, undefined);
  assert.equal(fake.disposed, 0);
});

for (const score of [-0.01, 1.01, Infinity, -Infinity]) {
  test(`YAMNet rejects an unusable snoring probability ${score} after tensor cleanup`, async (t) => {
    const vector = fakeTensor([1, 2], embedding);
    const scores = scoreTensor(score);
    const fake = fakeYamnet(t, [vector, scores]);
    const provider = await createAudioEncoderProvider(fake.runtime, {
      kind: "yamnet",
      embeddingDimensions: 2,
    });
    try {
      await assert.rejects(provider.encode(audio), /invalid snoring score/);
      assert.deepEqual(
        [fake.input.disposals, vector.disposals, scores.disposals],
        [1, 1, 1],
      );
    } finally {
      provider.dispose();
    }
  });
}

type Ort = typeof import("onnxruntime-web");
type OrtResult = Record<string, { dims: number[]; data: Float32Array }>;
const defaultOutputs = (): OrtResult => ({
  embedding: { dims: [1, 2], data: Float32Array.from(embedding) },
  logits: { dims: [1], data: Float32Array.of(0) },
});

async function fakeOrt(
  context: TestContext,
  options: {
    outputs?: OrtResult;
    inputNames?: string[];
    outputNames?: string[];
    runError?: Error;
  } = {},
) {
  // Mock only the local runtime session factory. The Tensor class is real, but
  // all inference outputs are synthetic and no model or external URL is opened.
  const runtime = await import("onnxruntime-web");
  let releases = 0;
  let receivedFeed: Record<string, InstanceType<Ort["Tensor"]>> | undefined;
  let receivedOutputs: string[] | undefined;
  let modelInput: unknown;
  let sessionOptions: unknown;
  let runs = 0;
  const fakeSession = {
    inputNames: options.inputNames ?? ["waveform"],
    outputNames: options.outputNames ?? ["embedding", "logits"],
    async run(
      feed: Record<string, InstanceType<Ort["Tensor"]>>,
      names: string[],
    ) {
      runs++;
      receivedFeed = feed;
      receivedOutputs = names;
      if (options.runError) throw options.runError;
      return options.outputs ?? defaultOutputs();
    },
    async release() {
      releases++;
    },
  };
  // ESM and CommonJS callers can resolve different builds of the same package.
  // Production uses dynamic import, matching the runtime object imported here.
  const factory = context.mock.method(
    runtime.InferenceSession,
    "create",
    async (input: unknown, opts: unknown) => {
      modelInput = input;
      sessionOptions = opts;
      return fakeSession as unknown as Awaited<
        ReturnType<Ort["InferenceSession"]["create"]>
      >;
    },
  );
  return {
    factory,
    get modelInput() {
      return modelInput;
    },
    get sessionOptions() {
      return sessionOptions;
    },
    get receivedFeed() {
      return receivedFeed;
    },
    get receivedOutputs() {
      return receivedOutputs;
    },
    get releases() {
      return releases;
    },
    get runs() {
      return runs;
    },
  };
}

test("direct ONNX adapter forwards verified in-memory bytes, custom names and provider options", async (t) => {
  const bytes = Uint8Array.of(4, 40, 100, 240);
  const expected = createHash("sha256").update(bytes).digest("hex");
  const fetchMock = t.mock.method(
    globalThis,
    "fetch",
    async (url: RequestInfo | URL) => {
      assert.equal(String(url), modelPath);
      return new Response(bytes);
    },
  );
  const fake = await fakeOrt(t, {
    inputNames: ["test_wave"],
    outputNames: ["test_vec", "test_logit"],
    outputs: {
      test_vec: { dims: [1, 2], data: Float32Array.from(embedding) },
      test_logit: { dims: [1], data: Float32Array.of(0) },
    },
  });
  const provider = await createAudioEncoderProvider(null, {
    ...baseOnnx,
    verifyModelSha256: true,
    expectedModelSha256: expected,
    inputName: "test_wave",
    outputName: "test_vec",
    logitsOutputName: "test_logit",
    executionProvider: "webgpu",
    sampleRate: 16000,
  });
  assert.equal(fetchMock.mock.callCount(), 1);
  assert.equal(provider.modelSha256, expected);
  assert.deepEqual(new Uint8Array(fake.modelInput as ArrayBuffer), bytes);
  assert.deepEqual(fake.sessionOptions, { executionProviders: ["webgpu"] });
  try {
    assert.deepEqual(await provider.encode(audio), {
      embedding: Float32Array.from(embedding),
      snoreProbability: 0.5,
    });
    assert.deepEqual(fake.receivedOutputs, ["test_vec", "test_logit"]);
    assert.equal(fake.runs, 1);
    assert.deepEqual(fake.receivedFeed?.test_wave.dims, [1, 4]);
    assert.throws(() => fake.receivedFeed?.test_wave.data, /disposed/i);
  } finally {
    provider.dispose();
  }
  assert.equal(fake.releases, 1);
});

for (const mode of [
  "http rejection",
  "fetch rejection",
  "digest rejection",
  "no crypto",
] as const) {
  test(`direct ONNX optional checksum falls back to local URL after ${mode}`, async (t) => {
    const fake = await fakeOrt(t);
    const fetchMock = t.mock.method(globalThis, "fetch", async () => {
      if (mode === "fetch rejection")
        throw new Error("synthetic fetch failure");
      if (mode === "http rejection") return new Response(null, { status: 404 });
      return new Response(Uint8Array.of(5));
    });
    if (mode === "digest rejection") {
      temporaryGlobal(t, "crypto", {
        subtle: {
          digest: async () => {
            throw new Error("synthetic digest unavailable");
          },
        },
      });
    }
    if (mode === "no crypto") temporaryGlobal(t, "crypto", undefined);
    const provider = await createAudioEncoderProvider(null, {
      ...baseOnnx,
      verifyModelSha256: true,
    });
    try {
      assert.equal(provider.modelSha256, undefined);
      assert.equal(fake.modelInput, modelPath);
      assert.deepEqual(fake.sessionOptions, { executionProviders: ["wasm"] });
      assert.equal(fetchMock.mock.callCount(), mode === "no crypto" ? 0 : 1);
      assert.equal((await provider.encode(audio)).snoreProbability, 0.5);
    } finally {
      provider.dispose();
    }
  });
}

for (const [label, options] of [
  ["missing waveform input", { inputNames: ["other"] }],
  ["missing embedding output", { outputNames: ["logits"] }],
  ["missing logits output", { outputNames: ["embedding"] }],
] as const) {
  test(`direct ONNX releases session when contract is invalid: ${label}`, async (t) => {
    const fake = await fakeOrt(t, {
      ...options,
      inputNames: "inputNames" in options ? [...options.inputNames] : undefined,
      outputNames:
        "outputNames" in options ? [...options.outputNames] : undefined,
    });
    await assert.rejects(
      createAudioEncoderProvider(null, baseOnnx),
      /must expose waveform input plus embedding and logits/,
    );
    assert.equal(fake.releases, 1);
    assert.equal(fake.runs, 0);
  });
}

const malformedOrtCases: [string, () => OrtResult][] = [
  ["missing embedding", () => ({ logits: defaultOutputs().logits })],
  [
    "embedding rank",
    () => ({
      ...defaultOutputs(),
      embedding: { dims: [2], data: Float32Array.of(0, 1) },
    }),
  ],
  [
    "embedding batch",
    () => ({
      ...defaultOutputs(),
      embedding: { dims: [2, 2], data: Float32Array.of(0, 1, 0, 1) },
    }),
  ],
  [
    "embedding width",
    () => ({
      ...defaultOutputs(),
      embedding: { dims: [1, 1], data: Float32Array.of(1) },
    }),
  ],
  [
    "embedding payload length",
    () => ({
      ...defaultOutputs(),
      embedding: { dims: [1, 2], data: Float32Array.of(1) },
    }),
  ],
  ["missing logits", () => ({ embedding: defaultOutputs().embedding })],
  [
    "logits rank",
    () => ({
      ...defaultOutputs(),
      logits: { dims: [1, 1], data: Float32Array.of(0) },
    }),
  ],
  [
    "logits batch",
    () => ({
      ...defaultOutputs(),
      logits: { dims: [2], data: Float32Array.of(0, 1) },
    }),
  ],
  [
    "logits payload length",
    () => ({
      ...defaultOutputs(),
      logits: { dims: [1], data: Float32Array.of(0, 1) },
    }),
  ],
];
for (const [label, outputs] of malformedOrtCases) {
  test(`direct ONNX rejects ${label} and disposes the caller's input tensor`, async (t) => {
    const fake = await fakeOrt(t, { outputs: outputs() });
    const provider = await createAudioEncoderProvider(null, baseOnnx);
    try {
      await assert.rejects(provider.encode(audio), /unexpected shapes/);
      assert.equal(fake.runs, 1);
      assert.throws(() => fake.receivedFeed?.waveform.data, /disposed/i);
    } finally {
      provider.dispose();
    }
  });
}

test("direct ONNX rejects invalid waveform length before inference and releases on request", async (t) => {
  const fake = await fakeOrt(t);
  const provider = await createAudioEncoderProvider(null, baseOnnx);
  try {
    await assert.rejects(
      provider.encode(new Float32Array(3)),
      /unexpected waveform length/,
    );
    assert.equal(fake.runs, 0);
  } finally {
    provider.dispose();
  }
  assert.equal(fake.releases, 1);
});

test("direct ONNX propagates runtime rejection and frees input tensor", async (t) => {
  const fake = await fakeOrt(t, {
    runError: new Error("synthetic runtime failure"),
  });
  const provider = await createAudioEncoderProvider(null, baseOnnx);
  try {
    await assert.rejects(provider.encode(audio), /synthetic runtime failure/);
    assert.throws(() => fake.receivedFeed?.waveform.data, /disposed/i);
  } finally {
    provider.dispose();
  }
});

interface WorkerRequest {
  id: number;
  type: string;
  config?: { modelUrl: string };
  samples?: Float32Array;
}
interface FakeWorkerResponse {
  id: number;
  modelSha256?: string;
  embedding?: unknown;
  logit?: number;
  error?: string;
}
function workerHarness(
  t: TestContext,
  callback: (
    worker: { reply(data: FakeWorkerResponse): void },
    message: WorkerRequest,
  ) => void,
) {
  const instances: FakeWorker[] = [];
  class FakeWorker {
    onmessage: ((event: { data: FakeWorkerResponse }) => void) | null = null;
    onerror: ((event: { preventDefault(): void }) => void) | null = null;
    onmessageerror: (() => void) | null = null;
    readonly messages: WorkerRequest[] = [];
    terminateCount = 0;
    constructor(
      readonly url: URL,
      readonly options: WorkerOptions,
    ) {
      instances.push(this);
    }
    postMessage(message: WorkerRequest, transfer?: unknown) {
      assert.equal(transfer, undefined, "audio caller still owns original PCM");
      this.messages.push(message);
      callback(this, message);
    }
    terminate() {
      this.terminateCount++;
    }
    reply(data: FakeWorkerResponse) {
      queueMicrotask(() => this.onmessage?.({ data }));
    }
  }
  installBrowserGlobals(t, FakeWorker);
  return instances;
}

const digest = "d".repeat(64);
const workerConfig = { ...baseOnnx, expectedModelSha256: digest };
const respondInit = (
  worker: { reply(data: FakeWorkerResponse): void },
  message: WorkerRequest,
) => worker.reply({ id: message.id, modelSha256: digest });

test("worker ONNX preserves caller samples, ignores stale replies and matches concurrent response ids", async (t) => {
  const instances = workerHarness(t, (worker, message) => {
    if (message.type === "init") respondInit(worker, message);
  });
  const provider = await createAudioEncoderProvider(null, workerConfig);
  const worker = instances[0];
  assert.ok(worker.url.pathname.endsWith("/onnx-audio.worker.ts"));
  assert.deepEqual(worker.options, { type: "module" });
  assert.equal(worker.messages[0].config?.modelUrl, origin + modelPath);
  assert.equal(provider.modelSha256, digest);
  assert.deepEqual([provider.windowSamples, provider.hopSamples], [4, 2]);
  try {
    const before = audio.slice();
    const first = provider.encode(audio);
    const second = provider.encode(audio);
    const [, req1, req2] = worker.messages;
    assert.notEqual(req1.id, req2.id);
    worker.reply({ id: 100000, error: "stale response" });
    worker.reply({ id: req2.id, embedding: Float32Array.of(1, 2), logit: 0 });
    worker.reply({ id: req1.id, embedding: Float32Array.of(3, 4), logit: 2 });
    assert.deepEqual((await first).embedding, Float32Array.of(3, 4));
    assert.equal((await first).snoreProbability, probabilityFromLogit(2));
    assert.deepEqual((await second).embedding, Float32Array.of(1, 2));
    assert.equal((await second).snoreProbability, 0.5);
    assert.deepEqual(audio, before);
  } finally {
    provider.dispose();
    provider.dispose();
  }
  assert.equal(worker.terminateCount, 1);
});

test("worker ONNX rejects wrong model checksum and terminates without encoding", async (t) => {
  const instances = workerHarness(t, (worker, message) =>
    worker.reply({ id: message.id, modelSha256: "wrong" }),
  );
  await assert.rejects(
    createAudioEncoderProvider(null, workerConfig),
    /worker checksum mismatch/,
  );
  assert.equal(instances[0].messages.length, 1);
  assert.equal(instances[0].terminateCount, 1);
});

test("worker ONNX requires Worker for verified WASM browser inference", async (t) => {
  installBrowserGlobals(t);
  await assert.rejects(
    createAudioEncoderProvider(null, workerConfig),
    /Dedicated ONNX worker unsupported/,
  );
});

for (const [label, response, matcher] of [
  [
    "wrong embedding dimension",
    { embedding: new Float32Array(3), logit: 0 },
    /invalid embedding/,
  ],
  [
    "non-typed embedding",
    { embedding: embedding, logit: 0 },
    /invalid embedding/,
  ],
  ["missing embedding", { logit: 0 }, /invalid embedding/],
  [
    "nonfinite logit",
    { embedding: Float32Array.from(embedding), logit: NaN },
    /non-finite snore logit/,
  ],
  [
    "remote inference error",
    { error: "synthetic worker error" },
    /synthetic worker error/,
  ],
] as const) {
  test(`worker ONNX rejects ${label} without presenting a valid probability`, async (t) => {
    const instances = workerHarness(t, (worker, message) => {
      if (message.type === "init") respondInit(worker, message);
      else worker.reply({ id: message.id, ...response });
    });
    const provider = await createAudioEncoderProvider(null, workerConfig);
    try {
      await assert.rejects(provider.encode(audio), matcher);
    } finally {
      provider.dispose();
    }
    assert.equal(instances[0].terminateCount, 1);
  });
}

test("worker ONNX rejects wrong waveform length and never sends its PCM", async (t) => {
  const instances = workerHarness(t, (worker, message) =>
    respondInit(worker, message),
  );
  const provider = await createAudioEncoderProvider(null, workerConfig);
  try {
    await assert.rejects(
      provider.encode(new Float32Array(3)),
      /unexpected waveform length/,
    );
    assert.equal(instances[0].messages.length, 1);
  } finally {
    provider.dispose();
  }
});

for (const mode of ["dispose", "worker-error", "message-error"] as const) {
  test(`worker ONNX cancels all in-flight inference after ${mode}, rejects future work`, async (t) => {
    const instances = workerHarness(t, (worker, message) => {
      if (message.type === "init") respondInit(worker, message);
    });
    const provider = await createAudioEncoderProvider(null, workerConfig);
    const worker = instances[0];
    const expected =
      mode === "dispose"
        ? /worker closed/
        : mode === "worker-error"
          ? /worker unavailable/
          : /communication failed/;
    const pending = [
      assert.rejects(provider.encode(audio), expected),
      assert.rejects(provider.encode(audio), expected),
    ];
    let prevented = false;
    if (mode === "dispose") provider.dispose();
    else if (mode === "worker-error")
      worker.onerror?.({
        preventDefault() {
          prevented = true;
        },
      });
    else worker.onmessageerror?.();
    await Promise.all(pending);
    await assert.rejects(provider.encode(audio), /worker closed/);
    if (mode === "worker-error") assert.equal(prevented, true);
    assert.equal(worker.messages.length, 3);
    provider.dispose();
    assert.equal(worker.terminateCount, 1);
  });
}

for (const thrown of [new Error("post failed"), "not an Error"]) {
  test(`worker ONNX handles postMessage throwing ${typeof thrown}`, async (t) => {
    const instances = workerHarness(t, () => {
      throw thrown;
    });
    await assert.rejects(
      createAudioEncoderProvider(null, workerConfig),
      thrown instanceof Error ? /post failed/ : /worker message failed/,
    );
    assert.equal(instances[0].terminateCount, 1);
  });
}

test("worker ONNX times out initialization and closes pending requests", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const instances = workerHarness(t, () => {});
  const rejected = assert.rejects(
    createAudioEncoderProvider(null, workerConfig),
    /worker timed out/,
  );
  assert.equal(instances.length, 1);
  t.mock.timers.tick(60_000);
  await rejected;
  assert.equal(instances[0].terminateCount, 1);
});

for (const [url, dimensions] of [
  [modelPath, 0],
  [modelPath, 4097],
  [modelPath, 1.5],
  ["/not-onnx.wav", 2],
] as const) {
  test(`audio encoder validates ONNX configuration before import: ${url} / ${dimensions}`, async () => {
    await assert.rejects(
      createAudioEncoderProvider(null, {
        ...baseOnnx,
        modelUrl: url,
        embeddingDimensions: dimensions,
      }),
      url.endsWith(".onnx") ? /embedding dimensions/ : /path must end/,
    );
  });
}

test("audio encoder refuses an unsupported provider kind", async () => {
  await assert.rejects(
    createAudioEncoderProvider(null, {
      kind: "local-unknown",
    } as unknown as AudioEncoderConfig),
    /Unsupported audio encoder provider/,
  );
});

test("raw score conversion rejects positive and negative infinity without a clipped fabricated score", () => {
  for (const invalid of [-Infinity, Infinity]) {
    const scores = new Float32Array(521);
    scores[38] = invalid;
    assert.throws(() => yamnetSnoreProbability(scores), /invalid snoring/);
    assert.throws(() => probabilityFromLogit(invalid), /non-finite/);
  }
});
