import assert from "node:assert/strict";
import test from "node:test";
import {
  hasContinuousRecordingTimeline,
  splitLocalHourSegments,
  type Recording,
} from "../src/lib/recordings";
import {
  describeMetric,
  filterAnalyticsPeriod,
  getNightMetric,
  getPeriodBounds,
  makeCalendarMonth,
  makeHourlyHeatmap,
  median,
  quantile,
  type AnalyticsPeriod,
} from "../src/lib/analytics-stage9";
import { mergeSnoreEpisodes } from "../src/lib/morning-report";

const recording = (
  id: string,
  startedAt: number,
  extra: Partial<Recording> = {},
): Recording => ({
  id,
  startedAt,
  duration: 3600,
  size: 0,
  mimeType: "audio/webm",
  status: "ready",
  samples: [],
  ...extra,
});

test("Stage 9 metric semantics distinguish zero, missing data, and incomplete coverage", () => {
  const analyzedZero = recording("zero", 1, {
    snoreAnalysisStatus: "ready",
    snoreAnalysisCoverage: 1,
    snoreEpisodeCount: 0,
    snoreEventDurationSeconds: 0,
    snoreEventLongestSeconds: 0,
  });
  assert.equal(getNightMetric(analyzedZero, "episodes"), 0);
  assert.equal(getNightMetric(recording("missing", 1), "episodes"), null);
  assert.equal(getNightMetric(analyzedZero, "eventShare"), 0);
  assert.equal(
    getNightMetric(
      recording("no-coverage", 1, {
        duration: 100,
        snoreAnalysisStatus: "incomplete",
        snoreAnalysisCoverage: 0.5,
        snoreEventDurationSeconds: 10,
      }),
      "eventShare",
    ),
    null,
  );
  assert.equal(
    getNightMetric(
      recording("error", 1, { snoreAnalysisStatus: "unavailable" }),
      "markedMinutes",
    ),
    null,
  );
  assert.equal(
    getNightMetric(
      recording("negative", 1, {
        snoreAnalysisStatus: "ready",
        snoreEventDurationSeconds: -1,
      }),
      "markedMinutes",
    ),
    null,
  );
  assert.equal(getNightMetric(analyzedZero, "rested", 7), null);
});

test("period filters include local calendar range boundaries without mutating inputs", () => {
  const rows = [recording("a", 0), recording("b", 10), recording("c", 20)];
  const period: AnalyticsPeriod = { kind: "days", value: 7 };
  assert.deepEqual(
    filterAnalyticsPeriod(rows, period, 20).map((row) => row.id),
    ["a", "b", "c"],
  );
  assert.equal(rows.length, 3);
  assert.equal(
    getPeriodBounds(
      { kind: "custom", from: "2026-02-30", through: "2026-03-02" },
      Date.now(),
    ),
    null,
  );
  assert.deepEqual(
    filterAnalyticsPeriod(
      rows,
      { kind: "custom", from: "2026-03-03", through: "2026-03-01" },
      Date.now(),
    ),
    [],
  );
});

test("overlapping detector markers merge to one interval episode without changing their raw metadata", () => {
  const row = recording("overlap", 1, {
    snoreEvents: [
      { id: "a", startSecond: 10, endSecond: 30, score: 0.7, model: "test" },
      { id: "b", startSecond: 25, endSecond: 50, score: 0.8, model: "test" },
      { id: "c", startSecond: 50, endSecond: 51, score: 0.9, model: "test" },
    ],
  });
  const episodes = mergeSnoreEpisodes(row);
  assert.equal(episodes.length, 1);
  assert.equal(episodes[0].durationSeconds, 41);
  assert.equal(getNightMetric(row, "episodes"), 1);
  assert.equal(getNightMetric(row, "markedMinutes"), 41 / 60);
});

test("incomplete status without persisted result metadata stays unknown", () => {
  assert.equal(
    getNightMetric(
      recording("partial", 1, { snoreAnalysisStatus: "incomplete" }),
      "episodes",
    ),
    null,
  );
});

test("calendar handles leap February, year boundaries, multiple recordings, and zero result", () => {
  const february = makeCalendarMonth(2024, 1, [
    recording("one", new Date(2024, 1, 29, 1).getTime(), {
      snoreAnalysisStatus: "ready",
      snoreEpisodeCount: 0,
    }),
    recording("two", new Date(2024, 1, 29, 23).getTime(), {
      snoreAnalysisStatus: "incomplete",
    }),
  ]);
  const leap = february.find(
    (day) => day.inMonth && day.date.getDate() === 29,
  )!;
  assert.equal(leap.recordings.length, 2);
  assert.equal(leap.analyzed, 2);
  assert.equal(leap.hasZero, true);
  assert.equal(leap.partial, true);
  assert.equal(
    makeCalendarMonth(2025, 11, [
      recording("year-end", new Date(2025, 11, 31).getTime()),
    ]).some((day) => day.inMonth && day.date.getDate() === 31),
    true,
  );
});

