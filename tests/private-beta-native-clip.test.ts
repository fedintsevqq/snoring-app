import assert from "node:assert/strict";
import { test } from "node:test";
import {
  extractPrivateBetaNativeClip,
  getOrCreatePrivateBetaParticipantId,
  isPrivateBetaNativeRecording,
  type PrivateBetaClipReader,
} from "../src/lib/private-beta-native-clip";
import { makeNightWavHeader } from "../src/lib/mobile-night-recorder";
import { contributionSha256 } from "../src/lib/private-beta-contribution";

const BYTE_RATE = 32_000;
const PART = 60 * BYTE_RATE;
const row = {
  id: "native-night-synthetic-beta",
  status: "ready" as const,
  mimeType: "audio/wav",
  size: 44 + PART * 5 + 12 * BYTE_RATE,
  duration: 312,
};
async function fixture() {
  const calls: number[] = [];
  const data = (index: number) =>
    new Uint8Array(index === 6 ? 12 * BYTE_RATE : PART).fill(index);
  const reader: PrivateBetaClipReader = {
    async getRecording() {
      return row;
    },
    async countParts() {
      return 7;
    },
    async getPart(_id, index) {
      calls.push(index);
      if (index === 0)
        return { data: new Blob([makeNightWavHeader(row.size - 44)]) };
      if (index < 1 || index > 6) return undefined;
      const bytes = data(index);
      return {
        data: new Blob([bytes]),
        nativeSha256: await contributionSha256(bytes),
      };
    },
  };
  return { reader, calls };
}
test("native selection at hour-relative offset reads only header and intersecting parts", async () => {
  const { reader, calls } = await fixture();
  const clip = await extractPrivateBetaNativeClip(
    row,
    175,
    10,
    new AbortController().signal,
    reader,
  );
  assert.deepEqual(calls, [0, 3, 4]);
  const bytes = new Uint8Array(await clip.arrayBuffer());
  assert.deepEqual(bytes.slice(0, 44), makeNightWavHeader(10 * BYTE_RATE));
  assert.ok(bytes.slice(44, 44 + 5 * BYTE_RATE).every((x) => x === 3));
  assert.ok(bytes.slice(44 + 5 * BYTE_RATE).every((x) => x === 4));
  assert.equal(clip.size, 44 + 10 * BYTE_RATE);
});
test("final partial native part selected exactly, without earlier audio", async () => {
  const { reader, calls } = await fixture();
  const clip = await extractPrivateBetaNativeClip(
    row,
    305,
    7,
    new AbortController().signal,
    reader,
  );
  assert.deepEqual(calls, [0, 6]);
  assert.ok(
    new Uint8Array(await clip.slice(44).arrayBuffer()).every((v) => v === 6),
  );
});
test("nonready, nonnative, inconsistent and out-of-range requests access no recording parts", async () => {
  for (const candidate of [
    { ...row, id: "browser-night" },
    { ...row, status: "interrupted" as const },
    { ...row, mimeType: "audio/webm" },
    { ...row, size: row.size + 1 },
  ]) {
    const { reader, calls } = await fixture();
    assert.equal(isPrivateBetaNativeRecording(candidate), false);
    await assert.rejects(
      extractPrivateBetaNativeClip(
        candidate,
        0,
        1,
        new AbortController().signal,
        reader,
      ),
    );
    assert.deepEqual(calls, []);
  }
  for (const [start, duration] of [
    [-1, 1],
    [0, 31],
    [311, 2],
    [0, 0],
    [1.5, 2],
  ]) {
    const { reader, calls } = await fixture();
    await assert.rejects(
      extractPrivateBetaNativeClip(
        row,
        start,
        duration,
        new AbortController().signal,
        reader,
      ),
    );
    assert.deepEqual(calls, []);
  }
});
test("missing digest, corrupted selected part, noncanonical header and count mismatch fail closed", async () => {
  for (const variant of [
    "missing-digest",
    "bad-hash",
    "bad-header",
    "wrong-count",
  ]) {
    const { reader } = await fixture();
    const getPart = reader.getPart;
    reader.getPart = async (id, index) => {
      const part = await getPart(id, index);
      if (variant === "bad-header" && index === 0)
        return { data: new Blob([new Uint8Array(44)]) };
      if (index === 2 && part && variant === "missing-digest")
        return { data: part.data };
      if (index === 2 && part && variant === "bad-hash")
        return { ...part, nativeSha256: "0".repeat(64) };
      return part;
    };
    if (variant === "wrong-count") reader.countParts = async () => 6;
    await assert.rejects(
      extractPrivateBetaNativeClip(
        row,
        61,
        1,
        new AbortController().signal,
        reader,
      ),
    );
  }
});
test("aborted selection does not read any part", async () => {
  const { reader, calls } = await fixture();
  const controller = new AbortController();
  controller.abort();
  await assert.rejects(
    extractPrivateBetaNativeClip(row, 0, 1, controller.signal, reader),
  );
  assert.deepEqual(calls, []);
});
test("participant pseudonym stable locally, refuses corrupt or unavailable storage", () => {
  const values = new Map<string, string>();
  const storage = {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => {
      values.set(key, value);
    },
  };
  const first = getOrCreatePrivateBetaParticipantId(storage);
  assert.match(first, /^[a-f0-9-]{36}$/);
  assert.equal(getOrCreatePrivateBetaParticipantId(storage), first);
  assert.equal(values.size, 1);
  const key = [...values.keys()][0];
  values.set(key, "synthetic-name");
  assert.throws(() => getOrCreatePrivateBetaParticipantId(storage));
  assert.throws(() =>
    getOrCreatePrivateBetaParticipantId({
      getItem: () => null,
      setItem: () => {
        throw new Error("blocked");
      },
    }),
  );
});

