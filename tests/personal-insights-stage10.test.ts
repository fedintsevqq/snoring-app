import assert from "node:assert/strict";
import test from "node:test";
import type { NightJournal, Recording } from "../src/lib/recordings";
import { localDateKey, median, quantile } from "../src/lib/analytics-stage9";
import {
  buildPersonalObservations,
  circularMeanMinutes,
  comparePersonalGroups,
  generatePersonalObservationText,
  getPersonalGroups,
  getRegularitySummary,
  type PersonalInsightsPeriod,
} from "../src/lib/personal-insights";

const NOW = new Date(2026, 10, 20, 12).getTime();
const periodAll: PersonalInsightsPeriod = { kind: "all" };
const rec = (
  id: string,
  day: number,
  extra: Partial<Recording> = {},
): Recording => ({
  id,
  startedAt: new Date(2026, 10, day, 22).getTime(),
  endedAt: new Date(2026, 10, day + 1, 6).getTime(),
  duration: 8 * 3600,
  size: 0,
  mimeType: "audio/webm",
  status: "ready",
  samples: [],
  snoreAnalysisStatus: "ready",
  snoreAnalysisCoverage: 1,
  snoreEpisodeCount: 0,
  snoreEventDurationSeconds: 0,
  ...extra,
});
const journal = (
  id: string,
  extra: Partial<NightJournal> = {},
): NightJournal => ({
  recordingId: id,
  factorDataVersion: 1,
  note: "",
  updatedAt: NOW,
  ...extra,
});
const build = (
  recordings: Recording[],
  journals: Record<string, NightJournal> = {},
  period: PersonalInsightsPeriod = periodAll,
) => buildPersonalObservations(recordings, journals, NOW, period);
const analyzed = (id: string, day: number, alcohol: boolean, share = 10) =>
  rec(id, day, {
    snoreEventDurationSeconds: (8 * 3600 * share) / 100,
    snoreEpisodeCount: 4,
    snoreAnalysisCoverage: 1,
    snoreAnalysisStatus: "ready",
  });

