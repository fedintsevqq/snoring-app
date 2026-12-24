import assert from "node:assert/strict";
import { test } from "node:test";
import { WorkerRequestRegistry } from "../src/lib/worker-request-registry";

test("worker responses settle matching ids even if results arrive out of order", async () => {
  const requests = new WorkerRequestRegistry<string>(100);
  const first = requests.request(1, () => undefined);
  const second = requests.request(2, () => undefined);
  assert.equal(requests.resolve(2, "second"), true);
  assert.equal(requests.resolve(1, "first"), true);
  assert.deepEqual(await Promise.all([first, second]), ["first", "second"]);
  assert.equal(requests.size, 0);
});

test("an absent or wrong-id worker reply times out instead of hanging finalization", async () => {
  const requests = new WorkerRequestRegistry<string>(10, "inference timeout");
  const pending = requests.request(1, () => undefined);
  assert.equal(requests.resolve(2, "wrong request"), false);
  await assert.rejects(pending, /inference timeout/);
  assert.equal(requests.size, 0);
  assert.equal(requests.resolve(1, "late reply"), false);
});

test("worker termination rejects every pending inference and releases its timers", async () => {
  const requests = new WorkerRequestRegistry<string>(1_000);
  const pending = [
    requests.request(1, () => undefined),
    requests.request(2, () => undefined),
  ];
  requests.rejectAll(new Error("worker exited"));
  const settled = await Promise.allSettled(pending);
  assert.deepEqual(
    settled.map((result) => result.status),
    ["rejected", "rejected"],
  );
  for (const result of settled)
    if (result.status === "rejected")
      assert.match(result.reason.message, /worker exited/);
  assert.equal(requests.size, 0);
});

test("synchronous worker postMessage failure immediately rejects and unregisters the request", async () => {
  const requests = new WorkerRequestRegistry<string>(1_000);
  const pending = requests.request(1, () => {
    throw new Error("clone failed");
  });
  await assert.rejects(pending, /clone failed/);
  assert.equal(requests.size, 0);
});

test("invalid timeout and duplicate request ids are rejected", async () => {
  assert.throws(() => new WorkerRequestRegistry(0), /timeout must be positive/);
  const requests = new WorkerRequestRegistry<string>(1_000);
  const first = requests.request(1, () => undefined);
  await assert.rejects(
    requests.request(1, () => undefined),
    /already pending/,
  );
  requests.resolve(1, "done");
  await first;
  await assert.rejects(
    requests.request(0, () => undefined),
    /id is invalid/,
  );
});
