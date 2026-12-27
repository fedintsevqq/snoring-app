import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import {
  AstSnoreHysteresisTracker,
  attachSnoreDetection,
  hasV6OnnxBundle,
  parseYamnetHeadArtifact,
  RespiratoryPatternTracker,
  SecondRms,
  SnoreEventTracker,
  startWorkletPort,
  StreamingResampler,
  V62_HEAD_SHA256,
} from "../src/lib/snore-detection";
import { V62_SHA256 } from "../src/lib/rhythm-detection";
import type {
  RespiratoryAcousticEvent,
  SnoreEvent,
} from "../src/lib/recordings";

const localOrigin = "https://runtime-fixture.invalid";
const head = {
  format: "xrapa.audio-encoder-linear-head.v1",
  modelVersion: "v6.2",
  baseModel: "ast-audioset-finetuned",
  embeddingDimensions: 768,
  threshold: 0.84,
};
const headText = JSON.stringify(head);
const headBytes = new TextEncoder().encode(headText);
const silence = () => new Float32Array(80000);
function install<T>(t: TestContext, name: string, value: T) {
  const previous = Object.getOwnPropertyDescriptor(globalThis, name);
  Object.defineProperty(globalThis, name, {
    value,
    configurable: true,
    writable: true,
  });
  t.after(() => {
    if (previous) Object.defineProperty(globalThis, name, previous);
    else Reflect.deleteProperty(globalThis, name);
  });
}

type FixtureOptions = {
  setupFailure?:
    | "module"
    | "source"
    | "filter"
    | "worklet"
    | "gain"
    | "connect"
    | "listen"
    | "start";
  cleanupThrows?: boolean;
  response?: "bad-embedding" | "bad-logit" | "worker-error";
  hold?: boolean;
  logits?: number[];
};
/**
 * This fixture replaces all hardware, I/O, model inference and checksum output.
 * The checksum stub is explicitly restricted to the exact synthetic head bytes.
 * It must never be mistaken for a verification of real v6.2 weights.
 */
