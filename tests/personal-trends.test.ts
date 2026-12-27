import assert from "node:assert/strict";
import { test } from "node:test";
import {
  nightLocalDate,
  personalBaseline,
  habitBeforeAfter,
  describeObservedNight,
  confirmedDiaryFromObservationsV1,
  comparableSources,
  type NightInput,
} from "../src/lib/personal-trends";

const asOf = Date.parse("2026-03-31T23:59:59Z"),
  zone = "UTC",
  day = 86_400_000;
const date = (i: number) =>
  new Date(Date.parse("2026-03-01T00:00:00Z") + i * day)
    .toISOString()
    .slice(0, 10);
function night(
  i: number,
  options: Partial<NightInput["recording"]> = {},
  habit?: boolean,
  rested?: number,
): NightInput {
  const start = Date.parse(date(i) + "T12:00:00Z"),
    duration = options.duration ?? 7 * 3600;
  const id = options.id ?? `synthetic-${i}`;
  return {
    recording: {
      id,
      startedAt: start,
      endedAt: start + duration * 1000,
      duration,
      status: "ready",
      bedroomMode: "solo",
      snoreAnalysisStatus: "ready",
      snoreAnalysisCoverage: 1,
      snoreAnalysisModelVersion: "v6.2",
      snoreEvents: [],
      ...options,
    },
    ...(habit !== undefined || rested !== undefined
      ? {
          diary: {
            recordingId: id,
            evidenceVersion: "diary-confirmed-v1",
            confirmedHabit:
              habit === undefined ? {} : { eveningExercise: habit },
            confirmedRested: rested,
          },
        }
      : {}),
  };
}
const opts = {
  metric: "recordedHours" as const,
  targetDate: date(8),
  timeZone: zone,
  asOf,
  priorDays: 7,
};
const pairOpts = {
  metric: "recordedHours" as const,
  habit: "eveningExercise" as const,
  from: false,
  to: true,
  changeDate: date(7),
  periodDays: 7 as const,
  timeZone: zone,
  asOf,
  provenance: "local:recording-duration-v1",
};
const pairs = () =>
  Array.from({ length: 14 }, (_, i) =>
    night(i, { duration: (i < 7 ? 6 : 7) * 3600 }, i >= 7),
  );
const marker = (id = "marker1", start = 10, model = "v6.2") => ({
  id,
  startSecond: start,
  endSecond: start + 5,
  score: 0.8,
  model,
});

