import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { IDBFactory, IDBKeyRange } from "fake-indexeddb";
import * as store from "../src/lib/recordings";
import { getOrCreatePrivateBetaParticipantId } from "../src/lib/private-beta-native-clip";

const values = new Map<string, string>();
let blockRemoval = false;
let ignoreRemoval = false;
const localStorage = {
  getItem: (key: string) => values.get(key) ?? null,
  setItem: (key: string, value: string) => void values.set(key, value),
  removeItem: (key: string) => {
    if (blockRemoval) throw new Error("Synthetic storage denial");
    if (!ignoreRemoval) values.delete(key);
  },
};
const key = "xrapa.private-beta.participant.v1";
const previousWindow = Object.getOwnPropertyDescriptor(globalThis, "window");
beforeEach(() => {
  values.clear();
  blockRemoval = false;
  ignoreRemoval = false;
  Object.assign(globalThis, { indexedDB: new IDBFactory(), IDBKeyRange });
  Object.defineProperty(globalThis, "window", {
    configurable: true,
    value: { localStorage },
  });
});
afterEach(() => {
  if (previousWindow)
    Object.defineProperty(globalThis, "window", previousWindow);
  else Reflect.deleteProperty(globalThis, "window");
});
const night = (status: "ready" | "recording"): store.Recording => ({
  id: "synthetic-night",
  startedAt: Date.now(),
  duration: 10,
  size: 0,
  mimeType: "audio/webm",
  status,
  samples: [],
});

test("full reset forgets only pseudonym, next opt-in creates a new ID", async () => {
  const first = getOrCreatePrivateBetaParticipantId();
  assert.equal(getOrCreatePrivateBetaParticipantId(), first);
  localStorage.setItem("unrelated", "keep");
  await store.createRecording(night("ready"));
  await store.clearAllData();
  assert.equal(localStorage.getItem(key), null);
  assert.equal(localStorage.getItem("unrelated"), "keep");
  assert.deepEqual(await store.listRecordings(), []);
  assert.notEqual(getOrCreatePrivateBetaParticipantId(), first);
});

test("refused full reset preserves participant continuity", async () => {
  const first = getOrCreatePrivateBetaParticipantId();
  await store.createRecording(night("recording"));
  await assert.rejects(store.clearAllData(), /Завершите запись/);
  assert.equal(getOrCreatePrivateBetaParticipantId(), first);
});

test("ordinary recording deletion and settings updates never reset participant", async () => {
  const first = getOrCreatePrivateBetaParticipantId();
  const recording = night("ready");
  await store.createRecording(recording);
  await store.saveSettings({ bitrate: 32000 });
  await store.removeRecording(recording.id);
  assert.equal(getOrCreatePrivateBetaParticipantId(), first);
});

test("full reset reports partial failure if pseudonym removal is blocked and supports retry", async () => {
  const first = getOrCreatePrivateBetaParticipantId();
  await store.createRecording(night("ready"));
  blockRemoval = true;
  await assert.rejects(store.clearAllData(), /псевдоним/i);
  assert.equal(getOrCreatePrivateBetaParticipantId(), first);
  assert.deepEqual(await store.listRecordings(), []);
  blockRemoval = false;
  await store.clearAllData();
  assert.equal(localStorage.getItem(key), null);
});

test("full reset removes corrupt pseudonym without creating a new one", async () => {
  localStorage.setItem(key, "corrupt-synthetic-value");
  await store.clearAllData();
  assert.equal(localStorage.getItem(key), null);
});

test("silently ignored removal is detected; error does not disclose identity", async () => {
  const first = getOrCreatePrivateBetaParticipantId();
  ignoreRemoval = true;
  await assert.rejects(store.clearAllData(), (error: Error) => {
    assert.match(error.message, /псевдоним/i);
    assert.ok(!error.message.includes(first));
    return true;
  });
  assert.equal(getOrCreatePrivateBetaParticipantId(), first);
});