const scenarios: [string, () => void][] = [
  [
    "empty history yields no observations",
    () => assert.deepEqual(build([]), []),
  ],
  [
    "active recording is ignored",
    () =>
      assert.equal(build([rec("live", 19, { status: "recording" })]).length, 0),
  ],
  [
    "future recordings are ignored",
    () => assert.equal(build([rec("future", 22)]).length, 0),
  ],
  [
    "custom date range includes both local calendar endpoints",
    () => {
      const all = [rec("a", 1), rec("b", 10), rec("c", 19)];
      const range = {
        kind: "custom",
        from: localDateKey(rec("from", 10).startedAt),
        through: localDateKey(rec("to", 10).startedAt),
      } as const;
      assert.deepEqual(
        build(all, {}, range).map((row) => row.recordingIds),
        [["b"]],
      );
    },
  ],
  [
    "same local date combines recording sessions",
    () => {
      const first = rec("first", 10);
      const second = {
        ...first,
        id: "second",
        startedAt: first.startedAt + 1000,
      };
      const rows = build([first, second], {
        first: journal("first", { alcohol: true }),
        second: journal("second", { alcohol: true }),
      });
      assert.equal(rows.length, 1);
      assert.equal(rows[0]?.recordingIds.length, 2);
      assert.equal(rows[0]?.diarySessions, 2);
    },
  ],
  [
    "representative session is latest on a multi-session date",
    () => {
      const first = rec("first", 10);
      assert.equal(
        build([
          first,
          { ...first, id: "later", startedAt: first.startedAt + 1 },
        ])[0]?.representativeRecordingId,
        "later",
      );
    },
  ],
  [
    "unknown factor stays excluded instead of becoming no",
    () => {
      const rows = build([analyzed("unknown", 1, false)], {
        unknown: journal("unknown", { alcohol: undefined }),
      });
      assert.equal(
        comparePersonalGroups(rows, "alcohol", "snoreShare").factorKnownCount,
        0,
      );
    },
  ],
  [
    "explicit false is a known factor",
    () => {
      const rows = build([analyzed("no", 1, false)], {
        no: journal("no", { alcohol: false }),
      });
      assert.equal(
        comparePersonalGroups(rows, "alcohol", "snoreShare").factorKnownCount,
        1,
      );
      assert.equal(getPersonalGroups(rows, "alcohol")[0]?.label, "Нет");
    },
  ],
  [
    "explicit true is a separate known group",
    () => {
      const rows = build([analyzed("yes", 1, true)], {
        yes: journal("yes", { alcohol: true }),
      });
      assert.equal(getPersonalGroups(rows, "alcohol")[0]?.label, "Да");
    },
  ],
  [
    "less than 95 percent coverage excludes snore rate",
    () => {
      const rows = build(
        [
          rec("low", 1, {
            snoreAnalysisStatus: "incomplete",
            snoreAnalysisCoverage: 0.94,
            snoreEpisodeCount: 2,
          }),
        ],
        { low: journal("low", { alcohol: true }) },
      );
      assert.equal(rows[0]?.episodesPerAnalyzedHour, null);
    },
  ],
  [
    "95 percent coverage admits event rate and normalizes analyzed time",
    () => {
      const rows = build([
        rec("threshold", 1, {
          snoreAnalysisStatus: "incomplete",
          snoreAnalysisCoverage: 0.95,
          snoreEpisodeCount: 19,
        }),
      ]);
      assert.ok(
        Math.abs((rows[0]?.episodesPerAnalyzedHour ?? 0) - 19 / (8 * 0.95)) <
          1e-10,
      );
    },
  ],
  [
    "event share requires complete coverage",
    () => {
      const rows = build([
        rec("not-full", 1, {
          snoreAnalysisCoverage: 0.99,
          snoreEventDurationSeconds: 120,
        }),
      ]);
      assert.equal(rows[0]?.snoreShare, null);
    },
  ],
  [
    "known zero analysis remains a valid zero",
    () => {
      const rows = build([rec("zero", 1)]);
      assert.equal(rows[0]?.snoreShare, 0);
      assert.equal(rows[0]?.episodesPerAnalyzedHour, 0);
    },
  ],
  [
    "group difference is percentage points for share",
    () => {
      const records = [
        analyzed("a1", 1, false, 10),
        analyzed("a2", 2, false, 10),
        analyzed("b1", 3, true, 20),
        analyzed("b2", 4, true, 20),
      ];
      const journals = Object.fromEntries(
        records.map((r) => [
          r.id,
          journal(r.id, { alcohol: r.id.startsWith("b") }),
        ]),
      );
      const result = comparePersonalGroups(
        build(records, journals),
        "alcohol",
        "snoreShare",
      );
      assert.equal(result.comparisons[0]?.absoluteDifference, 10);
      assert.equal(result.comparisons[0]?.percentagePointDifference, 10);
    },
  ],
  [
    "small groups are marked preliminary, not causal",
    () => {
      const records = [
        analyzed("a1", 1, false),
        analyzed("a2", 2, false),
        analyzed("b1", 3, true, 30),
        analyzed("b2", 4, true, 30),
      ];
      const journals = Object.fromEntries(
        records.map((r) => [
          r.id,
          journal(r.id, { alcohol: r.id.startsWith("b") }),
        ]),
      );
      const result = comparePersonalGroups(
        build(records, journals),
        "alcohol",
        "snoreShare",
      );
      assert.equal(result.status, "preliminary");
      assert.ok(
        generatePersonalObservationText(result, "Алкоголь", "долю", "период")
          .join(" ")
          .includes("не показывают причинность"),
      );
    },
  ],
  [
    "five or more measured nights per group qualifies for extended description",
    () => {
      const records = Array.from({ length: 10 }, (_, i) =>
        analyzed(`r${i}`, i + 1, i >= 5, i >= 5 ? 20 : 10),
      );
      const journals = Object.fromEntries(
        records.map((r) => [
          r.id,
          journal(r.id, { alcohol: Number(r.id.slice(1)) >= 5 }),
        ]),
      );
      assert.equal(
        comparePersonalGroups(build(records, journals), "alcohol", "snoreShare")
          .status,
        "extended",
      );
    },
  ],
  [
    "quartiles and IQR are present in group summaries",
    () => {
      const records = [10, 20, 30, 40].map((share, i) =>
        analyzed(`r${i}`, i + 1, false, share),
      );
      const journals = Object.fromEntries(
        records.map((r) => [r.id, journal(r.id, { alcohol: false })]),
      );
      const group = comparePersonalGroups(
        build(records, journals),
        "alcohol",
        "snoreShare",
      ).groups[0];
      assert.equal(group?.median, 25);
      assert.equal(group?.q1, 17.5);
      assert.equal(group?.q3, 32.5);
      assert.equal(group?.iqr, 15);
    },
  ],
  [
    "position is self-reported and categorized independently",
    () => {
      const records = [rec("back", 1), rec("side", 2)];
      const rows = build(records, {
        back: journal("back", { position: "back" }),
        side: journal("side", { position: "left-side" }),
      });
      assert.deepEqual(
        getPersonalGroups(rows, "position").map((g) => g.label),
        ["Спина", "Левый бок"],
      );
    },
  ],
  [
    "morning check-in feeling is an independent factor",
    () => {
      const rows = build([rec("well", 1), rec("tired", 2)], {
        well: journal("well", {
          morningCheckIn: { feeling: "well", updatedAt: NOW },
        }),
        tired: journal("tired", {
          morningCheckIn: { feeling: "tired", updatedAt: NOW },
        }),
      });
      assert.deepEqual(
        getPersonalGroups(rows, "morningFeeling").map((g) => g.label),
        ["well", "tired"],
      );
    },
  ],
  [
    "morning check-in congestion preserves yes/no distinction",
    () => {
      const rows = build([rec("clear", 1), rec("blocked", 2)], {
        clear: journal("clear", {
          morningCheckIn: { congestion: false, updatedAt: NOW },
        }),
        blocked: journal("blocked", {
          morningCheckIn: { congestion: true, updatedAt: NOW },
        }),
      });
      assert.deepEqual(
        getPersonalGroups(rows, "morningCongestion").map((g) => g.label),
        ["Нет", "Да"],
      );
    },
  ],
  [
    "morning check-in self-rating is used for rested metric",
    () => {
      const rows = build([rec("check", 1)], {
        check: journal("check", {
          morningCheckIn: { rested: 4, updatedAt: NOW },
        }),
      });
      assert.equal(rows[0]?.rested, 4);
    },
  ],
  [
    "recording duration is explicitly labeled as recorded duration",
    () => {
      const rows = build([rec("duration", 1)]);
      assert.equal(rows[0]?.durationSeconds, 8 * 3600);
    },
  ],
  [
    "time grouping handles the midnight boundary circularly",
    () => {
      const mean = circularMeanMinutes([23 * 60 + 50, 10]);
      assert.ok(mean === 0 || mean === 1440);
    },
  ],
  [
    "regularity summary does not invent missing end times",
    () => {
      const rows = build([rec("no-end", 1, { endedAt: undefined })]);
      const summary = getRegularitySummary(rows, NOW);
      assert.equal(summary.endCount, 0);
      assert.equal(summary.typicalEndMinute, null);
    },
  ],
  [
    "removing a recording removes its row on recomputation",
    () => {
      const rowsBefore = build([rec("kept", 1), rec("deleted", 2)]);
      const rowsAfterDelete = build([rec("kept", 1)]);
      assert.equal(rowsBefore.length, 2);
      assert.equal(rowsAfterDelete.length, 1);
      assert.equal(
        rowsAfterDelete.some((row) => row.recordingIds.includes("deleted")),
        false,
      );
    },
  ],
];