test("default reader uses real fake IndexedDB native-import layout and leaves source bytes untouched", async () => {
  const { IDBFactory, IDBKeyRange } = await import("fake-indexeddb");
  const prevDb = Object.getOwnPropertyDescriptor(globalThis, "indexedDB");
  const prevRange = Object.getOwnPropertyDescriptor(globalThis, "IDBKeyRange");
  Object.defineProperty(globalThis, "indexedDB", {
    configurable: true,
    value: new IDBFactory(),
  });
  Object.defineProperty(globalThis, "IDBKeyRange", {
    configurable: true,
    value: IDBKeyRange,
  });
  try {
    const store = await import("../src/lib/recordings");
    const id = "native-night-idb-private-beta";
    const first = new Uint8Array(PART).fill(10),
      last = new Uint8Array(4 * BYTE_RATE).fill(20);
    await store.saveNativeImportPart(
      id,
      1,
      new Blob([first]),
      await contributionSha256(first),
    );
    await store.saveNativeImportPart(
      id,
      2,
      new Blob([last]),
      await contributionSha256(last),
    );
    const native = {
      id,
      status: "ready" as const,
      mimeType: "audio/wav",
      size: 44 + PART + last.length,
      duration: 64,
      startedAt: 1,
      endedAt: 64001,
      samples: [],
    };
    await store.commitNativeImport(
      native,
      new Blob([makeNightWavHeader(native.size - 44)], { type: "audio/wav" }),
    );
    const selected = await extractPrivateBetaNativeClip(
      native,
      58,
      4,
      new AbortController().signal,
    );
    const data = new Uint8Array(await selected.arrayBuffer());
    assert.ok(data.slice(44, 44 + 2 * BYTE_RATE).every((byte) => byte === 10));
    assert.ok(data.slice(44 + 2 * BYTE_RATE).every((byte) => byte === 20));
    assert.equal(await store.countNativeImportParts(id), 3);
    assert.deepEqual(
      new Uint8Array(
        await (await store.getNativeImportPart(id, 1))!.arrayBuffer(),
      ),
      first,
    );
    assert.deepEqual(
      new Uint8Array(
        await (await store.getNativeImportPart(id, 2))!.arrayBuffer(),
      ),
      last,
    );
  } finally {
    if (prevDb) Object.defineProperty(globalThis, "indexedDB", prevDb);
    else Reflect.deleteProperty(globalThis, "indexedDB");
    if (prevRange) Object.defineProperty(globalThis, "IDBKeyRange", prevRange);
    else Reflect.deleteProperty(globalThis, "IDBKeyRange");
  }
});
