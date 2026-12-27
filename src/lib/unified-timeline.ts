/** Local, read-only, no native/permission/network/DB call.
 * Device observations must come from the UI's explicitly loaded, confirmed
 * getHealthDeviceImports(selectedNight), never a provider preview. */
import type { Recording } from "./recordings";
import {
  getValidSnoreEvents,
  getValidRespiratoryAcousticEvents,
} from "./sleep-insights";
import type { HealthDeviceImport } from "./health-device-sync";
const HEALTH_SOURCES = ["apple-health", "health-connect"] as const;
import { isAbpmSession } from "./abpm";

export type VitalKind =
  "heartRate" | "spo2" | "respiratoryRate" | "bloodPressure" | "sleepStage";
export type Source =
  "apple-health" | "health-connect" | "manual-json" | "manual-abpm";
export type Origin = "watch" | "other" | "unknown";
export type Value = number | string | { systolic: number; diastolic: number };
export type VitalObservation = {
  startMs: number;
  endMs: number;
  value: Value;
  clipped: boolean;
};
export type VitalLane = {
  source: Source;
  origin: Origin;
  kind: VitalKind;
  unit: "bpm" | "%" | "breaths/min" | "mmHg" | "stage";
  observations: VitalObservation[];
  quality: "unknown";
  deviceIdentity: null;
  conflictingSameInstant: boolean;
  availability: "observed" | "partial";
};
export type AcousticMarker = {
  startSecond: number;
  endSecond: number;
  kind:
    | "model-snore"
    | "pause-like-transition"
    | "gasp-like-sound"
    | "other-respiratory-pattern"
    | "rhythm-cycle";
  model: string;
  score: number;
  clipped: boolean;
  sourceAttribution: "room" | "likely_user" | "user" | "partner" | "unknown";
  review?: "sounds_like_snore" | "other_sound";
};
export type UnifiedTimeline = {
  durationSeconds: number;
  window: { startMs: number; endMs: number; approximate: boolean } | null;
  alignment:
    "shared-approximate" | "separate-audio-clock" | "no-absolute-window";
  acoustic: AcousticMarker[];
  vitals: VitalLane[];
  sourceStates: Partial<
    Record<
      Source,
      | "not-imported"
      | "observed"
      | "partial"
      | "invalid"
      | "no-displayable-observations"
    >
  >;
  audioIsRoomObservation: true;
  partnerMode: boolean;
};
const time = (x: unknown): x is number =>
  typeof x === "number" &&
  Number.isSafeInteger(x) &&
  x > 0 &&
  x <= 8640000000000000;
const finite = (x: unknown): x is number =>
  typeof x === "number" && Number.isFinite(x);
const units: Record<VitalKind, VitalLane["unit"]> = {
  heartRate: "bpm",
  spo2: "%",
  respiratoryRate: "breaths/min",
  bloodPressure: "mmHg",
  sleepStage: "stage",
};
const kinds = new Set(Object.keys(units));
const safeModel = (x: unknown) =>
  typeof x === "string" && /^[a-zA-Z0-9._-]{1,80}$/.test(x)
    ? x
    : "unknown-model";
const stageNames: Record<string, string> = {
  inbed: "inBed",
  asleep: "asleep",
  awake: "awake",
  core: "core",
  deep: "deep",
  rem: "rem",
  light: "light",
  outofbed: "outOfBed",
  awakeinbed: "awakeInBed",
  unknown: "unknown",
};
const stage = (x: unknown) =>
  typeof x === "string" &&
  Object.prototype.hasOwnProperty.call(stageNames, x.trim().toLowerCase())
    ? stageNames[x.trim().toLowerCase()]
    : undefined;
const validNumeric = (kind: VitalKind, value: unknown): value is number =>
  finite(value) &&
  ((kind === "heartRate" && value > 0 && value <= 300) ||
    (kind === "spo2" && value > 0 && value <= 100) ||
    (kind === "respiratoryRate" && value > 0 && value <= 120));
const bp = (value: unknown): value is { systolic: number; diastolic: number } =>
  !!value &&
  typeof value === "object" &&
  finite((value as { systolic?: unknown }).systolic) &&
  finite((value as { diastolic?: unknown }).diastolic) &&
  (value as { diastolic: number }).diastolic > 0 &&
  (value as { systolic: number }).systolic >
    (value as { diastolic: number }).diastolic &&
  (value as { systolic: number }).systolic <= 300;
