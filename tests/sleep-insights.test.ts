import assert from "node:assert/strict";
import test from "node:test";
import type { NightJournal, Recording } from "../src/lib/recordings";
import {
  ageInYears,
  calculateBmi,
  canUseAcousticWakeWindow,
  chooseQuietWakeDelay,
  getCandidateSoundTrend,
  getReviewedSnoreTrend,
  getNightAudioMetrics,
  getSleepDiaryAnalytics,
  getValidSnoreEvents,
  getValidSoundSamples,
  toRelativeDbfs,
} from "../src/lib/sleep-insights";

const baseRecording: Recording = {
  id: "metrics-night",
  startedAt: 0,
  duration: 3_600,
  size: 0,
  mimeType: "audio/webm",
  status: "ready",
  samples: [
    { second: 10, rms: 0.1, peak: 0.2 },
    { second: 20, rms: 0.01, peak: 0.5 },
  ],
  snoreEvents: [
    { id: "a", startSecond: 10, endSecond: 20, score: 0.4, model: "test" },
    { id: "b", startSecond: 30, endSecond: 45, score: 0.6, model: "test" },
  ],
  snoreAnalysisCoverage: 0.8,
};

test("reports acoustic metrics as relative levels, never calibrated dB SPL", () => {
  const metrics = getNightAudioMetrics(baseRecording);
  assert.equal(metrics.eventCount, 2);
  assert.equal(metrics.estimatedEventMinutes, 25 / 60);
  assert.equal(metrics.eventsPerHour, 2);
  assert.ok(metrics.averageSignalDbfs !== null);
  assert.ok(metrics.averageSignalDbfs! < 0);
  assert.equal(metrics.peakSignalDbfs, 20 * Math.log10(0.5));
  assert.ok(metrics.averageCandidateEventDbfs !== null);
  assert.equal(metrics.peakCandidateEventDbfs, 20 * Math.log10(0.5));
  assert.equal(metrics.meanModelScore, 0.5);
  assert.equal(metrics.candidateSnoreSharePercent, (25 / 3_600) * 100);
  assert.equal(metrics.analysisCoveragePercent, 80);
  assert.equal(toRelativeDbfs(0), -100);
  assert.equal(toRelativeDbfs(-1), null);
});

test("excludes out-of-duration and out-of-range signal samples from all trends", () => {
  const recording = {
    ...baseRecording,
    duration: 20,
    samples: [
      { second: 0, rms: 0.1, peak: 0.3 },
      { second: 20, rms: 0.2, peak: 0.4 },
      { second: 10, rms: 1.1, peak: 1.2 },
    ],
  };
  assert.deepEqual(getValidSoundSamples(recording), [recording.samples[0]]);
  assert.equal(getNightAudioMetrics(recording).averageSignalDbfs, -20);
});

test("does not double-count duplicate signal points at the same second", () => {
  const metrics = getNightAudioMetrics({
    ...baseRecording,
    samples: [
      { second: 10, rms: 0.1, peak: 0.2 },
      { second: 10, rms: 0.3, peak: 0.4 },
    ],
  });

  assert.equal(metrics.averageSignalDbfs, 20 * Math.log10(0.3));
  assert.equal(metrics.peakSignalDbfs, 20 * Math.log10(0.4));
});

test("ignores signal samples at or after the recording duration", () => {
  const metrics = getNightAudioMetrics({
    ...baseRecording,
    samples: [
      ...baseRecording.samples,
      { second: baseRecording.duration, rms: 1, peak: 1 },
    ],
  });
  assert.equal(metrics.peakSignalDbfs, 20 * Math.log10(0.5));
  assert.equal(
    metrics.averageSignalDbfs,
    getNightAudioMetrics(baseRecording).averageSignalDbfs,
  );
});

