import "fake-indexeddb/auto";
import test, { afterEach, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { indexedDB } from "fake-indexeddb";
import { getJournal, saveJournal, type Recording } from "../src/lib/recordings";

const DB = "hrapnet-local";
const clear = () =>
  new Promise<void>((resolve, reject) => {
    const request = indexedDB.deleteDatabase(DB);
    request.onsuccess = () => resolve();
    request.onerror = () => reject(request.error);
    request.onblocked = () =>
      reject(new Error("Journal fixture DB is still open"));
  });
beforeEach(clear);
afterEach(clear);
const recording = (id: string): Recording => ({
  id,
  startedAt: 1_700_000_000_000,
  duration: 60,
  size: 1,
  mimeType: "audio/webm",
  status: "ready",
  samples: [],
});
const openFixtureDb = () =>
  new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open(DB, 2);
    request.onupgradeneeded = () => {
      const db = request.result;
      db.createObjectStore("recordings", { keyPath: "id" });
      const parts = db.createObjectStore("parts", { keyPath: "key" });
      parts.createIndex("by-recording", "recordingId", { unique: false });
      db.createObjectStore("journal", { keyPath: "recordingId" });
      db.createObjectStore("settings", { keyPath: "key" });
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });

test("nightly remedy-use keeps unknown, explicit non-use, and use as distinct states", async () => {
  const db = await openFixtureDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction("recordings", "readwrite");
    for (const id of ["unknown", "none", "some"])
      tx.objectStore("recordings").put(recording(id));
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
  db.close();
  const rows = [
    {
      recordingId: "unknown",
      note: "",
      updatedAt: 1,
      remedyUse: { state: "unknown" as const, items: [] },
    },
    {
      recordingId: "none",
      note: "",
      updatedAt: 1,
      remedyUse: { state: "none" as const, items: [] },
    },
    {
      recordingId: "some",
      note: "",
      updatedAt: 1,
      remedyUse: {
        state: "some" as const,
        items: [{ id: "nasal-strip", label: "Носовая полоска" }],
      },
    },
  ];
  for (const row of rows) await saveJournal(row);
  assert.equal((await getJournal("unknown"))?.remedyUse?.state, "unknown");
  assert.equal((await getJournal("none"))?.remedyUse?.state, "none");
  assert.deepEqual((await getJournal("some"))?.remedyUse, {
    state: "some",
    items: [{ id: "nasal-strip", label: "Носовая полоска" }],
  });
});
