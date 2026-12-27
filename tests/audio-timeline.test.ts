import assert from "node:assert/strict";
import { test } from "node:test";
import {
  buildAudioTimeline,
  timelineLabel,
  nightClockLabel,
  nightTimelineTime,
  timelineSeverity,
  timelineSeverityLabel,
} from "../src/lib/audio-timeline";
import type { Recording } from "../src/lib/recordings";
const row: Recording = {
  id: "qa",
  startedAt: 0,
  duration: 3600,
  size: 0,
  mimeType: "audio/wav",
  status: "ready",
  samples: [
    { second: 125, rms: 0.1, peak: 0.2 },
    { second: 130, rms: 0.2, peak: 0.8 },
  ],
  snoreEvents: [
    { id: "test", startSecond: 120, endSecond: 135, score: 0.95, model: "qa" },
  ],
};
test("long timeline clips peak rather than an entire aggregated bucket", () => {
  const bins = buildAudioTimeline(row, 12);
  const peak = bins[0];
  assert.equal(peak.peakSecond, 130);
  assert.equal(peak.peak, 0.8);
  assert.ok(peak.clip);
  assert.ok(peak.clip.endSecond - peak.clip.startSecond <= 12);
  assert.ok(peak.clip.startSecond <= 130 && peak.clip.endSecond > 130);
  assert.match(timelineLabel(peak), /Предполагаемый храп/);
});
test("loud sound alone is not model-labelled and clips never leave audio", () => {
  const x = buildAudioTimeline({
    ...row,
    duration: 3,
    samples: [{ second: 2, rms: 0.4, peak: 0.9 }],
    snoreEvents: [],
  });
  const peak = x.find((b) => b.peak === 0.9)!;
  assert.equal(peak.event, null);
  assert.equal(peak.clip?.endSecond, 3);
  assert.match(timelineLabel(peak), /Пик звука/);
  assert.equal(x[0].clip, null);
});

test("wall clock labels roll across midnight and retain relative audio position", () => {
  const night = {
    ...row,
    startedAt: new Date(2026, 11, 26, 23, 58, 0).getTime(),
  };
  assert.equal(nightClockLabel(night, 0), "23:58:00");
  assert.equal(nightClockLabel(night, 120), "27.12 00:00:00");
  assert.equal(nightTimelineTime(night, 130), "27.12 00:00:10 · +00:02:10");
  const peak = buildAudioTimeline(night, 12)[0];
  assert.match(timelineLabel(peak, night), /27\.12 00:00:00 · \+00:02:00/);
});
test("discontinuous audio clock is visibly approximate, invalid clock falls back to relative", () => {
  const night = {
    ...row,
    startedAt: new Date(2026, 11, 26, 22, 0).getTime(),
    audioClockDiscontinuous: true,
  };
  assert.equal(nightTimelineTime(night, 600), "≈22:10:00 · +00:10:00");
  assert.equal(nightClockLabel({ ...night, startedAt: 0 }, 600), null);
  assert.equal(nightTimelineTime({ ...night, startedAt: 0 }, 600), "+00:10:00");
});

test("zoom uses absolute offsets and a half-open interval without folding outside samples", () => {
  const bins = buildAudioTimeline(
    {
      ...row,
      duration: 30,
      snoreEvents: [],
      samples: [
        { second: 0, rms: 1, peak: 1 },
        { second: 5, rms: 0.1, peak: 0.1 },
        { second: 10, rms: 0.2, peak: 0.2 },
        { second: 14.999, rms: 0.3, peak: 0.3 },
        { second: 15, rms: 1, peak: 1 },
      ],
    },
    2,
    { startSecond: 5, endSecond: 15 },
  );
  assert.deepEqual(
    bins.map((b) => [b.startSecond, b.endSecond, b.peak]),
    [
      [5, 10, 0.1],
      [10, 15, 0.3],
    ],
  );
  assert.deepEqual(
    buildAudioTimeline(row, 10, { startSecond: 20, endSecond: 10 }),
    [],
  );
  assert.deepEqual(
    buildAudioTimeline(row, 10, { startSecond: NaN, endSecond: 10 }),
    [],
  );
});

test("unrelated loud noise cannot inflate a model event severity", () => {
  const sound = {
    ...row,
    duration: 20,
    samples: [
      { second: 1, rms: 0.9, peak: 1 },
      { second: 5, rms: 0.004, peak: 0.005 },
      { second: 10, rms: 0.8, peak: 0.9 },
    ],
    snoreEvents: [
      { id: "quiet", startSecond: 5, endSecond: 10, score: 0.9, model: "qa" },
    ],
  };
  const bin = buildAudioTimeline(sound, 1)[0];
  assert.equal(bin.peak, 1);
  assert.equal(bin.snorePeak, 0.005);
  assert.equal(timelineSeverity(bin), "quiet");
  assert.match(timelineLabel(bin), /-46\.0 dBFS/);
  assert.match(timelineSeverityLabel(bin), /Тихий/i);
  assert.ok(bin.clip && bin.clip.startSecond <= 5 && bin.clip.endSecond > 5);
});