test("clips and merges overlapping candidate markers for a transparent night-share score", () => {
  const metrics = getNightAudioMetrics({
    ...baseRecording,
    duration: 1_000,
    snoreEvents: [
      { id: "a", startSecond: -10, endSecond: 100, score: 0.6, model: "test" },
      { id: "b", startSecond: 80, endSecond: 150, score: 0.7, model: "test" },
      {
        id: "outside",
        startSecond: 2_000,
        endSecond: 2_100,
        score: 0.9,
        model: "test",
      },
    ],
  });
  assert.equal(metrics.estimatedEventMinutes, 2.5);
  assert.equal(metrics.candidateSnoreSharePercent, 15);
  assert.deepEqual(
    getValidSnoreEvents({
      ...baseRecording,
      duration: 1_000,
      snoreEvents: [
        {
          id: "negative-start",
          startSecond: -10,
          endSecond: 100,
          score: 0.6,
          model: "test",
        },
      ],
    }).map(({ startSecond, endSecond }) => ({ startSecond, endSecond })),
    [{ startSecond: 0, endSecond: 100 }],
    "recovered markers must not expose negative playback offsets",
  );
});

test("clips recovered candidate events to the saved audio duration", () => {
  const recording = {
    ...baseRecording,
    duration: 100,
    snoreEvents: [
      {
        id: "inside",
        startSecond: 90,
        endSecond: 120,
        score: 0.7,
        model: "test",
      },
      {
        id: "outside",
        startSecond: 100,
        endSecond: 110,
        score: 0.6,
        model: "test",
      },
    ],
  };
  assert.deepEqual(
    getValidSnoreEvents(recording).map(({ id, startSecond, endSecond }) => ({
      id,
      startSecond,
      endSecond,
    })),
    [{ id: "inside", startSecond: 90, endSecond: 100 }],
  );
});

test("ignores candidate events with model scores outside the probability range", () => {
  const events = [
    { id: "valid", startSecond: 5, endSecond: 8, score: 0.7, model: "test" },
    {
      id: "too-high",
      startSecond: 10,
      endSecond: 12,
      score: 1.2,
      model: "test",
    },
    {
      id: "not-finite",
      startSecond: 15,
      endSecond: 18,
      score: Number.NaN,
      model: "test",
    },
  ];
  const metrics = getNightAudioMetrics({
    ...baseRecording,
    snoreEvents: events,
  });
  assert.equal(metrics.eventCount, 1);
  assert.equal(metrics.meanModelScore, 0.7);

  const trend = getCandidateSoundTrend([
    {
      ...baseRecording,
      snoreAnalysisStatus: undefined,
      snoreEvents: events,
    },
  ]);
  assert.equal(trend.analyzedNights, 1);
  assert.equal(trend.eventCount, 1);
});

test("does not double-count duplicate ids in recovered candidate markers", () => {
  const metrics = getNightAudioMetrics({
    ...baseRecording,
    snoreEvents: [
      { id: "same", startSecond: 10, endSecond: 20, score: 0.5, model: "test" },
      { id: "same", startSecond: 10, endSecond: 25, score: 0.8, model: "test" },
    ],
  });

  assert.equal(metrics.eventCount, 1);
  assert.equal(metrics.estimatedEventMinutes, 15 / 60);
  assert.equal(metrics.meanModelScore, 0.8);
});

test("candidate-sound trends do not double-count duplicate event ids", () => {
  const trend = getCandidateSoundTrend([
    {
      ...baseRecording,
      snoreAnalysisStatus: "ready",
      snoreEvents: [
        {
          id: "dupe",
          startSecond: 10,
          endSecond: 20,
          score: 0.4,
          model: "test",
        },
        {
          id: "dupe",
          startSecond: 10,
          endSecond: 30,
          score: 0.8,
          model: "test",
        },
      ],
    },
  ]);

  assert.equal(trend.eventCount, 1);
  assert.equal(trend.nights[0].eventCount, 1);
  assert.equal(
    trend.timingBuckets.reduce((sum, count) => sum + count, 0),
    1,
  );
  assert.equal(trend.estimatedEventMinutes, 20 / 60);
});

