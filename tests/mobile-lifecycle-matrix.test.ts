import assert from "node:assert/strict";
import { test } from "node:test";
import { indexedDB, IDBKeyRange } from "fake-indexeddb";
import {
  acquireNativeNightOperation,
  analyzeStoredNativeNight,
  canAnalyzeNativeNight,
  decodeNativeChunk,
  describeMobileNightError,
  fillNativeSoundSamples,
  getNativeNightBusy,
  importNativeNight,
  isNativeMobile,
  makeNightWavHeader,
  PcmSoundEnvelope,
  readNativeNightPcm,
  subscribeNativeNightBusy,
  type NativeNightStatus,
  type NightBridge,
} from "../src/lib/mobile-night-recorder";
import {
  analyzeMobileNight,
  type MobileNightAnalysis,
} from "../src/lib/mobile-night-analysis";
import { parseYamnetHeadArtifact } from "../src/lib/snore-detection";
import type { AudioEncoderProvider } from "../src/lib/audio-encoder";
import {
  countNativeImportParts,
  getRecording,
  getRecordingBlob,
  listRecordings,
  saveNativeImportPart,
  commitNativeImport,
  type Recording,
} from "../src/lib/recordings";
import {
  elapsedAtStop,
  elapsedSegmentSeconds,
  hasLiveAudioTrack,
  requestMicrophoneStream,
  sampleSecondForBucket,
  shouldRefreshRecordingLease,
  shouldRetryWakeLockRequest,
} from "../src/lib/recording-lifecycle";

