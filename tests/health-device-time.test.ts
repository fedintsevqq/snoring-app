import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync } from "node:fs";
import { healthDeviceClock } from "../src/lib/health-device-time";

// Synthetic calendar instants only; no timezone or permission setting changes.
test("DST fallback repeats local clock but preserves distinct UTC offsets", () => {
  const clock = healthDeviceClock("Europe/Berlin");
  const before = Date.parse("2024-10-27T00:30:00Z");
  const after = Date.parse("2024-10-27T01:30:00Z");
  assert.match(clock.label, /Время устройства: Europe\/Berlin/);
  assert.match(clock.label, /Часовой пояс источника не определяется/);
  assert.match(clock.format(before), /02:30 GMT\+02:00/);
  assert.match(clock.format(after), /02:30 GMT\+01:00/);
  assert.notEqual(clock.format(before), clock.format(after));
});

test("spring-forward and cross-midnight are formatted from their exact epoch instants", () => {
  const c = healthDeviceClock("Europe/Berlin");
  const start = Date.parse("2024-03-30T22:30:00Z");
  const end = Date.parse("2024-03-31T02:30:00Z");
  assert.match(c.format(start), /30\.03\.2024, 23:30 GMT\+01:00/);
  assert.match(c.format(end), /31\.03\.2024, 04:30 GMT\+02:00/);
  assert.equal(end - start, 4 * 3_600_000);
});

test("non-hour offsets and timezone travel change presentation only", () => {
  const at = Date.parse("2024-06-01T22:00:00Z");
  const nepal = healthDeviceClock("Asia/Kathmandu");
  const california = healthDeviceClock("America/Los_Angeles");
  assert.match(nepal.format(at), /02\.06\.2024, 03:45 GMT\+05:45/);
  assert.match(california.format(at), /01\.06\.2024, 15:00 GMT-07:00/);
  assert.equal(at, 1717279200000);
});

test("unavailable or invalid timezone falls back to explicitly labeled UTC", () => {
  const c = healthDeviceClock("Invalid/TimeZone");
  assert.match(c.label, /UTC.*часовой пояс устройства недоступен/);
  assert.match(c.label, /Часовой пояс источника не определяется/);
  assert.equal(
    c.format(Date.parse("2024-01-01T00:30:00Z")),
    "2024-01-01, 00:30 UTC",
  );
});

test("print clock preserves seconds and distinct offsets during repeated civil hour", () => {
  const clock = healthDeviceClock("America/New_York", "second");
  const start = Date.parse("2026-11-01T05:30:17Z");
  const end = Date.parse("2026-11-01T06:30:17Z");
  assert.match(clock.format(start), /01:30:17 GMT-04:00/);
  assert.match(clock.format(end), /01:30:17 GMT-05:00/);
  assert.notEqual(clock.format(start), clock.format(end));
  assert.equal(end - start, 3600000);
  assert.match(clock.label, /Часовой пояс источника не определяется/);
});

test("print precision UTC fallback retains seconds and explicit source-zone uncertainty", () => {
  const clock = healthDeviceClock("Invalid/TimeZone", "second");
  assert.equal(
    clock.format(Date.parse("2026-11-01T05:30:17Z")),
    "2026-11-01, 05:30:17 UTC",
  );
  assert.match(clock.label, /UTC.*Часовой пояс источника не определяется/);
});

test("one-night print period, imported window and rhythm times use the same explicit-offset clock", () => {
  const report = readFileSync(
    new URL("../src/app/night-print-report.tsx", import.meta.url),
    "utf8",
  );
  assert.match(
    report,
    /const displayClock = healthDeviceClock\(undefined, "second"\)/,
  );
  assert.match(report, /\{displayClock.label\}/);
  assert.match(report, /formatTime\(displayClock, night.startedAt\)/);
  assert.match(report, /formatTime\(displayClock, summary.window.startMs\)/);
  assert.match(report, /formatTime\(displayClock, summary.window.endMs\)/);
  assert.match(report, /formatEventTime\(displayClock, night, e.startSecond\)/);
  assert.match(report, /formatEventTime\(displayClock, night, e.endSecond\)/);
  assert.doesNotMatch(report, /toLocaleString\("ru-RU"\)/);
});