test("calendar day uses explicit zone and handles DST without elapsed-day assumptions", () => {
  assert.equal(
    nightLocalDate(Date.parse("2026-03-08T03:30:00Z"), "America/New_York"),
    "2026-03-07",
  );
  assert.equal(
    nightLocalDate(Date.parse("2026-03-08T07:30:00Z"), "America/New_York"),
    "2026-03-08",
  );
  assert.throws(() => nightLocalDate(1, "Fake/Zone"), RangeError);
  assert.throws(
    () => personalBaseline([], { ...opts, targetDate: "2026-02-30" }),
    RangeError,
  );
});
test("robust personal median and IQR on observed nights; target excluded", () => {
  const rows = Array.from({ length: 8 }, (_, i) =>
    night(i + 1, { duration: (i === 3 ? 15 : i === 7 ? 8 : 7) * 3600 }),
  );
  const result = personalBaseline(rows, opts);
  assert.equal(result.status, "observed");
  assert.equal(result.baseline?.median, 7);
  assert.equal(result.baseline?.q1, 7);
  assert.equal(result.baseline?.q3, 7);
  assert.equal(result.baseline?.n, 7);
  assert.equal(result.difference, 1);
  assert.equal(result.target?.nightId, "synthetic-8");
  assert.ok(
    result.baseline?.observations.every(
      (o) =>
        o.nightId !== result.target?.nightId &&
        o.provenance === result.target?.provenance,
    ),
  );
});
test("short series does not emit a baseline or difference", () => {
  const result = personalBaseline(
    Array.from({ length: 7 }, (_, i) => night(i + 2)),
    opts,
  );
  assert.equal(result.status, "insufficient");
  assert.equal(result.difference, null);
  assert.equal(result.baseline, null);
  assert.equal(result.exclusions[0].reason, "no-recording");
});
test("duplicate ID and ambiguous local-day records excluded rather than counted", () => {
  const rows = Array.from({ length: 8 }, (_, i) => night(i + 1));
  rows.push({ ...rows[0] });
  rows.push(night(2, { id: "extra-same-date" }));
  const result = personalBaseline(rows, opts);
  assert.equal(result.status, "insufficient");
  assert.ok(result.exclusions.some((m) => m.reason === "duplicate-id"));
  assert.ok(
    result.exclusions.some((m) => m.reason === "multiple-recordings-same-day"),
  );
  assert.notEqual(rows.length, 0);
});
test("short interrupted, recovery, paused or discontinuous clocks are missing", () => {
  for (const row of [
    night(8, { duration: 60 }),
    night(8, { status: "interrupted" }),
    night(8, { recoveryPending: true }),
    night(8, { audioClockDiscontinuous: true }),
    night(8, { endedAt: asOf }),
  ])
    assert.equal(
      describeObservedNight([row], {
        date: date(8),
        timeZone: zone,
        asOf,
        metric: "recordedHours",
      }).missing?.reason,
      "ineligible-recording",
    );
});
test("explicit zero acoustic markers distinct from unanalysed missing event array", () => {
  const metric = "candidateMarkersPerRecordedHour";
  const get = (r: NightInput) =>
    describeObservedNight([r], { date: date(8), timeZone: zone, asOf, metric });
  assert.equal(get(night(8)).observation?.value, 0);
  assert.equal(
    get(night(8, { snoreEvents: undefined })).missing?.reason,
    "analysis-unavailable",
  );
  assert.equal(
    get(night(8, { snoreAnalysisCoverage: 0.9 })).missing?.reason,
    "analysis-unavailable",
  );
  assert.equal(
    get(night(8, { bedroomMode: "partner" })).missing?.reason,
    "mixed-bedroom",
  );
  assert.equal(
    get(night(8, { snoreAnalysisModelVersion: undefined })).missing?.reason,
    "unknown-model",
  );
});
test("duplicate event exact once, conflicting duplicate and mixed model refused", () => {
  const get = (r: NightInput) =>
    describeObservedNight([r], {
      metric: "candidateMarkersPerRecordedHour",
      date: date(8),
      timeZone: zone,
      asOf,
    });
  const m = marker();
  assert.equal(
    get(night(8, { snoreEvents: [m, m] })).observation?.value,
    1 / 7,
  );
  assert.equal(
    get(night(8, { snoreEvents: [m, marker("marker1", 50)] })).missing?.reason,
    "invalid-events",
  );
  assert.equal(
    get(night(8, { snoreEvents: [marker("m", 10, "v5-clinical")] })).missing
      ?.reason,
    "invalid-events",
  );
});
test("baseline never pools versions", () => {
  const rows = Array.from({ length: 7 }, (_, i) => night(i + 1));
  rows.push(night(8, { snoreAnalysisModelVersion: "approved-snore-head-v4" }));
  const result = personalBaseline(rows, {
    ...opts,
    metric: "candidateMarkersPerRecordedHour",
  });
  assert.equal(result.status, "insufficient");
  assert.equal(
    result.exclusions.filter((x) => x.reason === "different-provenance").length,
    7,
  );
});
test("rested requires explicitly answered field, not migrated default", () => {
  const metric = "restedRating";
  const get = (r: NightInput) =>
    describeObservedNight([r], { date: date(8), timeZone: zone, asOf, metric });
  assert.equal(get(night(8)).missing?.reason, "unconfirmed-diary");
  assert.equal(get(night(8, {}, undefined, 3)).observation?.value, 3);
  assert.equal(
    get(night(8, {}, undefined, 6)).missing?.reason,
    "unconfirmed-diary",
  );
});
test("before/after pairs same weekday in adjacent windows, all exact evidence", () => {
  const result = habitBeforeAfter(pairs(), pairOpts);
  assert.equal(result.status, "observed");
  assert.equal(result.before?.median, 6);
  assert.equal(result.after?.median, 7);
  assert.equal(result.pairedMedianDifference, 1);
  assert.equal(result.observedPairs, 7);
  for (const pair of result.pairs) {
    assert.equal(
      new Date(pair.before.localDate).getUTCDay(),
      new Date(pair.after.localDate).getUTCDay(),
    );
    assert.equal(pair.before.provenance, pair.after.provenance);
    assert.equal(pair.habit.before, false);
    assert.equal(pair.habit.after, true);
  }
});
test("missing habit answers are not false and fewer than five matches suppress result", () => {
  const rows = pairs();
  rows[0] = { recording: rows[0].recording };
  rows[1] = { recording: rows[1].recording };
  rows[2] = { recording: rows[2].recording };
  const result = habitBeforeAfter(rows, pairOpts);
  assert.equal(result.observedPairs, 4);
  assert.equal(result.status, "insufficient");
  assert.equal(result.before, null);
  assert.equal(result.pairedMedianDifference, null);
  assert.equal(
    result.exclusions.filter((x) => x.reason === "habit-unconfirmed").length,
    3,
  );
});
test("habit unchanged or source mismatch clearly excluded", () => {
  const rows = pairs();
  rows[8] = night(8, {}, false);
  const result = habitBeforeAfter(rows, pairOpts);
  assert.equal(result.observedPairs, 6);
  assert.equal(result.exclusions[0].reason, "habit-not-as-planned");
  const mismatch = habitBeforeAfter(rows, { ...pairOpts, provenance: "fake" });
  assert.equal(mismatch.observedPairs, 0);
  assert.equal(
    mismatch.exclusions.filter((x) => x.reason === "different-provenance")
      .length,
    7,
  );
});
test("unfinished after window, identical habit states rejected", () => {
  assert.throws(
    () =>
      habitBeforeAfter(pairs(), {
        ...pairOpts,
        asOf: Date.parse("2026-03-10T00:00:00Z"),
      }),
    RangeError,
  );
  assert.throws(
    () => habitBeforeAfter(pairs(), { ...pairOpts, to: false }),
    RangeError,
  );
});
test("watch pulse descriptive only, cannot make cross-night comparison without device/method provenance", () => {
  const n = night(8);
  const start = n.recording.startedAt;
  const samples = [61, 62, 70, 72, 78, 79].map((value, i) => ({
    kind: "heartRate" as const,
    value,
    startMs: start + Math.floor(i / 2) * 3600000 + i * 1000,
    endMs: start + Math.floor(i / 2) * 3600000 + i * 1000,
    origin: "watch" as const,
    source: "apple-health" as const,
  }));
  n.health = [
    {
      version: 1,
      recordingId: n.recording.id,
      source: "apple-health",
      window: {
        startMs: start,
        endMs: n.recording.endedAt!,
        approximate: false,
      },
      includeExtra: false,
      state: "available",
      samples,
      failedKinds: [],
      truncated: false,
      importedAt: asOf,
    },
  ];
  const obs = describeObservedNight([n], {
    metric: "observedWatchPulse",
    date: date(8),
    timeZone: zone,
    asOf,
  });
  assert.equal(obs.observation?.value, 71);
  assert.equal(obs.observation?.evidence.observedHourlyBins, 3);
  assert.equal(
    personalBaseline([n], { ...opts, metric: "observedWatchPulse" }).baseline,
    null,
  );
  assert.equal(
    habitBeforeAfter(pairs(), { ...pairOpts, metric: "observedWatchPulse" })
      .pairedMedianDifference,
    null,
  );
  n.health = [{ ...n.health[0], truncated: true }];
  assert.equal(
    describeObservedNight([n], {
      metric: "observedWatchPulse",
      date: date(8),
      timeZone: zone,
      asOf,
    }).missing?.reason,
    "unavailable-watch-observations",
  );
});

