/** Pure local personal observations. No I/O, no storage migration, no diagnosis, no causal statements. */
import type { Recording } from "./recordings";
import type { HealthDeviceImport } from "./health-device-sync";
import { normalizeCheckIn } from "./morning-check-in";

export const METRICS = [
  "recordedHours",
  "candidateMarkersPerRecordedHour",
  "restedRating",
  "observedWatchPulse",
] as const;
export type Metric = (typeof METRICS)[number];
export const HABITS = [
  "alcohol",
  "caffeine",
  "lateMeal",
  "congestion",
  "nicotine",
  "eveningExercise",
] as const;
export type Habit = (typeof HABITS)[number];
export type ConfirmedDiary = {
  recordingId: string;
  // Only derive from an explicit confirmation; normalized legacy booleans and
  // rested=3 are defaults, not observations. Do not infer false from absence.
  evidenceVersion: "diary-confirmed-v1";
  confirmedHabit: Partial<Record<Habit, boolean>>;
  confirmedRested?: number;
  confirmedAt?: number;
};
/** Strict projection of the separately versioned explicit check-in. No
 * legacy diary booleans, default rating, private notes or unknown fields. */
export function confirmedDiaryFromObservationsV1(
  recordingId: string,
  raw: unknown,
): ConfirmedDiary | undefined {
  const entry = normalizeCheckIn(raw, recordingId);
  if (!recordingId || !entry) return undefined;
  const confirmedHabit: Partial<Record<Habit, boolean>> = {};
  for (const key of HABITS) {
    const answer = entry.answers[key];
    if (typeof answer === "boolean") confirmedHabit[key] = answer;
  }
  const rested = entry.answers.rested;
  return {
    recordingId,
    evidenceVersion: "diary-confirmed-v1",
    confirmedHabit,
    confirmedAt: entry.updatedAt,
    ...(typeof rested === "number" ? { confirmedRested: rested } : {}),
  };
}
export type NightInput = {
  recording: Pick<
    Recording,
    | "id"
    | "startedAt"
    | "endedAt"
    | "duration"
    | "status"
    | "recoveryPending"
    | "audioClockDiscontinuous"
    | "bedroomMode"
    | "snoreAnalysisStatus"
    | "snoreAnalysisCoverage"
    | "snoreAnalysisModelVersion"
    | "snoreEvents"
  >;
  diary?: ConfirmedDiary;
  health?: readonly HealthDeviceImport[];
};
export type Reason =
  | "no-recording"
  | "duplicate-id"
  | "multiple-recordings-same-day"
  | "ineligible-recording"
  | "analysis-unavailable"
  | "mixed-bedroom"
  | "unknown-model"
  | "invalid-events"
  | "unconfirmed-diary"
  | "unavailable-watch-observations"
  | "unverified-device-provenance"
  | "different-provenance"
  | "habit-unconfirmed"
  | "habit-not-as-planned";
export type Observation = {
  nightId: string;
  localDate: string;
  metric: Metric;
  value: number;
  unit: string;
  provenance: string;
  evidence: Readonly<Record<string, number | string | boolean>>;
};
export type Missing = { date: string; reason: Reason; nightIds: string[] };
const DAY = 86_400_000;
const MIN_SECONDS = 2 * 3600;
const KNOWN_MODEL = new Set([
  "v6.2",
  "v5-clinical",
  "approved-snore-head-v4",
  "yamnet-audioset-fallback",
]);
const LABELS: Record<Metric, string> = {
  recordedHours: "Часы записи",
  candidateMarkersPerRecordedHour:
    "Отметки предполагаемых звуков на час записи",
  restedRating: "Самооценка бодрости по дневнику (1–5)",
  observedWatchPulse: "Медиана наблюдений пульса часов (уд/мин)",
};
export const DISCLAIMER =
  "Личные описательные наблюдения по доступным данным. Не диагностика, не оценка риска и не доказательство причинно-следственной связи. Часы записи не равны времени сна; отметки модели не равны подтверждённому храпу.";
const finite = (n: unknown): n is number =>
  typeof n === "number" && Number.isFinite(n);
