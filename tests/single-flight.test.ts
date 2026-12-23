import assert from "node:assert/strict";
import { test } from "node:test";
import { createSingleFlight } from "../src/lib/single-flight";

function deferred() {
  let resolve!: (value: boolean) => void;
  const promise = new Promise<boolean>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

test("duplicate recording starts do not run while microphone preparation is pending", async () => {
  const gate = createSingleFlight(false);
  const preparation = deferred();
  let starts = 0;
  const task = () => {
    starts += 1;
    return preparation.promise;
  };

  const firstStart = gate(task);
  const duplicateStart = gate(task);
  assert.equal(await duplicateStart, false);
  assert.equal(starts, 1);

  preparation.resolve(true);
  assert.equal(await firstStart, true);
  assert.equal(await gate(async () => true), true);
});

test("a rejected start cannot leave the single-flight gate stuck", async () => {
  const gate = createSingleFlight(false);
  await assert.rejects(gate(async () => Promise.reject(new Error("failed"))));
  assert.equal(await gate(async () => true), true);
});
