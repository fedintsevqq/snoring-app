import type { Recording } from "./recordings";
import {
  healthKitAvailability,
  isNativeHealthKitPlatform,
  syncHealthKitNight,
  type HealthKitSample,
} from "./apple-health";
import {
  healthConnectAvailability,
  isNativeHealthConnectPlatform,
  syncHealthConnectNight,
  type HealthConnectSample,
} from "./health-connect";

export type HealthDeviceSource = "apple-health" | "health-connect";
export type HealthDeviceObservation = HealthKitSample | HealthConnectSample;
export type HealthDeviceKind = HealthDeviceObservation["kind"];
export type HealthNightWindow = {
  startMs: number;
  endMs: number;
  approximate: boolean;
};
export type HealthDevicePreview = {
  version: 1;
  recordingId: string;
  source: HealthDeviceSource;
  window: HealthNightWindow;
  includeExtra: boolean;
  state: "available" | "partial";
  samples: HealthDeviceObservation[];
  failedKinds: HealthDeviceKind[];
  truncated: boolean;
};
export type HealthDeviceImport = HealthDevicePreview & { importedAt: number };
export type HealthDeviceSummary = {
  source: HealthDeviceSource;
  window: HealthNightWindow;
  importedAt: number;
  state: "available" | "partial";
  truncated: boolean;
  observationCount: number;
  counts: Partial<Record<HealthDeviceKind, number>>;
  missingKinds: HealthDeviceKind[];
  failedKinds: HealthDeviceKind[];
  originCounts: Record<HealthDeviceObservation["origin"], number>;
  firstMs: number;
  lastMs: number;
  numeric: Partial<
    Record<
      "heartRate" | "spo2" | "respiratoryRate" | "breathingDisturbances",
      { count: number; min: number; max: number; mean: number }
    >
  >;
  bloodPressure?: {
    count: number;
    systolic: { min: number; max: number };
    diastolic: { min: number; max: number };
  };
};
export type HealthDeviceProvider = {
  source: HealthDeviceSource;
  availability: () => Promise<"available" | "unavailable">;
  read: (window: HealthNightWindow, includeExtra: boolean) => Promise<unknown>;
};
export const HEALTH_SOURCES: readonly HealthDeviceSource[] = [
  "apple-health",
  "health-connect",
];
const BASE: readonly HealthDeviceKind[] = [
  "heartRate",
  "spo2",
  "respiratoryRate",
  "sleepStage",
];
const MAX_PER_KIND = 5000;
const finite = (value: unknown): value is number =>
  typeof value === "number" && Number.isFinite(value);
const object = (value: unknown): Record<string, unknown> | null =>
  value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