test("wall-clock heatmap eligibility rejects paused or legacy sessions with no trustworthy end timestamp", () => {
  assert.equal(
    hasContinuousRecordingTimeline({
      startedAt: 1_000,
      endedAt: 3_601_000,
      duration: 3600,
    }),
    true,
  );
  assert.equal(
    hasContinuousRecordingTimeline({
      startedAt: 1_000,
      endedAt: 3_661_000,
      duration: 3600,
    }),
    false,
  );
  assert.equal(
    hasContinuousRecordingTimeline({ startedAt: 1_000, duration: 3600 }),
    false,
  );
});

test("DST spring gap and autumn repeated hour are split by actual local clock boundaries", () => {
  const originalTimeZone = process.env.TZ;
  process.env.TZ = "America/New_York";
  try {
    const spring = splitLocalHourSegments(
      Date.parse("2024-03-10T06:30:00Z"),
      Date.parse("2024-03-10T07:30:00Z"),
    );
    assert.deepEqual(
      spring.map(({ localDate, hour }) => `${localDate}/${hour}`),
      ["2024-03-10/1", "2024-03-10/3"],
    );
    assert.deepEqual(
      spring.map(({ seconds }) => seconds),
      [1800, 1800],
    );
    const autumn = splitLocalHourSegments(
      Date.parse("2024-11-03T05:30:00Z"),
      Date.parse("2024-11-03T06:30:00Z"),
    );
    assert.equal(
      autumn.reduce((sum, segment) => sum + segment.seconds, 0),
      3600,
    );
    assert.ok(
      autumn.every(
        (segment) => segment.localDate === "2024-11-03" && segment.hour === 1,
      ),
    );
  } finally {
    if (originalTimeZone === undefined) delete process.env.TZ;
    else process.env.TZ = originalTimeZone;
  }
});

test("hourly heatmap leaves uncovered cells null and combines repeated local-hour bins", () => {
  const row = recording("heat", 1, {
    snoreTimelineBuckets: [
      {
        localDate: "2026-10-25",
        hour: 1,
        eventSeconds: 30,
        analyzedSeconds: 900,
      },
      {
        localDate: "2026-10-25",
        hour: 1,
        eventSeconds: 10,
        analyzedSeconds: 100,
      },
    ],
  });
  const heat = makeHourlyHeatmap([row]);
  assert.equal(heat[1].events, 40);
  assert.equal(heat[1].analyzed, 1000);
  assert.equal(heat[1].rate, 0.04);
  assert.equal(heat[2].rate, null);
});

test("median, IQR quantile, and observations handle empty/constant values", () => {
  assert.equal(median([]), null);
  assert.equal(median([0, 1, 8]), 1);
  assert.equal(median([1, 3]), 2);
  assert.equal(quantile([1, 2, 3, 4], 0.25), 1.75);
  assert.match(describeMetric([4, 4, 4], "Длительность")!, /медиана 4/);
  assert.equal(describeMetric([2, 4], "Длительность"), null);
});

test("fixed-seed 5000-case property checks for period filtering, median, and safe metrics", () => {
  let seed = 0x9e3779b9;
  const random = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 0x1_0000_0000;
  };
  for (let iteration = 0; iteration < 5000; iteration += 1) {
    const now = Math.floor(random() * 2_000_000_000_000);
    const days = ([7, 14, 30, 90] as const)[Math.floor(random() * 4)];
    const rows = Array.from({ length: Math.floor(random() * 20) }, (_, index) =>
      recording(
        `${iteration}-${index}`,
        now - Math.floor(random() * 120 * 86_400_000),
        {
          duration: random() > 0.1 ? random() * 80_000 + 1 : 0,
          snoreAnalysisCoverage: random(),
          snoreEventDurationSeconds: random() * 1000,
          snoreEventLongestSeconds: random() * 200,
          snoreEpisodeCount: Math.floor(random() * 40),
        },
      ),
    );
    const filtered = filterAnalyticsPeriod(
      rows,
      { kind: "days", value: days },
      now,
    );
    assert.ok(
      filtered.every(
        (row) =>
          row.startedAt <= now && row.startedAt >= now - days * 86_400_000,
      ),
    );
    const values = Array.from({ length: Math.floor(random() * 20) }, () =>
      Math.floor(random() * 10_000),
    );
    const med = median(values);
    if (med !== null) assert.ok(Number.isFinite(med));
    const q1 = quantile(values, 0.25);
    const q3 = quantile(values, 0.75);
    if (q1 !== null && q3 !== null) assert.ok(q1 <= q3);
    const metric = getNightMetric(
      rows[0] ?? recording("empty", now),
      "eventShare",
    );
    assert.ok(metric === null || (Number.isFinite(metric) && metric >= 0));
  }
});
