import assert from "node:assert/strict";
import { test } from "node:test";
import {
  buildAudioTimeline,
  nightClockLabel,
  nightTimelineTime,
  timelineLabel,
  timelineSeverity,
  timelineSeverityLabel,
  timelineTime,
  type TimelineWindow,
} from "../src/lib/audio-timeline";
import {
  clusterCentroid,
  diarizeBedPartner,
  normalizePartnerEmbedding,
  validMedianDbfs,
} from "../src/lib/bed-partner-diarization";
import {
  dbfs,
  isExactRhythmBase,
  median,
  normalizedEmbedding,
  RhythmRolling,
  V62_SHA256,
} from "../src/lib/rhythm-detection";
import {
  parseYamnetHeadArtifact,
  resolveActiveSnoreThreshold,
  scoreSnoreEmbedding,
} from "../src/lib/snore-detection";
import type {
  LocalSpeakerProfile,
  Recording,
  SnoreEvent,
  SoundSample,
  SpeakerLabel,
} from "../src/lib/recordings";

const night = (overrides: Partial<Recording> = {}): Recording => ({
  id: "synthetic-acoustic-matrix",
  startedAt: new Date(2026, 11, 26, 22, 30, 0).getTime(),
  duration: 20,
  size: 0,
  mimeType: "audio/wav",
  status: "ready",
  samples: [],
  snoreEvents: [],
  ...overrides,
});

const point = (second: number, peak: number, rms = peak / 2): SoundSample => ({
  second,
  peak,
  rms,
});

const event = (
  id: string,
  startSecond: number,
  endSecond: number,
  score = 0.9,
): SnoreEvent => ({ id, startSecond, endSecond, score, model: "synthetic" });

const near = (actual: number, expected: number, tolerance = 1e-8) =>
  assert.ok(
    Math.abs(actual - expected) <= tolerance,
    `expected ${expected} ± ${tolerance}, received ${actual}`,
  );

for (const duration of [0, -0.5, NaN, Infinity]) {
  test(`mobile acoustic timeline refuses invalid duration ${duration} even with a marker`, () => {
    assert.deepEqual(
      buildAudioTimeline(
        night({
          duration,
          samples: [point(0, 1)],
          snoreEvents: [event("peak", 0, 1)],
        }),
      ),
      [],
    );
  });
}

const badWindows: [string, TimelineWindow][] = [
  ["equal endpoints", { startSecond: 2, endSecond: 2 }],
  ["reversed endpoints", { startSecond: 12, endSecond: 3 }],
  ["strictly before audio", { startSecond: -8, endSecond: -1 }],
  ["touching start only", { startSecond: -4, endSecond: 0 }],
  ["touching end only", { startSecond: 20, endSecond: 24 }],
  ["strictly after audio", { startSecond: 21, endSecond: 30 }],
  ["infinite start", { startSecond: -Infinity, endSecond: 10 }],
  ["non-finite end", { startSecond: 0, endSecond: NaN }],
];
for (const [label, window] of badWindows) {
  test(`mobile acoustic zoom refuses ${label}, not a misleading full-night chart`, () => {
    assert.deepEqual(
      buildAudioTimeline(night({ samples: [point(5, 0.6)] }), 5, window),
      [],
    );
  });
}

for (const [requested, expected] of [
  [0, 1],
  [-5, 1],
  [0.9, 1],
  [NaN, 1],
  [Infinity, 76],
  [76.8, 76],
  [10_000, 76],
] as const) {
  test(`mobile acoustic chart bounds the requested bin budget ${requested} while retaining peaks`, () => {
    const bins = buildAudioTimeline(
      night({
        duration: 1000,
        samples: [point(0, 0.2), point(999.99, 0.75)],
      }),
      requested,
    );
    assert.equal(bins.length, expected);
    assert.equal(bins[0].startSecond, 0);
    assert.equal(bins.at(-1)?.endSecond, 1000);
    assert.equal(Math.max(...bins.map((bin) => bin.peak ?? -1)), 0.75);
    assert.equal(bins.at(-1)?.peakSecond, 999.99);
  });
}

