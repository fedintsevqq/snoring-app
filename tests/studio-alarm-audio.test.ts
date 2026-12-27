import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import { indexedDB, IDBKeyRange } from "fake-indexeddb";
import {
  isStudioAlarmSound,
  STUDIO_ALARM_MELODIES,
  loadStudioAlarmAudio,
} from "../src/lib/studio-alarm-audio";
import {
  DEFAULT_SETTINGS,
  saveSettings,
  getSettings,
} from "../src/lib/recordings";

Object.defineProperty(globalThis, "indexedDB", {
  configurable: true,
  value: indexedDB,
});
Object.defineProperty(globalThis, "IDBKeyRange", {
  configurable: true,
  value: IDBKeyRange,
});
const root = "public/audio/alarm/";
const track = STUDIO_ALARM_MELODIES[0];
const bytes = () => new Uint8Array(readFileSync(root + track.file));
const mock = (
  length = track.frames,
  rate = track.sampleRate,
  channels = 2,
  signal = 0.12,
) => {
  const data = Array.from({ length: channels }, () =>
    new Float32Array(length).fill(signal),
  );
  return {
    length,
    sampleRate: rate,
    numberOfChannels: channels,
    duration: length / rate,
    getChannelData: (ch: number) => data[ch],
  } as AudioBuffer;
};
function decoder(
  decode = async () => mock(),
  sampleRate = track.sampleRate,
  expectedTrack = track,
) {
  let calls = 0;
  let fallback = 0;
  const context = {
    sampleRate,
    async decodeAudioData(data: ArrayBuffer) {
      calls++;
      assert.equal(data.byteLength, expectedTrack.bytes);
      return decode();
    },
    createBuffer(channels: number, length: number, rate: number) {
      fallback++;
      return mock(length, rate, channels, 0);
    },
  };
  return {
    context,
    get calls() {
      return calls;
    },
    get fallback() {
      return fallback;
    },
  };
}
test("six unique studio IDs, asset bytes and bundled pins; legacy selection/default remain separate", () => {
  assert.equal(STUDIO_ALARM_MELODIES.length, 6);
  assert.equal(new Set(STUDIO_ALARM_MELODIES.map((x) => x.id)).size, 6);
  assert.equal(isStudioAlarmSound(DEFAULT_SETTINGS.alarm.sound), false);
  for (const row of STUDIO_ALARM_MELODIES) {
    assert.ok(isStudioAlarmSound(row.id));
    const input = readFileSync(root + row.file);
    assert.equal(input.length, row.bytes);
    assert.equal(createHash("sha256").update(input).digest("hex"), row.sha256);
    assert.ok(row.durationSeconds >= 16 && row.durationSeconds < 30);
    assert.equal(row.channels, 2);
  }
  assert.ok(
    STUDIO_ALARM_MELODIES.reduce((sum, t) => sum + t.bytes, 0) <
      4 * 1024 * 1024,
  );
});

test("studio settings persist all six choices without changing custom or old IDs", async () => {
  for (const row of STUDIO_ALARM_MELODIES) {
    await saveSettings({ alarm: { sound: row.id } });
    assert.equal((await getSettings()).alarm.sound, row.id);
  }
  await saveSettings({ alarm: { sound: "piano" } });
  assert.equal((await getSettings()).alarm.sound, "piano");
  await saveSettings({
    alarm: { sound: "custom", customAudioData: "data:audio/wav;base64,AAAA" },
  });
  assert.equal((await getSettings()).alarm.sound, "custom");
});

test("verified asset uses same-origin bounded request and actual decoded loop", async () => {
  const d = decoder();
  const result = await loadStudioAlarmAudio(d.context, track.id, {
    fetch: async (url, init) => {
      assert.equal(url, "/audio/alarm/" + track.file);
      assert.equal(init?.credentials, "same-origin");
      assert.equal(init?.redirect, "error");
      assert.equal(init?.cache, "force-cache");
      assert.ok(init?.signal);
      return new Response(bytes());
    },
  });
  assert.equal(result.status, "studio");
  assert.equal(result.buffer.length, track.frames);
  assert.equal(d.calls, 1);
  assert.equal(d.fallback, 0);
});

test("decoded rate resampling permits rounding, not arbitrary MP3 padding", async () => {
  const rate = 44100;
  const expected = Math.round((track.frames * rate) / track.sampleRate);
  for (const [delta, wanted] of [
    [1, "studio"],
    [1152, "fallback"],
  ] as const) {
    const d = decoder(async () => mock(expected + delta, rate), rate);
    const result = await loadStudioAlarmAudio(d.context, track.id, {
      fetch: async () => new Response(bytes()),
    });
    assert.equal(result.status, wanted);
  }
});

test("missing, corrupt, truncated, oversized and misadvertised bodies never decode", async () => {
  const corrupt = bytes();
  corrupt[500] ^= 255;
  const responses = [
    new Response(null, { status: 404 }),
    new Response(corrupt),
    new Response(bytes().slice(0, -1)),
    new Response(new Uint8Array(track.bytes + 1)),
    new Response(bytes(), {
      headers: { "content-length": String(track.bytes + 10) },
    }),
  ];
  for (const response of responses) {
    const d = decoder();
    const result = await loadStudioAlarmAudio(d.context, track.id, {
      fetch: async () => response,
    });
    assert.equal(result.status, "fallback");
    assert.equal(d.calls, 0);
    assert.equal(d.fallback, 1);
    if (result.status === "fallback")
      assert.equal(result.fallbackId, track.fallbackId);
  }
});

