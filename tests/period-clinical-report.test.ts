import assert from "node:assert/strict";
import test from "node:test";
import type {
  Recording,
  NightJournal,
  SnoreEvent,
} from "../src/lib/recordings";
import type { HealthDeviceSummary } from "../src/lib/health-device-sync";
import {
  applyCheckInPatch,
  normalizeCheckInQuestions,
  observedCheckIn,
} from "../src/lib/morning-check-in";
import { buildClinicianPeriod } from "../src/lib/period-clinical-report";

const now = Date.parse("2026-12-27T12:00:00Z");
const baseStart = Date.parse("2026-12-25T21:00:00Z");
function row(id: string, overrides: Partial<Recording> = {}): Recording {
  const { startedAt = baseStart, duration = 7200, ...rest } = overrides;
  return {
    id,
    startedAt,
    duration,
    endedAt: startedAt + duration * 1000,
    size: 2048,
    mimeType: "audio/wav",
    status: "ready",
    samples: [],
    bedroomMode: "solo",
    snoreAnalysisStatus: "ready",
    snoreAnalysisCoverage: 1,
    snoreAnalysisModelVersion: "v6.2",
    snoreEvents: [],
    ...rest,
  };
}
function journal(
  recordingId: string,
  overrides: Partial<NightJournal> = {},
): NightJournal {
  return {
    recordingId,
    updatedAt: now,
    alcohol: false,
    caffeine: false,
    lateMeal: false,
    congestion: false,
    witnessedBreathingPause: false,
    gaspingOrChoking: false,
    daytimeSleepiness: false,
    morningHeadache: false,
    position: "unknown",
    rested: 3,
    note: "PRIVATE NOTE",
    ...overrides,
  };
}
function event(id: string, overrides: Partial<SnoreEvent> = {}): SnoreEvent {
  return {
    id,
    startSecond: 10,
    endSecond: 30,
    score: 0.8,
    model: "v6.2",
    userNote: "PRIVATE EVENT NOTE",
    ...overrides,
  };
}
const report = (
  recordings: Recording[],
  more: Partial<Parameters<typeof buildClinicianPeriod>[0]> = {},
) =>
  buildClinicianPeriod({
    recordings,
    days: 7,
    nowMs: now,
    timeZone: "UTC",
    ...more,
  });
function health(
  row: Recording,
  source: "apple-health" | "health-connect",
  overrides: Partial<HealthDeviceSummary> = {},
): HealthDeviceSummary {
  return {
    source,
    window: { startMs: row.startedAt, endMs: row.endedAt!, approximate: false },
    importedAt: now - 1000,
    state: "available",
    truncated: false,
    observationCount: 3,
    counts: { heartRate: 2, spo2: 1 },
    missingKinds: ["respiratoryRate", "sleepStage"],
    failedKinds: [],
    originCounts: { watch: 3, other: 0, unknown: 0 },
    firstMs: row.startedAt,
    lastMs: row.startedAt + 1000,
    numeric: {
      heartRate: { count: 2, min: 60, max: 80, mean: 70 },
      spo2: { count: 1, min: 95, max: 95, mean: 95 },
    },
    ...overrides,
  };
}