const zoomCases = [
  ["clamped left", -2, 4, [0.1, 0.2]],
  ["clamped right", 6, 14, [0.4, 0.5]],
  ["middle", 2, 6, [0.2, 0.3]],
  ["right edge excluded", 4, 8, [0.3, 0.4]],
  ["narrow fractional", 1.5, 2.5, [0.2]],
  ["whole audio", -2, 14, [0.3, 0.5]],
] as const;
for (const [label, startSecond, endSecond, peaks] of zoomCases) {
  test(`mobile acoustic zoom ${label} assigns samples to absolute half-open intervals`, () => {
    const bins = buildAudioTimeline(
      night({
        duration: 10,
        samples: [
          point(8, 0.5),
          point(2, 0.2),
          point(0, 0.1),
          point(6, 0.4),
          point(4, 0.3),
          point(10, 1),
        ],
      }),
      2,
      { startSecond, endSecond },
    );
    assert.equal(bins[0].startSecond, Math.max(0, startSecond));
    assert.equal(bins.at(-1)?.endSecond, Math.min(10, endSecond));
    assert.deepEqual(
      bins.map((bin) => bin.peak),
      [...peaks],
    );
    assert.ok(bins.every((bin) => bin.event === null));
  });
}

const tieCases: [string, SnoreEvent, SnoreEvent, string][] = [
  ["confidence", event("a", 0, 6, 0.8), event("b", 6, 12, 0.9), "b"],
  ["earliest start", event("later", 3, 7), event("earlier", 1, 12), "earlier"],
  ["shorter end", event("long", 2, 12), event("short", 2, 6), "short"],
  ["stable id", event("z", 2, 8), event("a", 2, 8), "a"],
];
for (const [label, left, right, winner] of tieCases) {
  test(`mobile acoustic chart chooses the same overlapping candidate by ${label} under permutation`, () => {
    const first = buildAudioTimeline(
      night({ snoreEvents: [left, right] }),
      1,
    )[0];
    const second = buildAudioTimeline(
      night({ snoreEvents: [right, left] }),
      1,
    )[0];
    assert.equal(first.event?.id, winner);
    assert.deepEqual(first, second);
    assert.equal(timelineSeverity(first), "unknown");
    assert.equal(first.snorePeak, null);
  });
}

for (const [level, severity, label] of [
  [-90, "quiet", "Тихий"],
  [-45.000001, "quiet", "Тихий"],
  [-45, "light", "Лёгкий"],
  [-44.999999, "light", "Лёгкий"],
  [-30.000001, "light", "Лёгкий"],
  [-30, "loud", "Громкий"],
  [-29.999999, "loud", "Громкий"],
  [-15.000001, "loud", "Громкий"],
  [-15, "very-loud", "Очень громкий"],
  [0, "very-loud", "Очень громкий"],
] as const) {
  test(`mobile acoustic ${level} dBFS candidate uses ${severity} despite a separate full-scale noise peak`, () => {
    const amplitude = 10 ** (level / 20);
    const bin = buildAudioTimeline(
      night({
        samples: [point(0, 1), point(5, amplitude), point(8, 1)],
        snoreEvents: [event("candidate", 4, 8)],
      }),
      1,
    )[0];
    assert.equal(bin.peak, 1);
    assert.equal(bin.snorePeak, amplitude);
    assert.equal(timelineSeverity(bin), severity);
    assert.ok(timelineSeverityLabel(bin).startsWith(label));
    assert.match(timelineSeverityLabel(bin), /предполагаемый храп/);
    assert.ok(bin.clip);
    assert.ok(bin.clip.startSecond <= 5 && bin.clip.endSecond > 5);
  });
}