function ordinal(date: string): number {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date))
    throw new RangeError("Expected YYYY-MM-DD");
  const ms = Date.parse(date + "T00:00:00Z");
  if (!finite(ms) || new Date(ms).toISOString().slice(0, 10) !== date)
    throw new RangeError("Invalid calendar date");
  return ms / DAY;
}
function dateAt(day: number): string {
  return new Date(day * DAY).toISOString().slice(0, 10);
}
export function nightLocalDate(startedAt: number, timeZone: string): string {
  if (!finite(startedAt) || !timeZone)
    throw new RangeError("Invalid timestamp or timezone");
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(new Date(startedAt));
  const part = (type: string) => parts.find((p) => p.type === type)?.value;
  const result = `${part("year")}-${part("month")}-${part("day")}`;
  ordinal(result);
  return result;
}
function eligible(r: NightInput["recording"], asOf: number) {
  return (
    r.status === "ready" &&
    !r.recoveryPending &&
    finite(r.duration) &&
    r.duration >= MIN_SECONDS &&
    r.duration <= DAY / 1000 &&
    finite(r.startedAt) &&
    r.startedAt > 0 &&
    finite(r.endedAt) &&
    r.endedAt <= asOf &&
    r.endedAt > r.startedAt &&
    !r.audioClockDiscontinuous &&
    Math.abs(r.endedAt - r.startedAt - r.duration * 1000) <= 10_000
  );
}
function validDiary(n: NightInput): ConfirmedDiary | undefined {
  const d = n.diary;
  return d?.recordingId === n.recording.id &&
    d.evidenceVersion === "diary-confirmed-v1"
    ? d
    : undefined;
}
function median(data: readonly number[]): number {
  const s = [...data].sort((a, b) => a - b),
    mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}