test("decoder failure or invalid/silent/clipping audio chooses procedural fallback", async () => {
  for (const decode of [
    async () => {
      throw new Error("decoder");
    },
    async () => mock(track.frames, 48000, 1),
    async () => mock(track.frames, 48000, 2, 0),
    async () => mock(track.frames, 48000, 2, 1),
    async () => mock(track.frames, 48000, 2, NaN),
  ]) {
    const d = decoder(decode);
    const result = await loadStudioAlarmAudio(d.context, track.id, {
      fetch: async () => new Response(bytes()),
    });
    assert.equal(result.status, "fallback");
    if (result.status === "fallback") assert.equal(result.reason, "decode");
    assert.equal(d.fallback, 1);
  }
});

test("explicit abort during non-abortable decode discards late audio, never creates fallback", async () => {
  let complete: (b: AudioBuffer) => void = () => {};
  let started: () => void = () => {};
  const ready = new Promise<void>((resolve) => {
    started = resolve;
  });
  const d = decoder(async () => {
    started();
    return new Promise<AudioBuffer>((resolve) => {
      complete = resolve;
    });
  });
  const controller = new AbortController();
  const pending = loadStudioAlarmAudio(d.context, track.id, {
    signal: controller.signal,
    fetch: async () => new Response(bytes()),
  });
  await ready;
  controller.abort();
  await assert.rejects(pending, { name: "AbortError" });
  complete(mock());
  assert.equal(d.fallback, 0);
});

const ffmpeg = spawnSync("ffmpeg", ["-version"], { stdio: "ignore" });
test(
  "actual six MP3 streams decode gaplessly to pinned stereo frame counts (FFmpeg)",
  { skip: ffmpeg.status !== 0 },
  () => {
    for (const row of STUDIO_ALARM_MELODIES) {
      const decoded = spawnSync(
        "ffmpeg",
        [
          "-v",
          "error",
          "-nostdin",
          "-i",
          root + row.file,
          "-f",
          "f32le",
          "-c:a",
          "pcm_f32le",
          "-",
        ],
        { maxBuffer: 12 * 1024 * 1024 },
      );
      assert.equal(decoded.status, 0);
      assert.equal(decoded.stdout.length, row.frames * 2 * 4);
      let peak = 0;
      for (let i = 0; i < decoded.stdout.length; i += 4) {
        const x = decoded.stdout.readFloatLE(i);
        assert.ok(Number.isFinite(x));
        peak = Math.max(peak, Math.abs(x));
      }
      assert.ok(peak > 0.025 && peak < 0.99);
      for (let channel = 0; channel < 2; channel++) {
        const seam = Math.abs(
          decoded.stdout.readFloatLE(channel * 4) -
            decoded.stdout.readFloatLE((row.frames - 1) * 8 + channel * 4),
        );
        assert.ok(seam < 0.025, `${row.id} seam ${seam}`);
      }
    }
  },
);

test("WebKit Linux exact encoder-delay/padding is trimmed to canonical resampled frames for all six pinned assets", async () => {
  const observed = [1009713, 1059458, 1177999, 964202, 883764, 909165];
  for (const [i, row] of STUDIO_ALARM_MELODIES.entries()) {
    const rate = 44100;
    const expected = Math.round((row.frames * rate) / row.sampleRate);
    const leading = Math.round((1105 * rate) / row.sampleRate);
    const original = mock(observed[i], rate, 2, 0);
    for (let ch = 0; ch < 2; ch++) {
      const samples = original.getChannelData(ch);
      samples.fill(0.1 + ch * 0.02, leading, leading + expected);
      samples[leading] = 0.25;
      samples[leading + expected - 1] = -0.25;
    }
    const d = decoder(async () => original, rate, row);
    const result = await loadStudioAlarmAudio(d.context, row.id, {
      fetch: async () =>
        new Response(new Uint8Array(readFileSync(root + row.file))),
    });
    assert.equal(result.status, "studio", row.id);
    assert.equal(result.buffer.length, expected, row.id);
    assert.equal(result.buffer.sampleRate, rate);
    assert.equal(result.buffer.numberOfChannels, 2);
    for (let ch = 0; ch < 2; ch++) {
      assert.equal(result.buffer.getChannelData(ch)[0], 0.25);
      assert.equal(result.buffer.getChannelData(ch)[expected - 1], -0.25);
      assert.equal(
        result.buffer.getChannelData(ch)[2],
        Math.fround(0.1 + ch * 0.02),
      );
    }
  }
});

test("exact padding is allowed only at matching context rate and expected frame count", async () => {
  const rawFrames = 1099008;
  for (const [length, rate, contextRate, channels, wanted] of [
    [rawFrames, 48000, 48000, 2, "studio"],
    [rawFrames + 3, 48000, 48000, 2, "fallback"],
    [rawFrames - 3, 48000, 48000, 2, "fallback"],
    [rawFrames, 48000, 44100, 2, "fallback"],
    [rawFrames, 48000, 48000, 1, "fallback"],
    [track.frames - 3, 48000, 48000, 2, "fallback"],
  ] as const) {
    const d = decoder(async () => mock(length, rate, channels), contextRate);
    const r = await loadStudioAlarmAudio(d.context, track.id, {
      fetch: async () => new Response(bytes()),
    });
    assert.equal(
      r.status,
      wanted,
      `${length} ${rate} ${contextRate} ${channels}`,
    );
  }
});