export function requestedHealthKinds(
  source: HealthDeviceSource,
  extra: boolean,
): HealthDeviceKind[] {
  return [
    ...BASE,
    ...(extra
      ? ([
          source === "apple-health" ? "breathingDisturbances" : "bloodPressure",
        ] as const)
      : []),
  ];
}
export function healthNightWindow(night: Recording): HealthNightWindow | null {
  if (
    night.status === "recording" ||
    night.recoveryPending ||
    !finite(night.startedAt) ||
    night.startedAt <= 0 ||
    !finite(night.duration) ||
    night.duration <= 0 ||
    night.duration > 86400
  )
    return null;
  const hasEnd = finite(night.endedAt);
  const startMs = Math.floor(night.startedAt);
  const endMs = Math.ceil(
    hasEnd ? night.endedAt! : night.startedAt + night.duration * 1000,
  );
  if (
    !Number.isSafeInteger(startMs) ||
    !Number.isSafeInteger(endMs) ||
    endMs <= startMs ||
    endMs - startMs > 86400000 ||
    endMs > Date.now() + 300000
  )
    return null;
  return {
    startMs,
    endMs,
    approximate:
      !hasEnd ||
      night.audioClockDiscontinuous === true ||
      Math.abs(endMs - startMs - night.duration * 1000) > 10_000,
  };
}
export function sameHealthNightWindow(
  a: HealthNightWindow,
  b: HealthNightWindow,
): boolean {
  return (
    a.startMs === b.startMs &&
    a.endMs === b.endMs &&
    a.approximate === b.approximate
  );
}
export function nativeHealthDeviceProvider(): HealthDeviceProvider | null {
  if (isNativeHealthKitPlatform())
    return {
      source: "apple-health",
      availability: () => healthKitAvailability(),
      read: (w, extra) =>
        syncHealthKitNight({
          startMs: w.startMs,
          endMs: w.endMs,
          confirmed: true,
          includeBreathingDisturbances: extra,
        }),
    };
  if (isNativeHealthConnectPlatform())
    return {
      source: "health-connect",
      availability: () => healthConnectAvailability(),
      read: (w, extra) =>
        syncHealthConnectNight({
          startMs: w.startMs,
          endMs: w.endMs,
          confirmed: true,
          includeBloodPressure: extra,
        }),
    };
  return null;
}
function normalizedObservation(
  raw: unknown,
  source: HealthDeviceSource,
  window: HealthNightWindow,
  kinds: HealthDeviceKind[],
): HealthDeviceObservation | null {
  const row = object(raw);
  if (
    !row ||
    row.source !== source ||
    typeof row.kind !== "string" ||
    !kinds.includes(row.kind as HealthDeviceKind) ||
    !finite(row.startMs) ||
    !finite(row.endMs) ||
    row.startMs < window.startMs ||
    row.startMs >= window.endMs ||
    row.endMs > window.endMs ||
    row.endMs < row.startMs ||
    !["watch", "other", "unknown"].includes(row.origin as string)
  )
    return null;
  const kind = row.kind as HealthDeviceKind;
  let value: HealthDeviceObservation["value"];
  if (kind === "sleepStage") {
    const stages =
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
      row.endMs <= row.startMs ||
      typeof row.value !== "string" ||
      !stages.includes(row.value)
    )
      return null;
    value = row.value;
  } else if (kind === "bloodPressure") {
    const pair = object(row.value);
    if (
      source !== "health-connect" ||
      !pair ||
      !finite(pair.systolic) ||
      !finite(pair.diastolic) ||
      pair.diastolic <= 0 ||
      pair.systolic <= pair.diastolic ||
      pair.systolic > 300 ||
      row.endMs !== row.startMs
    )
      return null;
    value = { systolic: pair.systolic, diastolic: pair.diastolic };
  } else {
    if (!finite(row.value)) return null;
    const limits =
      kind === "heartRate"
        ? [0, 300]
        : kind === "spo2"
          ? [0, 100]
          : kind === "respiratoryRate"
            ? [0, 120]
            : [0, 1_000_000];
    if (
      row.value < limits[0] ||
      row.value > limits[1] ||
      ((kind === "heartRate" || kind === "respiratoryRate") && row.value === 0)
    )
      return null;
    if (kind === "breathingDisturbances" && source !== "apple-health")
      return null;
    if (source === "health-connect" && row.endMs !== row.startMs) return null;
    value = row.value;
  }
  return {
    source,
    kind,
    startMs: row.startMs,
    endMs: row.endMs,
    value,
    origin: row.origin,
    ...(kind === "sleepStage" && row.clipped === true ? { clipped: true } : {}),
  } as HealthDeviceObservation;
}