// This file uses a per-process in-memory database and no live microphone or model.
Object.defineProperty(globalThis, "indexedDB", {
  value: indexedDB,
  configurable: true,
});
Object.defineProperty(globalThis, "IDBKeyRange", {
  value: IDBKeyRange,
  configurable: true,
});
const pcm = (values: number[]) => {
  const result = new Uint8Array(values.length * 2);
  const view = new DataView(result.buffer);
  values.forEach((value, i) => view.setInt16(i * 2, value, true));
  return result;
};
// Independent canonical fixture (avoid using the header under test as an oracle).
function wav(data: Uint8Array) {
  const bytes = Buffer.alloc(44 + data.length);
  bytes.write("RIFF", 0);
  bytes.writeUInt32LE(bytes.length - 8, 4);
  bytes.write("WAVEfmt ", 8);
  bytes.writeUInt32LE(16, 16);
  bytes.writeUInt16LE(1, 20);
  bytes.writeUInt16LE(1, 22);
  bytes.writeUInt32LE(16000, 24);
  bytes.writeUInt32LE(32000, 28);
  bytes.writeUInt16LE(2, 32);
  bytes.writeUInt16LE(16, 34);
  bytes.write("data", 36);
  bytes.writeUInt32LE(data.length, 40);
  bytes.set(data, 44);
  return { wavBase64: bytes.toString("base64"), durationMs: data.length / 32 };
}
const data = pcm([0, 1, -1, 32767, -32768, 1234, -1234, 42]);
const canonical = wav(data);
for (const [label, size] of [
  ["zero", 0],
  ["negative", -2],
  ["odd", 3],
  ["fractional", 2.5],
  ["NaN", NaN],
  ["infinite", Infinity],
  ["unsafe", Number.MAX_SAFE_INTEGER + 1],
  ["RIFF 32-bit overflow", 0xffffffdc],
] as const) {
  test(`native WAV header rejects ${label} byte count`, () => {
    assert.throws(() => makeNightWavHeader(size), /RIFF capacity/);
  });
}
for (const size of [2, 32, 32000, 32002, 1920000, 0xffffffda]) {
  test(`native WAV header canonical fields for ${size} bytes`, () => {
    const h = Buffer.from(makeNightWavHeader(size));
    assert.equal(h.length, 44);
    assert.equal(h.toString("ascii", 0, 4), "RIFF");
    assert.equal(h.readUInt32LE(4), size + 36);
    assert.equal(h.toString("ascii", 8, 16), "WAVEfmt ");
    assert.equal(h.readUInt32LE(16), 16);
    assert.deepEqual(
      [
        h.readUInt16LE(20),
        h.readUInt16LE(22),
        h.readUInt32LE(24),
        h.readUInt32LE(28),
        h.readUInt16LE(32),
        h.readUInt16LE(34),
      ],
      [1, 1, 16000, 32000, 2, 16],
    );
    assert.equal(h.toString("ascii", 36, 40), "data");
    assert.equal(h.readUInt32LE(40), size);
  });
}
for (const [label, offset, value] of [
  ["RIFF magic", 0, 88],
  ["WAVE magic", 8, 88],
  ["fmt marker", 12, 88],
  ["data marker", 36, 88],
  ["container length", 4, 0],
  ["fmt length", 16, 18],
  ["compressed format", 20, 3],
  ["stereo channels", 22, 2],
  ["sample rate", 24, 1],
  ["byte rate", 28, 1],
  ["block alignment", 32, 4],
  ["bit depth", 34, 8],
  ["PCM length", 40, 0],
] as const) {
  test(`native decoder rejects corrupted ${label}`, () => {
    const bytes = Buffer.from(canonical.wavBase64, "base64");
    bytes[offset] = value;
    assert.throws(
      () =>
        decodeNativeChunk({
          ...canonical,
          wavBase64: bytes.toString("base64"),
        }),
      /Invalid PCM16/,
    );
  });
}
for (const [label, durationMs] of [
  ["zero", 0],
  ["negative", -1],
  ["NaN", NaN],
  ["infinite", Infinity],
  ["over a minute", 60002],
  ["duration inconsistent", 1.5001],
] as const) {
  test(`native chunk rejects ${label} duration`, () => {
    assert.throws(() => decodeNativeChunk({ ...canonical, durationMs }));
  });
}
for (const [label, encoded] of [
  ["bad base64 alphabet", "!!!!"],
  ["truncated header", Buffer.alloc(43).toString("base64")],
  ["header without data", Buffer.alloc(44).toString("base64")],
  ["partial PCM sample", wav(new Uint8Array([1, 2, 3])).wavBase64],
  [
    "extra trailing bytes",
    Buffer.concat([
      Buffer.from(canonical.wavBase64, "base64"),
      Buffer.alloc(2),
    ]).toString("base64"),
  ],
] as const) {
  test(`native chunk rejects ${label}`, () => {
    assert.throws(() =>
      decodeNativeChunk({ ...canonical, wavBase64: encoded }),
    );
  });
}
for (const values of [
  [-32768],
  [32767],
  [0, 0],
  [1, -1],
  [0, 1, -1, 32767, -32768],
]) {
  test(`native PCM preserves exact signed samples: ${values.join(",")}`, () => {
    const raw = pcm(values);
    assert.deepEqual(decodeNativeChunk(wav(raw)), raw);
  });
}
test("native duration tolerance accepts exactly +1ms", () => {
  assert.deepEqual(
    decodeNativeChunk({ ...canonical, durationMs: canonical.durationMs + 1 }),
    data,
  );
});
for (const [label, values, rms, peak] of [
  ["silence", [0, 0], 0, 0],
  ["positive clipping", [32767], 32767 / 32768, 32767 / 32768],
  ["negative clipping", [-32768], 1, 1],
  ["mixed polarity", [16384, -16384], 0.5, 0.5],
  ["transient", [0, 0, 0, -32768], 0.5, 1],
] as const) {
  test(`native envelope oracle: ${label}`, () => {
    const e = new PcmSoundEnvelope();
    e.add(pcm([...values]));
    e.flush();
    assert.deepEqual(e.values, [{ second: 0, rms, peak }]);
    e.flush();
    assert.equal(e.values.length, 1);
  });
}
for (const split of [1, 4095, 15999, 16000, 16001]) {
  test(`native envelope chunk boundary at sample ${split}`, () => {
    const a = pcm([...Array<number>(16000).fill(16384), -32768]);
    const e = new PcmSoundEnvelope();
    e.add(a.subarray(0, split * 2));
    e.add(a.subarray(split * 2));
    e.flush();
    assert.deepEqual(e.values, [
      { second: 0, rms: 0.5, peak: 0.5 },
      { second: 1, rms: 1, peak: 1 },
    ]);
  });
}
test("native envelope rejects odd PCM without changing accumulated state", () => {
  const e = new PcmSoundEnvelope();
  e.add(pcm([16384]));
  assert.throws(() => e.add(new Uint8Array([1])), /PCM16/);
  e.flush();
  assert.deepEqual(e.values, [{ second: 0, rms: 0.5, peak: 0.5 }]);
});