const clipCases = [
  ["noise at second zero", 0, undefined, [0, 3]],
  ["noise near beginning", 0.25, undefined, [0, 3.25]],
  ["noise midway", 10, undefined, [8, 13]],
  ["noise near end", 19.75, undefined, [17.75, 20]],
  ["candidate at start", 0, [-4, 4], [0, 6]],
  ["candidate near end", 19, [18, 30], [17, 20]],
  ["candidate with long tail", 6, [2, 19], [4, 16]],
  ["candidate clipped to audio", 1, [-50, 80], [0, 12]],
] as const;
for (const [label, peakSecond, interval, expected] of clipCases) {
  test(`mobile acoustic playback clip remains within saved audio: ${label}`, () => {
    const bin = buildAudioTimeline(
      night({
        samples: [point(peakSecond, 0.9)],
        snoreEvents: interval
          ? [event("candidate", interval[0], interval[1])]
          : [],
      }),
      1,
    )[0];
    assert.deepEqual(bin.clip, {
      startSecond: expected[0],
      endSecond: expected[1],
    });
    assert.ok(
      bin.clip!.startSecond <= peakSecond && bin.clip!.endSecond > peakSecond,
    );
    assert.equal(bin.event !== null, interval !== undefined);
  });
}

const malformedPoints: [string, Partial<SoundSample>][] = [
  ["negative time", { second: -0.25 }],
  ["time at duration", { second: 20 }],
  ["time after duration", { second: 20.25 }],
  ["NaN time", { second: NaN }],
  ["infinite time", { second: Infinity }],
  ["negative RMS", { rms: -0.0001 }],
  ["RMS above full scale", { rms: 1.0001 }],
  ["NaN RMS", { rms: NaN }],
  ["negative infinite RMS", { rms: -Infinity }],
  ["negative peak", { peak: -0.0001 }],
  ["peak above full scale", { peak: 1.0001 }],
  ["NaN peak", { peak: NaN }],
  ["infinite peak", { peak: Infinity }],
  ["missing peak", { peak: undefined }],
  ["missing RMS", { rms: undefined }],
];
for (const [label, damage] of malformedPoints) {
  test(`mobile acoustic chart excludes ${label} without contaminating neighboring levels`, () => {
    const malformed = { ...point(5, 0.95), ...damage };
    const [bin] = buildAudioTimeline(
      night({
        samples: [malformed, point(3, 0.2, 0.1), point(12, 0.4, 0.3)],
        snoreEvents: [event("candidate", 2, 7)],
      }),
      1,
    );
    assert.equal(bin.peakSecond, 12);
    assert.equal(bin.peak, 0.4);
    assert.equal(bin.snorePeak, 0.2);
    near(bin.rms!, 0.2);
  });
}

const clockCases: [
  string,
  Partial<Recording>,
  number,
  boolean,
  string | null,
][] = [
  ["explicit date", {}, 30, true, "26.12 22:30:30"],
  ["fractional audio time", {}, 2.75, false, "22:30:02"],
  [
    "year rollover",
    { startedAt: new Date(2026, 11, 31, 23, 59, 59).getTime() },
    1,
    false,
    "01.01 00:00:00",
  ],
  [
    "leap day rollover",
    { startedAt: new Date(2028, 1, 28, 23, 59, 59).getTime() },
    1,
    false,
    "29.02 00:00:00",
  ],
  ["interrupted status", { status: "interrupted" }, 30, false, "≈22:30:30"],
  [
    "discontinuous flag",
    { audioClockDiscontinuous: true },
    30,
    true,
    "≈26.12 22:30:30",
  ],
  ["negative audio time", {}, -0.001, false, null],
  ["NaN audio time", {}, NaN, false, null],
  ["infinite audio time", {}, Infinity, false, null],
  ["NaN startedAt", { startedAt: NaN }, 1, false, null],
  ["negative startedAt", { startedAt: -1 }, 1, false, null],
  ["out-of-Date-range start", { startedAt: 8.64e15 + 1 }, 1, false, null],
  ["valid start but overflowing offset", {}, 8.64e12, false, null],
];
for (const [label, overrides, second, date, expected] of clockCases) {
  test(`mobile acoustic night clock handles ${label} without false synchronization`, () => {
    const row = night(overrides);
    assert.equal(nightClockLabel(row, second, date), expected);
    if (expected === null)
      assert.equal(nightTimelineTime(row, second), `+${timelineTime(second)}`);
  });
}

