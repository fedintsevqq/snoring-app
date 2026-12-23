import assert from "node:assert/strict";
import { test } from "node:test";
import { createAsyncLock } from "../src/lib/async-lock";

function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

test("releases a lock when disable is requested during a pending acquisition", async () => {
  const acquisition = deferred();
  const acquired = deferred();
  const transitions: string[] = [];
  const lock = createAsyncLock(
    () => {
      transitions.push("acquire");
      acquired.resolve();
      return acquisition.promise;
    },
    async () => {
      transitions.push("release");
    },
  );

  const enabling = lock.setWanted(true);
  await acquired.promise;
  const disabling = lock.setWanted(false);
  acquisition.resolve();
  await Promise.all([enabling, disabling]);

  assert.deepEqual(transitions, ["acquire", "release"]);
});

test("reacquires a lock if it becomes wanted while a release is pending", async () => {
  const releaseGate = deferred();
  const releasing = deferred();
  const transitions: string[] = [];
  let releaseCount = 0;
  const lock = createAsyncLock(
    async () => {
      transitions.push("acquire");
    },
    async () => {
      transitions.push("release");
      releaseCount += 1;
      if (releaseCount === 1) {
        releasing.resolve();
        await releaseGate.promise;
      }
    },
  );

  await lock.setWanted(true);
  const disabling = lock.setWanted(false);
  await releasing.promise;
  const enabling = lock.setWanted(true);
  releaseGate.resolve();
  await Promise.all([disabling, enabling]);
  assert.deepEqual(transitions, ["acquire", "release", "acquire"]);

  await lock.setWanted(false);
  assert.deepEqual(transitions, ["acquire", "release", "acquire", "release"]);
});