test("groups candidate-sound trends by elapsed recording time and marks partial nights", () => {
  const trend = getCandidateSoundTrend([
    {
      ...baseRecording,
      id: "partial-night",
      startedAt: new Date(2026, 5, 1, 20, 0).getTime(),
      duration: 12 * 3_600,
      snoreAnalysisStatus: "incomplete",
      snoreEvents: [
        { id: "a", startSecond: 10, endSecond: 20, score: 0.4, model: "test" },
        { id: "b", startSecond: 15, endSecond: 25, score: 0.5, model: "test" },
        {
          id: "c",
          startSecond: 4 * 3_600,
          endSecond: 4 * 3_600 + 10,
          score: 0.6,
          model: "test",
        },
        {
          id: "outside",
          startSecond: 13 * 3_600,
          endSecond: 13 * 3_600 + 10,
          score: 0.8,
          model: "test",
        },
      ],
    },
    {
      ...baseRecording,
      id: "unavailable-night",
      snoreAnalysisStatus: "unavailable",
      snoreEvents: [],
    },
    { ...baseRecording, id: "active-night", status: "recording" },
  ]);

  assert.equal(trend.analyzedNights, 1);
  assert.equal(trend.partialNights, 1);
  assert.equal(trend.eventCount, 3);
  assert.equal(trend.estimatedEventMinutes, 25 / 60);
  assert.deepEqual(trend.timingBuckets, [2, 1, 0, 0, 0, 0, 0, 0, 0]);
  assert.equal(trend.nights[0].partial, true);
});

test("does not count an incomplete night with zero analysis coverage as analyzed", () => {
  const trend = getCandidateSoundTrend([
    {
      ...baseRecording,
      snoreAnalysisStatus: "incomplete",
      snoreAnalysisCoverage: 0,
      snoreEvents: [],
    },
  ]);

  assert.equal(trend.analyzedNights, 0);
  assert.equal(trend.partialNights, 0);
});

test("does not treat non-finite analysis coverage as a completed night", () => {
  const trend = getCandidateSoundTrend([
    {
      ...baseRecording,
      snoreAnalysisStatus: "ready",
      snoreAnalysisCoverage: Number.NaN,
      snoreEvents: [],
    },
  ]);

  assert.equal(trend.analyzedNights, 0);
});

test("marks ready-status nights with low explicit coverage as partial", () => {
  const trend = getCandidateSoundTrend([
    {
      ...baseRecording,
      snoreAnalysisStatus: "ready",
      snoreAnalysisCoverage: 0.5,
      snoreEvents: [
        {
          id: "partial-ready",
          startSecond: 10,
          endSecond: 20,
          score: 0.6,
          model: "test",
        },
      ],
    },
  ]);

  assert.equal(trend.analyzedNights, 1);
  assert.equal(trend.partialNights, 1);
  assert.equal(trend.nights[0].partial, true);
});

test("marks ready-status nights with invalid explicit coverage as partial", () => {
  const trend = getCandidateSoundTrend([
    {
      ...baseRecording,
      snoreAnalysisStatus: "ready",
      snoreAnalysisCoverage: Number.NaN,
      snoreEvents: [
        {
          id: "covered-event",
          startSecond: 10,
          endSecond: 20,
          score: 0.6,
          model: "test",
        },
      ],
    },
  ]);

  assert.equal(trend.analyzedNights, 1);
  assert.equal(trend.partialNights, 1);
  assert.equal(trend.nights[0].partial, true);
});

test("does not call a zero-coverage ready marker analyzed without events", () => {
  const trend = getCandidateSoundTrend([
    {
      ...baseRecording,
      snoreAnalysisStatus: "ready",
      snoreAnalysisCoverage: 0,
      snoreEvents: [],
    },
  ]);

  assert.equal(trend.analyzedNights, 0);
});

test("keeps events after the first 24 hours in a dedicated trend bucket", () => {
  const trend = getCandidateSoundTrend([
    {
      ...baseRecording,
      id: "long-night",
      duration: 30 * 3_600,
      snoreAnalysisStatus: "ready",
      snoreEvents: [
        {
          id: "late-event",
          startSecond: 25 * 3_600,
          endSecond: 25 * 3_600 + 10,
          score: 0.8,
          model: "test",
        },
      ],
    },
  ]);
  assert.equal(trend.eventCount, 1);
  assert.deepEqual(trend.timingBuckets, [0, 0, 0, 0, 0, 0, 0, 0, 1]);
});

