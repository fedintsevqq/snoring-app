import { afterEach, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { indexedDB, IDBKeyRange } from "fake-indexeddb";
import {
  acquireNativeNightOperation,
  getNativeNightBusy,
  subscribeNativeNightBusy,
  decodeNativeChunk,
  PcmSoundEnvelope,
  describeMobileNightError,
  analyzeStoredNativeNight,
  importNativeNight,
  isNativeMobile,
  makeNightWavHeader,
  type NativeNightStatus,
  type NightBridge,
} from "../src/lib/mobile-night-recorder";
import { recordingAudioFileName } from "../src/lib/export-names";
import {
  getRecordingBlob,
  listRecordings,
  getNativeImportPart,
  getNativeImportPartInfo,
  saveNativeImportPart,
} from "../src/lib/recordings";
Object.defineProperty(globalThis, "indexedDB", {
  value: indexedDB,
  configurable: true,
});
Object.defineProperty(globalThis, "IDBKeyRange", {
  value: IDBKeyRange,
  configurable: true,
});
const clear = () =>
  new Promise<void>((resolve, reject) => {
    const req = indexedDB.deleteDatabase("hrapnet-local");
    req.onsuccess = () => resolve();
    req.onerror = () => reject(req.error);
    req.onblocked = () => reject(new Error("blocked"));
  });
beforeEach(clear);
afterEach(clear);
const wav = (values: number[]) => {
  const pcm = Uint8Array.from(values);
  const bytes = new Uint8Array(44 + pcm.length);
  bytes.set(makeNightWavHeader(pcm.length));
  bytes.set(pcm, 44);
  return {
    wavBase64: Buffer.from(bytes).toString("base64"),
    durationMs: pcm.length / 32,
  };
};
const status: NativeNightStatus = {
  sessionId: "session",
  state: "stopped",
  chunks: 2,
  durationMs: 2,
};
const chunks = [wav(Array(32).fill(1)), wav(Array(32).fill(2))];
function bridge(
  read = async (_sessionId: string, index: number) => chunks[index],
  discard = async () => {},
): NightBridge {
  return {
    status: async () => status,
    start: async () => status,
    stop: async () => status,
    read,
    discard,
  };
}
test("native record operations remain exclusive across recorder remounts and deletion", () => {
  const states: boolean[] = [];
  const unsubscribe = subscribeNativeNightBusy(() =>
    states.push(getNativeNightBusy()),
  );
  const release = acquireNativeNightOperation();
  assert.ok(release);
  try {
    assert.equal(getNativeNightBusy(), true);
    assert.equal(acquireNativeNightOperation(), null);
  } finally {
    release();
  }
  const next = acquireNativeNightOperation();
  assert.ok(next);
  try {
    release(); // Old unmount cannot unlock a later operation.
    assert.equal(getNativeNightBusy(), true);
    assert.deepEqual(states, [true, false, true]);
  } finally {
    next();
    unsubscribe();
  }
  assert.equal(getNativeNightBusy(), false);
});
test("native mobile is not web PWA or desktop", () => {
  assert.equal(isNativeMobile(false, "Android"), false);
  assert.equal(isNativeMobile(true, "Android"), true);
  assert.equal(isNativeMobile(true, "Macintosh", "MacIntel", 0), false);
  assert.equal(isNativeMobile(true, "Macintosh", "MacIntel", 5), true);
});
test("rejects malformed WAV and duration", () => {
  assert.equal(decodeNativeChunk(chunks[0]).length, 32);
  assert.throws(() => decodeNativeChunk({ ...chunks[0], durationMs: 200 }));
  const bad = Buffer.from(chunks[0].wavBase64, "base64");
  bad.writeUInt16LE(2, 22);
  assert.throws(() =>
    decodeNativeChunk({ ...chunks[0], wavBase64: bad.toString("base64") }),
  );
});
test("sequential durable import produces a single WAV and unavailable analysis", async () => {
  let discarded = false;
  const reads: number[] = [];
  const row = await importNativeNight(
    status,
    bridge(
      async (_, i) => {
        reads.push(i);
        return chunks[i];
      },
      async () => {
        assert.equal((await listRecordings()).length, 1);
        discarded = true;
      },
    ),
  );
  assert.deepEqual(reads, [0, 1]);
  assert.ok(discarded);
  assert.equal(row.snoreAnalysisStatus, "unavailable");
  assert.match(recordingAudioFileName(row), /\.wav$/);
  const file = Buffer.from(
    await (await getRecordingBlob(row.id)).arrayBuffer(),
  );
  assert.equal(file.length, 108);
  assert.equal(file.readUInt32LE(40), 64);
  assert.deepEqual([...file.subarray(44, 76)], Array(32).fill(1));
  assert.deepEqual([...file.subarray(76)], Array(32).fill(2));
});
test("invalid part never discards; retry after committed discard failure is idempotent", async () => {
  let discarded = false;
  await assert.rejects(
    importNativeNight(
      status,
      bridge(
        async (_, i) =>
          i === 1 ? { wavBase64: "broken", durationMs: 1 } : chunks[0],
        async () => {
          discarded = true;
        },
      ),
    ),
  );
  assert.equal(discarded, false);
  assert.equal((await listRecordings()).length, 0);
  await assert.rejects(
    importNativeNight(
      status,
      bridge(undefined, async () => {
        throw new Error("offline");
      }),
    ),
  );
  assert.equal((await listRecordings()).length, 1);
  await importNativeNight(
    status,
    bridge(undefined, async () => {
      discarded = true;
    }),
  );
  assert.equal(discarded, true);
  assert.equal((await listRecordings()).length, 1);
});

const fakeResult = {
  status: "ready" as const,
  coverage: 1,
  modelVersion: "test-only",
  rhythmModelAvailable: false,
  snoreEvents: [
    {
      id: "one",
      startSecond: 0,
      endSecond: 0.001,
      score: 0.8,
      model: "test",
      speakerLabel: "user" as const,
    },
  ],
  respiratoryAcousticEvents: [],
  snoreReviewCandidates: [],
  cardioRms: [0.01],
  samples: [],
};
test("manual analysis streams raw PCM and preserves audio/notes, marks unknown speakers", async () => {
  const row = await importNativeNight(status, bridge());
  const before = Buffer.from(
    await (await getRecordingBlob(row.id)).arrayBuffer(),
  );
  const supplied: number[] = [];
  const updated = await analyzeStoredNativeNight(row.id, {
    bedroomMode: "partner",
    threshold: 0.3,
    signal: new AbortController().signal,
    analyze: async (chunks, options) => {
      assert.equal(options?.expectedDurationSeconds, row.duration);
      for await (const part of chunks) supplied.push(...part);
      return fakeResult;
    },
  });
  assert.equal(supplied.length, 64);
  assert.equal(supplied[0], 1);
  assert.equal(supplied.at(-1), 2);
  assert.equal(updated.snoreEvents?.[0].speakerLabel, "unknown");
  assert.equal(updated.snoreAnalysisStatus, "ready");
  assert.equal(updated.note, row.note);
  assert.deepEqual(
    Buffer.from(await (await getRecordingBlob(row.id)).arrayBuffer()),
    before,
  );
  await assert.rejects(
    analyzeStoredNativeNight(row.id, {
      bedroomMode: "solo",
      threshold: 0.3,
      signal: new AbortController().signal,
    }),
  );
});
test("cancelled or unavailable analysis leaves recording unchanged; interrupted claims no full night coverage", async () => {
  const row = await importNativeNight({ ...status, state: "error" }, bridge());
  const c = new AbortController();
  await assert.rejects(
    analyzeStoredNativeNight(row.id, {
      bedroomMode: "solo",
      threshold: 0.3,
      signal: c.signal,
      analyze: async () => {
        c.abort();
        return fakeResult;
      },
    }),
  );
  assert.equal((await listRecordings())[0].snoreAnalysisStatus, "unavailable");
  const failed = new AbortController();
  await assert.rejects(
    analyzeStoredNativeNight(row.id, {
      bedroomMode: "solo",
      threshold: 0.3,
      signal: failed.signal,
      analyze: async () => ({ ...fakeResult, status: "unavailable" }),
    }),
  );
  assert.equal((await listRecordings())[0].snoreAnalysisStatus, "unavailable");
  const updated = await analyzeStoredNativeNight(row.id, {
    bedroomMode: "solo",
    threshold: 0.3,
    signal: new AbortController().signal,
    analyze: async (chunks) => {
      for await (const chunk of chunks) assert.ok(chunk.length > 0);
      return fakeResult;
    },
  });
  assert.equal(updated.status, "interrupted");
  assert.equal(updated.snoreAnalysisStatus, "incomplete");
  assert.equal(updated.snoreAnalysisCoverage, undefined);
});

test("mobile permission failures explain recovery in Russian", () => {
  for (const value of [
    "Microphone permission denied.",
    "microphone_permission_denied",
    "microphone_permission_revoked",
  ])
    assert.match(
      describeMobileNightError(value),
      /Разрешите его в системных настройках/,
    );
  assert.match(
    describeMobileNightError("notification_permission_denied"),
    /уведомления/,
  );
});

test("original capture has an amplitude envelope before ML; partial seconds are real", async () => {
  const row = await importNativeNight(status, bridge());
  assert.equal(row.samples.length, 1);
  assert.equal(row.samples[0].second, 0);
  assert.ok(row.samples[0].peak > 0);
  const e = new PcmSoundEnvelope();
  const a = new Uint8Array(32000);
  const v = new DataView(a.buffer);
  for (let i = 0; i < 16000; i++) v.setInt16(i * 2, 16384, true);
  e.add(a);
  e.flush();
  assert.deepEqual(e.values, [{ second: 0, rms: 0.5, peak: 0.5 }]);
});

for (const remaining of [1, 0]) {
  test(`native prefix shrinks to ${remaining}: verified staged tail survives`, async () => {
    const initial = { ...status, chunks: 3, durationMs: 3 };
    await assert.rejects(
      importNativeNight(
        initial,
        bridge(async (_, i) => {
          if (i === 2) throw new Error("synthetic native read failed");
          return chunks[i];
        }),
      ),
      /synthetic native read failed/,
    );
    let discarded = false;
    const recovered = await importNativeNight(
      { ...status, state: "error", chunks: remaining, durationMs: remaining },
      bridge(
        async (_, i) => {
          assert.ok(i < remaining);
          return chunks[i];
        },
        async () => {
          assert.equal((await listRecordings()).length, 1);
          discarded = true;
        },
      ),
    );
    assert.equal(recovered.status, "interrupted");
    assert.equal(recovered.duration, 0.002);
    assert.match(recovered.note ?? "", /ранее сохранённые/);
    const audio = new Uint8Array(
      await (await getRecordingBlob(recovered.id)).arrayBuffer(),
    );
    assert.deepEqual(
      [...audio.slice(44)],
      [...Array(32).fill(1), ...Array(32).fill(2)],
    );
    assert.equal(discarded, true);
  });
}

test("native prefix shrink rejects unverified staged tail without discarding", async () => {
  await saveNativeImportPart(
    "native-night-session",
    2,
    new Blob([new Uint8Array(32).fill(2)]),
  );
  let discarded = false;
  await assert.rejects(
    importNativeNight(
      { ...status, state: "error", chunks: 1, durationMs: 1 },
      bridge(undefined, async () => {
        discarded = true;
      }),
    ),
    /Unexpected stored parts/,
  );
  assert.equal(discarded, false);
  assert.equal((await listRecordings()).length, 0);
  assert.equal(
    (await getNativeImportPart("native-night-session", 2))?.size,
    32,
  );
});

test("native prefix shrink with conflicting verified common prefix preserves both copies", async () => {
  await assert.rejects(
    importNativeNight(
      { ...status, chunks: 3, durationMs: 3 },
      bridge(async (_, i) => {
        if (i === 2) throw new Error("synthetic failure");
        return chunks[i];
      }),
    ),
    /synthetic failure/,
  );
  let discarded = false;
  await assert.rejects(
    importNativeNight(
      { ...status, chunks: 1, durationMs: 1, state: "error" },
      bridge(
        async () => chunks[1],
        async () => {
          discarded = true;
        },
      ),
    ),
    /Previously imported part differs/,
  );
  assert.equal(discarded, false);
  assert.equal((await listRecordings()).length, 0);
  assert.deepEqual(
    new Uint8Array(
      await (await getNativeImportPart(
        "native-night-session",
        1,
      ))!.arrayBuffer(),
    ),
    decodeNativeChunk(chunks[0]),
  );
});

test("a staged tail with altered bytes and old SHA-256 must remain uncommitted", async () => {
  await assert.rejects(
    importNativeNight(
      { ...status, chunks: 3, durationMs: 3 },
      bridge(async (_, i) => {
        if (i === 2) throw new Error("synthetic failure");
        return chunks[i];
      }),
    ),
    /synthetic failure/,
  );
  const id = "native-night-session";
  const part = await getNativeImportPartInfo(id, 2);
  assert.match(part?.nativeSha256 ?? "", /^[a-f0-9]{64}$/);
  const damaged = new Uint8Array(32).fill(9);
  await saveNativeImportPart(id, 2, new Blob([damaged]), part!.nativeSha256);
  let discarded = false;
  await assert.rejects(
    importNativeNight(
      { ...status, chunks: 1, durationMs: 1, state: "error" },
      bridge(undefined, async () => {
        discarded = true;
      }),
    ),
    /Unexpected stored parts/,
  );
  assert.equal(discarded, false);
  assert.equal((await listRecordings()).length, 0);
  assert.deepEqual(
    new Uint8Array(await (await getNativeImportPart(id, 2))!.arrayBuffer()),
    damaged,
  );
});

test("durable commit survives discard failure followed by native prefix shrink without replacing metadata", async () => {
  const first = await assert.rejects(
    importNativeNight(
      status,
      bridge(undefined, async () => {
        throw new Error("synthetic discard failure");
      }),
    ),
    /synthetic discard failure/,
  );
  assert.equal(first, undefined);
  const original = (await listRecordings())[0];
  let discarded = false;
  const recovered = await importNativeNight(
    { ...status, state: "error", chunks: 0, durationMs: 0 },
    bridge(
      async () => assert.fail("no native chunks are exposed"),
      async () => {
        discarded = true;
      },
    ),
  );
  assert.deepEqual(recovered, original);
  assert.equal(recovered.status, "ready");
  assert.equal(discarded, true);
});
