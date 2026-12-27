import assert from "node:assert/strict";
import { test } from "node:test";
import {
  clockMinute,
  clockTime,
  plannedDuration,
  pointerClockMinute,
  shiftSchedule,
  sleepArc,
} from "../src/lib/sleep-schedule-geometry";

test("24-hour conversion is strict, inclusive of minute 59 and wraps safely", () => {
  assert.equal(clockMinute("00:00"), 0);
  assert.equal(clockMinute("23:59"), 1439);
  assert.equal(clockMinute("24:00"), null);
  assert.equal(clockMinute("7:01"), null);
  assert.equal(clockMinute("07:60"), null);
  assert.equal(clockTime(-1), "23:59");
  assert.equal(clockTime(1440), "00:00");
});
test("planned duration crosses midnight and distinguishes zero from a full day", () => {
  assert.equal(plannedDuration("23:00", "07:30"), 510);
  assert.equal(plannedDuration("05:10", "06:00"), 50);
  assert.equal(plannedDuration("12:00", "12:00"), 0);
  assert.equal(plannedDuration("07:00", "06:59"), 1439);
  assert.equal(plannedDuration("", "07:00"), null);
});
test("pointer at compass points maps midnight, morning, noon and evening", () => {
  assert.equal(pointerClockMinute(100, 0, 100, 100), 0);
  assert.equal(pointerClockMinute(200, 100, 100, 100), 360);
  assert.equal(pointerClockMinute(100, 200, 100, 100), 720);
  assert.equal(pointerClockMinute(0, 100, 100, 100), 1080);
  assert.equal(pointerClockMinute(100, 100, 100, 100), null);
});
test("whole-interval shift keeps duration across midnight in either direction", () => {
  assert.deepEqual(shiftSchedule("23:55", "07:30", 15), {
    bedtime: "00:10",
    time: "07:45",
  });
  assert.deepEqual(shiftSchedule("00:00", "00:01", -15), {
    bedtime: "23:45",
    time: "23:46",
  });
  assert.equal(shiftSchedule("", "03:00", 15), null);
});
test("arc uses clockwise swept path, with large-arc flag for >12 hours and no degenerate same-time arc", () => {
  assert.match(sleepArc("23:00", "07:00") ?? "", / A 112 112 0 0 1 /);
  assert.match(sleepArc("07:00", "06:59") ?? "", / A 112 112 0 1 1 /);
  assert.equal(sleepArc("00:00", "00:00"), null);
});