const attribution = (x: unknown): AcousticMarker["sourceAttribution"] =>
  x === "user" || x === "likely_user" || x === "partner" || x === "unknown"
    ? x
    : "room";

export function buildUnifiedTimeline(
  night: Recording,
  selectedImports: readonly HealthDeviceImport[] | null,
  asOfMs: number,
): UnifiedTimeline {
  const duration =
    finite(night.duration) && night.duration > 0 && night.duration <= 86400
      ? night.duration
      : 0;
  const result: UnifiedTimeline = {
    durationSeconds: duration,
    window: null,
    alignment: "no-absolute-window",
    acoustic: [],
    vitals: [],
    sourceStates: {},
    audioIsRoomObservation: true,
    partnerMode: night.bedroomMode === "partner",
  };
  if (!duration || night.status === "recording" || night.recoveryPending)
    return result;
  const acousticKeys = new Set<string>();
  const addAcoustic = (marker: AcousticMarker) => {
    const key = JSON.stringify(marker);
    if (!acousticKeys.has(key)) {
      acousticKeys.add(key);
      result.acoustic.push(marker);
    }
  };
  // Reuse product event filtering; copy only display metadata, not notes, IDs,
  // embeddings or user health. Existing AudioPeakTimeline owns clips/playback.
  const originalEvents = new Map(
    (night.snoreEvents ?? []).map((e) => [e.id, e]),
  );
  for (const event of getValidSnoreEvents({ ...night, duration })) {
    const kind = "model-snore" as const;
    const original = originalEvents.get(event.id);
    addAcoustic({
      kind,
      startSecond: event.startSecond,
      endSecond: event.endSecond,
      model: safeModel(event.model),
      score: event.score,
      clipped:
        original?.startSecond !== event.startSecond ||
        original?.endSecond !== event.endSecond,
      sourceAttribution: attribution(event.speakerLabel),
      ...(event.userReview === "sounds_like_snore" ||
      event.userReview === "other_sound"
        ? { review: event.userReview }
        : {}),
    });
  }
  const originalResp = new Map(
    (night.respiratoryAcousticEvents ?? []).map((e) => [e.id, e]),
  );
  for (const e of getValidRespiratoryAcousticEvents({ ...night, duration }))
    if (
      [
        "pause-like-transition",
        "gasp-like-sound",
        "other-respiratory-pattern",
        "rhythm-cycle",
      ].includes(e.kind)
    )
      addAcoustic({
        kind: e.kind,
        startSecond: e.startSecond,
        endSecond: e.endSecond,
        model: safeModel(e.model),
        score: e.score,
        clipped: originalResp.get(e.id)?.endSecond !== e.endSecond,
        sourceAttribution: "room",
      });
  result.acoustic.sort(
    (a, b) =>
      a.startSecond - b.startSecond ||
      a.endSecond - b.endSecond ||
      a.kind.localeCompare(b.kind),
  );
  if (!time(night.startedAt) || !time(asOfMs)) return result;
  const hasEnd = night.endedAt !== undefined;
  if (hasEnd && !time(night.endedAt)) return result;
  const startMs = night.startedAt,
    endMs = hasEnd ? night.endedAt! : Math.ceil(startMs + duration * 1000);
  if (
    !time(endMs) ||
    endMs <= startMs ||
    endMs - startMs > 86400000 ||
    endMs > asOfMs + 300000
  )
    return result;
  const approximate =
    !hasEnd ||
    night.status !== "ready" ||
    night.audioClockDiscontinuous === true ||
    Math.abs(endMs - startMs - duration * 1000) > 1000;
  result.window = { startMs, endMs, approximate };
  result.alignment = approximate
    ? "separate-audio-clock"
    : "shared-approximate"; // even continuous capture is not medical clock calibration
  const lanes = new Map<string, VitalLane>();
  const seen = new Map<string, Set<string>>();
  const atStart = new Map<string, Map<string, string>>();
  const append = (
    source: Source,
    origin: Origin,
    kind: VitalKind,
    a: number,
    b: number,
    value: Value,
    clipped = false,
  ) => {
    if (!time(a) || !time(b) || a < startMs || a >= endMs || b < a || b > endMs)
      return;
    if (kind === "bloodPressure" && (!bp(value) || a !== b)) return;
    if (kind === "sleepStage" && (typeof value !== "string" || !stage(value)))
      return;
    if (
      kind !== "bloodPressure" &&
      kind !== "sleepStage" &&
      !validNumeric(kind, value)
    )
      return;
    const clean =
      kind === "bloodPressure" && bp(value)
        ? { systolic: value.systolic, diastolic: value.diastolic }
        : value;
    const laneKey = `${source}/${origin}/${kind}`;
    let lane = lanes.get(laneKey);
    if (!lane) {
      lane = {
        source,
        origin,
        kind,
        unit: units[kind],
        observations: [],
        quality: "unknown",
        deviceIdentity: null,
        conflictingSameInstant: false,
        availability:
          result.sourceStates[source] === "partial" ? "partial" : "observed",
      };
      lanes.set(laneKey, lane);
      seen.set(laneKey, new Set());
      atStart.set(laneKey, new Map());
    }
    const val = JSON.stringify(clean),
      key = JSON.stringify([a, b, clean, clipped]);
    if (seen.get(laneKey)!.has(key)) return;
    const pointKey = `${a}/${b}`,
      prior = atStart.get(laneKey)!.get(pointKey);
    if (prior !== undefined && prior !== val)
      lane.conflictingSameInstant = true;
    atStart.get(laneKey)!.set(pointKey, val);
    seen.get(laneKey)!.add(key);
    lane.observations.push({ startMs: a, endMs: b, value: clean, clipped });
  };
  // A null input is not loaded/authorized, not a denied/no-health inference.
  if (selectedImports !== null) {
    for (const source of HEALTH_SOURCES) {
      const entries = selectedImports.filter((x) => x?.source === source);
      if (entries.length === 0) {
        result.sourceStates[source] = "not-imported";
        continue;
      }
      if (entries.length !== 1) {
        result.sourceStates[source] = "invalid";
        continue;
      }
      const verified = entries[0];
      // Same saved-window identity as health-device-sync, independent of the
      // stricter audio-overlay tolerance. No wall-clock reads in this model.
      const storedApproximate =
        !hasEnd ||
        night.audioClockDiscontinuous === true ||
        Math.abs(endMs - startMs - duration * 1000) > 10000;
      if (
        verified.version !== 1 ||
        verified.recordingId !== night.id ||
        !time(verified.importedAt) ||
        verified.importedAt > asOfMs + 300000 ||
        verified.window?.startMs !== startMs ||
        verified.window?.endMs !== endMs ||
        verified.window?.approximate !== storedApproximate ||
        typeof verified.includeExtra !== "boolean" ||
        !(verified.state === "available" || verified.state === "partial") ||
        !Array.isArray(verified.samples) ||
        verified.samples.length > 25000
      ) {
        result.sourceStates[source] = "invalid";
        continue;
      }
      result.sourceStates[source] =
        verified.state === "partial" || verified.truncated
          ? "partial"
          : "observed";
      for (const row of verified.samples) {
        if (
          !row ||
          row.source !== source ||
          !["watch", "other", "unknown"].includes(row.origin)
        ) {
          result.sourceStates[source] = "partial";
          continue;
        }
        if (!kinds.has(row.kind)) continue; // e.g. Apple's proprietary breathing disturbance metric is not a physiological lane
        const validStage =
          source === "apple-health"
            ? ["inBed", "asleep", "awake", "core", "deep", "rem"]
            : [
                "unknown",
                "awake",
                "asleep",
                "light",
                "deep",
                "rem",
                "outOfBed",
                "awakeInBed",
              ];
        if (
          !time(row.startMs) ||
          !time(row.endMs) ||
          row.startMs < startMs ||
          row.startMs >= endMs ||
          row.endMs < row.startMs ||
          row.endMs > endMs ||
          (row.kind === "sleepStage" &&
            (typeof row.value !== "string" ||
              !validStage.includes(row.value) ||
              row.endMs <= row.startMs)) ||
          (row.kind === "bloodPressure" &&
            (source !== "health-connect" ||
              !verified.includeExtra ||
              !bp(row.value) ||
              row.endMs !== row.startMs)) ||
          (row.kind !== "sleepStage" &&
            row.kind !== "bloodPressure" &&
            (!validNumeric(row.kind as VitalKind, row.value) ||
              (source === "health-connect" && row.startMs !== row.endMs)))
        ) {
          result.sourceStates[source] = "partial";
          continue;
        }
        append(
          source,
          row.origin,
          row.kind as VitalKind,
          row.startMs,
          row.endMs,
          row.value,
          row.clipped === true,
        );
      }
    }
  }
  // Already explicitly imported JSON/ABPM data. Source identity is unknown;
  // never infer that manual samples came from a watch or Apple Health.
  if (Array.isArray(night.biometrics) && night.biometrics.length) {
    result.sourceStates["manual-json"] = "observed";
    for (const row of night.biometrics.slice(0, 50000)) {
      if (!time(row?.timestamp)) continue;
      if (validNumeric("heartRate", row.heartRate))
        append(
          "manual-json",
          "unknown",
          "heartRate",
          row.timestamp,
          row.timestamp,
          row.heartRate,
        );
      if (validNumeric("spo2", row.spo2))
        append(
          "manual-json",
          "unknown",
          "spo2",
          row.timestamp,
          row.timestamp,
          row.spo2,
        );
      const s = stage(row.sleepStage);
      if (s)
        append(
          "manual-json",
          "unknown",
          "sleepStage",
          row.timestamp,
          row.timestamp,
          s,
        ); // a label at an instant, NOT an inferred stage interval
    }
    if (!Array.from(lanes.values()).some((x) => x.source === "manual-json"))
      result.sourceStates["manual-json"] = "invalid";
    else if (night.biometrics.length > 50000)
      result.sourceStates["manual-json"] = "partial";
  }
  if (night.abpm) {
    if (isAbpmSession(night.abpm, night)) {
      result.sourceStates["manual-abpm"] = "observed";
      for (const row of night.abpm.readings) {
        append(
          "manual-abpm",
          "unknown",
          "bloodPressure",
          row.timestamp,
          row.timestamp,
          { systolic: row.sys, diastolic: row.dia },
        );
        if (validNumeric("heartRate", row.hr))
          append(
            "manual-abpm",
            "unknown",
            "heartRate",
            row.timestamp,
            row.timestamp,
            row.hr,
          );
      }
    } else result.sourceStates["manual-abpm"] = "invalid";
  }
  for (const source of HEALTH_SOURCES)
    if (
      result.sourceStates[source] === "observed" &&
      !Array.from(lanes.values()).some((l) => l.source === source)
    )
      result.sourceStates[source] = "no-displayable-observations";
  result.vitals = Array.from(lanes.values()).map((lane) => ({
    ...lane,
    availability:
      result.sourceStates[lane.source] === "partial" ? "partial" : "observed",
    observations: lane.observations.sort(
      (a, b) => a.startMs - b.startMs || a.endMs - b.endMs,
    ),
  }));
  return result;
}