for (const [seconds, expected] of [
  [0.999, "00:00:00"],
  [3661.99, "01:01:01"],
  [90_061.9, "25:01:01"],
  [-0.5, "00:00:00"],
  [Infinity, "00:00:00"],
] as const) {
  test(`mobile acoustic relative clock formats ${seconds} without wrapping overnight`, () => {
    assert.equal(timelineTime(seconds), expected);
  });
}

for (const [wave, expected] of [
  [[0, 0], -160],
  [[1, -1], 0],
  [[0.1, -0.1], -20],
  [[0.01], -40],
  [[0.5, -0.5], -6.020599913279624],
  [[1, 0, 0, 0], -6.020599913279624],
] as const) {
  test(`mobile rhythm RMS dBFS handles alternating signs and silence: ${wave.join(",")}`, () => {
    near(dbfs(wave), expected);
  });
}

for (const [values, expected] of [
  [[10], 10],
  [[9, 1], 5],
  [[9, 1, 4], 4],
  [[-12, -6, -40, -20], -16],
  [[1, 1, 1, 1000, -1000], 1],
] as const) {
  test(`mobile rhythm median resists order and outliers: ${values.join(",")}`, () => {
    const copy = [...values];
    assert.equal(median(copy), expected);
    assert.deepEqual(
      copy,
      [...values],
      "median must not mutate source features",
    );
  });
}

const axis = (index = 0, value = 1): number[] =>
  Array.from({ length: 768 }, (_, i) => (i === index ? value : 0));

for (const [label, input] of [
  ["empty vector", []],
  ["short vector", [1]],
  ["oversized vector", [...axis(), 1]],
  ["zero vector", axis(0, 0)],
  ["NaN coordinate", axis(127, NaN)],
  ["infinite coordinate", axis(767, Infinity)],
  ["non-finite negative coordinate", axis(52, -Infinity)],
] as const) {
  test(`mobile rhythm normalization rejects ${label}`, () => {
    assert.equal(normalizedEmbedding(input), undefined);
  });
}

const base = {
  kind: "onnx",
  embeddingDimensions: 768,
  windowSamples: 80000,
  hopSamples: 80000,
  modelSha256: V62_SHA256,
};
const baseMismatches: [
  string,
  Partial<typeof base>,
  string,
  string,
  boolean,
][] = [
  [
    "wrong model digest",
    { modelSha256: "0".repeat(64) },
    "v6.2",
    "onnx-logits",
    true,
  ],
  [
    "wrong window length",
    { windowSamples: 79_999 },
    "v6.2",
    "onnx-logits",
    true,
  ],
  ["wrong hop length", { hopSamples: 40000 }, "v6.2", "onnx-logits", true],
  [
    "different embedding width",
    { embeddingDimensions: 769 },
    "v6.2",
    "onnx-logits",
    true,
  ],
  ["older model version", {}, "v6.1", "onnx-logits", true],
  ["linear output source", {}, "v6.2", "linear-head", true],
  ["backend advertises an inexact model", {}, "v6.2", "onnx-logits", false],
];
for (const [label, overrides, version, source, exact] of baseMismatches) {
  test(`mobile rhythm model admission rejects ${label} even with all other gates valid`, () => {
    assert.equal(
      isExactRhythmBase({ ...base, ...overrides }, version, source, exact),
      false,
    );
  });
}