test("highest confidence overlapping event is used, event endpoint excluded and absent level unknown", () => {
  const bins = buildAudioTimeline(
    {
      ...row,
      duration: 20,
      samples: [
        { second: 2, rms: 0.7, peak: 0.8 },
        { second: 12, rms: 0.5, peak: 0.6 },
      ],
      snoreEvents: [
        { id: "lower", startSecond: 0, endSecond: 4, score: 0.7, model: "qa" },
        {
          id: "higher",
          startSecond: 8,
          endSecond: 12,
          score: 0.95,
          model: "qa",
        },
      ],
    },
    1,
  );
  assert.equal(bins[0].event?.id, "higher");
  assert.equal(bins[0].snorePeak, null);
  assert.equal(timelineSeverity(bins[0]), "unknown");
  assert.match(timelineLabel(bins[0]), /уровень неизвестен/);
  assert.ok(bins[0].clip);
});

test("severity threshold boundaries, measured non-event silence and missing data are distinct", () => {
  for (const [db, expected] of [
    [-60, "quiet"],
    [-45.01, "quiet"],
    [-45, "light"],
    [-30.01, "light"],
    [-30, "loud"],
    [-15.01, "loud"],
    [-15, "very-loud"],
    [0, "very-loud"],
  ] as const) {
    const peak = 10 ** (db / 20);
    const [bin] = buildAudioTimeline(
      {
        ...row,
        duration: 1,
        samples: [{ second: 0, rms: peak, peak }],
        snoreEvents: [
          {
            id: "event",
            startSecond: 0,
            endSecond: 1,
            score: 0.9,
            model: "qa",
          },
        ],
      },
      1,
    );
    assert.equal(timelineSeverity(bin), expected, String(db));
  }
  const bins = buildAudioTimeline(
    {
      ...row,
      duration: 2,
      samples: [{ second: 0, rms: 0, peak: 0 }],
      snoreEvents: [],
    },
    2,
  );
  assert.equal(timelineSeverity(bins[0]), "noise");
  assert.equal(timelineSeverity(bins[1]), "missing");
});

test("deterministically partition clamped ranges with positive bounded playback clips", () => {
  for (const duration of [0.125, 1, 12.3, 61.3, 3600, 43200]) {
    for (const requested of [1, 2, 13, 56, 1000]) {
      const input = {
        ...row,
        duration,
        samples: [
          { second: 0, rms: 0.1, peak: 0.2 },
          { second: duration / 2, rms: 0.2, peak: 0.5 },
        ],
        snoreEvents: [
          {
            id: "event",
            startSecond: -1,
            endSecond: duration + 1,
            score: 0.8,
            model: "qa",
          },
        ],
      };
      for (const range of [
        undefined,
        { startSecond: -1, endSecond: duration + 1 },
        { startSecond: duration / 7, endSecond: (duration * 6) / 7 },
      ]) {
        const bins = buildAudioTimeline(input, requested, range);
        const start = Math.max(0, range?.startSecond ?? 0);
        const end = Math.min(duration, range?.endSecond ?? duration);
        assert.equal(bins[0].startSecond, start);
        assert.equal(bins.at(-1)?.endSecond, end);
        for (const [i, b] of bins.entries()) {
          assert.ok(b.endSecond > b.startSecond);
          if (i) assert.equal(b.startSecond, bins[i - 1].endSecond);
          if (b.clip) {
            assert.ok(b.clip.startSecond >= 0 && b.clip.endSecond <= duration);
            assert.ok(b.clip.endSecond > b.clip.startSecond);
            assert.ok(b.clip.endSecond - b.clip.startSecond <= 12 + 1e-9);
          }
        }
      }
    }
  }
});

const legacyBrowserNight = (overrides: Partial<Recording> = {}): Recording => ({
  ...row,
  duration: 9,
  mimeType: "audio/mp4",
  samples: [{ second: 0, rms: 0.005, peak: 0.015 }],
  snoreEvents: [],
  ...overrides,
});

for (const mimeType of [
  "audio/mp4",
  "audio/webm;codecs=opus",
  "audio/ogg;codecs=opus",
]) {
  test(
    "short legacy browser aggregate uses whole captured interval: " + mimeType,
    () => {
      const bins = buildAudioTimeline(legacyBrowserNight({ mimeType }));
      assert.equal(bins.length, 1);
      assert.deepEqual([bins[0].startSecond, bins[0].endSecond], [0, 9]);
      assert.equal(bins[0].peak, 0.015);
      assert.equal(bins[0].rms, 0.005);
      assert.deepEqual(bins[0].clip, { startSecond: 0, endSecond: 9 });
      assert.match(
        timelineLabel(bins[0]),
        /сводный замер.*точное время пика неизвестно/i,
      );
    },
  );
}