/** No interpolation, extrapolation or invented values. Point measurements are
 * included half-open; interval segments are visually clipped only to the zoom,
 * retaining the original observation unchanged even when their edges overlap. */
export function viewVitalLane(lane: VitalLane, startMs: number, endMs: number) {
  if (!time(startMs) || !time(endMs) || endMs <= startMs) return [];
  return lane.observations
    .filter((o) =>
      o.startMs === o.endMs
        ? o.startMs >= startMs && o.startMs < endMs
        : o.startMs < endMs && o.endMs > startMs,
    )
    .map((observation) => ({
      observation,
      displayStartMs: Math.max(startMs, observation.startMs),
      displayEndMs: Math.min(endMs, observation.endMs),
    }));
}
/** Caller chooses display zone, never reconstructs original device timezone. DST
 * duplicate local times are distinguished by UTC/offset in every accessible label. */
export function formatUnifiedInstant(ms: number, displayZone: string) {
  if (!time(ms) || !displayZone) return null;
  try {
    return {
      utc: new Date(ms).toISOString(),
      local: new Intl.DateTimeFormat("ru-RU", {
        timeZone: displayZone,
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
        hour: "2-digit",
        minute: "2-digit",
        second: "2-digit",
        timeZoneName: "shortOffset",
        hourCycle: "h23",
      }).format(ms),
      displayZone,
    };
  } catch {
    return null;
  }
}
