import assert from "node:assert/strict";
import { test } from "node:test";
import {
  createBoundedWriteQueue,
  WriteQueueCapacityError,
} from "../src/lib/bounded-write-queue";

test("bounded serialized queue preserves order, drains, and rejects overload without retaining it", async () => {
  const queue = createBoundedWriteQueue(10);
  const order: number[] = [];
  let releaseFirst!: () => void;
  const firstGate = new Promise<void>((resolve) => {
    releaseFirst = resolve;
  });
  const first = queue.enqueue(async () => {
    await firstGate;
    order.push(1);
  }, 6);
  const second = queue.enqueue(() => {
    order.push(2);
  }, 4);

  assert.equal(queue.pendingBytes, 10);
  await assert.rejects(
    queue.enqueue(() => order.push(3), 1),
    WriteQueueCapacityError,
  );
  assert.equal(
    queue.pendingBytes,
    10,
    "rejected bytes are not retained in the queue",
  );

  releaseFirst();
  await Promise.all([first, second]);
  assert.deepEqual(order, [1, 2]);
  assert.equal(queue.pendingBytes, 0);
  await queue.drain();
});

test("failed write does not poison the following serialized write", async () => {
  const queue = createBoundedWriteQueue(4);
  const calls: string[] = [];
  await assert.rejects(
    queue.enqueue(() => {
      calls.push("failed");
      throw new Error("synthetic disk error");
    }, 2),
    /synthetic disk error/,
  );
  await queue.enqueue(() => calls.push("next"), 2);
  await queue.drain();
  assert.deepEqual(calls, ["failed", "next"]);
  assert.equal(queue.pendingBytes, 0);
});
