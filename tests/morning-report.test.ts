import assert from "node:assert/strict";
import test from "node:test";
import type { Recording, SnoreEvent } from "../src/lib/recordings";
import {
  buildAnalysisTimeline,
  buildMorningComparisons,
  buildMorningNarrative,
  buildMorningReportSummary,
  formatDurationRu,
  formatPercentagePoints,
  getLatestFinishedRecording,
  mergeSnoreEpisodes,
  russianPlural,
  selectInformativeEpisodes,
} from "../src/lib/morning-report";

const makeRecording = (
  id: string,
  overrides: Partial<Recording> = {},
): Recording => ({
  id,
  startedAt: Date.parse("2026-12-01T22:00:00Z"),
  endedAt: Date.parse("2026-12-02T06:00:00Z"),
  duration: 8 * 3_600,
  size: 80_000,
  mimeType: "audio/webm",
  status: "ready",
  samples: [],
  snoreAnalysisStatus: "ready",
  snoreAnalysisCoverage: 1,
  snoreModelVersion: "detector-v1",
  snoreAnalysisIntervals: [{ startSecond: 0, endSecond: 8 * 3_600 }],
  snoreEvents: [],
  ...overrides,
});

const event = (
  id: string,
  startSecond: number,
  endSecond: number,
  score = 0.8,
): SnoreEvent => ({
  id,
  startSecond,
  endSecond,
  score,
  model: "detector-v1",
});

test("summary merges overlapping labels and reports known zero-event nights as zero", () => {
  const recording = makeRecording("overlap", {
    snoreEvents: [
      event("a", 100, 140, 0.7),
      event("b", 130, 170, 0.9),
      event("c", 500, 530, 0.8),
    ],
  });
  const summary = buildMorningReportSummary(recording, true);
  assert.equal(summary.analysisState, "complete");
  assert.equal(summary.episodeCount, 2);
  assert.equal(summary.detectedDurationSeconds, 100);
  assert.equal(summary.longestEpisodeSeconds, 70);
  assert.equal(summary.snoreSharePercent, (100 / recording.duration) * 100);
  assert.deepEqual(
    mergeSnoreEpisodes(recording).map((item) => [
      item.startSecond,
      item.endSecond,
    ]),
    [
      [100, 170],
      [500, 530],
    ],
  );

  const quiet = buildMorningReportSummary(
    makeRecording("quiet", { snoreEvents: [] }),
    true,
  );
  assert.equal(quiet.episodeCount, 0);
  assert.equal(quiet.detectedDurationSeconds, 0);
  assert.match(
    buildMorningNarrative(quiet).join(" "),
    /эпизоды предполагаемого храпа не обнаружены/,
  );
});

test("missing metrics stay unknown rather than becoming zero, and zero-duration share is undefined", () => {
  const legacy = makeRecording("legacy", {
    duration: 0,
    snoreEvents: undefined,
    snoreEventCount: undefined,
    snoreEventDurationSeconds: undefined,
    snoreAnalysisIntervals: undefined,
  });
  const summary = buildMorningReportSummary(legacy, null);
  assert.equal(summary.recordingDurationSeconds, 0);
  assert.equal(summary.snoreSharePercent, null);
  assert.equal(summary.detectedDurationSeconds, null);
  assert.equal(summary.episodeCount, null);
  assert.equal(summary.longestEpisodeSeconds, null);
  assert.equal(summary.analysisState, "insufficient");
});

test("status copy distinguishes interrupted, missing audio, unavailable detector and partial analysis", () => {
  const cases: Array<[Partial<Recording>, boolean | null, string]> = [
    [{ status: "interrupted" }, true, "interrupted"],
    [{ size: 0 }, false, "audio-missing"],
    [{ snoreAnalysisStatus: "unavailable" }, true, "detector-unavailable"],
    [
      { snoreAnalysisStatus: "incomplete", snoreAnalysisCoverage: 0.4 },
      true,
      "partial",
    ],
  ];
  for (const [overrides, audio, expected] of cases)
    assert.equal(
      buildMorningReportSummary(makeRecording(expected, overrides), audio)
        .analysisState,
      expected,
    );
  const unavailable = buildMorningReportSummary(
    makeRecording("no-detector-output", { snoreAnalysisStatus: "unavailable" }),
    true,
  );
  assert.equal(unavailable.episodeCount, null);
  assert.equal(unavailable.detectedDurationSeconds, null);
});