test("handles long recordings with sample counts beyond JavaScript argument limits", () => {
  const samples = Array.from({ length: 150_000 }, (_, index) => ({
    second: index,
    rms: 0.1,
    peak: index === 149_999 ? 0.9 : 0.2,
  }));
  const metrics = getNightAudioMetrics({
    ...baseRecording,
    duration: samples.length,
    samples,
    snoreEvents: [],
  });
  assert.equal(metrics.peakSignalDbfs, 20 * Math.log10(0.9));
});

test("excludes zero-duration model events from counts and rates", () => {
  const metrics = getNightAudioMetrics({
    ...baseRecording,
    duration: 3_600,
    snoreEvents: [
      {
        id: "empty-event",
        startSecond: 12,
        endSecond: 12,
        score: 0.9,
        model: "test",
      },
      {
        id: "valid-event",
        startSecond: 20,
        endSecond: 21,
        score: 0.7,
        model: "test",
      },
    ],
  });
  assert.equal(metrics.eventCount, 1);
  assert.equal(metrics.eventsPerHour, 1);
  assert.equal(metrics.meanModelScore, 0.7);
});

test("does not fabricate rates or levels for empty, invalid or zero-duration nights", () => {
  const metrics = getNightAudioMetrics({
    ...baseRecording,
    duration: 0,
    snoreAnalysisCoverage: Number.NaN,
    samples: [
      { second: 0, rms: Number.NaN, peak: -1 },
      { second: Number.NaN, rms: 0.1, peak: 0.2 },
    ],
    snoreEvents: [
      {
        id: "impossible-event",
        startSecond: 0,
        endSecond: 2,
        score: 0.8,
        model: "test",
      },
    ],
  });
  assert.equal(metrics.eventCount, 0);
  assert.equal(metrics.eventsPerHour, null);
  assert.equal(metrics.averageSignalDbfs, null);
  assert.equal(metrics.peakSignalDbfs, null);
  assert.equal(metrics.analysisCoveragePercent, null);
  assert.equal(calculateBmi(null, 170), null);
});

test("rejects invalid quiet-duration inputs rather than waking immediately", () => {
  assert.equal(chooseQuietWakeDelay(0, 0, -1), false);
  assert.equal(chooseQuietWakeDelay(0, Number.NaN), false);
});

test("returns no age when the supplied clock date is invalid", () => {
  assert.equal(ageInYears("2000-01-01", new Date(Number.NaN)), null);
});

test("calculates adult-only profile helpers and chooses a quiet wake moment only by audio level", () => {
  assert.equal(ageInYears("2000-06-01", new Date("2026-06-02T12:00:00")), 26);
  assert.equal(ageInYears("2000-06-03", new Date("2026-06-02T12:00:00")), 25);
  assert.equal(ageInYears("2040-01-01", new Date("2026-06-02T12:00:00")), null);
  assert.equal(ageInYears("2000-02-31", new Date("2026-06-02T12:00:00")), null);
  assert.equal(calculateBmi(70, 175), 70 / 1.75 ** 2);
  assert.equal(calculateBmi(0, 175), null);
  assert.equal(calculateBmi(Number.MAX_VALUE, 0.01), null);
  assert.equal(canUseAcousticWakeWindow(20, true, true), true);
  assert.equal(canUseAcousticWakeWindow(20, false, true), false);
  assert.equal(canUseAcousticWakeWindow(20, true, false), false);
  assert.equal(canUseAcousticWakeWindow(0, true, true), false);
  assert.equal(chooseQuietWakeDelay(0.02, 90), true);
  assert.equal(chooseQuietWakeDelay(0.04, 200), false);
  assert.equal(chooseQuietWakeDelay(0.01, 30), false);
});