function fixture(t: TestContext, options: FixtureOptions = {}) {
  const state = {
    log: [] as string[],
    requests: [] as string[],
    encode: 0,
    releases: 0,
    connections: [] as string[],
    disconnected: [] as string[],
    errors: [] as Error[],
    workerConfig: undefined as unknown,
    latest: undefined as (() => void) | undefined,
  };
  const fail = (at: FixtureOptions["setupFailure"]) => {
    if (options.setupFailure === at) throw Error("setup:" + at);
  };
  const env = process.env.NEXT_PUBLIC_SNORE_AST_V62_PRESENT;
  process.env.NEXT_PUBLIC_SNORE_AST_V62_PRESENT = "1";
  t.after(() => {
    if (env === undefined) delete process.env.NEXT_PUBLIC_SNORE_AST_V62_PRESENT;
    else process.env.NEXT_PUBLIC_SNORE_AST_V62_PRESENT = env;
  });
  install(t, "window", { location: { origin: localOrigin } });
  t.mock.method(globalThis, "fetch", async (input: URL | string) => {
    const uri = String(input);
    state.requests.push(uri);
    assert.equal(
      uri,
      localOrigin + "/models/snore-ast-v6-head.json",
      "unexpected network request",
    );
    return new Response(headText);
  });
  t.mock.method(
    crypto.subtle,
    "digest",
    async (algorithm: AlgorithmIdentifier, input: BufferSource) => {
      assert.equal(algorithm, "SHA-256");
      const bytes = ArrayBuffer.isView(input)
        ? new Uint8Array(input.buffer, input.byteOffset, input.byteLength)
        : new Uint8Array(input);
      assert.deepEqual(
        bytes,
        headBytes,
        "stub only signs exact synthetic head",
      );
      return Uint8Array.from(Buffer.from(V62_HEAD_SHA256, "hex")).buffer;
    },
  );
  class Worker {
    onmessage?: (e: { data: unknown }) => void;
    onerror?: (event: Event) => void;
    onmessageerror?: (event: Event) => void;
    postMessage(message: {
      type: string;
      id: number;
      config?: unknown;
      samples?: Float32Array;
    }) {
      if (message.type === "init") {
        state.workerConfig = message.config;
        queueMicrotask(() =>
          this.onmessage?.({
            data: { id: message.id, modelSha256: V62_SHA256 },
          }),
        );
        return;
      }
      assert.equal(message.type, "encode");
      assert.equal(message.samples?.length, 80000);
      assert.ok(message.samples?.every(Number.isFinite));
      const index = state.encode++;
      const embedding = new Float32Array(
        options.response === "bad-embedding" ? 767 : 768,
      );
      embedding[0] = 1;
      const reply = () => {
        if (options.response === "worker-error")
          this.onmessage?.({
            data: { id: message.id, error: "synthetic worker error" },
          });
        else
          this.onmessage?.({
            data: {
              id: message.id,
              embedding,
              logit:
                options.response === "bad-logit"
                  ? NaN
                  : (options.logits?.[index] ?? 0),
            },
          });
      };
      if (options.hold && index === 0) state.latest = reply;
      else queueMicrotask(reply);
    }
    terminate() {
      state.releases++;
    }
  }
  class Port extends EventTarget {
    override addEventListener(
      ...args: Parameters<EventTarget["addEventListener"]>
    ) {
      fail("listen");
      state.log.push("listen");
      super.addEventListener(...args);
    }
    override removeEventListener(
      ...args: Parameters<EventTarget["removeEventListener"]>
    ) {
      state.log.push("remove");
      super.removeEventListener(...args);
      if (options.cleanupThrows) throw Error("remove failed");
    }
    start() {
      state.log.push("start");
      fail("start");
    }
    close() {
      state.log.push("close");
      if (options.cleanupThrows) throw Error("close failed");
    }
  }
  let activePort: Port | undefined;
  class GraphNode {
    constructor(readonly name: string) {}
    connect(to: GraphNode) {
      state.connections.push(this.name + ">" + to.name);
      fail("connect");
      return to;
    }
    disconnect() {
      state.disconnected.push(this.name);
      if (options.cleanupThrows) throw Error("disconnect failed");
    }
  }
  class Worklet extends GraphNode {
    port = new Port();
    constructor(_context: unknown, name: string, settings: unknown) {
      super("worklet");
      fail("worklet");
      assert.equal(name, "hrapanet-pcm-capture");
      assert.deepEqual(settings, {
        numberOfInputs: 1,
        numberOfOutputs: 1,
        outputChannelCount: [1],
      });
      activePort = this.port;
    }
  }
  install(t, "Worker", Worker);
  install(t, "AudioWorkletNode", Worklet);
  const filter = Object.assign(new GraphNode("filter"), {
    type: "",
    frequency: { value: 0 },
  });
  const muted = Object.assign(new GraphNode("muted"), { gain: { value: 1 } });
  const context = {
    sampleRate: 16000,
    destination: new GraphNode("destination"),
    audioWorklet: {
      addModule: async (url: string) => {
        assert.equal(url, localOrigin + "/audio-worklets/pcm-capture.js");
        fail("module");
      },
    },
    createMediaStreamSource() {
      fail("source");
      return new GraphNode("source");
    },
    createBiquadFilter() {
      fail("filter");
      return filter;
    },
    createGain() {
      fail("gain");
      return muted;
    },
  } as unknown as AudioContext;
  const events: SnoreEvent[] = [];
  const attach = (
    extra: Parameters<typeof attachSnoreDetection>[5] = {},
    errorCallback: (e: Error) => void = (e) => {
      state.errors.push(e);
    },
  ) =>
    attachSnoreDetection(
      context,
      {} as MediaStream,
      (e) => events.push(e),
      errorCallback,
      0.84,
      extra,
    );
  const send = (data: Float32Array) => {
    assert.ok(activePort);
    activePort.dispatchEvent(new MessageEvent("message", { data }));
  };
  return { state, attach, send, filter, muted, events, context };
}
test("live runtime attaches local muted mono graph and releases exactly once", async (t) => {
  const f = fixture(t);
  const session = await f.attach();
  assert.equal(session.modelVersion, "v6.2");
  assert.equal(session.coverage, 0);
  assert.equal(f.filter.type, "lowpass");
  assert.equal(f.filter.frequency.value, 6400);
  assert.equal(f.muted.gain.value, 0);
  assert.deepEqual(f.state.connections, [
    "source>filter",
    "filter>worklet",
    "worklet>muted",
    "muted>destination",
  ]);
  assert.equal(f.state.requests.length, 1);
  const workerConfig = f.state.workerConfig as Record<string, unknown>;
  assert.equal(
    workerConfig.modelUrl,
    localOrigin + "/models/snore-ast-v6.onnx",
  );
  assert.equal(workerConfig.expectedModelSha256, V62_SHA256);
  await session.stop();
  await session.stop();
  assert.equal(f.state.releases, 1);
  assert.deepEqual(f.state.disconnected, [
    "source",
    "filter",
    "worklet",
    "muted",
  ]);
  assert.deepEqual(f.state.log, ["listen", "start", "remove", "close"]);
  f.send(silence());
  assert.equal(f.state.encode, 0);
});
for (const setupFailure of [
  "module",
  "source",
  "filter",
  "worklet",
  "gain",
  "connect",
  "listen",
  "start",
] as const) {
  test(`live runtime cleans partially initialized graph after ${setupFailure}`, async (t) => {
    const f = fixture(t, { setupFailure, cleanupThrows: true });
    await assert.rejects(f.attach(), new RegExp("setup:" + setupFailure));
    assert.equal(f.state.releases, 1);
    const expected = {
      module: [],
      source: [],
      filter: ["source"],
      worklet: ["source", "filter"],
      gain: ["source", "filter", "worklet"],
      connect: ["source", "filter", "worklet", "muted"],
      listen: ["source", "filter", "worklet", "muted"],
      start: ["source", "filter", "worklet", "muted"],
    }[setupFailure];
    assert.deepEqual(f.state.disconnected, expected);
    if (setupFailure === "listen" || setupFailure === "start")
      assert.deepEqual(f.state.log.slice(-2), ["remove", "close"]);
  });
}
test("live runtime drains inference on stop, computes coverage from expected duration, suppresses later capture", async (t) => {
  const f = fixture(t, { hold: true });
  const session = await f.attach();
  f.send(silence());
  f.send(silence());
  assert.equal(f.state.encode, 1);
  let stopped = false;
  const job = session.stop(15).then(() => {
    stopped = true;
  });
  await Promise.resolve();
  assert.equal(stopped, false);
  assert.ok(f.state.latest);
  f.state.latest();
  await job;
  assert.equal(f.state.encode, 2);
  assert.equal(session.coverage, 2 / 3);
  assert.equal(session.cardioRms?.length, 10);
  assert.ok(session.cardioRms?.every((x) => x === 0));
  assert.equal(f.state.releases, 1);
  f.send(silence());
  assert.equal(f.state.encode, 2);
});
test("live runtime bounded queue drops oldest waiting windows and reports coverage loss", async (t) => {
  const f = fixture(t, { hold: true });
  const session = await f.attach();
  for (let i = 0; i < 11; i++) f.send(silence());
  assert.equal(f.state.encode, 1);
  const stopping = session.stop(55);
  assert.ok(f.state.latest);
  f.state.latest();
  await stopping;
  assert.equal(f.state.encode, 9);
  assert.equal(session.coverage, 9 / 11);
  assert.equal(f.state.releases, 1);
});
for (const response of [
  "bad-embedding",
  "bad-logit",
  "worker-error",
] as const) {
  test(`live runtime stops inference after ${response}; cleanup survives throwing callbacks`, async (t) => {
    const f = fixture(t, { response, cleanupThrows: true });
    let reports = 0;
    const session = await f.attach({}, (error) => {
      f.state.errors.push(error);
      reports++;
      throw Error("UI callback");
    });
    f.send(silence());
    f.send(silence());
    await session.stop(10);
    assert.equal(f.state.encode, 1);
    assert.equal(reports, 1);
    assert.equal(session.coverage, 0);
    assert.equal(f.state.releases, 1);
    assert.deepEqual(f.state.disconnected, [
      "source",
      "filter",
      "worklet",
      "muted",
    ]);
  });
}
for (const bedroomMode of ["solo", "partner"] as const) {
  test(`live runtime emits event and only captures partner metadata in ${bedroomMode} mode`, async (t) => {
    const f = fixture(t, { logits: [4, 4, 0] });
    const session = await f.attach({
      bedroomMode,
      onRhythmAvailability: () => {
        throw Error("optional UI");
      },
    });
    f.send(silence());
    f.send(silence());
    f.send(silence());
    await session.stop();
    assert.equal(session.coverage, 1);
    assert.equal(f.events.length, 1);
    const event = f.events[0];
    assert.equal(event.startSecond, 0);
    assert.equal(event.endSecond, 10);
    if (bedroomMode === "partner") {
      assert.equal(event.partnerEmbedding?.length, 768);
      assert.equal(event.partnerEmbedding?.[0], 1);
      assert.equal(event.medianDbfs, -160);
    } else assert.equal(event.partnerEmbedding, undefined);
  });
}
test("verified AST never collects incompatible 1024d personal review embeddings", async (t) => {
  const f = fixture(t, { logits: [0, 4, 4] });
  let reviews = 0;
  const session = await f.attach({
    onReviewCandidate: () => {
      reviews++;
      throw Error("optional review UI");
    },
  });
  f.send(silence());
  f.send(silence());
  f.send(silence());
  await session.stop();
  assert.equal(reviews, 0);
  assert.equal(session.coverage, 1);
  assert.equal(f.events.length, 1);
  assert.equal(f.state.errors.length, 0);
});
test("worklet unsupported rejects before any network request", async (t) => {
  install(t, "AudioWorkletNode", undefined);
  const request = t.mock.method(globalThis, "fetch", async () => {
    throw Error("must not fetch");
  });
  await assert.rejects(
    attachSnoreDetection({} as AudioContext, {} as MediaStream, () => {}),
    { message: "Локальный анализ микрофона недоступен в этой среде." },
  );
  assert.equal(request.mock.callCount(), 0);
});
for (const score of [-1, 1.1, NaN, Infinity]) {
  test(`invalid live threshold ${score} is rejected before model or microphone access`, async () => {
    await assert.rejects(
      attachSnoreDetection(
        {} as AudioContext,
        {} as MediaStream,
        () => {},
        undefined,
        score,
      ),
      /Порог детектора/,
    );
  });
}
test("worklet startup keeps original error even when every cleanup also throws", () => {
  const calls: string[] = [];
  const worklet = {
    port: {
      addEventListener() {
        calls.push("add");
        throw Error("root");
      },
      removeEventListener() {
        calls.push("remove");
        throw Error("second");
      },
      close() {
        calls.push("close");
        throw Error("third");
      },
    },
  } as unknown as AudioWorkletNode;
  assert.throws(
    () =>
      startWorkletPort(
        worklet,
        () => {},
        () => {
          calls.push("cleanup");
          throw Error("fourth");
        },
      ),
    /root/,
  );
  assert.deepEqual(calls, ["add", "remove", "close", "cleanup"]);
});
for (const sourceRate of [0, -1, NaN, Infinity]) {
  test(`resampler rejects invalid source rate ${sourceRate}`, () =>
    assert.throws(() => new StreamingResampler(sourceRate), /Частота/));
}
test("resampler produces linear interpolation across one-sample chunks and empty chunk", () => {
  const resampler = new StreamingResampler(8000, 16000);
  const values = [
    ...resampler.process(Float32Array.of(0)),
    ...resampler.process(new Float32Array()),
    ...resampler.process(Float32Array.of(1)),
    ...resampler.process(Float32Array.of(0)),
  ];
  assert.deepEqual(values, [0, 0.5, 1, 0.5, 0]);
});
test("second RMS carries partial windows, exposes peak and saturates only complete seconds", () => {
  const rms = new SecondRms();
  rms.add(new Float32Array(15999).fill(0.5));
  assert.deepEqual(rms.values, []);
  rms.add(Float32Array.of(0.5));
  rms.add(new Float32Array(16000).fill(-2));
  assert.deepEqual(rms.values, [0.5, 1]);
  assert.deepEqual(rms.peaks, [0.5, 1]);
});
test("head malformed AST format rejects wrong dimension before model launch", () => {
  assert.throws(
    () => parseYamnetHeadArtifact({ ...head, embeddingDimensions: 1024 }),
    /AST формат/,
  );
});
test("head invalid AST confidence refuses non-finite threshold", () => {
  assert.throws(
    () => parseYamnetHeadArtifact({ ...head, threshold: NaN }),
    /неверный порог/,
  );
});
test("head optional nested threshold is honored", () => {
  const { threshold: ignored, ...noTop } = head;
  void ignored;
  const parsed = parseYamnetHeadArtifact({
    ...noTop,
    outputs: { snore: { threshold: 0.91 } },
  });
  assert.equal(parsed.threshold, 0.91);
});
test("bundle probes both local resources with HEAD and requires both", async () => {
  const requests: string[] = [];
  const request: typeof fetch = async (input, init) => {
    assert.equal(init?.method, "HEAD");
    requests.push(String(input));
    return new Response(null, {
      status: String(input).endsWith(".json") ? 404 : 200,
    });
  };
  assert.equal(await hasV6OnnxBundle(localOrigin, request), false);
  assert.deepEqual(requests, [
    localOrigin + "/models/snore-ast-v6.onnx",
    localOrigin + "/models/snore-ast-v6-head.json",
  ]);
});
test("respiratory tracker flushes real consecutive spans and closes on gap/quiet", () => {
  const events: RespiratoryAcousticEvent[] = [];
  const tracker = new RespiratoryPatternTracker(
    (e) => events.push(e),
    0.5,
    "synthetic",
  );
  tracker.add(0.6, 0);
  tracker.add(0.8, 0.48);
  tracker.add(0.7, 0.96);
  tracker.add(0.1, 1.44);
  tracker.add(0.1, 1.92);
  tracker.add(0.9, 10);
  tracker.add(0.8, 10.48);
  tracker.add(0.7, 20);
  tracker.flush();
  tracker.flush();
  assert.equal(events.length, 2);
  assert.equal(events[0].score, 0.8);
  assert.equal(events[0].kind, "other-respiratory-pattern");
  assert.equal(events[1].startSecond, 10);
  assert.notEqual(events[0].id, events[1].id);
});
test("AST invalid repeated timestamps never establish evidence", () => {
  const events: SnoreEvent[] = [];
  const tracker = new AstSnoreHysteresisTracker((e) => events.push(e));
  tracker.add(0.99, 0);
  tracker.add(0.99, 0);
  tracker.flush();
  assert.equal(events.length, 0);
});
test("YAMNet repeated same timestamp cannot establish two independent windows", () => {
  const events: SnoreEvent[] = [];
  const tracker = new SnoreEventTracker((e) => events.push(e));
  tracker.add(0.99, 1);
  tracker.add(0.99, 1);
  tracker.flush();
  assert.equal(
    events.length,
    0,
    "a duplicated frame is not a second independent model observation",
  );
});
test("respiratory repeated same timestamp cannot establish two independent windows", () => {
  const events: RespiratoryAcousticEvent[] = [];
  const tracker = new RespiratoryPatternTracker(
    (e) => events.push(e),
    0.5,
    "synthetic",
  );
  tracker.add(0.99, 1);
  tracker.add(0.99, 1);
  tracker.flush();
  assert.equal(
    events.length,
    0,
    "a duplicated frame is not a second independent model observation",
  );
});
test("YAMNet ignores duplicate/backward frames without losing valid adjacent sequence", () => {
  const events: SnoreEvent[] = [];
  const tracker = new SnoreEventTracker((e) => events.push(e));
  tracker.add(0.85, 1);
  tracker.add(0.99, 1); // no additional independent observation or score
  tracker.add(0.99, 0.9);
  tracker.add(0.86, 1.48);
  tracker.add(0.1, 1.48); // stale quiet message cannot close the sequence
  tracker.add(0.87, 1.96);
  tracker.flush();
  assert.equal(events.length, 1);
  assert.equal(events[0].startSecond, 1);
  assert.equal(events[0].endSecond, 1.96 + 0.975);
  assert.equal(events[0].score, 0.87);
});
test("respiratory tracker ignores duplicate/backward frames without losing valid adjacent sequence", () => {
  const events: RespiratoryAcousticEvent[] = [];
  const tracker = new RespiratoryPatternTracker(
    (e) => events.push(e),
    0.5,
    "synthetic",
  );
  tracker.add(0.6, 1);
  tracker.add(0.99, 1);
  tracker.add(0.99, 0.9);
  tracker.add(0.65, 1.48);
  tracker.add(0.1, 1.48);
  tracker.add(0.7, 1.96);
  tracker.flush();
  assert.equal(events.length, 1);
  assert.equal(events[0].startSecond, 1);
  assert.equal(events[0].endSecond, 1.96 + 0.975);
  assert.equal(events[0].score, 0.7);
});
