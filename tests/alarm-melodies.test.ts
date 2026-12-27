import assert from "node:assert/strict";
import { test } from "node:test";
import { createHash } from "node:crypto";
import { indexedDB, IDBKeyRange } from "fake-indexeddb";
import {
  ALARM_MELODIES,
  ALARM_MELODY_SAMPLE_RATE,
  alarmGain,
  createAlarmMelodyBuffer,
  renderAlarmMelody,
} from "../src/lib/alarm-melodies";
import {
  DEFAULT_SETTINGS,
  getSettings,
  saveSettings,
  type AlarmSound,
} from "../src/lib/recordings";

Object.defineProperty(globalThis, "indexedDB", {
  configurable: true,
  value: indexedDB,
});
Object.defineProperty(globalThis, "IDBKeyRange", {
  configurable: true,
  value: IDBKeyRange,
});

test("catalog preserves every legacy ID and adds two distinct locally generated melodies", () => {
  assert.deepEqual(
    ALARM_MELODIES.map((x) => x.id),
    [
      "soft-chime",
      "wood-bird",
      "warm-bell",
      "ocean",
      "rain",
      "piano",
      "aurora",
      "starlight",
    ],
  );
  assert.equal(new Set(ALARM_MELODIES.map((x) => x.label)).size, 8);
  assert.ok(
    ALARM_MELODIES.every(
      (x) =>
        x.description.length > 10 &&
        x.durationSeconds >= 16 &&
        x.durationSeconds <= 28,
    ),
  );
});

const hashes = new Set<string>();
for (const melody of ALARM_MELODIES) {
  test(`${melody.id}: smooth bounded deterministic original loop`, () => {
    const wave = renderAlarmMelody(melody.id);
    assert.equal(
      wave.length,
      melody.durationSeconds * ALARM_MELODY_SAMPLE_RATE,
    );
    assert.deepEqual(wave, renderAlarmMelody(melody.id));
    assert.equal(wave[0], 0);
    assert.equal(wave[wave.length - 1], 0);
    let peak = 0,
      energy = 0,
      first = 0,
      maxStep = 0;
    for (let i = 0; i < wave.length; i++) {
      const x = wave[i];
      assert.ok(Number.isFinite(x));
      peak = Math.max(peak, Math.abs(x));
      energy += x * x;
      if (i < ALARM_MELODY_SAMPLE_RATE * 2) first += x * x;
      if (i) maxStep = Math.max(maxStep, Math.abs(x - wave[i - 1]));
    }
    const rms = Math.sqrt(energy / wave.length);
    assert.ok(peak >= 0.1 && peak <= 0.721, `peak ${peak}`);
    assert.ok(rms >= 0.07 && rms <= 0.151, `RMS ${rms}`);
    assert.ok(first > 20, "motif is already audible in preview");
    assert.ok(maxStep < 0.35, `step ${maxStep}`);
    const hash = createHash("sha256")
      .update(new Uint8Array(wave.buffer))
      .digest("hex");
    assert.ok(!hashes.has(hash), "motifs have distinct waveform");
    hashes.add(hash);
  });
}

test("buffer API uses a single bounded mono buffer and no playback or timers", () => {
  let calls = 0;
  let channel: Float32Array | undefined;
  const context = {
    createBuffer(channels: number, length: number, sampleRate: number) {
      calls++;
      assert.equal(channels, 1);
      assert.equal(sampleRate, ALARM_MELODY_SAMPLE_RATE);
      channel = new Float32Array(length);
      return {
        getChannelData(i: number) {
          assert.equal(i, 0);
          return channel!;
        },
      } as AudioBuffer;
    },
  };
  const result = createAlarmMelodyBuffer(context, "soft-chime");
  assert.deepEqual(result.getChannelData(0), renderAlarmMelody("soft-chime"));
  assert.deepEqual(channel, renderAlarmMelody("soft-chime"));
  assert.equal(calls, 1);
});

test("unknown and custom fallback remain playable; gain respects exact mute", () => {
  assert.deepEqual(
    renderAlarmMelody("invalid"),
    renderAlarmMelody("soft-chime"),
  );
  assert.deepEqual(
    renderAlarmMelody("custom"),
    renderAlarmMelody("soft-chime"),
  );
  for (const [input, expected] of [
    [0, 0],
    [-1, 0],
    [0.4, 0.4],
    [1, 1],
    [3, 1],
    [NaN, 0],
    [Infinity, 0],
  ]) {
    assert.equal(alarmGain(input), expected);
  }
});

test("all built-in sound IDs survive local settings normalization; custom and unknown handled", async () => {
  for (const melody of ALARM_MELODIES) {
    await saveSettings({ alarm: { sound: melody.id } });
    assert.equal((await getSettings()).alarm.sound, melody.id);
  }
  await saveSettings({
    alarm: {
      sound: "custom",
      customAudioData: "data:audio/wav;base64,AAAA",
      customAudioName: "local.wav",
    },
  });
  assert.equal((await getSettings()).alarm.sound, "custom");
  await saveSettings({ alarm: { sound: "unrecognized" as AlarmSound } });
  assert.equal((await getSettings()).alarm.sound, DEFAULT_SETTINGS.alarm.sound);
});