test("explicit check-in adapter preserves false and midpoint rating, skips null/missing and legacy fields", () => {
  const raw = {
    version: 1,
    recordingId: "night",
    updatedAt: 123,
    answers: {
      alcohol: false,
      caffeine: null,
      rested: 3,
      eveningExercise: true,
      congestion: false,
    },
    note: "PRIVATE-NOTE",
    nicotine: false,
  };
  const d = confirmedDiaryFromObservationsV1("night", raw);
  assert.deepEqual(d, {
    recordingId: "night",
    evidenceVersion: "diary-confirmed-v1",
    confirmedHabit: {
      alcohol: false,
      congestion: false,
      eveningExercise: true,
    },
    confirmedAt: 123,
    confirmedRested: 3,
  });
  assert.ok(!JSON.stringify(d).includes("PRIVATE-NOTE"));
  assert.equal(
    confirmedDiaryFromObservationsV1("night", { rested: 3, alcohol: false }),
    undefined,
  );
  for (const invalid of [
    { ...raw, recordingId: "other" },
    { ...raw, version: 2 },
    { ...raw, updatedAt: 0 },
    { ...raw, answers: { alcohol: "false" } },
    { ...raw, answers: { rested: 0 } },
  ])
    assert.equal(confirmedDiaryFromObservationsV1("night", invalid), undefined);
  const empty = confirmedDiaryFromObservationsV1("night", {
    ...raw,
    answers: { alcohol: null, rested: null },
  });
  assert.deepEqual(empty?.confirmedHabit, {});
  assert.equal(empty?.confirmedRested, undefined);
});
test("cohort selector enumerates only eligible nonoverlapping same-source dates without outcome bias", () => {
  const rows = [
    night(1),
    night(2, { snoreAnalysisModelVersion: "approved-snore-head-v4" }),
    night(3, { bedroomMode: "partner" }),
    night(4),
    night(4, { id: "duplicate-day" }),
  ];
  const got = comparableSources(rows, {
    metric: "candidateMarkersPerRecordedHour",
    timeZone: zone,
    asOf,
  });
  assert.deepEqual(
    got.map((x) => x.provenance),
    [
      "acoustic:approved-snore-head-v4:solo:raw-model-markers-v1",
      "acoustic:v6.2:solo:raw-model-markers-v1",
    ],
  );
  assert.ok(got.every((x) => x.n === 1));
  assert.deepEqual(
    comparableSources(rows, {
      metric: "observedWatchPulse",
      timeZone: zone,
      asOf,
    }),
    [],
  );
});