test("summarizes device, rest and symptom notes without counting partial audio analysis", () => {
  const deviceNight: Recording = {
    ...baseRecording,
    id: "device-night",
    status: "ready",
    duration: 3_600,
    snoreAnalysisStatus: "ready",
    snoreAnalysisCoverage: 0.98,
  };
  const noDeviceNight: Recording = {
    ...baseRecording,
    id: "no-device-night",
    status: "ready",
    duration: 3_600,
    snoreAnalysisStatus: "ready",
    snoreAnalysisCoverage: 0.7,
  };
  const legacyNight: Recording = {
    ...baseRecording,
    id: "legacy-night",
    status: "ready",
    duration: 3_600,
  };
  const inProgressNight: Recording = {
    ...baseRecording,
    id: "in-progress-night",
    status: "recording",
    duration: 3_600,
  };
  const journal = (
    recordingId: string,
    values: Partial<NightJournal> = {},
  ): NightJournal => ({
    recordingId,
    alcohol: false,
    caffeine: false,
    lateMeal: false,
    congestion: false,
    position: "unknown",
    devicesUsed: [],
    rested: 3,
    note: "",
    updatedAt: 1,
    ...values,
  });
  const analytics = getSleepDiaryAnalytics(
    [deviceNight, noDeviceNight, legacyNight, inProgressNight],
    {
      [deviceNight.id]: journal(deviceNight.id, {
        devicesUsed: ["nasal_aid"],
        rested: 4,
        witnessedBreathingPause: true,
        daytimeSleepiness: true,
      }),
      [noDeviceNight.id]: journal(noDeviceNight.id, { rested: 5 }),
      [legacyNight.id]: journal(legacyNight.id, {
        devicesUsed: undefined,
        rested: 3,
      }),
      [inProgressNight.id]: journal(inProgressNight.id, {
        gaspingOrChoking: true,
      }),
    },
  );
  const nasalAid = analytics.deviceSummaries.find(
    (summary) => summary.deviceId === "nasal_aid",
  );
  const noDevice = analytics.deviceSummaries.find(
    (summary) => summary.deviceId === null,
  );
  assert.equal(analytics.journalNights, 3);
  assert.equal(analytics.averageRested, 4.5);
  assert.deepEqual(analytics.restedObservationCounts, {
    explicit: 0,
    legacy: 2,
    unknown: 1,
  });
  assert.equal(analytics.breathingConcernKnownNights, 1);
  assert.equal(analytics.deviceUnknownNights, 2);
  assert.equal(analytics.nightsWithBreathingConcern, 1);
  assert.equal(analytics.symptomNights.witnessedBreathingPause, 1);
  assert.equal(analytics.symptomNights.gaspingOrChoking, 0);
  assert.equal(nasalAid?.nights, 1);
  assert.equal(nasalAid?.fullyAnalyzedNights, 1);
  assert.equal(nasalAid?.candidateMarkersPerRecordedHour, 2);
  assert.equal(noDevice?.nights, 0);
  assert.equal(noDevice?.fullyAnalyzedNights, 0);
  assert.equal(noDevice?.candidateMarkersPerRecordedHour, null);
});