const silence = () => new Float32Array(80000);
const rhythmVector = () => Float32Array.from(axis());
type RollingInput = Parameters<RhythmRolling["add"]>;
const invalidRhythmInputs: [string, () => RollingInput][] = [
  ["negative sample start", () => [-1, silence(), rhythmVector(), 0.5]],
  ["noninteger sample start", () => [0.5, silence(), rhythmVector(), 0.5]],
  [
    "unsafe sample start",
    () => [Number.MAX_SAFE_INTEGER + 1, silence(), rhythmVector(), 0.5],
  ],
  [
    "truncated wave",
    () => [11 * 80000, new Float32Array(79999), rhythmVector(), 0.5],
  ],
  [
    "embedding width mismatch",
    () => [11 * 80000, silence(), new Float32Array(767), 0.5],
  ],
  [
    "nonfinite wave sample",
    () => {
      const wave = silence();
      wave[200] = NaN;
      return [11 * 80000, wave, rhythmVector(), 0.5];
    },
  ],
  [
    "nonfinite embedding sample",
    () => {
      const vector = rhythmVector();
      vector[5] = Infinity;
      return [11 * 80000, silence(), vector, 0.5];
    },
  ],
  [
    "out-of-range probability",
    () => [11 * 80000, silence(), rhythmVector(), 1.01],
  ],
];
for (const [label, invalid] of invalidRhythmInputs) {
  test(`mobile rhythm rolling buffer clears prior contiguous history after ${label}`, () => {
    const buffer = new RhythmRolling();
    const wave = silence(),
      embedding = rhythmVector();
    for (let i = 0; i < 11; i++)
      assert.equal(buffer.add(i * 80000, wave, embedding, 0.5), undefined);
    assert.equal(buffer.add(...invalid()), undefined);
    for (let i = 12; i < 23; i++)
      assert.equal(buffer.add(i * 80000, wave, embedding, 0.25), undefined);
    const rebuilt = buffer.add(23 * 80000, wave, embedding, 0.25);
    assert.equal(rebuilt?.length, 9264);
    assert.equal(rebuilt?.[768], 0.25);
    assert.equal(rebuilt?.[769], 0);
  });
}

test("mobile rhythm rolling owns copied embeddings when callers reuse inference arrays", () => {
  const buffer = new RhythmRolling();
  const wave = silence(),
    embedding = rhythmVector();
  for (let i = 0; i < 12; i++) {
    embedding[0] = i + 1;
    const features = buffer.add(i * 80000, wave, embedding, i / 16);
    if (i === 11) {
      assert.ok(features);
      for (let j = 0; j < 12; j++) {
        assert.equal(features[j * 772], j + 1);
        assert.equal(features[j * 772 + 768], j / 16);
      }
    } else assert.equal(features, undefined);
  }
  embedding[0] = 100;
  const rolled = buffer.add(12 * 80000, wave, embedding, 0.75);
  assert.equal(rolled?.[0], 2);
  assert.equal(rolled?.[11 * 772], 100);
});

for (const [label, value] of [
  ["null", null],
  ["typed array where JSON vector required", new Float32Array(768)],
  ["too short", axis().slice(1)],
  ["too long", [...axis(), 0]],
  ["tiny norm", axis(0, 1e-9)],
  ["non-finite", axis(0, NaN)],
  ["absurdly large component", axis(0, 1e6)],
  ["string coordinate", [...axis().slice(1), "1"]],
] as const) {
  test(`mobile bedroom profile rejects malformed embedding: ${label}`, () => {
    assert.equal(normalizePartnerEmbedding(value), undefined);
  });
}

for (const [a, b] of [
  [3, 4],
  [0.003, 0.004],
  [-30, -40],
] as const) {
  test(`mobile bedroom profile preserves unit geometry for coordinates ${a},${b}`, () => {
    const input = axis(21, a);
    input[100] = b;
    const result = normalizePartnerEmbedding(input);
    assert.ok(result);
    near(Math.hypot(...result), 1);
    near(Math.abs(result[21]), 0.6);
    near(Math.abs(result[100]), 0.8);
    assert.equal(Math.sign(result[21]), Math.sign(a));
    assert.equal(Math.sign(result[100]), Math.sign(b));
    const normalizedAgain = normalizePartnerEmbedding(result);
    assert.ok(normalizedAgain);
    normalizedAgain.forEach((value, i) => near(value, result[i]));
  });
}