test("short, overnight-long, and corrupted duration metadata use safe elapsed-time fallbacks", () => {
  const short = buildMorningReportSummary(
    makeRecording("short", { duration: 45, snoreAnalysisIntervals: [] }),
    true,
  );
  assert.equal(short.analysisState, "insufficient");
  assert.equal(short.snoreSharePercent, null);

  const long = makeRecording("long-over-12h", {
    startedAt: Date.parse("2026-12-01T20:00:00Z"),
    endedAt: Date.parse("2026-12-02T09:00:00Z"),
    duration: 13 * 3_600,
    snoreAnalysisIntervals: [{ startSecond: 0, endSecond: 13 * 3_600 }],
    snoreEvents: [event("late", 12 * 3_600 + 30, 12 * 3_600 + 45)],
  });
  const longSummary = buildMorningReportSummary(long, true);
  assert.equal(longSummary.endedAt, long.endedAt);
  assert.equal(longSummary.recordingDurationSeconds, 13 * 3_600);
  assert.equal(buildAnalysisTimeline(long).at(-1)?.endSecond, 13 * 3_600);
  assert.match(buildMorningNarrative(longSummary).join(" "), /12:00/);

  const corrupt = buildMorningReportSummary(
    makeRecording("corrupt", { duration: Number.NaN, endedAt: 1 }),
    true,
  );
  assert.equal(corrupt.recordingDurationSeconds, null);
  assert.equal(corrupt.endedAt, null);
  assert.equal(corrupt.snoreSharePercent, null);
  assert.equal(corrupt.analysisState, "insufficient");
});

test("timeline labels known processed windows, missed coverage and overlapping event intervals", () => {
  const recording = makeRecording("timeline", {
    duration: 100,
    snoreEvents: [event("x", 20, 40), event("y", 30, 50)],
    snoreAnalysisIntervals: [
      { startSecond: 10, endSecond: 45 },
      { startSecond: 45, endSecond: 80 },
    ],
  });
  const timeline = buildAnalysisTimeline(recording);
  assert.deepEqual(
    timeline.map(({ startSecond, endSecond, kind }) => [
      startSecond,
      endSecond,
      kind,
    ]),
    [
      [0, 10, "unprocessed"],
      [10, 20, "no-snore"],
      [20, 50, "snore"],
      [50, 80, "no-snore"],
      [80, 100, "unprocessed"],
    ],
  );
});

test("legacy aggregate coverage does not fabricate timed analysis gaps", () => {
  const legacy = makeRecording("legacy-timeline", {
    duration: 100,
    snoreAnalysisCoverage: 0.5,
    snoreAnalysisIntervals: undefined,
    snoreEvents: [event("known-event", 25, 35)],
  });
  assert.deepEqual(
    buildAnalysisTimeline(legacy).map(({ startSecond, endSecond, kind }) => [
      startSecond,
      endSecond,
      kind,
    ]),
    [
      [0, 100, "unprocessed"],
      [25, 35, "snore"],
    ],
  );
});