for (const [name, run] of scenarios) test(`Stage 10: ${name}`, run);

test("Stage 10: 5,000 deterministic mathematical property checks for median and quartiles", () => {
  let state = 0x10_2026;
  const next = () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state;
  };
  for (let check = 0; check < 5_000; check += 1) {
    const length = 1 + (next() % 65);
    const values = Array.from(
      { length },
      () => (next() % 2_000_001) / 100 - 10_000,
    );
    const sorted = [...values].sort((a, b) => a - b);
    const med = median(values)!;
    const q1 = quantile(values, 0.25)!;
    const q3 = quantile(values, 0.75)!;
    assert.ok(
      q1 <= med && med <= q3,
      `ordered quantiles at generated case ${check}`,
    );
    assert.ok(q3 - q1 >= 0, `nonnegative IQR at generated case ${check}`);
    assert.equal(quantile(values, 0), sorted[0]);
    assert.equal(quantile(values, 1), sorted.at(-1));
  }
});

test("Stage 10: scales to zero through 3,000 nights without synthetic rows or lost dates", () => {
  for (const count of [0, 1, 25, 500, 1_000, 2_000, 3_000]) {
    const recordings = Array.from({ length: count }, (_, index) => {
      const date = new Date(NOW);
      date.setDate(date.getDate() - index);
      return rec(`scale-${index}`, 1, {
        startedAt: date.getTime(),
        endedAt: date.getTime() + 8 * 3600_000,
      });
    });
    const rows = build(recordings);
    assert.equal(rows.length, count);
    assert.equal(
      rows.reduce((sum, row) => sum + row.recordingIds.length, 0),
      count,
    );
  }
});
