import { afterEach, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { IDBKeyRange, indexedDB } from "fake-indexeddb";

Object.defineProperty(globalThis, "indexedDB", {
  value: indexedDB,
  configurable: true,
  writable: true,
});
Object.defineProperty(globalThis, "IDBKeyRange", {
  value: IDBKeyRange,
  configurable: true,
  writable: true,
});
const clearDatabase = () =>
  new Promise<void>((resolve, reject) => {
    const request = indexedDB.deleteDatabase("hrapnet-local");
    request.onsuccess = () => resolve();
    request.onerror = () => reject(request.error);
    request.onblocked = () => reject(new Error("Test database is still open"));
  });
beforeEach(clearDatabase);
afterEach(clearDatabase);

test("alarm snoozes and dismissed occurrences survive reload and are cleared with local data", async () => {
  const store = await import("../src/lib/recordings");
  const state = {
    snoozes: [
      { id: "main", wakeAt: 900, targetAt: 600, scheduleKey: "main:07:00:UTC" },
    ],
    dismissed: [{ id: "extra-1", targetAt: 1_200 }],
  };
  await store.saveAlarmRuntimeState(state);
  assert.deepEqual(await store.getAlarmRuntimeState(), state);

  await store.clearAllData();
  assert.deepEqual(await store.getAlarmRuntimeState(), {
    snoozes: [],
    dismissed: [],
  });
});