test("comparisons exclude the current night, require model and coverage compatibility, and compute 7/30-night medians", () => {
  const current = makeRecording("current", {
    startedAt: Date.parse("2026-12-31T22:00:00Z"),
    endedAt: Date.parse("2026-12-31T23:00:00Z"),
    duration: 3_600,
    snoreEvents: [event("now", 0, 100)],
  });
  const previous = Array.from({ length: 30 }, (_, index) => {
    const duration = 20 + index * 10;
    const startedAt = current.startedAt - (index + 1) * 86_400_000;
    return makeRecording(`night-${index}`, {
      startedAt,
      endedAt: startedAt + 3_600_000,
      duration: 3_600,
      snoreEvents: [event(`event-${index}`, 0, duration)],
    });
  });
  const unsuitableStartedAt = current.startedAt - 40 * 86_400_000;
  const unsuitable = makeRecording("wrong-model", {
    startedAt: unsuitableStartedAt,
    endedAt: unsuitableStartedAt + 3_600_000,
    snoreModelVersion: "detector-v2",
  });
  const comparisons = buildMorningComparisons(current, [
    current,
    ...previous,
    unsuitable,
  ]);
  assert.equal(comparisons.previous.ready, true);
  assert.equal(comparisons.previous.nights, 1);
  assert.equal(comparisons.previous.baselineSnoreSeconds, 20);
  assert.equal(comparisons.previous.durationDirection, "more");
  assert.equal(comparisons.previous.shareDirection, "more");
  assert.equal(comparisons.previous.currentSharePercent, (100 / 3_600) * 100);
  assert.equal(comparisons.previous.baselineSharePercent, (20 / 3_600) * 100);
  assert.equal(
    formatPercentagePoints(
      comparisons.previous.currentSharePercent! -
        comparisons.previous.baselineSharePercent!,
    ),
    "+2,2 п.п.",
  );
  assert.equal(comparisons.median7.nights, 7);
  assert.equal(comparisons.median7.baselineSnoreSeconds, 50);
  assert.equal(comparisons.median30.nights, 30);
  assert.equal(comparisons.median30.baselineSnoreSeconds, 165);

  const shortHistory = buildMorningComparisons(current, previous.slice(0, 6));
  assert.equal(shortHistory.median7.ready, false);
  assert.equal(shortHistory.median7.eligibleNights, 6);
  assert.equal(shortHistory.median7.baselineSnoreSeconds, null);
  const unversioned = makeRecording("unversioned-current", {
    startedAt: current.startedAt + 1,
    snoreModelVersion: undefined,
    snoreEvents: [],
  });
  const incomparable = buildMorningComparisons(unversioned, [
    unversioned,
    ...previous,
  ]);
  assert.equal(incomparable.median7.currentComparable, false);
  assert.equal(incomparable.median7.eligibleNights, 0);
  assert.equal(incomparable.median7.ready, false);
});

test("clip choice ranks scores, avoids overlap, limits count and spreads selections", () => {
  const recording = makeRecording("clips", {
    duration: 10_000,
    snoreEvents: [
      event("lower", 100, 130, 0.71),
      event("top-a", 2_000, 2_060, 0.99),
      event("overlap", 2_040, 2_090, 0.97),
      event("top-b", 5_000, 5_040, 0.95),
      event("top-c", 8_000, 8_040, 0.93),
      event("top-d", 9_000, 9_040, 0.9),
    ],
  });
  const selected = selectInformativeEpisodes(recording, 5);
  assert.equal(selected.length, 5);
  assert.deepEqual(
    selected.map((item) => item.eventId),
    ["lower", "top-a", "top-b", "top-c", "top-d"],
  );
  assert.equal(selectInformativeEpisodes(recording, 0).length, 0);
});

test("Russian plural forms and elapsed-time formatting handle edge counts", () => {
  assert.equal(russianPlural(1, "ночь", "ночи", "ночей"), "ночь");
  assert.equal(russianPlural(4, "ночь", "ночи", "ночей"), "ночи");
  assert.equal(russianPlural(12, "ночь", "ночи", "ночей"), "ночей");
  assert.equal(russianPlural(21, "ночь", "ночи", "ночей"), "ночь");
  assert.equal(formatDurationRu(0), "0 мин");
  assert.equal(formatDurationRu(18), "18 секунд");
  assert.equal(formatDurationRu(3_661), "1 ч 1 мин");
});

test("latest report ignores a next active recording and selects the most recent finished metadata", () => {
  const old = makeRecording("old", { startedAt: 100 });
  const latest = makeRecording("latest", { startedAt: 200 });
  const active = makeRecording("active", {
    startedAt: 300,
    status: "recording",
  });
  assert.equal(getLatestFinishedRecording([old, active, latest])?.id, "latest");
  assert.equal(getLatestFinishedRecording([active]), null);
  assert.equal(getLatestFinishedRecording([]), null);
  const restored = makeRecording("restored", {
    status: "interrupted",
    startedAt: 400,
  });
  assert.equal(getLatestFinishedRecording([old, restored])?.id, "restored");
});

test("statistics are metadata-only and do not inspect recording samples or audio blobs", () => {
  const metadata = makeRecording("metadata-only", { snoreEvents: [] });
  const metadataOnly = new Proxy(metadata, {
    get(target, key, receiver) {
      if (key === "samples")
        throw new Error("audio/sample payload must not be read");
      return Reflect.get(target, key, receiver);
    },
  });
  assert.equal(buildMorningReportSummary(metadataOnly, true).episodeCount, 0);
});
