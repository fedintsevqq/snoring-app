import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import {
  indexedDB,
  IDBKeyRange,
  IDBIndex,
  IDBObjectStore,
} from "fake-indexeddb";
import {
  createRecording,
  getRecording,
  getRecordingBlob,
  removeRecording,
  savePart,
  type Recording,
} from "../src/lib/recordings";
Object.assign(globalThis, { indexedDB, IDBKeyRange });
const reset = () =>
  new Promise<void>((resolve, reject) => {
    const req = indexedDB.deleteDatabase("hrapnet-local");
    req.onsuccess = () => resolve();
    req.onerror = () => reject(req.error);
    req.onblocked = () => reject(new Error("synthetic database not closed"));
  });
beforeEach(reset);
afterEach(reset);
const row = (id: string): Recording => ({
  id,
  startedAt: 1,
  endedAt: 2,
  duration: 1,
  size: 0,
  mimeType: "audio/webm",
  status: "ready",
  samples: [],
});
async function open() {
  return new Promise<IDBDatabase>((resolve, reject) => {
    const r = indexedDB.open("hrapnet-local", 3);
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
}
async function rw(
  store: "parts" | "recordings",
  fn: (s: IDBObjectStore) => void,
) {
  const db = await open();
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(store, "readwrite");
      tx.oncomplete = () => resolve();
      tx.onerror = tx.onabort = () => reject(tx.error);
      fn(tx.objectStore(store));
    });
  } finally {
    db.close();
  }
}
async function partKeys() {
  const db = await open();
  try {
    return await new Promise<IDBValidKey[]>((resolve, reject) => {
      const tx = db.transaction("parts", "readonly");
      const req = tx.objectStore("parts").getAllKeys();
      tx.oncomplete = () => resolve(req.result);
      tx.onerror = tx.onabort = () => reject(tx.error);
    });
  } finally {
    db.close();
  }
}
function omitIndexTail() {
  const oldKey = IDBIndex.prototype.openKeyCursor,
    old = IDBIndex.prototype.openCursor;
  function limited(
    request:
      IDBRequest<IDBCursorWithValue | null> | IDBRequest<IDBCursor | null>,
  ) {
    request.addEventListener("success", () => {
      const cursor = request.result;
      if (cursor) {
        const next = cursor.continue.bind(cursor);
        cursor.continue = () => next("zzzz-outside-target");
      }
    });
    return request;
  }
  IDBIndex.prototype.openKeyCursor = function (...args) {
    const req = oldKey.apply(this, args);
    if (this.name === "by-recording") limited(req);
    return req;
  };
  IDBIndex.prototype.openCursor = function (...args) {
    const req = old.apply(this, args);
    if (this.name === "by-recording") limited(req);
    return req;
  };
  return () => {
    IDBIndex.prototype.openKeyCursor = oldKey;
    IDBIndex.prototype.openCursor = old;
  };
}
test("explicit removal deletes owned audio even when recording index cursor silently omits subsequent rows", async () => {
  await createRecording(row("target"));
  await createRecording(row("target:neighbor"));
  await savePart("target", 0, new Blob(["first"]));
  await savePart("target", 1, new Blob(["second"]));
  await savePart("target:neighbor", 0, new Blob(["unrelated"]));
  const restore = omitIndexTail();
  try {
    await removeRecording("target");
  } finally {
    restore();
  }
  assert.deepEqual(await partKeys(), ["target:neighbor:0"]);
  assert.equal(await getRecording("target"), undefined);
  assert.equal((await getRecordingBlob("target")).size, 0);
  assert.equal(
    await (await getRecordingBlob("target:neighbor")).text(),
    "unrelated",
  );
});
test("orphaned owned parts cannot be read after recording metadata disappears, without mutating them", async () => {
  await createRecording(row("orphan"));
  await savePart("orphan", 0, new Blob(["synthetic"]));
  await rw("recordings", (s) => {
    s.delete("orphan");
  });
  assert.equal((await getRecordingBlob("orphan")).size, 0);
  assert.deepEqual(await partKeys(), ["orphan:0"]);
});
test("canonical text prefix collision with another owner stays untouched", async () => {
  await createRecording(row("target"));
  await createRecording(row("other"));
  await savePart("target", 0, new Blob(["target"]));
  await rw("parts", (s) => {
    s.put({
      key: "target:7",
      recordingId: "other",
      index: 7,
      data: new Blob(["foreign owner"]),
    });
  });
  await removeRecording("target");
  assert.deepEqual(await partKeys(), ["target:7"]);
  assert.ok(await getRecording("other"));
});
test("primary fallback deletion failure aborts entire recording deletion transaction", async () => {
  await createRecording(row("target"));
  await savePart("target", 0, new Blob(["first"]));
  await savePart("target", 1, new Blob(["second"]));
  const restore = omitIndexTail();
  const original = IDBObjectStore.prototype.delete;
  IDBObjectStore.prototype.delete = function (key) {
    const req = original.call(this, key);
    if (this.name === "parts" && key === "target:1")
      req.addEventListener("success", () => this.transaction.abort());
    return req;
  };
  try {
    await assert.rejects(removeRecording("target"));
  } finally {
    restore();
    IDBObjectStore.prototype.delete = original;
  }
  assert.ok(await getRecording("target"));
  assert.deepEqual(await partKeys(), ["target:0", "target:1"]);
  assert.equal(await (await getRecordingBlob("target")).text(), "firstsecond");
});

test("owned legacy noncanonical keys and confirmed orphan removal still clear only that owner", async () => {
  await createRecording(row("target"));
  await createRecording(row("neighbor"));
  await rw("parts", (s) => {
    s.put({
      key: "legacy-index-owned",
      recordingId: "target",
      index: 8,
      data: new Blob(["legacy"]),
    });
    s.put({
      key: "target:0",
      recordingId: "target",
      index: 0,
      data: new Blob(["owned orphan"]),
    });
    s.put({
      key: "neighbor:0",
      recordingId: "neighbor",
      index: 0,
      data: new Blob(["other"]),
    });
  });
  await rw("recordings", (s) => {
    s.delete("target");
  });
  assert.equal((await getRecordingBlob("target")).size, 0);
  await removeRecording("target");
  assert.deepEqual(await partKeys(), ["neighbor:0"]);
  assert.ok(await getRecording("neighbor"));
});

test("active recording guard leaves even partial-index audio and metadata untouched", async () => {
  await createRecording({
    ...row("target"),
    status: "recording",
    startedAt: Date.now(),
  });
  await savePart("target", 0, new Blob(["first"]));
  await savePart("target", 1, new Blob(["second"]));
  const restore = omitIndexTail();
  try {
    await assert.rejects(removeRecording("target"), /активную запись/);
  } finally {
    restore();
  }
  assert.deepEqual(await partKeys(), ["target:0", "target:1"]);
  assert.equal(await (await getRecordingBlob("target")).text(), "firstsecond");
});