/** Validate again at the trust boundary and strip any unexpected native metadata. */
export function makeHealthDevicePreview(
  night: Recording,
  source: HealthDeviceSource,
  result: unknown,
  includeExtra: boolean,
): HealthDevicePreview {
  const window = healthNightWindow(night),
    raw = object(result);
  if (
    !window ||
    !HEALTH_SOURCES.includes(source) ||
    typeof includeExtra !== "boolean" ||
    !raw ||
    (raw.state !== "available" && raw.state !== "partial") ||
    !Array.isArray(raw.samples)
  )
    throw new Error("Нет доступных наблюдений за выбранную ночь.");
  const kinds = requestedHealthKinds(source, includeExtra),
    count = new Map<HealthDeviceKind, number>(),
    seen = new Set<string>(),
    samples: HealthDeviceObservation[] = [];
  let invalid = raw.samples.length > MAX_PER_KIND * kinds.length,
    truncated = raw.truncated === true || invalid;
  for (const item of raw.samples.slice(0, MAX_PER_KIND * kinds.length)) {
    const row = normalizedObservation(item, source, window, kinds);
    if (!row) {
      invalid = true;
      continue;
    }
    const key = JSON.stringify(row);
    if (seen.has(key)) continue;
    if ((count.get(row.kind) ?? 0) >= MAX_PER_KIND) {
      truncated = true;
      continue;
    }
    seen.add(key);
    count.set(row.kind, (count.get(row.kind) ?? 0) + 1);
    samples.push(row);
  }
  if (!samples.length)
    throw new Error("Нет доступных наблюдений за выбранную ночь.");
  const failedKinds = kinds.filter(
    (k) => Array.isArray(raw.failedKinds) && raw.failedKinds.includes(k),
  );
  return {
    version: 1,
    recordingId: night.id,
    source,
    window,
    includeExtra,
    samples: samples.sort((a, b) => a.startMs - b.startMs || a.endMs - b.endMs),
    failedKinds,
    truncated,
    state:
      invalid || truncated || failedKinds.length || raw.state === "partial"
        ? "partial"
        : "available",
  };
}

export function normalizeStoredHealthDeviceImport(
  night: Recording,
  value: unknown,
  source: HealthDeviceSource,
): HealthDeviceImport | null {
  const row = object(value),
    window = healthNightWindow(night);
  if (
    !row ||
    !window ||
    row.version !== 1 ||
    row.recordingId !== night.id ||
    row.source !== source ||
    typeof row.includeExtra !== "boolean" ||
    !finite(row.importedAt) ||
    row.importedAt <= 0
  )
    return null;
  const savedWindow = object(row.window);
  if (
    !savedWindow ||
    !sameHealthNightWindow(window, savedWindow as HealthNightWindow)
  )
    return null;
  try {
    return {
      ...makeHealthDevicePreview(night, source, row, row.includeExtra),
      importedAt: row.importedAt,
    };
  } catch {
    return null;
  }
}

export function summarizeHealthDeviceImport(
  row: HealthDeviceImport,
): HealthDeviceSummary {
  const counts: HealthDeviceSummary["counts"] = {},
    numeric: HealthDeviceSummary["numeric"] = {};
  const originCounts = { watch: 0, other: 0, unknown: 0 };
  let firstMs = Infinity,
    lastMs = -Infinity;
  const bp: { systolic: number; diastolic: number }[] = [];
  for (const sample of row.samples) {
    counts[sample.kind] = (counts[sample.kind] ?? 0) + 1;
    originCounts[sample.origin]++;
    firstMs = Math.min(firstMs, sample.startMs);
    lastMs = Math.max(lastMs, sample.endMs);
    if (sample.kind === "bloodPressure" && typeof sample.value === "object")
      bp.push(sample.value);
    if (
      sample.kind !== "sleepStage" &&
      sample.kind !== "bloodPressure" &&
      typeof sample.value === "number"
    ) {
      const prior = numeric[sample.kind];
      const count = (prior?.count ?? 0) + 1;
      numeric[sample.kind] = {
        count,
        min: Math.min(prior?.min ?? sample.value, sample.value),
        max: Math.max(prior?.max ?? sample.value, sample.value),
        mean: (prior?.mean ?? 0) + (sample.value - (prior?.mean ?? 0)) / count,
      };
    }
  }
  const range = (values: number[]) => ({
    min: Math.min(...values),
    max: Math.max(...values),
  });
  return {
    source: row.source,
    window: row.window,
    importedAt: row.importedAt,
    state: row.state,
    truncated: row.truncated,
    observationCount: row.samples.length,
    counts,
    missingKinds: requestedHealthKinds(row.source, row.includeExtra).filter(
      (k) => !counts[k],
    ),
    failedKinds: row.failedKinds,
    originCounts,
    firstMs,
    lastMs,
    numeric,
    ...(bp.length
      ? {
          bloodPressure: {
            count: bp.length,
            systolic: range(bp.map((p) => p.systolic)),
            diastolic: range(bp.map((p) => p.diastolic)),
          },
        }
      : {}),
  };
}