test("legacy 10-second grid does not fill a truly missing bucket", () => {
  const bins = buildAudioTimeline(
    legacyBrowserNight({
      duration: 21,
      samples: [
        { second: 0, rms: 0.1, peak: 0.2 },
        { second: 20, rms: 0.3, peak: 0.5 },
      ],
    }),
  );
  assert.deepEqual(
    bins.map((b) => [b.startSecond, b.endSecond, b.peak]),
    [
      [0, 10, 0.2],
      [10, 20, null],
      [20, 21, 0.5],
    ],
  );
  assert.equal(timelineSeverity(bins[1]), "missing");
  assert.equal(bins[1].clip, null);
  assert.deepEqual(bins[2].clip, { startSecond: 20, endSecond: 21 });
});

test("native or fine browser points retain one-second bins without copying measurements", () => {
  const native = buildAudioTimeline(
    legacyBrowserNight({ mimeType: "audio/wav" }),
  );
  assert.equal(native.length, 9);
  assert.equal(native.filter((b) => b.peak !== null).length, 1);
  const fine = buildAudioTimeline(
    legacyBrowserNight({
      samples: [
        { second: 0, rms: 0.01, peak: 0.02 },
        { second: 1, rms: 0.03, peak: 0.04 },
      ],
    }),
  );
  assert.equal(fine.length, 9);
  assert.equal(fine.filter((b) => b.peak !== null).length, 2);
  assert.deepEqual(fine[0].clip, { startSecond: 0, endSecond: 3 });
});

test("legacy aggregate clipped by zoom is not attributed to an unmeasured partial interval", () => {
  const bins = buildAudioTimeline(legacyBrowserNight(), 56, {
    startSecond: 2,
    endSecond: 8,
  });
  assert.equal(bins.length, 1);
  assert.equal(bins[0].peak, null);
  assert.equal(bins[0].clip, null);
  const startClipped = buildAudioTimeline(legacyBrowserNight(), 56, {
    startSecond: 0,
    endSecond: 5,
  });
  assert.equal(startClipped[0].peak, null);
});

test("legacy aligned zoom retains full aggregate and absolute playback bounds", () => {
  const bins = buildAudioTimeline(
    legacyBrowserNight({
      duration: 25,
      samples: [
        { second: 0, rms: 0.1, peak: 0.2 },
        { second: 10, rms: 0.2, peak: 0.4 },
        { second: 20, rms: 0.3, peak: 0.6 },
      ],
    }),
    56,
    { startSecond: 10, endSecond: 20 },
  );
  assert.equal(bins.length, 1);
  assert.equal(bins[0].peak, 0.4);
  assert.deepEqual(bins[0].clip, { startSecond: 10, endSecond: 20 });
});

test("legacy bucket peak cannot be assigned to shorter snore event inside it", () => {
  const [bin] = buildAudioTimeline(
    legacyBrowserNight({
      snoreEvents: [
        {
          id: "partial",
          startSecond: 0,
          endSecond: 3,
          score: 0.8,
          model: "qa",
        },
      ],
    }),
    1,
  );
  assert.equal(bin.peak, 0.015);
  assert.equal(bin.snorePeak, null);
  assert.equal(timelineSeverity(bin), "unknown");
  assert.match(timelineLabel(bin), /уровень неизвестен/);
});
test("legacy bucket fully inside event may report aggregate peak, not point timestamp", () => {
  const [bin] = buildAudioTimeline(
    legacyBrowserNight({
      snoreEvents: [
        { id: "full", startSecond: 0, endSecond: 9, score: 0.8, model: "qa" },
      ],
    }),
    1,
  );
  assert.equal(bin.snorePeak, 0.015);
  assert.deepEqual(bin.clip, { startSecond: 0, endSecond: 9 });
  assert.match(
    timelineLabel(bin),
    /сводный замер.*точное время пика неизвестно/i,
  );
});
test("coarser legacy bin plays only the strongest original measured block", () => {
  const [bin] = buildAudioTimeline(
    legacyBrowserNight({
      duration: 31,
      samples: [
        { second: 0, rms: 0.1, peak: 0.2 },
        { second: 10, rms: 0.2, peak: 0.9 },
        { second: 30, rms: 0.3, peak: 0.4 },
      ],
    }),
    1,
  );
  assert.equal(bin.peak, 0.9);
  assert.deepEqual(bin.clip, { startSecond: 10, endSecond: 20 });
});
