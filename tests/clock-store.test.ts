import assert from "node:assert/strict";
import { test } from "node:test";
import {
  getClockSnapshot,
  refreshClockSnapshot,
  subscribeClock,
} from "../src/lib/clock-store";

test("clock snapshot can be refreshed immediately when a backgrounded app returns", () => {
  const notified: number[] = [];
  const unsubscribe = subscribeClock(() => notified.push(getClockSnapshot()));
  try {
    refreshClockSnapshot(1_800_000_000_000);
    assert.equal(getClockSnapshot(), 1_800_000_000_000);
    assert.equal(notified.at(-1), 1_800_000_000_000);
  } finally {
    unsubscribe();
  }
});
