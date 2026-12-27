import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { test, type TestContext } from "node:test";
import {
  isExactRhythmBase,
  loadRhythm,
  probeRhythm,
  RHYTHM_MODEL,
  RHYTHM_SHA256,
  sha256Buffer,
  V62_SHA256,
} from "../src/lib/rhythm-detection";

const origin = "https://local-rhythm.invalid";
const modelUrl = origin + RHYTHM_MODEL;
const featureCount = 12 * 772;
const tinyFixture = Uint8Array.of(0x10, 0x20, 0xab, 0xcd);

function features() {
  const values = new Float32Array(featureCount);
  values[2] = 0.125;
  values[768] = 0.75;
  values[772 + 768] = 1;
  return values;
}

function requestFixture(
  t: TestContext,
  head: Response | Error = new Response(null, { status: 200 }),
  get: Response | Error = new Response(tinyFixture),
) {
  const calls: { url: string; method: string }[] = [];
  const request = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const method = init?.method ?? "GET";
    calls.push({ url: String(input), method });
    assert.equal(
      String(input),
      modelUrl,
      "only the requested optional local model path is probed",
    );
    const result = method === "HEAD" ? head : get;
    if (result instanceof Error) throw result;
    return result;
  }) as typeof fetch;
  // Unexpected global fetch calls are prohibited in every simulated runtime test.
  const globalFetch = t.mock.method(globalThis, "fetch", async () => {
    throw new Error("Unmocked global network request");
  });
  t.after(() => assert.equal(globalFetch.mock.callCount(), 0));
  return { request, calls };
}

function mockVerifiedDigest(t: TestContext) {
  const bytes = Uint8Array.from(
    RHYTHM_SHA256.match(/../g)!.map((part) => parseInt(part, 16)),
  );
  return t.mock.method(
    crypto.subtle,
    "digest",
    async (algorithm: AlgorithmIdentifier, data: BufferSource) => {
      assert.equal(algorithm, "SHA-256");
      assert.ok(data instanceof ArrayBuffer);
      assert.deepEqual(
        new Uint8Array(data),
        tinyFixture,
        "mock applies only to the synthetic fixture",
      );
      // Simulate the verified digest exclusively in test memory. No real model is
      // loaded; the runtime factory is independently mocked below.
      return bytes.buffer;
    },
  );
}

type Ort = typeof import("onnxruntime-web");
type Feed = Record<string, InstanceType<Ort["Tensor"]>>;

function fakeOutput(values: number[], dims = [1, 1]) {
  let disposals = 0;
  return {
    dims,
    data: Float32Array.from(values),
    dispose() {
      disposals++;
    },
    get disposals() {
      return disposals;
    },
  };
}

async function mockRuntime(
  t: TestContext,
  options: {
    inputNames?: string[];
    outputNames?: string[];
    output?: ReturnType<typeof fakeOutput> | null;
    extraOutputs?: Record<string, ReturnType<typeof fakeOutput>>;
    createError?: Error;
    runError?: Error;
    releaseError?: Error;
  } = {},
) {
  const runtime = await import("onnxruntime-web");
  const output =
    options.output === undefined ? fakeOutput([0.75]) : options.output;
  let receivedModel: unknown;
  let receivedOptions: unknown;
  let receivedFeed: Feed | undefined;
  let receivedOutputs: string[] | undefined;
  let releases = 0;
  let runs = 0;
  const session = {
    inputNames: options.inputNames ?? ["features"],
    outputNames: options.outputNames ?? ["probability"],
    async run(feed: Feed, outputNames: string[]) {
      runs++;
      receivedFeed = feed;
      receivedOutputs = outputNames;
      if (options.runError) throw options.runError;
      return output
        ? { ...options.extraOutputs, probability: output }
        : { ...options.extraOutputs };
    },
    async release() {
      releases++;
      if (options.releaseError) throw options.releaseError;
    },
  };
  const factory = t.mock.method(
    runtime.InferenceSession,
    "create",
    async (model: unknown, opts: unknown) => {
      receivedModel = model;
      receivedOptions = opts;
      if (options.createError) throw options.createError;
      return session as unknown as Awaited<
        ReturnType<Ort["InferenceSession"]["create"]>
      >;
    },
  );
  return {
    factory,
    output,
    get receivedModel() {
      return receivedModel;
    },
    get receivedOptions() {
      return receivedOptions;
    },
    get receivedFeed() {
      return receivedFeed;
    },
    get receivedOutputs() {
      return receivedOutputs;
    },
    get runs() {
      return runs;
    },
    get releases() {
      return releases;
    },
  };
}

