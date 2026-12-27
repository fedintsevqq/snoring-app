import assert from "node:assert/strict";
import { test } from "node:test";
import { recordingDurationMetric } from "../src/lib/recording-duration-display";

test("short positive recording durations never round down to zero hours", () => {
  for (const [seconds, expected] of [
    [1, "1 с"],
    [9, "9 с"],
    [59, "59 с"],
    [60, "1 мин"],
    [61, "1 мин 1 с"],
    [3599, "59 мин 59 с"],
    [3600, "1.0 ч"],
    [14 * 3600, "14.0 ч"],
    [0, "0 с"],
    [-1, "—"],
    [NaN, "—"],
  ] as const)
    assert.equal(recordingDurationMetric(seconds), expected);
});
