import assert from "node:assert/strict";
import { test } from "node:test";
import {
  BreathingCycleGate,
  DEFAULT_BREATHING_CYCLE_CONFIG,
} from "../src/lib/breathing-cycle-gate";

const hop = 0.48;
function run(scores: number[]) {
  const events: Array<{ id: string; startSecond: number; endSecond: number }> =
    [];
  const gate = new BreathingCycleGate(
    (event) => events.push(event),
    {},
    () => "cycle-1",
  );
  scores.forEach((score, index) => gate.add(score, index * hop));
  gate.flush();
  return [...new Map(events.map((event) => [event.id, event])).values()];
}
function addBurst(scores: number[], center: number, value = 0.99) {
  const index = Math.round(center / hop);
  for (let offset = -1; offset <= 1; offset++) scores[index + offset] = value;
}

test("default breathing-cycle configuration matches the short-series gate", () => {
  assert.deepEqual(
    {
      threshold: DEFAULT_BREATHING_CYCLE_CONFIG.threshold,
      minPeaks: DEFAULT_BREATHING_CYCLE_CONFIG.minPeaks,
      minIntervalSeconds: DEFAULT_BREATHING_CYCLE_CONFIG.minIntervalSeconds,
      maxIntervalSeconds: DEFAULT_BREATHING_CYCLE_CONFIG.maxIntervalSeconds,
      analysisWindowSeconds:
        DEFAULT_BREATHING_CYCLE_CONFIG.analysisWindowSeconds,
    },
    {
      threshold: 0.84,
      minPeaks: 2,
      minIntervalSeconds: 1.8,
      maxIntervalSeconds: 6.5,
      analysisWindowSeconds: 12,
    },
  );
});

test("two rhythmic bursts 1.8 seconds apart are enough to confirm a short snore series", () => {
  const scores = new Array<number>(24).fill(0.05);
  addBurst(scores, 2);
  addBurst(scores, 3.8);
  const events = run(scores);
  assert.equal(events.length, 1);
  assert.ok(events[0].endSecond - events[0].startSecond >= 1.5);
});

test("breathing-cycle gate confirms regular bursts with EMA smoothing", () => {
  const scores = new Array<number>(45).fill(0.05);
  for (const center of [2, 8, 14]) addBurst(scores, center);
  const events = run(scores);
  assert.equal(events.length, 1);
  assert.ok(events[0].startSecond >= 0);
  assert.ok(events[0].endSecond - events[0].startSecond >= 10);
});

test("15-second synthetic breathing series is accepted while continuous speech and a lone noise are rejected", () => {
  const rhythmic = new Array<number>(32).fill(0.04);
  for (const center of [1, 4.8, 8.6, 12.4]) addBurst(rhythmic, center, 0.99);
  assert.equal(run(rhythmic).length, 1);

  const continuousSpeech = new Array<number>(32).fill(0.74);
  assert.deepEqual(run(continuousSpeech), []);

  const householdNoise = new Array<number>(32).fill(0.03);
  addBurst(householdNoise, 6.2, 0.99);
  assert.deepEqual(run(householdNoise), []);
});

test("one-off household burst and irregular bursts do not emit a snore event", () => {
  const single = new Array<number>(30).fill(0.05);
  addBurst(single, 2, 0.98);
  assert.deepEqual(run(single), []);

  const irregular = new Array<number>(55).fill(0.05);
  for (const center of [2, 3.2, 10.5, 12]) addBurst(irregular, center);
  assert.deepEqual(run(irregular), []);
});

test("cycle intervals within the configured bounds are accepted", () => {
  const scores = new Array<number>(50).fill(0.05);
  for (const center of [2, 4.4, 10.4]) addBurst(scores, center);
  assert.equal(run(scores).length, 1);
});

test("cycle gate rejects out-of-order timestamps and invalid configuration", () => {
  const events: unknown[] = [];
  const gate = new BreathingCycleGate((event) => events.push(event));
  gate.add(0.99, 2);
  gate.add(0.99, 1);
  gate.flush();
  assert.deepEqual(events, []);
  assert.throws(
    () => new BreathingCycleGate(() => undefined, { minIntervalSeconds: 7 }),
    /configuration/,
  );
});