async function verifiedProvider(
  t: TestContext,
  options: Parameters<typeof mockRuntime>[1] = {},
) {
  const runtime = await mockRuntime(t, options);
  const digest = mockVerifiedDigest(t);
  const http = requestFixture(t);
  const provider = await loadRhythm(origin, http.request, true);
  assert.ok(provider, "verified synthetic fixture produces a provider");
  t.after(() => provider.dispose());
  return { provider, runtime, digest, http };
}

function verifyInputDisposed(runtime: Awaited<ReturnType<typeof mockRuntime>>) {
  const input = runtime.receivedFeed?.features;
  assert.ok(input);
  assert.throws(() => input.data, /disposed/i);
}

for (const [label, bytes, expected] of [
  [
    "empty",
    new Uint8Array(),
    "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855",
  ],
  [
    "abc",
    new TextEncoder().encode("abc"),
    "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad",
  ],
  [
    "binary",
    Uint8Array.of(0, 0xff, 0x00, 0x80),
    createHash("sha256")
      .update(Uint8Array.of(0, 0xff, 0x00, 0x80))
      .digest("hex"),
  ],
] as const) {
  test(`rhythm sha256Buffer matches independent known digest for ${label} input`, async () => {
    assert.equal(await sha256Buffer(bytes.buffer as ArrayBuffer), expected);
  });
}

for (const [status, expected] of [
  [200, true],
  [204, true],
  [206, true],
  [301, false],
  [403, false],
  [429, false],
  [500, false],
] as const) {
  test(`optional rhythm HEAD probe returns ${expected} for HTTP ${status} without a GET`, async (t) => {
    const http = requestFixture(t, new Response(null, { status }));
    assert.equal(await probeRhythm(origin, http.request), expected);
    assert.deepEqual(http.calls, [{ url: modelUrl, method: "HEAD" }]);
  });
}

test("optional rhythm rejects invalid origin without trying any network path", async (t) => {
  const http = requestFixture(t);
  assert.equal(await probeRhythm("not-an-origin", http.request), false);
  assert.equal(await loadRhythm("not-an-origin", http.request, true), null);
  assert.deepEqual(http.calls, []);
});

test("optional rhythm uses graceful fallback after HEAD fetch rejection and never creates ORT", async (t) => {
  const runtime = await mockRuntime(t);
  const http = requestFixture(t, new Error("synthetic HEAD unavailable"));
  assert.equal(await loadRhythm(origin, http.request, true), null);
  assert.deepEqual(
    http.calls.map((call) => call.method),
    ["HEAD"],
  );
  assert.equal(runtime.factory.mock.callCount(), 0);
});

for (const [label, get] of [
  ["unauthorized GET", () => new Response(null, { status: 403 })],
  ["service unavailable GET", () => new Response(null, { status: 503 })],
  ["network-rejected GET", () => new Error("synthetic GET unavailable")],
  ["invalid model bytes", () => new Response(Uint8Array.of(1, 2, 3))],
  ["empty model bytes", () => new Response(new Uint8Array())],
] as const) {
  test(`optional rhythm refuses ${label} without ORT initialization`, async (t) => {
    const runtime = await mockRuntime(t);
    const http = requestFixture(t, undefined, get());
    assert.equal(await loadRhythm(origin, http.request, true), null);
    assert.deepEqual(
      http.calls.map((call) => call.method),
      ["HEAD", "GET"],
    );
    assert.equal(runtime.factory.mock.callCount(), 0);
  });
}

test("optional rhythm catches model body read rejection before the runtime loads", async (t) => {
  const runtime = await mockRuntime(t);
  const body = new Response(tinyFixture);
  const read = t.mock.method(body, "arrayBuffer", async () => {
    throw new Error("synthetic body read failed");
  });
  const http = requestFixture(t, undefined, body);
  assert.equal(await loadRhythm(origin, http.request, true), null);
  assert.equal(read.mock.callCount(), 1);
  assert.equal(runtime.factory.mock.callCount(), 0);
});