test("default legacy diary is missing, not a rating, symptom denial or device selection", () => {
  const recording = { ...baseRecording, id: "legacy-default" };
  const journal: NightJournal = {
    recordingId: recording.id,
    alcohol: false,
    caffeine: false,
    lateMeal: false,
    congestion: false,
    position: "unknown",
    devicesUsed: [],
    rested: 3,
    note: "",
    updatedAt: 1,
    witnessedBreathingPause: false,
    gaspingOrChoking: false,
    daytimeSleepiness: false,
    morningHeadache: false,
  };
  const result = getSleepDiaryAnalytics([recording], {
    [recording.id]: journal,
  });
  assert.equal(result.journalNights, 1);
  assert.equal(result.averageRested, null);
  assert.deepEqual(result.restedObservationCounts, {
    explicit: 0,
    legacy: 0,
    unknown: 1,
  });
  assert.equal(result.breathingConcernKnownNights, 0);
  assert.equal(result.nightsWithBreathingConcern, 0);
  assert.deepEqual(result.symptomObservationCounts, {
    explicit: 0,
    legacy: 0,
    unknown: 4,
  });
  assert.equal(result.deviceUnknownNights, 1);
  assert.ok(result.deviceSummaries.every((s) => s.nights === 0));
});
test("explicit null overrides legacy nondefaults; known negative only all three answered", () => {
  const now = 100 * 86_400_000;
  const recordings = [
    "overridden",
    "known-no",
    "legacy-yes",
    "headache-only",
  ].map((id, i) => ({
    ...baseRecording,
    id,
    startedAt: now - (i + 1) * 3600_000,
  }));
  const make = (id: string, v: Partial<NightJournal>): NightJournal => ({
    recordingId: id,
    alcohol: false,
    caffeine: false,
    lateMeal: false,
    congestion: false,
    position: "unknown",
    devicesUsed: [],
    rested: 3,
    note: "",
    updatedAt: 1,
    ...v,
  });
  const journals = {
    overridden: make("overridden", {
      rested: 5,
      witnessedBreathingPause: true,
      observationsV1: {
        version: 1,
        recordingId: "overridden",
        updatedAt: 2,
        answers: { rested: null, witnessedBreathingPause: null },
      },
    }),
    "known-no": make("known-no", {
      observationsV1: {
        version: 1,
        recordingId: "known-no",
        updatedAt: 2,
        answers: {
          rested: 3,
          witnessedBreathingPause: false,
          gaspingOrChoking: false,
          daytimeSleepiness: false,
        },
      },
    }),
    "legacy-yes": make("legacy-yes", {
      rested: 4,
      gaspingOrChoking: true,
      devicesUsed: ["nasal_aid"],
    }),
    "headache-only": make("headache-only", {
      observationsV1: {
        version: 1,
        recordingId: "headache-only",
        updatedAt: 2,
        answers: { morningHeadache: true },
      },
    }),
  };
  const result = getSleepDiaryAnalytics(recordings, journals);
  assert.equal(result.averageRested, 3.5);
  assert.deepEqual(result.restedObservationCounts, {
    explicit: 1,
    legacy: 1,
    unknown: 2,
  });
  assert.equal(result.nightsWithBreathingConcern, 1);
  assert.equal(result.breathingConcernKnownNights, 2);
  assert.equal(result.symptomNights.witnessedBreathingPause, 0);
  assert.equal(result.symptomNights.gaspingOrChoking, 1);
  assert.equal(result.symptomNights.morningHeadache, 1);
  assert.deepEqual(result.symptomObservationCounts, {
    explicit: 4,
    legacy: 1,
    unknown: 11,
  });
  assert.equal(result.deviceUnknownNights, 3);
  assert.equal(
    result.deviceSummaries.find((s) => s.deviceId === "nasal_aid")
      ?.averageRested,
    4,
  );
  assert.equal(
    getReviewedSnoreTrend(recordings, journals, now, 7)
      .nightsWithBreathingConcern,
    1,
  );
});

test("compares only fully user-reviewed candidate markers across equal periods", () => {
  const now = 100 * 86_400_000;
  const reviewedNight = (
    id: string,
    startedAt: number,
    markerCount: number,
    review: "sounds_like_snore" | "other_sound" = "sounds_like_snore",
  ): Recording => ({
    ...baseRecording,
    id,
    startedAt,
    duration: 3_600,
    status: "ready",
    snoreAnalysisCoverage: 0.99,
    snoreEvents: Array.from({ length: markerCount }, (_, index) => ({
      id: `${id}-${index}`,
      startSecond: index * 30,
      endSecond: index * 30 + 10,
      score: 0.8,
      model: "test",
      userReview: review,
    })),
  });
  const recordings = [
    reviewedNight("current-a", now - 2 * 86_400_000, 2),
    reviewedNight("current-b", now - 5 * 86_400_000, 2),
    reviewedNight("previous-a", now - 20 * 86_400_000, 1),
    reviewedNight("previous-b", now - 25 * 86_400_000, 1),
    {
      ...reviewedNight("unreviewed", now - 3 * 86_400_000, 4),
      snoreEvents: [
        {
          id: "unreviewed-event",
          startSecond: 0,
          endSecond: 10,
          score: 0.8,
          model: "test",
        },
      ],
    },
    {
      ...reviewedNight("partial", now - 4 * 86_400_000, 1),
      snoreAnalysisCoverage: 0.7,
    },
  ];
  const trend = getReviewedSnoreTrend(recordings, {}, now, 14);
  assert.equal(trend.currentReviewedNights, 2);
  assert.equal(trend.previousReviewedNights, 2);
  assert.equal(trend.currentUnreviewedNights, 1);
  assert.equal(trend.change, "higher");
  assert.equal(trend.currentConfirmedMarkersPerRecordedHour, 2);
  assert.equal(trend.previousConfirmedMarkersPerRecordedHour, 1);
  assert.equal(trend.nightsWithBreathingConcern, 0);
});
