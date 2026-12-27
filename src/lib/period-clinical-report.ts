import { isValidVitals, meanPressure, type Vitals } from "./bp-correlation";
import { isAbpmSession, summarizeAbpm } from "./abpm";
import {
  getValidRespiratoryAcousticEvents,
  getValidSnoreEvents,
} from "./sleep-insights";
import {
  buildNightQualityPassport,
  type NightQualityPassport,
} from "./night-quality-passport";
import type {
  HealthDeviceSource,
  HealthDeviceSummary,
} from "./health-device-sync";
import type { NightJournal, Recording } from "./recordings";
import { CHECK_IN_QUESTIONS, observedCheckIn } from "./morning-check-in";

export type ReportDays = 7 | 30 | 90;
const sources = ["apple-health", "health-connect"] as const;
const validNumber = (x: unknown, lo: number, hi: number): x is number =>
  typeof x === "number" && Number.isFinite(x) && x >= lo && x <= hi;
const instant = (x: unknown): x is number =>
  validNumber(x, 1, 8640000000000000) && Number.isSafeInteger(x);
const avg = (xs: readonly number[]) =>
  xs.length ? xs.reduce((sum, n) => sum + n, 0) / xs.length : null;
function calendarDate(ms: number, formatter: Intl.DateTimeFormat): string {
  const parts = formatter.formatToParts(ms);
  return ["year", "month", "day"]
    .map((type) =>
      parts
        .find((p) => p.type === type)
        ?.value.padStart(type === "year" ? 4 : 2, "0"),
    )
    .join("-");
}
function calendarDays(end: string, count: ReportDays) {
  const last = Date.parse(end + "T00:00:00Z");
  return Array.from({ length: count }, (_, i) =>
    new Date(last - (count - i - 1) * 86400000).toISOString().slice(0, 10),
  );
}
function median(xs: number[]) {
  const s = [...xs].sort((a, b) => a - b);
  return s.length
    ? (s[Math.floor((s.length - 1) / 2)] + s[Math.floor(s.length / 2)]) / 2
    : null;
}
function numeric(values: (number | null | undefined)[]) {
  const valid = values.filter(
    (x): x is number => typeof x === "number" && Number.isFinite(x),
  );
  return {
    nights: valid.length,
    missingNights: values.length - valid.length,
    median: median(valid),
    min: valid.length ? Math.min(...valid) : null,
    max: valid.length ? Math.max(...valid) : null,
  };
}
function overviewVitals(value?: Vitals) {
  if (!isValidVitals(value))
    return { pressure: null, pairCount: 0, pulse: null };
  const pressure = meanPressure(value);
  return {
    pressure,
    pairCount: pressure ? (value.sys2 === undefined ? 1 : 2) : 0,
    pulse: value.hr ?? null,
  };
}
function knownClock(
  passport: NightQualityPassport,
): "consistent" | "discontinuous" | "unknown" {
  return passport.capture.clock.value ?? "unknown";
}
function observedNumeric(xs: number[]) {
  return {
    count: xs.length,
    min: xs.length ? Math.min(...xs) : null,
    max: xs.length ? Math.max(...xs) : null,
    mean: avg(xs),
  };
}
function jsonWearable(row: Recording, passport: NightQualityPassport) {
  const heart = new Map<number, { at: number; value: number }>(),
    spo2 = new Map<number, { at: number; value: number }>();
  if (
    knownClock(passport) === "consistent" &&
    row.status === "ready" &&
    !row.recoveryPending
  )
    for (const sample of row.biometrics ?? []) {
      if (
        !sample ||
        !instant(sample.timestamp) ||
        sample.timestamp < row.startedAt ||
        sample.timestamp >= row.startedAt + row.duration * 1000
      )
        continue;
      const sec = Math.floor((sample.timestamp - row.startedAt) / 1000);
      for (const [map, value, low, high] of [
        [heart, sample.heartRate, 20, 250],
        [spo2, sample.spo2, 50, 100],
      ] as const)
        if (
          validNumber(value, low, high) &&
          sample.timestamp >= (map.get(sec)?.at ?? -Infinity)
        )
          map.set(sec, { at: sample.timestamp, value });
    }
  return {
    source: "json-unknown-device" as const,
    heartRate: observedNumeric([...heart.values()].map((x) => x.value)),
    spo2: observedNumeric([...spo2.values()].map((x) => x.value)),
    clock: knownClock(passport),
    hadImportedRows: !!row.biometrics?.length,
  };
}
function validatedHealth(
  row: Recording,
  passport: NightQualityPassport,
  health: readonly HealthDeviceSummary[],
  source: HealthDeviceSource,
  nowMs: number,
) {
  const start = Math.floor(row.startedAt),
    end = Math.ceil(
      instant(row.endedAt) ? row.endedAt : row.startedAt + row.duration * 1000,
    );
  const candidates = health.filter(
    (x) =>
      instant(start) &&
      instant(end) &&
      end > start &&
      end <= nowMs &&
      x.source === source &&
      x.window.startMs === start &&
      x.window.endMs === end &&
      instant(x.importedAt) &&
      x.importedAt <= nowMs &&
      (x.state === "available" || x.state === "partial"),
  );
  // A stale or duplicated provider row must not be used. Storage contract is
  // one record/source; no speculative cross-provider deduplication.
  const item = candidates.length === 1 ? candidates[0] : undefined;
  if (!item)
    return {
      source,
      state:
        candidates.length > 1 ? ("duplicate" as const) : ("missing" as const),
      truncated: null,
      approximate: null,
      failedKinds: [],
      missingKinds: [],
      heartRate: null,
      spo2: null,
      respiratoryRate: null,
      bloodPressure: null,
      sleepStageObservations: null,
      breathingDisturbanceObservations: null,
      originCounts: null,
    };
  const metric = (
    key: "heartRate" | "spo2" | "respiratoryRate",
    lo: number,
    hi: number,
  ) => {
    const stats = item.numeric[key],
      count = item.counts[key];
    return stats &&
      Number.isSafeInteger(count) &&
      count! > 0 &&
      count! <= 5000 &&
      stats.count === count &&
      validNumber(stats.min, lo, hi) &&
      validNumber(stats.max, lo, hi) &&
      stats.min <= stats.max &&
      validNumber(stats.mean, stats.min, stats.max)
      ? { count, min: stats.min, max: stats.max, mean: stats.mean }
      : null;
  };
  const count = (
    key: "sleepStage" | "breathingDisturbances" | "bloodPressure",
  ) =>
    Number.isSafeInteger(item.counts[key]) &&
    item.counts[key]! > 0 &&
    item.counts[key]! <= 5000
      ? item.counts[key]!
      : null;
  const bp = item.bloodPressure,
    bpCount = count("bloodPressure");
  const validBp =
    bp &&
    bpCount !== null &&
    bp.count === bpCount &&
    validNumber(bp.systolic.min, 60, 260) &&
    validNumber(bp.systolic.max, bp.systolic.min, 260) &&
    validNumber(bp.diastolic.min, 30, 160) &&
    validNumber(bp.diastolic.max, bp.diastolic.min, 160);
  const originCounts =
    [
      item.originCounts.watch,
      item.originCounts.other,
      item.originCounts.unknown,
    ].every((x) => Number.isSafeInteger(x) && x >= 0) &&
    Object.values(item.originCounts).reduce((a, b) => a + b, 0) ===
      item.observationCount
      ? {
          watch: item.originCounts.watch,
          other: item.originCounts.other,
          unknown: item.originCounts.unknown,
        }
      : null;
  // Copy allow-listed values only, never raw samples or arbitrary strings.
  const kinds = [
    "heartRate",
    "spo2",
    "respiratoryRate",
    "sleepStage",
    "breathingDisturbances",
    "bloodPressure",
  ] as const;
  return {
    source,
    state: item.state,
    truncated: item.truncated === true,
    approximate:
      item.window.approximate === true || knownClock(passport) !== "consistent",
    failedKinds: kinds.filter((k) => item.failedKinds.includes(k)),
    missingKinds: kinds.filter((k) => item.missingKinds.includes(k)),
    heartRate: metric("heartRate", 20, 250),
    spo2: metric("spo2", 50, 100),
    respiratoryRate: metric("respiratoryRate", 1, 100),
    bloodPressure:
      source === "health-connect" && validBp
        ? {
            count: bpCount,
            systolic: { min: bp.systolic.min, max: bp.systolic.max },
            diastolic: { min: bp.diastolic.min, max: bp.diastolic.max },
          }
        : null,
    sleepStageObservations: count("sleepStage"),
    breathingDisturbanceObservations:
      source === "apple-health" ? count("breathingDisturbances") : null,
    originCounts,
  };
}
function intervalUnionSeconds(events: ReturnType<typeof getValidSnoreEvents>) {
  let covered = 0,
    right = 0;
  for (const event of events) {
    covered += Math.max(
      0,
      event.endSecond - Math.max(right, event.startSecond),
    );
    right = Math.max(right, event.endSecond);
  }
  return covered;
}
function acoustics(
  row: Recording,
  passport: NightQualityPassport,
  nowMs: number,
) {
  const coverage = passport.analysis.windowCoverage.value;
  const model = passport.analysis.model.value;
  const events = getValidSnoreEvents({
    ...row,
    snoreEvents: (row.snoreEvents ?? []).filter(
      (e) => e && typeof e.id === "string",
    ),
  });
  const marked = events.filter((e) => e.userReview !== "other_sound");
  const modelVersion = model?.version ?? null;
  const scope =
    row.bedroomMode === "solo"
      ? "solo"
      : row.bedroomMode === "partner"
        ? "shared-room"
        : "unknown-room";
  const reasons = [
    ...(passport.capture.recordedSeconds.value === null ||
    passport.capture.status.value !== "ready" ||
    row.recoveryPending ||
    (instant(row.endedAt) && row.endedAt > nowMs) ||
    row.startedAt + row.duration * 1000 > nowMs
      ? ["capture-not-complete"]
      : []),
    ...(knownClock(passport) !== "consistent" ? ["clock-not-confirmed"] : []),
    ...(passport.analysis.status.value !== "ready"
      ? ["analysis-not-ready"]
      : []),
    ...(coverage === null || coverage < 0.95
      ? ["window-coverage-low-or-unknown"]
      : []),
    ...(modelVersion === null ? ["model-unconfirmed"] : []),
    ...(!Array.isArray(row.snoreEvents) ||
    events.length !== row.snoreEvents.length ||
    events.some((e) => e.model !== modelVersion)
      ? ["event-rows-unconfirmed"]
      : []),
    ...(scope === "unknown-room" ? ["bedroom-scope-unknown"] : []),
  ];
  const eligible = reasons.length === 0;
  const rhythmEvents = getValidRespiratoryAcousticEvents({
    ...row,
    respiratoryAcousticEvents: (row.respiratoryAcousticEvents ?? []).filter(
      Boolean,
    ),
  }).filter((e) => e.kind === "rhythm-cycle" && e.model === "v7.2-rhythm");
  const positiveRhythmIntervals =
    new Set(rhythmEvents.map((e) => e.id)).size || null;
  return {
    modelFamily: model?.family ?? "unknown",
    modelVersion,
    scope,
    coverage,
    analysisStatus: passport.analysis.status.value ?? "unknown",
    coverageSource: passport.analysis.windowCoverage.source,
    analyzedSeconds: passport.analysis.analyzedSeconds.value,
    eligible,
    reasons,
    observedMarkers: marked.length > 0 || eligible ? marked.length : null,
    markedSeconds: eligible ? intervalUnionSeconds(marked) : null,
    roomSourceCounts:
      scope === "shared-room" && (marked.length > 0 || eligible)
        ? {
            confirmedUser: marked.filter((e) => e.speakerLabel === "user")
              .length,
            likelyUser: marked.filter((e) => e.speakerLabel === "likely_user")
              .length,
            partner: marked.filter((e) => e.speakerLabel === "partner").length,
            unknown: marked.filter(
              (e) => !e.speakerLabel || e.speakerLabel === "unknown",
            ).length,
          }
        : null,
    rhythmAvailable: passport.analysis.rhythmAvailable.value,
    positiveRhythmIntervals,
    rhythmCoverage: null as null,
  };
}
function projectSession(
  row: Recording,
  passport: NightQualityPassport,
  date: string,
  journals: Readonly<Record<string, NightJournal | undefined>>,
  checkIns: Readonly<Record<string, unknown>>,
  health: Readonly<Record<string, readonly HealthDeviceSummary[] | undefined>>,
  nowMs: number,
) {
  const journal =
    journals[row.id]?.recordingId === row.id ? journals[row.id] : undefined;
  const validDuration = validNumber(row.duration, 0.001, 86400);
  const abpm =
    validDuration && isAbpmSession(row.abpm, row)
      ? summarizeAbpm(row.abpm)
      : null;
  return {
    date,
    startedAt: row.startedAt,
    endedAt: instant(row.endedAt) && row.endedAt <= nowMs ? row.endedAt : null,
    status: row.status,
    recoveryPending: row.recoveryPending === true,
    clock: knownClock(passport),
    recordedSeconds: validDuration
      ? passport.capture.recordedSeconds.value
      : null,
    captureSource: passport.capture.recordedSeconds.source,
    qualityIssues: passport.issues,
    acoustics: acoustics(row, passport, nowMs),
    symptoms: Object.fromEntries(
      CHECK_IN_QUESTIONS.map((q) => [
        q.key,
        observedCheckIn(
          row.id,
          q.key,
          journal,
          checkIns[row.id] ??
            (
              journal as
                (NightJournal & { observationsV1?: unknown }) | undefined
            )?.observationsV1,
        ),
      ]),
    ),
    manual: {
      morning: overviewVitals(journal?.morningVitals),
      evening: overviewVitals(journal?.eveningVitals),
    },
    wearable: jsonWearable(row, passport),
    health: sources.map((source) =>
      validatedHealth(row, passport, health[row.id] ?? [], source, nowMs),
    ),
    abpm:
      abpm && row.abpm
        ? {
            source: "abpm-import" as const,
            readingCount: row.abpm.readings.length,
            userDefinedInterval: true,
            day: abpm.day,
            night: abpm.night,
            dayCount: abpm.dayStats.count,
            nightCount: abpm.nightStats.count,
          }
        : null,
  };
}
export function buildClinicianPeriod({
  recordings,
  journals = {},
  checkIns = {},
  health = {},
  days,
  nowMs,
  timeZone,
}: {
  recordings: readonly Recording[];
  journals?: Readonly<Record<string, NightJournal | undefined>>;
  checkIns?: Readonly<Record<string, unknown>>;
  health?: Readonly<Record<string, readonly HealthDeviceSummary[] | undefined>>;
  days: ReportDays;
  nowMs: number;
  timeZone: string;
}) {
  if (![7, 30, 90].includes(days) || !instant(nowMs))
    throw new Error("Invalid report period");
  const fmt = new Intl.DateTimeFormat("en-CA", {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    timeZone,
  });
  const dates = calendarDays(calendarDate(nowMs, fmt), days),
    selectedDates = new Set(dates);
  const counts = new Map<string, number>();
  for (const record of recordings)
    counts.set(record.id, (counts.get(record.id) ?? 0) + 1);
  const buckets = new Map<string, Recording[]>();
  let duplicateRows = 0,
    invalidDateRows = 0;
  for (const row of recordings) {
    if (!instant(row.startedAt)) {
      invalidDateRows++;
      continue;
    }
    if (row.startedAt > nowMs) continue;
    const date = calendarDate(row.startedAt, fmt);
    if (!selectedDates.has(date)) continue;
    if (typeof row.id !== "string" || !row.id || counts.get(row.id) !== 1) {
      duplicateRows++;
      continue;
    }
    const b = buckets.get(date) ?? [];
    b.push(row);
    buckets.set(date, b);
  }
  const sessions = dates.flatMap((date) => {
    const group = (buckets.get(date) ?? []).sort(
      (a, b) => a.startedAt - b.startedAt || a.id.localeCompare(b.id),
    );
    const passports = new Map(
      group.map((r) => [r.id, buildNightQualityPassport(r)]),
    );
    const representative = group
      .filter(
        (r) =>
          r.status === "ready" &&
          !r.recoveryPending &&
          validNumber(
            passports.get(r.id)?.capture.recordedSeconds.value,
            0.001,
            86400,
          ) &&
          r.startedAt + r.duration * 1000 <= nowMs &&
          (!instant(r.endedAt) || r.endedAt <= nowMs),
      )
      .sort(
        (a, b) =>
          b.duration - a.duration ||
          b.startedAt - a.startedAt ||
          a.id.localeCompare(b.id),
      )[0];
    return group.map((row) => ({
      ...projectSession(
        row,
        passports.get(row.id)!,
        date,
        journals,
        checkIns,
        health,
        nowMs,
      ),
      representative: row === representative,
    }));
  });
  const reps = sessions.filter((r) => r.representative);
  const acousticGroups = new Map<
    string,
    {
      modelVersion: string;
      scope: string;
      nights: number;
      recordedSeconds: number;
      observedMarkers: number;
      markedSeconds: number;
    }
  >();
  for (const row of reps) {
    const a = row.acoustics;
    if (
      !a.eligible ||
      !a.modelVersion ||
      a.observedMarkers === null ||
      a.markedSeconds === null ||
      row.recordedSeconds === null
    )
      continue;
    const key = `${a.modelVersion}|${a.scope}`,
      g = acousticGroups.get(key) ?? {
        modelVersion: a.modelVersion,
        scope: a.scope,
        nights: 0,
        recordedSeconds: 0,
        observedMarkers: 0,
        markedSeconds: 0,
      };
    g.nights++;
    g.recordedSeconds += row.recordedSeconds;
    g.observedMarkers += a.observedMarkers;
    g.markedSeconds += a.markedSeconds;
    acousticGroups.set(key, g);
  }
  const manual = (kind: "morning" | "evening") => ({
    source: "manual-journal" as const,
    systolic: numeric(reps.map((r) => r.manual[kind].pressure?.sys)),
    diastolic: numeric(reps.map((r) => r.manual[kind].pressure?.dia)),
    pulse: numeric(reps.map((r) => r.manual[kind].pulse)),
    pairCount: reps.reduce((s, r) => s + r.manual[kind].pairCount, 0),
  });
  const healthAggregate = sources.map((source) => {
    const rows = reps.map((r) => r.health.find((h) => h.source === source)!);
    return {
      source,
      importedNights: rows.filter(
        (r) => r.state === "partial" || r.state === "available",
      ).length,
      missingNights: rows.filter(
        (r) => r.state === "missing" || r.state === "duplicate",
      ).length,
      partialNights: rows.filter((r) => r.state === "partial" || r.truncated)
        .length,
      approximateNights: rows.filter((r) => r.approximate).length,
      heartRate: {
        ...numeric(rows.map((r) => r.heartRate?.mean)),
        sampleCount: rows.reduce((s, r) => s + (r.heartRate?.count ?? 0), 0),
      },
      spo2: {
        ...numeric(rows.map((r) => r.spo2?.mean)),
        sampleCount: rows.reduce((s, r) => s + (r.spo2?.count ?? 0), 0),
      },
    };
  });
  const symptoms = CHECK_IN_QUESTIONS.map((q) => {
    const values = reps.map((r) => r.symptoms[q.key]);
    return {
      key: q.key,
      explicit: values.filter((v) => v.source === "explicit-check-in").length,
      legacyNondefault: values.filter((v) => v.source === "legacy-nondefault")
        .length,
      unknown: values.filter((v) => v.value === null).length,
      explicitUnknown: values.filter(
        (v) => v.source === "explicit-check-in" && v.value === null,
      ).length,
      unanswered: values.filter((v) => v.source === "unknown").length,
      yes:
        q.kind === "flag"
          ? values.filter(
              (v) => v.source === "explicit-check-in" && v.value === true,
            ).length
          : null,
      no:
        q.kind === "flag"
          ? values.filter(
              (v) => v.source === "explicit-check-in" && v.value === false,
            ).length
          : null,
      rating:
        q.kind === "rating"
          ? numeric(
              values.map((v) =>
                v.source === "explicit-check-in" && typeof v.value === "number"
                  ? v.value
                  : null,
              ),
            )
          : null,
    };
  });
  return {
    period: {
      days,
      start: dates[0],
      end: dates.at(-1)!,
      timeZone: fmt.resolvedOptions().timeZone,
      generatedAt: nowMs,
    },
    inventory: {
      datesWithSessions: buckets.size,
      datesWithoutSessions: days - buckets.size,
      representativeNights: reps.length,
      readySessions: sessions.filter((s) => s.status === "ready").length,
      interruptedSessions: sessions.filter((s) => s.status === "interrupted")
        .length,
      recordingSessions: sessions.filter((s) => s.status === "recording")
        .length,
      notRepresentative: sessions.length - reps.length,
      duplicateRows,
      invalidDateRows,
    },
    sessions,
    acousticGroups: [...acousticGroups.values()].map((g) => ({
      ...g,
      markersPerRecordedHour: (g.observedMarkers * 3600) / g.recordedSeconds,
    })),
    manual: { morning: manual("morning"), evening: manual("evening") },
    jsonWearable: {
      source: "json-unknown-device" as const,
      heartRate: {
        ...numeric(reps.map((r) => r.wearable.heartRate.mean)),
        measuredSeconds: reps.reduce(
          (s, r) => s + r.wearable.heartRate.count,
          0,
        ),
      },
      spo2: {
        ...numeric(reps.map((r) => r.wearable.spo2.mean)),
        measuredSeconds: reps.reduce((s, r) => s + r.wearable.spo2.count, 0),
      },
    },
    health: healthAggregate,
    symptoms,
    abpmNights: reps.filter((r) => r.abpm).length,
  };
}

export type ClinicianPeriodReport = ReturnType<typeof buildClinicianPeriod>;
