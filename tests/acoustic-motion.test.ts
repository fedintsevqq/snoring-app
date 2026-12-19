import assert from "node:assert/strict";
import test from "node:test";
import {
  acousticMotionScore,
  hasRecentMotionWakeSignal,
} from "../src/lib/acoustic-motion";

test("motion score handles phase wrap and responds to echo changes", () => {
  const beforeWrap = acousticMotionScore(
    { amplitude: 0.001, phase: 3.13 },
    { amplitude: 0.001, phase: -3.13 },
  );
  assert.ok(beforeWrap < 0.1);
  assert.equal(
    acousticMotionScore(
      { amplitude: 0.001, phase: 0 },
      { amplitude: 0.001, phase: 0.6 },
    ),
    1,
  );
  assert.equal(
    acousticMotionScore(
      { amplitude: 0.001, phase: 0 },
      { amplitude: 0.002, phase: 0 },
    ),
    1,
  );
});

test("smart wake requires multiple recent movement signals inside the alarm window", () => {
  const now = 100_000;
  const wakeWindowStarts = 40_000;
  assert.equal(
    hasRecentMotionWakeSignal([50_000, 90_000], now, wakeWindowStarts),
    true,
  );
  assert.equal(
    hasRecentMotionWakeSignal([10_000, 90_000], now, wakeWindowStarts),
    false,
  );
  assert.equal(
    hasRecentMotionWakeSignal([50_000, 90_000], now, wakeWindowStarts, 5_000),
    false,
  );
  assert.equal(
    hasRecentMotionWakeSignal([101_000, 102_000], now, wakeWindowStarts),
    false,
  );
});