function quantile(data: readonly number[], q: number): number {
  const s = [...data].sort((a, b) => a - b),
    i = (s.length - 1) * q,
    lo = Math.floor(i),
    hi = Math.ceil(i);
  return s[lo] + (s[hi] - s[lo]) * (i - lo);
}
function summarize(data: readonly Observation[]) {
  const v = data.map((d) => d.value);
  return {
    median: median(v),
    q1: quantile(v, 0.25),
    q3: quantile(v, 0.75),
    n: v.length,
    observations: [...data],
  };
}
function watchPulse(n: NightInput): {
  value: number;
  provenance: string;
  evidence: Observation["evidence"];
} | null {
  // No mixing health sources/origins, no inferred resting/sleep heart rate.
  // If more than one eligible import is present, ask the learner to choose a source.
  const r = n.recording;
  const imports = (n.health ?? []).filter(
    (h) =>
      h.recordingId === r.id &&
      h.version === 1 &&
      h.state === "available" &&
      !h.truncated &&
      !h.window.approximate &&
      h.window.startMs === Math.floor(r.startedAt) &&
      h.window.endMs === Math.ceil(r.endedAt!) &&
      !h.failedKinds.includes("heartRate") &&
      (h.source === "apple-health" || h.source === "health-connect"),
  );
  if (imports.length !== 1) return null;
  const h = imports[0];
  const bins = new Map<number, number[]>(),
    seen = new Map<string, number>();
  for (const s of h.samples) {
    if (
      s.kind !== "heartRate" ||
      s.source !== h.source ||
      s.origin !== "watch" ||
      s.clipped ||
      !finite(s.value) ||
      s.value <= 0 ||
      s.value > 300 ||
      !finite(s.startMs) ||
      !finite(s.endMs) ||
      s.startMs < h.window.startMs ||
      s.endMs > h.window.endMs ||
      s.endMs < s.startMs
    )
      continue;
    const key = `${s.startMs}:${s.endMs}`;
    if (seen.has(key)) {
      if (seen.get(key) !== s.value) return null;
      continue;
    }
    seen.set(key, s.value);
    const hour = Math.floor((s.startMs - h.window.startMs) / 3600000);
    (bins.get(hour) ?? bins.set(hour, []).get(hour)!).push(s.value);
  }
  if (seen.size < 5 || bins.size < 3) return null;
  return {
    value: median([...bins.values()].map(median)),
    provenance: `health:${h.source}:watch:import-v${h.version}:hourly-median-v1`,
    evidence: {
      importedAt: h.importedAt,
      sampleCount: seen.size,
      observedHourlyBins: bins.size,
      windowStartMs: h.window.startMs,
      windowEndMs: h.window.endMs,
    },
  };
}
function metricFor(
  n: NightInput,
  date: string,
  metric: Metric,
  asOf: number,
): Observation | Reason {
  const r = n.recording;
  if (!eligible(r, asOf)) return "ineligible-recording";
  const base = { nightId: r.id, localDate: date, metric };
  switch (metric) {
    case "recordedHours":
      return {
        ...base,
        value: r.duration / 3600,
        unit: "ч записи",
        provenance: "local:recording-duration-v1",
        evidence: {
          durationSeconds: r.duration,
          startedAt: r.startedAt,
          endedAt: r.endedAt!,
        },
      };
    case "restedRating": {
      const d = validDiary(n);
      if (
        !d ||
        !Number.isInteger(d.confirmedRested) ||
        d.confirmedRested! < 1 ||
        d.confirmedRested! > 5
      )
        return "unconfirmed-diary";
      return {
        ...base,
        value: d.confirmedRested!,
        unit: "балл самоотчёта (1–5)",
        provenance: d.evidenceVersion,
        evidence: {
          explicitRating: d.confirmedRested!,
          ...(finite(d.confirmedAt) ? { confirmedAt: d.confirmedAt } : {}),
        },
      };
    }
    case "observedWatchPulse": {
      const p = watchPulse(n);
      return p
        ? { ...base, ...p, unit: "уд/мин" }
        : "unavailable-watch-observations";
    }
    case "candidateMarkersPerRecordedHour": {
      if (r.bedroomMode !== "solo") return "mixed-bedroom";
      if (
        r.snoreAnalysisStatus !== "ready" ||
        !finite(r.snoreAnalysisCoverage) ||
        r.snoreAnalysisCoverage < 0.95 ||
        r.snoreAnalysisCoverage > 1 ||
        !Array.isArray(r.snoreEvents)
      )
        return "analysis-unavailable";
      if (
        !r.snoreAnalysisModelVersion ||
        !KNOWN_MODEL.has(r.snoreAnalysisModelVersion)
      )
        return "unknown-model";
      const unique = new Map<string, string>();
      for (const e of r.snoreEvents) {
        if (
          typeof e.id !== "string" ||
          !e.id ||
          e.model !== r.snoreAnalysisModelVersion ||
          !finite(e.score) ||
          e.score < 0 ||
          e.score > 1 ||
          !finite(e.startSecond) ||
          !finite(e.endSecond) ||
          e.startSecond < 0 ||
          e.endSecond > r.duration ||
          e.endSecond <= e.startSecond
        )
          return "invalid-events";
        const signature = JSON.stringify([
          e.startSecond,
          e.endSecond,
          e.score,
          e.model,
        ]);
        const previous = unique.get(e.id);
        if (previous !== undefined && previous !== signature)
          return "invalid-events";
        unique.set(e.id, signature);
      }
      return {
        ...base,
        value: unique.size / (r.duration / 3600),
        unit: "отметок/ч записи",
        provenance: `acoustic:${r.snoreAnalysisModelVersion}:solo:raw-model-markers-v1`,
        evidence: {
          markerCount: unique.size,
          durationSeconds: r.duration,
          analysisCoverage: r.snoreAnalysisCoverage,
          modelVersion: r.snoreAnalysisModelVersion,
        },
      };
    }
  }
}
function index(nights: readonly NightInput[], timeZone: string, asOf: number) {
  // Reject ambiguous day/ID rather than cherry-picking the longest recording or
  // silently assigning duplicates several votes in a baseline.
  if (!finite(asOf) || asOf <= 0)
    throw new RangeError("Invalid reference timestamp");
  nightLocalDate(asOf, timeZone);
  const ids = new Map<string, number>(),
    dates = new Map<string, NightInput[]>();
  for (const n of nights) {
    const r = n.recording;
    if (
      typeof r.id !== "string" ||
      !r.id ||
      !finite(r.startedAt) ||
      r.startedAt <= 0 ||
      r.startedAt > asOf
    )
      continue;
    let key: string;
    try {
      key = nightLocalDate(r.startedAt, timeZone);
    } catch {
      continue;
    }
    ids.set(r.id, (ids.get(r.id) ?? 0) + 1);
    (dates.get(key) ?? dates.set(key, []).get(key)!).push(n);
  }
  return (date: string): NightInput | Missing => {
    const rows = dates.get(date) ?? [];
    const nightIds = [...new Set(rows.map((n) => n.recording.id))].sort();
    if (rows.length === 0) return { date, reason: "no-recording", nightIds };
    if (rows.some((n) => (ids.get(n.recording.id) ?? 0) > 1))
      return { date, reason: "duplicate-id", nightIds };
    if (rows.length !== 1)
      return { date, reason: "multiple-recordings-same-day", nightIds };
    return rows[0];
  };
}
function selectDay(
  resolve: ReturnType<typeof index>,
  date: string,
  metric: Metric,
  asOf: number,
): { row: NightInput; obs: Observation } | Missing {
  const row = resolve(date);
  if ("reason" in row) return row;
  const obs = metricFor(row, date, metric, asOf);
  return typeof obs === "string"
    ? { date, reason: obs, nightIds: [row.recording.id] }
    : { row, obs };
}
/** Separate per-night descriptive metric; only watch pulse is available without device identity. */
export function describeObservedNight(
  nights: readonly NightInput[],
  options: { metric: Metric; date: string; timeZone: string; asOf: number },
) {
  ordinal(options.date);
  const result = selectDay(
    index(nights, options.timeZone, options.asOf),
    options.date,
    options.metric,
    options.asOf,
  );
  return "reason" in result
    ? { observation: null, missing: result, disclaimer: DISCLAIMER }
    : { observation: result.obs, missing: null, disclaimer: DISCLAIMER };
}
/** Enumerate comparable measurement cohorts without looking at outcomes. */
export function comparableSources(
  nights: readonly NightInput[],
  options: { metric: Metric; timeZone: string; asOf: number },
) {
  if (options.metric === "observedWatchPulse") return [];
  const resolve = index(nights, options.timeZone, options.asOf),
    dates = new Set<string>(),
    cohorts = new Map<string, number>();
  for (const n of nights) {
    const start = n.recording.startedAt;
    if (!finite(start) || start <= 0 || start > options.asOf) continue;
    try {
      dates.add(nightLocalDate(start, options.timeZone));
    } catch {
      /* invalid timestamp */
    }
  }
  for (const date of dates) {
    const item = selectDay(resolve, date, options.metric, options.asOf);
    if (!("reason" in item))
      cohorts.set(
        item.obs.provenance,
        (cohorts.get(item.obs.provenance) ?? 0) + 1,
      );
  }
  return [...cohorts]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([provenance, n]) => ({ provenance, n }));
}
export function personalBaseline(
  nights: readonly NightInput[],
  options: {
    metric: Metric;
    targetDate: string;
    timeZone: string;
    asOf: number;
    priorDays?: number;
  },
) {
  const days = options.priorDays ?? 28;
  if (!Number.isInteger(days) || days < 7 || days > 90)
    throw new RangeError("Invalid personal baseline window");
  const targetDay = ordinal(options.targetDate),
    resolve = index(nights, options.timeZone, options.asOf);
  const target = selectDay(
    resolve,
    options.targetDate,
    options.metric,
    options.asOf,
  );
  const exclusions: Missing[] = [];
  const prior: Observation[] = [];
  if ("reason" in target)
    return {
      status: "insufficient" as const,
      metric: options.metric,
      label: LABELS[options.metric],
      target: null,
      baseline: null,
      difference: null,
      exclusions: [target],
      expectedPriorDays: days,
      disclaimer: DISCLAIMER,
    };
  // Current health bridges do not identify device/method or comparable wear
  // protocol. A provider and "watch" origin alone are insufficient to pool.
  if (options.metric === "observedWatchPulse")
    return {
      status: "insufficient" as const,
      metric: options.metric,
      label: LABELS[options.metric],
      target: target.obs,
      baseline: null,
      difference: null,
      exclusions: [
        {
          date: options.targetDate,
          reason: "unverified-device-provenance" as const,
          nightIds: [target.obs.nightId],
        },
      ],
      expectedPriorDays: days,
      disclaimer: DISCLAIMER,
    };
  for (let i = days; i > 0; i--) {
    const date = dateAt(targetDay - i),
      item = selectDay(resolve, date, options.metric, options.asOf);
    if ("reason" in item) {
      exclusions.push(item);
      continue;
    }
    if (item.obs.provenance !== target.obs.provenance) {
      exclusions.push({
        date,
        reason: "different-provenance",
        nightIds: [item.obs.nightId],
      });
      continue;
    }
    prior.push(item.obs);
  }
  // No confidence classification, no percentages around a near-zero baseline.
  const baseline = prior.length >= 7 ? summarize(prior) : null;
  return {
    status: baseline ? ("observed" as const) : ("insufficient" as const),
    metric: options.metric,
    label: LABELS[options.metric],
    target: target.obs,
    baseline,
    difference: baseline ? target.obs.value - baseline.median : null,
    observedPriorN: prior.length,
    eligiblePrior: prior,
    exclusions,
    expectedPriorDays: days,
    disclaimer: DISCLAIMER,
  };
}
export function habitBeforeAfter(
  nights: readonly NightInput[],
  options: {
    metric: Metric;
    habit: Habit;
    from: boolean;
    to: boolean;
    changeDate: string;
    periodDays: 7 | 14 | 21 | 28;
    timeZone: string;
    asOf: number;
    provenance: string;
  },
) {
  if (
    options.from === options.to ||
    ![7, 14, 21, 28].includes(options.periodDays) ||
    !options.provenance
  )
    throw new RangeError("Explicit change and provenance required");
  if (options.metric === "observedWatchPulse")
    return {
      status: "insufficient" as const,
      label: LABELS[options.metric],
      metric: options.metric,
      habit: options.habit,
      provenance: options.provenance,
      timeZone: options.timeZone,
      changeDate: options.changeDate,
      expectedPairs: options.periodDays,
      minimumPairs: Math.max(5, Math.ceil(options.periodDays * 0.7)),
      observedPairs: 0,
      before: null,
      after: null,
      pairedMedianDifference: null,
      pairs: [],
      exclusions: [
        {
          beforeDate: options.changeDate,
          afterDate: options.changeDate,
          reason: "unverified-device-provenance" as const,
          nightIds: [],
        },
      ],
      disclaimer: DISCLAIMER,
    };
  const cut = ordinal(options.changeDate),
    days = options.periodDays,
    resolve = index(nights, options.timeZone, options.asOf);
  if (ordinal(nightLocalDate(options.asOf, options.timeZone)) < cut + days - 1)
    throw new RangeError("After period not complete");
  const pairs: {
    before: Observation;
    after: Observation;
    difference: number;
    habit: { before: boolean; after: boolean };
  }[] = [];
  const exclusions: {
    beforeDate: string;
    afterDate: string;
    reason: Reason;
    nightIds: string[];
  }[] = [];
  for (let i = 0; i < days; i++) {
    const beforeDate = dateAt(cut - days + i),
      afterDate = dateAt(cut + i),
      b = selectDay(resolve, beforeDate, options.metric, options.asOf),
      a = selectDay(resolve, afterDate, options.metric, options.asOf);
    const omit = (reason: Reason, nightIds: string[]) =>
      exclusions.push({ beforeDate, afterDate, reason, nightIds });
    if ("reason" in b || "reason" in a) {
      const rejected = ("reason" in b ? b : a) as Missing;
      omit(rejected.reason, [
        ...("nightIds" in b ? b.nightIds : [b.obs.nightId]),
        ...("nightIds" in a ? a.nightIds : [a.obs.nightId]),
      ]);
      continue;
    }
    const ids = [b.obs.nightId, a.obs.nightId];
    if (
      b.obs.provenance !== options.provenance ||
      a.obs.provenance !== options.provenance
    ) {
      omit("different-provenance", ids);
      continue;
    }
    const bh = validDiary(b.row)?.confirmedHabit[options.habit],
      ah = validDiary(a.row)?.confirmedHabit[options.habit];
    if (typeof bh !== "boolean" || typeof ah !== "boolean") {
      omit("habit-unconfirmed", ids);
      continue;
    }
    if (bh !== options.from || ah !== options.to) {
      omit("habit-not-as-planned", ids);
      continue;
    }
    pairs.push({
      before: b.obs,
      after: a.obs,
      difference: a.obs.value - b.obs.value,
      habit: { before: bh, after: ah },
    });
  }
  const minimumPairs = Math.max(5, Math.ceil(days * 0.7));
  const enough = pairs.length >= minimumPairs;
  // Equal-length adjacent calendar windows; periodDays multiple of seven pairs
  // the same weekdays. A change of measurement is descriptive, not causal.
  return {
    status: enough ? ("observed" as const) : ("insufficient" as const),
    label: LABELS[options.metric],
    metric: options.metric,
    habit: options.habit,
    provenance: options.provenance,
    timeZone: options.timeZone,
    changeDate: options.changeDate,
    expectedPairs: days,
    minimumPairs,
    observedPairs: pairs.length,
    before: enough ? summarize(pairs.map((p) => p.before)) : null,
    after: enough ? summarize(pairs.map((p) => p.after)) : null,
    pairedMedianDifference: enough
      ? median(pairs.map((p) => p.difference))
      : null,
    pairs,
    exclusions,
    disclaimer: DISCLAIMER,
  };
}