test("optional rhythm fails closed if WebCrypto digest computation rejects", async (t) => {
  const runtime = await mockRuntime(t);
  const http = requestFixture(t);
  const digest = t.mock.method(crypto.subtle, "digest", async () => {
    throw new Error("synthetic WebCrypto failure");
  });
  assert.equal(await loadRhythm(origin, http.request, true), null);
  assert.equal(digest.mock.callCount(), 1);
  assert.equal(runtime.factory.mock.callCount(), 0);
});

test("optional rhythm does not pass a valid-looking but wrong SHA-256 to ORT", async (t) => {
  const runtime = await mockRuntime(t);
  const http = requestFixture(t);
  const digest = t.mock.method(
    crypto.subtle,
    "digest",
    async () => new Uint8Array(32).buffer,
  );
  assert.equal(await loadRhythm(origin, http.request, true), null);
  assert.equal(digest.mock.callCount(), 1);
  assert.equal(runtime.factory.mock.callCount(), 0);
});

for (const [label, options] of [
  ["input name mismatch", { inputNames: ["wrong"] }],
  ["output name mismatch", { outputNames: ["wrong"] }],
  ["both names missing", { inputNames: [], outputNames: [] }],
  [
    "release rejects during invalid model cleanup",
    {
      outputNames: ["wrong"],
      releaseError: new Error("synthetic release failure"),
    },
  ],
] as const) {
  test(`optional rhythm releases an initialized session after ${label}`, async (t) => {
    const runtime = await mockRuntime(t, {
      ...options,
      inputNames: "inputNames" in options ? [...options.inputNames] : undefined,
      outputNames:
        "outputNames" in options ? [...options.outputNames] : undefined,
    });
    mockVerifiedDigest(t);
    const http = requestFixture(t);
    assert.equal(await loadRhythm(origin, http.request, true), null);
    assert.equal(runtime.factory.mock.callCount(), 1);
    assert.equal(runtime.releases, 1);
    assert.equal(runtime.runs, 0);
  });
}

test("optional rhythm swallows initialization rejection and retains fallback", async (t) => {
  const runtime = await mockRuntime(t, {
    createError: new Error("synthetic ORT initialization error"),
  });
  mockVerifiedDigest(t);
  const http = requestFixture(t);
  assert.equal(await loadRhythm(origin, http.request, true), null);
  assert.equal(runtime.factory.mock.callCount(), 1);
  assert.equal(runtime.releases, 0);
});

test("optional rhythm forwards exactly verified bytes and uses WASM, then explicitly releases its session", async (t) => {
  const runtime = await mockRuntime(t);
  const digest = mockVerifiedDigest(t);
  const http = requestFixture(t);
  const provider = await loadRhythm(origin, http.request, true);
  assert.ok(provider);
  assert.equal(digest.mock.callCount(), 1);
  assert.deepEqual(
    http.calls.map((call) => call.method),
    ["HEAD", "GET"],
  );
  assert.deepEqual(
    new Uint8Array(runtime.receivedModel as ArrayBuffer),
    tinyFixture,
  );
  assert.deepEqual(runtime.receivedOptions, { executionProviders: ["wasm"] });
  // Frame geometry must exactly match the experimental model contract.
  assert.equal(await provider.score(features()), 0.75);
  assert.deepEqual(runtime.receivedFeed?.features.dims, [1, 12, 772]);
  assert.deepEqual(runtime.receivedOutputs, ["probability"]);
  assert.equal(runtime.output?.disposals, 1);
  verifyInputDisposed(runtime);
  provider.dispose();
  assert.equal(runtime.releases, 1);
});

for (const length of [0, featureCount - 1, featureCount + 1]) {
  test(`rhythm scoring rejects feature vector length ${length} before inference`, async (t) => {
    const { provider, runtime } = await verifiedProvider(t);
    await assert.rejects(
      provider.score(new Float32Array(length)),
      /Invalid rhythm features/,
    );
    assert.equal(runtime.runs, 0);
  });
}

for (const probability of [0, 0.25, 1]) {
  test(`rhythm scoring returns valid probability ${probability} with input and output disposal`, async (t) => {
    const output = fakeOutput([probability]);
    const { provider, runtime } = await verifiedProvider(t, { output });
    assert.equal(await provider.score(features()), probability);
    assert.equal(runtime.runs, 1);
    assert.equal(output.disposals, 1);
    verifyInputDisposed(runtime);
  });
}