for (const [value, expected] of [
  [-160.00001, false],
  [-160, true],
  [-12.5, true],
  [0, true],
  [0.00001, false],
  [-Infinity, false],
  ["-20", false],
] as const) {
  test(`mobile bedroom median microphone level validation: ${typeof value} ${value}`, () => {
    assert.equal(validMedianDbfs(value), expected);
  });
}

const partnerEvents = (
  levels: [number | undefined, number | undefined],
): SnoreEvent[] =>
  Array.from({ length: 6 }, (_, index) => ({
    ...event(`speaker-${index}`, index * 6, index * 6 + 4),
    partnerEmbedding: axis(index % 2, 2 + index),
    medianDbfs: levels[index % 2],
  }));

const labelCases: [
  string,
  [number | undefined, number | undefined],
  LocalSpeakerProfile | undefined,
  [SpeakerLabel, SpeakerLabel],
][] = [
  ["equal loudness", [-30, -30], undefined, ["unknown", "unknown"]],
  [
    "just below level difference",
    [-30, -35.999],
    undefined,
    ["unknown", "unknown"],
  ],
  ["at level difference", [-30, -36], undefined, ["likely_user", "partner"]],
  ["second cluster louder", [-50, -20], undefined, ["partner", "likely_user"]],
  ["missing measurement", [-20, undefined], undefined, ["unknown", "unknown"]],
  ["invalid measurement", [-20, 1], undefined, ["unknown", "unknown"]],
  [
    "confirmed first despite louder second",
    [-50, -20],
    { embedding: axis(0), createdAt: 1 },
    ["user", "partner"],
  ],
  [
    "too weak reference forbids loudness guess",
    [-20, -40],
    { embedding: axis(3), createdAt: 1 },
    ["unknown", "unknown"],
  ],
];
for (const [label, levels, profile, labels] of labelCases) {
  test(`mobile bedroom separation handles ${label} without overstating identity`, () => {
    const input = partnerEvents(levels);
    const result = diarizeBedPartner(input, "partner", profile);
    assert.equal(result.status, "separated");
    assert.deepEqual(
      result.clusters.map((cluster) => cluster.speakerLabel),
      labels,
    );
    assert.deepEqual(
      result.clusters.map((cluster) => cluster.eventCount),
      [3, 3],
    );
    assert.deepEqual(
      result.events.map((item) => item.id),
      input.map((item) => item.id),
    );
    assert.deepEqual(
      result.events.map((item) => item.speakerLabel),
      [...labels, ...labels, ...labels],
    );
    assert.ok(input.every((item) => item.speakerLabel === undefined));
  });
}

for (const [count, expected] of [
  [2, undefined],
  [3, 1],
  [4, 1],
] as const) {
  test(`mobile bedroom profile requires three valid members of the selected cluster: ${count}`, () => {
    const inputs = [
      ...Array.from({ length: count }, (_, i) => ({
        ...event(`valid-${i}`, i, i + 1),
        partnerEmbedding: axis(10, i + 1),
        speakerClusterId: 0 as const,
      })),
      {
        ...event("wrong-cluster", 0, 1),
        partnerEmbedding: axis(20),
        speakerClusterId: 1 as const,
      },
      {
        ...event("invalid", 0, 1),
        partnerEmbedding: [1],
        speakerClusterId: 0 as const,
      },
    ];
    const result = clusterCentroid(inputs, 0);
    assert.equal(result?.[10], expected);
    if (result) assert.equal(result[20], 0);
  });
}