let sequence = 0;
const status = (patch: Partial<NativeNightStatus> = {}): NativeNightStatus => ({
  sessionId: `matrix-${++sequence}`,
  state: "stopped",
  chunks: 2,
  durationMs: 1,
  ...patch,
});
function bridge(
  s: NativeNightStatus,
  read: NightBridge["read"] = async () => canonical,
  discard: NightBridge["discard"] = async () => undefined,
): NightBridge {
  return {
    status: async () => s,
    start: async () => s,
    stop: async () => s,
    read,
    discard,
  };
}
for (const [label, patch] of [
  ["null id", { sessionId: null }],
  ["path traversal", { sessionId: "../not-valid" }],
  ["slash", { sessionId: "a/b" }],
  ["overlong id", { sessionId: "a".repeat(129) }],
  ["idle", { state: "idle" }],
  ["active recording", { state: "recording" }],
  ["zero chunks", { chunks: 0 }],
  ["negative chunks", { chunks: -1 }],
  ["fractional chunks", { chunks: 1.5 }],
  ["excessive chunks", { chunks: 99999 }],
  ["unknown duration", { durationMs: NaN }],
  ["zero duration", { durationMs: 0 }],
] as const) {
  test(`native import rejects ${label} before touching bridge`, async () => {
    const s = status(patch);
    let touched = false;
    const fail = async (): Promise<never> => {
      touched = true;
      throw Error("bridge touched");
    };
    await assert.rejects(
      importNativeNight(s, bridge(s, fail, fail)),
      /No stopped native session/,
    );
    assert.equal(touched, false);
  });
}
for (const [label, state, durationMs, expected] of [
  ["exact", "stopped", 1, "ready"],
  ["drift within chunk tolerance", "stopped", 3, "ready"],
  ["duration mismatch", "stopped", 3.01, "interrupted"],
  ["native error", "error", 1, "interrupted"],
] as const) {
  test(`native import completion classification: ${label}`, async () => {
    const s = status({ state, durationMs });
    const progress: number[][] = [];
    const row = await importNativeNight(s, bridge(s), (done, total) =>
      progress.push([done, total]),
    );
    assert.equal(row.status, expected);
    assert.equal(row.duration, 0.001);
    assert.equal(row.audioClockDiscontinuous, true);
    assert.equal(row.snoreAnalysisStatus, "unavailable");
    assert.deepEqual(progress, [
      [1, 2],
      [2, 2],
    ]);
    assert.equal(row.size, 76);
    assert.equal(row.snoreEvents, undefined);
  });
}
test("concurrent native import same session reads once and discards once", async () => {
  const s = status();
  let reads = 0,
    discards = 0;
  const b = bridge(
    s,
    async () => {
      reads++;
      return canonical;
    },
    async () => {
      discards++;
    },
  );
  const [a, c] = await Promise.all([
    importNativeNight(s, b),
    importNativeNight(s, b),
  ]);
  assert.equal(a.id, c.id);
  assert.equal(reads, 2);
  assert.equal(discards, 1);
});
test("native import failure at first part can retry without a record", async () => {
  const s = status();
  const id = "native-night-" + s.sessionId;
  let discarded = false;
  await assert.rejects(
    importNativeNight(
      s,
      bridge(
        s,
        async () => {
          throw Error("read failure");
        },
        async () => {
          discarded = true;
        },
      ),
    ),
    /read failure/,
  );
  assert.equal(await getRecording(id), undefined);
  assert.equal(discarded, false);
  assert.equal((await importNativeNight(s, bridge(s))).id, id);
});
test("native recovery repairs an uncommitted mismatched partial PCM", async () => {
  const s = status();
  const id = "native-night-" + s.sessionId;
  await saveNativeImportPart(id, 1, new Blob([pcm([7, 7])]));
  const row = await importNativeNight(s, bridge(s));
  const file = new Uint8Array(
    await (await getRecordingBlob(row.id)).arrayBuffer(),
  );
  assert.deepEqual(file.slice(44, 60), data);
  assert.equal(await countNativeImportParts(id), 3);
});
test("committed native session with changed source must not discard original", async () => {
  const s = status();
  const row = await importNativeNight(s, bridge(s));
  let discarded = false;
  await assert.rejects(
    importNativeNight(
      s,
      bridge(
        s,
        async () => wav(pcm([9])),
        async () => {
          discarded = true;
        },
      ),
    ),
    /Previously imported part differs/,
  );
  assert.equal(discarded, false);
  assert.deepEqual(await getRecording(row.id), row);
});
test("unexpected extra uncommitted part blocks native discard", async () => {
  const s = status();
  const id = "native-night-" + s.sessionId;
  await saveNativeImportPart(id, 9, new Blob([data]));
  let discarded = false;
  await assert.rejects(
    importNativeNight(
      s,
      bridge(s, undefined, async () => {
        discarded = true;
      }),
    ),
    /Unexpected stored parts/,
  );
  assert.equal(discarded, false);
  assert.equal(await getRecording(id), undefined);
});
test("independent native sessions remain isolated under parallel recovery", async () => {
  const a = status(),
    b = status();
  const [left, right] = await Promise.all([
    importNativeNight(a, bridge(a)),
    importNativeNight(
      b,
      bridge(b, async () => wav(pcm(Array<number>(8).fill(-9)))),
    ),
  ]);
  assert.notEqual(left.id, right.id);
  assert.notDeepEqual(
    await (await getRecordingBlob(left.id)).arrayBuffer(),
    await (await getRecordingBlob(right.id)).arrayBuffer(),
  );
  assert.equal(
    (await listRecordings()).filter(
      (r) => r.id === left.id || r.id === right.id,
    ).length,
    2,
  );
});
test("operation subscriptions are isolated during simulated remount", () => {
  const first: boolean[] = [],
    second: boolean[] = [];
  const off = subscribeNativeNightBusy(() => first.push(getNativeNightBusy()));
  const release = acquireNativeNightOperation();
  assert.ok(release);
  off();
  const off2 = subscribeNativeNightBusy(() =>
    second.push(getNativeNightBusy()),
  );
  try {
    assert.equal(acquireNativeNightOperation(), null);
    release();
  } finally {
    release();
    off2();
  }
  assert.deepEqual(first, [true]);
  assert.deepEqual(second, [false]);
});
const rowTemplate: Recording = {
  id: "native-night-fixture",
  startedAt: 1000,
  endedAt: 1001,
  duration: 0.001,
  size: 76,
  mimeType: "audio/wav",
  status: "ready",
  samples: [],
  snoreAnalysisStatus: "unavailable",
};
const event = {
  id: "s",
  startSecond: 0,
  endSecond: 0.001,
  score: 0.9,
  model: "synthetic",
  partnerEmbedding: [1, 0],
  speakerClusterId: 0 as const,
  speakerLabel: "user" as const,
};
for (const [label, patch, allowed] of [
  ["web row", { id: "web-fixture" }, false],
  ["wrong mime", { mimeType: "audio/webm" }, false],
  ["active row", { status: "recording" }, false],
  ["empty WAV", { size: 44 }, false],
  ["header only minus one", { size: 43 }, false],
  ["ready ML output", { snoreAnalysisStatus: "ready" }, false],
  ["existing snore event", { snoreEvents: [event] }, false],
  [
    "existing review",
    { snoreReviewCandidates: [{ ...event, personalizationEmbedding: [1] }] },
    false,
  ],
  [
    "existing rhythm event",
    { respiratoryAcousticEvents: [{ ...event, kind: "rhythm-cycle" }] },
    false,
  ],
  ["existing cardio", { cardioRms: [0.1] }, false],
  ["incomplete but no result", { snoreAnalysisStatus: "incomplete" }, true],
  ["interrupted local audio", { status: "interrupted" }, true],
] as const) {
  test(`native manual-analysis eligibility: ${label}`, () => {
    // Mutable array shape matches deserialized IndexedDB rows.
    assert.equal(
      canAnalyzeNativeNight({
        ...rowTemplate,
        ...structuredClone(patch),
      } as Recording),
      allowed,
    );
  });
}
async function storedRow() {
  const s = status();
  return importNativeNight(s, bridge(s));
}
async function collect(row: Recording, signal = new AbortController().signal) {
  const parts: Uint8Array[] = [];
  for await (const part of readNativeNightPcm(row, signal)) parts.push(part);
  return parts;
}
for (const [label, corrupted, regex] of [
  ["corrupt header", 0, /заголовок/],
  ["oversized part", 1, /повреждён/],
  ["odd part", 2, /повреждён/],
  ["missing index", 4, /повреждён/],
] as const) {
  test(`native saved PCM refuses ${label}`, async () => {
    const row = await storedRow();
    await saveNativeImportPart(
      row.id,
      corrupted,
      new Blob([new Uint8Array(corrupted === 1 ? 34 : 3)]),
    );
    await assert.rejects(collect(row), regex);
  });
}
test("native saved PCM refuses shorter content despite valid header", async () => {
  const row = await storedRow();
  await saveNativeImportPart(row.id, 2, new Blob([pcm([1])]));
  await assert.rejects(collect(row), /Размер записи/);
});
test("native saved PCM stops reading when cancellation happens between parts", async () => {
  const row = await storedRow();
  const controller = new AbortController();
  const reader = readNativeNightPcm(row, controller.signal)[
    Symbol.asyncIterator
  ]();
  assert.deepEqual((await reader.next()).value, data);
  controller.abort();
  await assert.rejects(reader.next(), /Анализ отменён/);
});
test("native backfill reconstructs old envelope while preserving original metadata/audio", async () => {
  const row = {
    ...rowTemplate,
    id: "native-night-old-envelope",
    note: "synthetic",
  };
  await saveNativeImportPart(row.id, 1, new Blob([data]));
  await saveNativeImportPart(row.id, 2, new Blob([data]));
  await commitNativeImport(row, new Blob([makeNightWavHeader(32)]));
  const before = await (await getRecordingBlob(row.id)).arrayBuffer();
  const updated = await fillNativeSoundSamples(
    row,
    new AbortController().signal,
  );
  assert.equal(updated?.samples.length, 1);
  assert.equal(updated?.samples[0].peak, 1);
  assert.equal(updated?.note, row.note);
  assert.deepEqual(
    await (await getRecordingBlob(row.id)).arrayBuffer(),
    before,
  );
  assert.equal(
    await fillNativeSoundSamples(updated!, new AbortController().signal),
    null,
  );
});
const ready: MobileNightAnalysis = {
  status: "ready",
  coverage: 1,
  rhythmModelAvailable: false,
  modelVersion: "synthetic",
  snoreEvents: [event],
  respiratoryAcousticEvents: [],
  snoreReviewCandidates: [],
  samples: [],
  cardioRms: [],
};
test("manual analysis refuses missing night before invoking model", async () => {
  let called = false;
  await assert.rejects(
    analyzeStoredNativeNight("native-night-none", {
      bedroomMode: "solo",
      threshold: 0.8,
      signal: new AbortController().signal,
      analyze: async () => {
        called = true;
        return ready;
      },
    }),
    /Нет записи/,
  );
  assert.equal(called, false);
});
test("manual analysis single flight releases lock after failure", async () => {
  const row = await storedRow();
  let started!: () => void, release!: () => void;
  const entered = new Promise<void>((r) => {
    started = r;
  });
  const hold = new Promise<void>((r) => {
    release = r;
  });
  const opts = {
    bedroomMode: "solo" as const,
    threshold: 0.8,
    signal: new AbortController().signal,
  };
  const job = analyzeStoredNativeNight(row.id, {
    ...opts,
    analyze: async () => {
      started();
      await hold;
      throw Error("model failed");
    },
  });
  await entered;
  try {
    await assert.rejects(
      analyzeStoredNativeNight(row.id, { ...opts, analyze: async () => ready }),
      /уже выполняется/,
    );
  } finally {
    release();
  }
  await assert.rejects(job, /model failed/);
  const updated = await analyzeStoredNativeNight(row.id, {
    ...opts,
    analyze: async () => ready,
  });
  assert.equal(updated.snoreAnalysisStatus, "ready");
});
for (const bedroomMode of ["solo", "partner"] as const) {
  test(`native stored analysis privacy strips unverified speaker identity: ${bedroomMode}`, async () => {
    const row = await storedRow();
    const result = await analyzeStoredNativeNight(row.id, {
      bedroomMode,
      threshold: 0.37,
      signal: new AbortController().signal,
      analyze: async (_, opts) => {
        assert.equal(opts?.threshold, 0.37);
        assert.equal(opts?.bedroomMode, bedroomMode);
        return ready;
      },
    });
    assert.equal(result.snoreEvents?.[0].partnerEmbedding, undefined);
    assert.equal(result.snoreEvents?.[0].speakerClusterId, undefined);
    assert.equal(
      result.snoreEvents?.[0].speakerLabel,
      bedroomMode === "partner" ? "unknown" : undefined,
    );
  });
}
const headArtifact = parseYamnetHeadArtifact({
  format: "xrapa.yamnet-linear-head.v1",
  baseModel: "yamnet-tfjs-v1",
  embeddingNode: "Identity_1",
  embeddingDimensions: 1024,
  featureMean: new Array(1024).fill(0),
  featureScale: new Array(1024).fill(1),
  weights: new Array(1024).fill(0),
  bias: 0,
  threshold: 0.84,
});
function backend(patch: Partial<AudioEncoderProvider> = {}) {
  let calls = 0,
    disposals = 0;
  const encoder: AudioEncoderProvider = {
    kind: "yamnet",
    embeddingDimensions: 1024,
    windowSamples: 16,
    hopSamples: 8,
    windowSeconds: 0.001,
    async encode() {
      calls++;
      return { embedding: new Float32Array(1024), snoreProbability: 0.5 };
    },
    dispose() {
      disposals++;
    },
    ...patch,
  };
  return { encoder, headArtifact, stats: () => ({ calls, disposals }) };
}
async function* source(samples: number) {
  yield pcm(Array<number>(samples).fill(16384));
}
for (const threshold of [-0.0001, 1.0001, NaN, Infinity]) {
  test(`mobile analyzer rejects threshold ${threshold} before loading backend`, async () => {
    let loaded = false;
    await assert.rejects(
      analyzeMobileNight(source(24), {
        threshold,
        loadBackend: async () => {
          loaded = true;
          return backend();
        },
      }),
      /Invalid snore threshold/,
    );
    assert.equal(loaded, false);
  });
}
for (const expectedDurationSeconds of [-1, NaN, Infinity]) {
  test(`mobile analyzer rejects expected duration ${expectedDurationSeconds}`, async () => {
    await assert.rejects(
      analyzeMobileNight(source(24), {
        expectedDurationSeconds,
        loadBackend: async () => backend(),
      }),
      /Invalid expected duration/,
    );
  });
}
for (const [label, patch] of [
  ["zero window", { windowSamples: 0 }],
  ["oversize window", { windowSamples: 80001 }],
  ["fractional window", { windowSamples: 1.5 }],
  ["zero hop", { hopSamples: 0 }],
  ["hop exceeds window", { hopSamples: 17 }],
  ["embedding mismatch", { embeddingDimensions: 768 }],
] as const) {
  test(`mobile analyzer refuses ${label} and disposes encoder`, async () => {
    const a = backend(patch);
    const result = await analyzeMobileNight(source(24), {
      loadBackend: async () => a,
    });
    assert.equal(result.status, "unavailable");
    assert.deepEqual(a.stats(), { calls: 0, disposals: 1 });
  });
}
for (const [label, samples, expected, status, coverage, calls] of [
  ["empty", 0, 0, "incomplete", 0, 0],
  ["shorter than a window", 15, 0, "incomplete", 0, 0],
  ["exact first window", 16, 16, "ready", 1, 1],
  ["partial trailing overlap", 23, 23, "ready", 1, 1],
  ["second window boundary", 24, 24, "ready", 1, 2],
  ["expected missing windows", 16, 32, "incomplete", 1 / 3, 1],
] as const) {
  test(`mobile analyzer coverage: ${label}`, async () => {
    const a = backend();
    const progress: number[] = [];
    const result = await analyzeMobileNight(source(samples), {
      expectedDurationSeconds: expected / 16000,
      loadBackend: async () => a,
      onProgress: (x) => progress.push(x),
      mode: "single-clip",
    });
    assert.equal(result.status, status);
    assert.equal(result.coverage, coverage);
    assert.deepEqual(a.stats(), { calls, disposals: 1 });
    assert.ok(
      progress.every(
        (x, i) => x >= 0 && x <= 1 && (i === 0 || x >= progress[i - 1]),
      ),
    );
  });
}
test("mobile analyzer pre-abort neither loads model nor pulls audio", async () => {
  let loaded = false,
    pulled = false;
  const c = new AbortController();
  c.abort();
  async function* input() {
    pulled = true;
    yield data;
  }
  const result = await analyzeMobileNight(input(), {
    signal: c.signal,
    loadBackend: async () => {
      loaded = true;
      return backend();
    },
  });
  assert.equal(result.status, "incomplete");
  assert.equal(loaded, false);
  assert.equal(pulled, false);
});
test("mobile analyzer backend absence retains no results and does not consume PCM", async () => {
  let pulled = false;
  async function* input() {
    pulled = true;
    yield data;
  }
  const result = await analyzeMobileNight(input(), {
    loadBackend: async () => {
      throw Error("not packaged");
    },
  });
  assert.equal(result.status, "unavailable");
  assert.equal(result.coverage, 0);
  assert.equal(pulled, false);
});
for (const [label, args, expected] of [
  ["Android native", [true, "Android", "Linux", 5], true],
  ["iPadOS desktop UA", [true, "Macintosh", "MacIntel", 2], true],
  ["single touch Mac", [true, "Macintosh", "MacIntel", 1], false],
  ["web iPhone", [false, "iPhone", "iPhone", 5], false],
  ["native Linux desktop", [true, "Linux", "Linux", 0], false],
] as const) {
  test(`native environment routing: ${label}`, () =>
    assert.equal(isNativeMobile(args[0], args[1], args[2], args[3]), expected));
}
for (const [label, message, expected] of [
  ["busy", "night_recorder_busy", /Дождитесь/],
  ["foreground required", "open the app before recording", /Откройте/],
  ["pending earlier session", "previous native recording", /предыдущую/],
  ["lost native buffers", "buffers were lost", /восстановить/],
  ["notification denied", "notification_permission_denied", /уведомления/],
  [
    "unknown English secret-like error",
    "unknown transport path",
    /Сохранённые фрагменты/,
  ],
] as const) {
  test(`native action error localization: ${label}`, () =>
    assert.match(describeMobileNightError(new Error(message)), expected));
}
for (const [label, mode, state, expected] of [
  ["saving no recorder", "saving", undefined, true],
  ["preparing no recorder", "preparing", undefined, true],
  ["idle stale recorder", "idle", "recording", true],
  ["inactive stopped", "idle", "inactive", false],
  ["paused stream", "recording", "paused", true],
] as const) {
  test(`capture lifecycle lease: ${label}`, () =>
    assert.equal(shouldRefreshRecordingLease(mode, state), expected));
}
for (const [label, keep, paused, visible, active, state] of [
  ["app hidden", true, false, false, true, "recording"],
  ["recording ended", true, false, true, false, "recording"],
  ["inactive MediaRecorder", true, false, true, true, "inactive"],
  ["pause wins race", true, true, true, true, "recording"],
  ["settings disabled", false, false, true, true, "recording"],
] as const) {
  test(`capture stale wake lock cannot revive: ${label}`, () =>
    assert.equal(
      shouldRetryWakeLockRequest(1, 2, keep, paused, visible, active, state),
      false,
    ));
}
for (const name of [
  "NotReadableError",
  "SecurityError",
  "AbortError",
  "NotAllowedError",
]) {
  test(`microphone privacy: selected device ${name} never falls back`, async () => {
    const err = Object.assign(new Error("synthetic"), { name });
    let calls = 0;
    await assert.rejects(
      requestMicrophoneStream(
        {
          getUserMedia: async () => {
            calls++;
            throw err;
          },
        },
        "selected",
        { deviceId: { exact: "selected" } },
      ),
      (e) => e === err,
    );
    assert.equal(calls, 1);
  });
}
test("microphone NotFoundError fallback preserves explicit processing flags", async () => {
  const calls: MediaStreamConstraints[] = [];
  const stream = {} as MediaStream;
  const constraints = {
    deviceId: { exact: "selected" },
    echoCancellation: false,
    noiseSuppression: false,
    autoGainControl: false,
  };
  const result = await requestMicrophoneStream(
    {
      getUserMedia: async (c) => {
        calls.push(c ?? {});
        if (calls.length === 1)
          throw Object.assign(Error("gone"), { name: "NotFoundError" });
        return stream;
      },
    },
    "selected",
    constraints,
  );
  assert.equal(result.stream, stream);
  assert.equal(result.usedDefaultMicrophone, true);
  assert.deepEqual(calls[1].audio, {
    echoCancellation: false,
    noiseSuppression: false,
    autoGainControl: false,
  });
  assert.deepEqual(constraints.deviceId, { exact: "selected" });
});
test("microphone default overconstraint retries generic audio once", async () => {
  const calls: MediaStreamConstraints[] = [];
  const stream = {} as MediaStream;
  const result = await requestMicrophoneStream(
    {
      getUserMedia: async (c) => {
        calls.push(c ?? {});
        if (calls.length === 1)
          throw Object.assign(Error("limit"), { name: "OverconstrainedError" });
        return stream;
      },
    },
    "",
    { channelCount: 1 },
  );
  assert.deepEqual(
    calls.map((c) => c.audio),
    [{ channelCount: 1 }, true],
  );
  assert.equal(result.usedDefaultMicrophone, false);
});
test("capture accepts a live track among ended tracks", () =>
  assert.equal(hasLiveAudioTrack(["ended", "live", "ended"]), true));
test("capture does not inflate paused or reversed final segment", () => {
  assert.equal(elapsedAtStop(3.25, 2000, 1000, false), 3.25);
  assert.equal(elapsedAtStop(3.25, 2000, 99999, true), 3.25);
  assert.equal(elapsedSegmentSeconds(2000, Infinity), 0);
  assert.equal(sampleSecondForBucket(10.9, 10.91), 10);
});