for (const [label, output] of [
  ["missing output", null],
  ["empty values", fakeOutput([], [1, 0])],
  ["rank-one output", fakeOutput([0.75], [1])],
  ["rank-three output", fakeOutput([0.75], [1, 1, 1])],
  ["wrong batch", fakeOutput([0.75, 0.1], [2, 1])],
  ["shape and payload disagree", fakeOutput([0.75, 0.1])],
  ["NaN", fakeOutput([NaN])],
  ["infinite", fakeOutput([Infinity])],
  ["negative", fakeOutput([-0.01])],
  ["greater than one", fakeOutput([1.01])],
] as const) {
  test(`rhythm scoring rejects ${label} probability and frees available tensors`, async (t) => {
    const { provider, runtime } = await verifiedProvider(t, { output });
    await assert.rejects(
      provider.score(features()),
      /Invalid rhythm probability/,
    );
    if (output) assert.equal(output.disposals, 1);
    verifyInputDisposed(runtime);
  });
}

test("rhythm scoring releases input tensor after backend rejects inference", async (t) => {
  const { provider, runtime } = await verifiedProvider(t, {
    runError: new Error("synthetic inference rejected"),
  });
  await assert.rejects(
    provider.score(features()),
    /synthetic inference rejected/,
  );
  assert.equal(runtime.runs, 1);
  verifyInputDisposed(runtime);
});

test("rhythm scoring does not mistake a multi-element model output for its required scalar probability", async (t) => {
  // Documented model contract (docs/release-readiness.md): [1,12,772] -> [1,1].
  const output = fakeOutput([0.9, 0.1], [1, 2]);
  const { provider, runtime } = await verifiedProvider(t, { output });
  try {
    await assert.rejects(
      provider.score(features()),
      /Invalid rhythm probability|shape/i,
    );
  } finally {
    assert.equal(output.disposals, 1);
    verifyInputDisposed(runtime);
  }
});

for (const value of [NaN, Infinity, -Infinity]) {
  test(`rhythm provider refuses nonfinite feature ${value} before invoking the classifier`, async (t) => {
    const { provider, runtime } = await verifiedProvider(t);
    const malformed = features();
    malformed[13] = value;
    await assert.rejects(provider.score(malformed), /Invalid rhythm features/);
    assert.equal(runtime.runs, 0);
  });
}

test("rhythm scoring frees unexpected returned tensors even when the expected output is absent", async (t) => {
  const extra = fakeOutput([0.25]);
  const { provider, runtime } = await verifiedProvider(t, {
    output: null,
    extraOutputs: { unexpected: extra, sameReference: extra },
  });
  await assert.rejects(
    provider.score(features()),
    /Invalid rhythm probability shape/,
  );
  assert.equal(extra.disposals, 1);
  verifyInputDisposed(runtime);
});

test("rhythm scoring frees every distinct tensor when runtime returns extra outputs", async (t) => {
  const probability = fakeOutput([0.75]);
  const extra = fakeOutput([0.1]);
  const { provider, runtime } = await verifiedProvider(t, {
    output: probability,
    extraOutputs: { alias: probability, auxiliary: extra },
  });
  assert.equal(await provider.score(features()), 0.75);
  assert.deepEqual(runtime.receivedOutputs, ["probability"]);
  assert.equal(probability.disposals, 1);
  assert.equal(extra.disposals, 1);
  verifyInputDisposed(runtime);
});

test("optional rhythm remains strictly tied to exact base identity rather than a model nickname", () => {
  const base = {
    kind: "onnx",
    embeddingDimensions: 768,
    windowSamples: 80000,
    hopSamples: 80000,
    modelSha256: V62_SHA256,
  };
  assert.equal(isExactRhythmBase(base, "v6.2", "onnx-logits", true), true);
  assert.equal(
    isExactRhythmBase(
      { ...base, modelSha256: V62_SHA256.toUpperCase() },
      "v6.2",
      "onnx-logits",
      true,
    ),
    false,
  );
  assert.equal(isExactRhythmBase(base, "v6.2", "linear-head", true), false);
});