const astArtifact = {
  format: "xrapa.audio-encoder-linear-head.v1",
  modelVersion: "v6.2",
  baseModel: "ast-audioset-finetuned",
  embeddingDimensions: 768,
  threshold: 0.84,
};

for (const [label, overrides] of [
  ["wrong embedding size", { embeddingDimensions: 767 }],
  ["wrong base", { baseModel: "yamnet-tfjs-v1" }],
  ["negative threshold", { threshold: -0.001 }],
  ["threshold greater than 1", { threshold: 1.001 }],
  ["string threshold", { threshold: "0.84" }],
  ["infinite threshold", { threshold: Infinity }],
  ["NaN threshold", { threshold: NaN }],
  ["wrong model format", { format: "unknown" }],
] as const) {
  test(`mobile frozen AST artifact parser rejects ${label}`, () => {
    assert.throws(() =>
      parseYamnetHeadArtifact({ ...astArtifact, ...overrides }),
    );
  });
}

const head: Parameters<typeof scoreSnoreEmbedding>[1] = {
  format: "xrapa.yamnet-linear-head.v1",
  baseModel: "yamnet-tfjs-v1",
  embeddingNode: "Identity_1",
  embeddingDimensions: 2,
  featureMean: [0, 0],
  featureScale: [1, 1],
  weights: [1, -1],
  bias: 0,
};

const badHeads: [string, Partial<typeof head>, number[]][] = [
  ["zero feature scale", { featureScale: [0, 1] }, [1, 2]],
  ["negative feature scale", { featureScale: [1, -1] }, [1, 2]],
  ["NaN mean", { featureMean: [NaN, 0] }, [1, 2]],
  ["infinite weight", { weights: [Infinity, 1] }, [1, 2]],
  ["NaN bias", { bias: NaN }, [1, 2]],
  ["nonfinite embedding", {}, [0, -Infinity]],
  ["short weights", { weights: [1] }, [1, 2]],
  ["short input", {}, [1]],
];
for (const [label, overrides, values] of badHeads) {
  test(`mobile snore classifier cannot produce a score from ${label}`, () => {
    assert.throws(
      () => scoreSnoreEmbedding(values, { ...head, ...overrides }),
      /некорректные веса|неверные размеры/,
    );
  });
}

for (const [values, expected] of [
  [[0, 0], 0.5],
  [[1, 1], 0.5],
  [[2, 0], 0.8807970779778823],
  [[0, 2], 0.11920292202211755],
  [[1000, 0], 0.9999999999999065],
] as const) {
  test(`mobile snore classifier returns finite calibrated probability for synthetic logits ${values.join(",")}`, () => {
    const result = scoreSnoreEmbedding(values, head);
    near(result, expected, 1e-13);
    assert.ok(result > 0 && result < 1);
  });
}

for (const [configured, model, personal, expected] of [
  [0.84, 0, undefined, 0],
  [0.84, 1, undefined, 1],
  [0.4, 0.9, 0, 0],
  [0.4, 0.9, 1, 1],
] as const) {
  test(`mobile snore threshold precedence retains zero/full-scale values ${configured}/${model}/${personal}`, () => {
    assert.equal(
      resolveActiveSnoreThreshold(configured, model, personal),
      expected,
    );
  });
}

for (const [label, samples, severity, title] of [
  ["full-scale room noise", [point(4, 1)], "noise", "Пик звука"],
  ["absence of measurements", [], "missing", "Нет данных"],
] as const) {
  test(`mobile acoustic color distinguishes ${label} from suspected snoring`, () => {
    const [bin] = buildAudioTimeline(night({ samples: [...samples] }), 1);
    assert.equal(timelineSeverity(bin), severity);
    assert.equal(bin.event, null);
    assert.equal(bin.snorePeak, null);
    assert.ok(timelineLabel(bin).startsWith(title));
    assert.doesNotMatch(timelineLabel(bin), /Предполагаемый храп/);
    if (!samples.length) assert.equal(bin.clip, null);
  });
}