test("calendar period is 7, 30 or 90 inclusive local start dates across DST", () => {
  const nowMs = Date.parse("2026-03-08T14:00:00Z");
  const border = row("border", {
    startedAt: Date.parse("2026-03-02T05:00:00Z"),
  });
  const before = row("before", {
    startedAt: Date.parse("2026-03-02T04:59:59Z"),
  });
  const result = report([border, before], {
    nowMs,
    timeZone: "America/New_York",
  });
  assert.deepEqual(
    [result.period.start, result.period.end],
    ["2026-03-02", "2026-03-08"],
  );
  assert.equal(result.sessions.length, 1);
  assert.equal(result.sessions[0].date, "2026-03-02");
  assert.equal(report([], { days: 30 }).period.start, "2026-11-28");
  assert.equal(report([], { days: 90 }).period.start, "2026-09-29");
});
test("empty period shows missing days, no invented zero or median", () => {
  const result = report([]);
  assert.equal(result.inventory.datesWithoutSessions, 7);
  assert.equal(result.manual.morning.systolic.median, null);
  assert.equal(result.health[0].spo2.median, null);
  assert.deepEqual(result.acousticGroups, []);
});
test("longest completed session per start date is fixed independently of BP and acoustic quality", () => {
  const short = row("short", { duration: 3600 });
  const long = row("long", { duration: 10800, snoreAnalysisCoverage: 0.3 });
  const interrupted = row("interrupted", {
    duration: 20000,
    status: "interrupted",
  });
  const result = report([short, long, interrupted], {
    journals: {
      short: journal("short", { morningVitals: { sys: 140, dia: 80 } }),
    },
  });
  assert.equal(result.inventory.representativeNights, 1);
  assert.equal(result.inventory.notRepresentative, 2);
  assert.equal(
    result.sessions.find((r) => r.representative)?.recordedSeconds,
    10800,
  );
  assert.equal(result.manual.morning.systolic.median, null);
  assert.deepEqual(result.acousticGroups, []);
  assert.equal(result.inventory.interruptedSessions, 1);
});
test("duplicates and ongoing/future/recovery sessions never double count", () => {
  const r = row("same");
  const current = row("live", { status: "recording" });
  const recovering = row("recover", { recoveryPending: true });
  const future = row("future", { startedAt: now + 3600000 });
  const result = report([r, r, current, recovering, future]);
  assert.equal(result.inventory.duplicateRows, 2);
  assert.equal(result.sessions.length, 2);
  assert.equal(result.inventory.representativeNights, 0);
  assert.equal(result.acousticGroups.length, 0);
});
test("unknown coverage/model/clock/room/event data cannot imply no acoustic marks", () => {
  const changes: Partial<Recording>[] = [
    { snoreAnalysisCoverage: undefined },
    { snoreAnalysisModelVersion: undefined },
    { endedAt: undefined },
    { bedroomMode: undefined },
    { snoreEvents: undefined },
    { snoreAnalysisStatus: "incomplete" },
    { audioClockDiscontinuous: true },
    { snoreEvents: [event("wrong", { model: "different-model" })] },
  ];
  for (const change of changes) {
    const result = report([row("night", change)]);
    assert.equal(result.acousticGroups.length, 0);
    assert.equal(result.sessions[0].acoustics.eligible, false);
  }
});
test("known complete empty recording is a genuine zero only for experimental model marks", () => {
  const result = report([row("night")]);
  assert.equal(result.acousticGroups[0].observedMarkers, 0);
  assert.equal(result.acousticGroups[0].markersPerRecordedHour, 0);
  assert.equal(result.sessions[0].acoustics.positiveRhythmIntervals, null);
});
test("positive observations from incomplete recording retained without rate or interpreted zero", () => {
  const result = report([
    row("night", {
      snoreAnalysisStatus: "incomplete",
      snoreAnalysisCoverage: 0.3,
      snoreEvents: [event("positive")],
      rhythmModelAvailable: true,
      respiratoryAcousticEvents: [
        {
          id: "r",
          kind: "rhythm-cycle",
          startSecond: 60,
          endSecond: 120,
          model: "v7.2-rhythm",
          score: 0.7,
        },
      ],
    }),
  ]);
  assert.equal(result.sessions[0].acoustics.observedMarkers, 1);
  assert.equal(result.sessions[0].acoustics.positiveRhythmIntervals, 1);
  assert.equal(result.sessions[0].acoustics.rhythmCoverage, null);
  assert.deepEqual(result.acousticGroups, []);
});
test("model and bedroom scopes are isolated and non-snore user-reviewed events excluded", () => {
  const ast = row("ast", {
    snoreEvents: [
      event("overlap-a"),
      event("overlap-b", { startSecond: 20, endSecond: 40 }),
      event("noise", {
        userReview: "other_sound",
        startSecond: 45,
        endSecond: 55,
      }),
    ],
  });
  const yam = row("yam", {
    startedAt: baseStart - 86400000,
    snoreAnalysisModelVersion: "yamnet-audioset-fallback",
    snoreEvents: [event("y", { model: "yamnet-audioset-fallback" })],
  });
  const partner = row("partner", {
    startedAt: baseStart - 2 * 86400000,
    bedroomMode: "partner",
    snoreEvents: [
      event("p", { speakerLabel: "partner" }),
      event("u", { speakerLabel: "user" }),
      event("unknown", { speakerLabel: "unknown" }),
    ],
  });
  const result = report([ast, yam, partner]);
  assert.equal(result.acousticGroups.length, 3);
  const solo = result.acousticGroups.find(
    (x) => x.modelVersion === "v6.2" && x.scope === "solo",
  )!;
  assert.equal(solo.observedMarkers, 2);
  assert.equal(solo.markedSeconds, 30);
  const shared = result.sessions.find(
    (x) => x.acoustics.scope === "shared-room",
  )!;
  assert.deepEqual(shared.acoustics.roomSourceCounts, {
    confirmedUser: 1,
    likelyUser: 0,
    partner: 1,
    unknown: 1,
  });
});
test("manual BP and device measurements keep sources and missingness separate", () => {
  const r = row("night", {
    biometrics: [
      { timestamp: baseStart + 100, heartRate: 55, spo2: 93 },
      { timestamp: baseStart + 500, heartRate: 65 },
      { timestamp: baseStart + 1500, heartRate: 68 },
      { timestamp: baseStart - 1, heartRate: 1000 },
    ],
  });
  const result = report([r], {
    journals: {
      night: journal("night", {
        morningVitals: {
          sys: 120,
          dia: 80,
          time: "07:00",
          sys2: 124,
          dia2: 82,
          time2: "07:01",
          hr: 72,
        },
      }),
    },
    health: {
      night: [
        health(r, "apple-health"),
        health(r, "health-connect", {
          state: "partial",
          truncated: true,
          numeric: {
            heartRate: { count: 2, min: 80, max: 82, mean: 81 },
            spo2: { count: 1, min: 94, max: 94, mean: 94 },
          },
        }),
      ],
    },
  });
  assert.equal(result.manual.morning.systolic.median, 122);
  assert.equal(result.manual.morning.pairCount, 2);
  assert.equal(result.manual.evening.systolic.median, null);
  assert.equal(result.health[0].heartRate.median, 70);
  assert.equal(result.health[1].heartRate.median, 81);
  assert.equal(result.health[1].partialNights, 1);
  assert.equal(result.jsonWearable.heartRate.measuredSeconds, 2);
  assert.equal(result.jsonWearable.heartRate.median, 66.5);
});
test("stale duplicate provider summary and invalid numeric count excluded", () => {
  const r = row("night");
  const a = health(r, "apple-health"),
    b = health(r, "health-connect", {
      counts: { heartRate: 9, spo2: 1 },
      numeric: {
        heartRate: { count: 2, min: 60, max: 80, mean: 70 },
        spo2: { count: 1, min: 110, max: 110, mean: 110 },
      },
    });
  const res = report([r], { health: { night: [a, a, b] } });
  assert.equal(res.sessions[0].health[0].state, "duplicate");
  assert.equal(res.health[0].heartRate.median, null);
  assert.equal(res.health[1].heartRate.median, null);
  assert.equal(res.health[1].spo2.median, null);
  const stale = health(r, "apple-health", {
    window: {
      startMs: r.startedAt - 1000,
      endMs: r.endedAt!,
      approximate: false,
    },
  });
  assert.equal(
    report([r], { health: { night: [stale] } }).health[0].importedNights,
    0,
  );
});
test("BP-only and legacy default journal are unknown, legacy true/nondefault retained with provenance", () => {
  const j = journal("night", {
    morningVitals: { sys: 120, dia: 80 },
    witnessedBreathingPause: true,
  });
  assert.deepEqual(observedCheckIn("night", "rested", j), {
    value: null,
    source: "unknown",
  });
  assert.deepEqual(observedCheckIn("night", "morningHeadache", j), {
    value: null,
    source: "unknown",
  });
  assert.deepEqual(observedCheckIn("night", "witnessedBreathingPause", j), {
    value: true,
    source: "legacy-nondefault",
  });
  assert.deepEqual(
    observedCheckIn("night", "rested", journal("night", { rested: 4 })),
    { value: 4, source: "legacy-nondefault" },
  );
  assert.equal(
    observedCheckIn("other", "witnessedBreathingPause", j).value,
    null,
  );
});
test("explicit false, midpoint and explicit unknown distinct from skipped/unconfigured", () => {
  const checkIn = applyCheckInPatch({
    recordingId: "night",
    configuredKeys: ["rested", "morningHeadache", "gaspingOrChoking"],
    touched: {
      rested: 3,
      morningHeadache: false,
      gaspingOrChoking: null,
      congestion: true,
    },
    nowMs: now,
  });
  assert.deepEqual(checkIn?.answers, {
    rested: 3,
    morningHeadache: false,
    gaspingOrChoking: null,
  });
  assert.deepEqual(
    observedCheckIn(
      "night",
      "morningHeadache",
      journal("night", { morningHeadache: true }),
      checkIn,
    ),
    { value: false, source: "explicit-check-in" },
  );
  assert.deepEqual(
    observedCheckIn("night", "gaspingOrChoking", undefined, checkIn),
    { value: null, source: "explicit-check-in" },
  );
  assert.deepEqual(observedCheckIn("night", "rested", undefined, checkIn), {
    value: 3,
    source: "explicit-check-in",
  });
  assert.equal(
    observedCheckIn("night", "congestion", undefined, checkIn).source,
    "unknown",
  );
});
test("empty config disables, skip doesn't create fake row, later patch retains unrelated prior answers", () => {
  assert.deepEqual(normalizeCheckInQuestions([]), []);
  assert.equal(normalizeCheckInQuestions(undefined).length, 3);
  assert.equal(
    applyCheckInPatch({
      recordingId: "n",
      configuredKeys: [],
      touched: { rested: 3 },
      nowMs: now,
    }),
    undefined,
  );
  const prior = applyCheckInPatch({
    recordingId: "n",
    configuredKeys: undefined,
    touched: { rested: 4, morningHeadache: false },
    nowMs: now,
  });
  assert.deepEqual(
    applyCheckInPatch({
      recordingId: "n",
      prior,
      configuredKeys: ["congestion"],
      touched: { congestion: true },
      nowMs: now + 1,
    })?.answers,
    { rested: 4, morningHeadache: false, congestion: true },
  );
  assert.deepEqual(
    applyCheckInPatch({
      recordingId: "n",
      prior,
      configuredKeys: ["rested"],
      touched: { rested: 9 },
      nowMs: now + 1,
    }),
    prior,
  );
  assert.throws(() =>
    applyCheckInPatch({
      recordingId: "n",
      prior,
      configuredKeys: ["rested"],
      touched: { rested: 5 },
      nowMs: now - 1,
    }),
  );
});
test("period symptom denominator is explicit/legacy/unknown, not no; privacy projection excludes IDs/notes/raw data", () => {
  const r = row("PRIVATE_RECORD_ID", {
    note: "PRIVATE NOTE",
    snoreEvents: [event("PRIVATE_EVENT_ID", { partnerEmbedding: [1234] })],
    biometrics: [{ timestamp: baseStart + 30, heartRate: 60 }],
    samples: [{ second: 0, peak: 0.5, rms: 0.1 }],
  });
  const checkIn = applyCheckInPatch({
    recordingId: r.id,
    configuredKeys: undefined,
    touched: { morningHeadache: false },
    nowMs: now,
  });
  const result = report([r], {
    journals: { [r.id]: journal(r.id) },
    checkIns: { [r.id]: checkIn },
  });
  assert.equal(result.symptoms.find((x) => x.key === "morningHeadache")?.no, 1);
  assert.equal(
    result.symptoms.find((x) => x.key === "gaspingOrChoking")?.no,
    0,
  );
  assert.equal(
    result.symptoms.find((x) => x.key === "gaspingOrChoking")?.unknown,
    1,
  );
  const output = JSON.stringify(result);
  assert.doesNotMatch(
    output,
    /PRIVATE|partnerEmbedding|userNote|"samples"|"biometrics"|"readings"/,
  );
});

test("native PCM metadata mismatch fails quality passport and report eligibility", () => {
  const malformed = row("native-night-mismatched", { size: 2048 });
  const result = report([malformed]);
  assert.equal(result.inventory.representativeNights, 0);
  assert.equal(result.sessions[0].recordedSeconds, null);
  assert.ok(result.sessions[0].qualityIssues.includes("native-size-mismatch"));
  assert.deepEqual(result.acousticGroups, []);
});
test("period never merges legacy positive/default observations into explicit yes or rating", () => {
  const r = row("night");
  const result = report([r], {
    journals: { night: journal("night", { morningHeadache: true, rested: 4 }) },
  });
  assert.equal(
    result.symptoms.find((x) => x.key === "morningHeadache")?.yes,
    0,
  );
  assert.equal(
    result.symptoms.find((x) => x.key === "morningHeadache")?.legacyNondefault,
    1,
  );
  assert.equal(
    result.symptoms.find((x) => x.key === "rested")?.rating?.median,
    null,
  );
});
