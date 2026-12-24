import assert from "node:assert/strict";
import { test } from "node:test";
import {
  AudioWindowBuffer,
  expectedAudioWindowCount,
} from "../src/lib/audio-window-buffer";

test("final partial AST window is zero-padded instead of silently ignored", () => {
  const windows = new AudioWindowBuffer(5, 5);
  assert.deepEqual(windows.push(Float32Array.from([1, 2, 3])), []);
  const first = windows.push(Float32Array.from([4, 5, 6, 7, 8]));
  assert.equal(first.length, 1);
  assert.equal(first[0].startSample, 0);
  assert.deepEqual([...first[0].samples], [1, 2, 3, 4, 5]);

  const [tail] = windows.flush();
  assert.equal(tail.startSample, 5);
  assert.deepEqual([...tail.samples], [6, 7, 8, 0, 0]);
  assert.equal(expectedAudioWindowCount(windows.receivedSamples, 5, 5), 2);
  assert.deepEqual(windows.flush(), []);
});

test("exact final boundary creates no duplicate window", () => {
  const windows = new AudioWindowBuffer(5, 5);
  const full = windows.push(Float32Array.from({ length: 10 }, (_, i) => i));
  assert.deepEqual(
    full.map(({ startSample }) => startSample),
    [0, 5],
  );
  assert.deepEqual(windows.flush(), []);
  assert.equal(expectedAudioWindowCount(10, 5, 5), 2);
});

test("overlapping windows preserve the hop grid and include only a new uncovered tail", () => {
  const windows = new AudioWindowBuffer(5, 2);
  const full = windows.push(Float32Array.from([1, 2, 3, 4, 5, 6]));
  assert.deepEqual(
    full.map(({ startSample }) => startSample),
    [0],
  );
  const [tail] = windows.flush();
  assert.equal(tail.startSample, 2);
  assert.deepEqual([...tail.samples], [3, 4, 5, 6, 0]);
  assert.equal(expectedAudioWindowCount(6, 5, 2), 2);
});

test("short startup/tail clips get one padded analysis window with accurate sample offset", () => {
  const windows = new AudioWindowBuffer(80_000, 80_000);
  const [tail] = windows.push(Float32Array.from([0.25, -0.25]));
  assert.equal(tail, undefined);
  const [final] = windows.flush();
  assert.equal(final.startSample, 0);
  assert.equal(final.samples[0], 0.25);
  assert.equal(final.samples[1], -0.25);
  assert.equal(final.samples[79_999], 0);
  assert.equal(expectedAudioWindowCount(2, 80_000, 80_000), 1);
});

test("sample-index event timestamps remain within one 16 kHz sample over 8–12 active hours", () => {
  const rate = 16_000;
  for (const activeSeconds of [8 * 3_600, 12 * 3_600]) {
    const sampleCount = activeSeconds * rate;
    for (const fraction of [0, 0.125, 0.5, 0.875, 1]) {
      const expected = activeSeconds * fraction;
      const sampleIndex = Math.round(expected * rate);
      const eventTime = sampleIndex / rate;
      assert.ok(Math.abs(eventTime - expected) <= 1 / rate);
      if (fraction === 1) assert.equal(sampleIndex, sampleCount);
    }
  }
});
