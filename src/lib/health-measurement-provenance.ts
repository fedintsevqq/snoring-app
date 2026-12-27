/** Experimental schema only. No acquisition, diagnosis, persistence or health score. */
const sources = [
  "apple-health",
  "health-connect",
  "ble",
  "file",
  "manual",
  "camera",
] as const;
const origins = ["watch", "other", "unknown"] as const;
const methods = ["ecg-rr", "ppg-prv", "wearable-reported", "unknown"] as const;
const positions = ["seated", "supine", "standing", "side", "unknown"] as const;
const protocols = ["resting", "sleep", "activity", "unknown"] as const;
const qualities = ["good", "poor", "unknown"] as const;
const variability = ["rmssd", "sdnn"] as const;
type Metric =
  "heartRate" | "spo2" | "respiratoryRate" | (typeof variability)[number];
type Scalar = number;
const units: Record<Metric, "bpm" | "percent" | "breaths/min" | "ms"> = {
  heartRate: "bpm",
  spo2: "percent",
  respiratoryRate: "breaths/min",
  rmssd: "ms",
  sdnn: "ms",
};
type Source = (typeof sources)[number];
type Method = (typeof methods)[number];
type Position = (typeof positions)[number];
type Protocol = (typeof protocols)[number];
type Quality = (typeof qualities)[number];
export type Observation = Readonly<{
  source: Source;
  origin: (typeof origins)[number];
  sourceRecordId: string | null;
  deviceKey: string | null;
  metric: Metric;
  unit: (typeof units)[Metric];
  value: Scalar;
  method: Method;
  startMs: number | null;
  endMs: number | null;
  offsetMinutes: number | null;
  receivedAtMs: number | null;
  durationMs: number | null;
  position: Position;
  protocol: Protocol;
  quality: Quality;
  artifactFraction: number | null;
}>;
const obj = (v: unknown): Record<string, unknown> | null =>
  v !== null && typeof v === "object" && !Array.isArray(v)
    ? (v as Record<string, unknown>)
    : null;
const member = <T extends string>(v: unknown, values: readonly T[]): v is T =>
  typeof v === "string" && (values as readonly string[]).includes(v);
const finite = (v: unknown): v is number =>
  typeof v === "number" && Number.isFinite(v);
const safeInteger = (v: unknown): v is number =>
  finite(v) && Number.isSafeInteger(v);
const has = (v: unknown) => v !== undefined && v !== null;
const epoch = (v: unknown): v is number =>
  safeInteger(v) && v > 0 && v <= 8.64e15;
const boundedKey = (v: unknown): v is string =>
  typeof v === "string" &&
  v.length > 0 &&
  v.length <= 128 &&
  /^[a-zA-Z0-9._:-]+$/.test(v);
const validMetric = (v: unknown): v is Metric =>
  typeof v === "string" && Object.hasOwn(units, v);
const isVariability = (v: Metric) => member(v, variability);
export function normalizeObservation(raw: unknown): Observation | null {
  const row = obj(raw);
  if (
    !row ||
    !member(row.source, sources) ||
    !validMetric(row.metric) ||
    row.unit !== units[row.metric] ||
    !finite(row.value) ||
    row.value < 0
  )
    return null;
  if (
    (row.metric === "heartRate" && (row.value <= 0 || row.value > 300)) ||
    (row.metric === "spo2" && row.value > 100) ||
    (row.metric === "respiratoryRate" && (row.value <= 0 || row.value > 120))
  )
    return null;
  if (has(row.method) && !member(row.method, methods)) return null;
  const method = member(row.method, methods) ? row.method : "unknown";
  if (isVariability(row.metric) && method === "unknown") return null;
  // No evidence that this adapter knows a device's sensor method: caller must supply it from an explicit contract.
  for (const key of ["startMs", "endMs", "receivedAtMs"] as const)
    if (has(row[key]) && !epoch(row[key])) return null;
  const startMs = epoch(row.startMs) ? row.startMs : null,
    endMs = epoch(row.endMs) ? row.endMs : null;
  if (startMs !== null && endMs !== null && endMs < startMs) return null;
  if (
    has(row.offsetMinutes) &&
    (!safeInteger(row.offsetMinutes) || Math.abs(row.offsetMinutes) > 840)
  )
    return null;
  if (
    has(row.durationMs) &&
    (!safeInteger(row.durationMs) ||
      row.durationMs < 0 ||
      row.durationMs > 86400000)
  )
    return null;
  const durationMs = safeInteger(row.durationMs) ? row.durationMs : null;
  if (
    durationMs !== null &&
    startMs !== null &&
    endMs !== null &&
    durationMs > endMs - startMs
  )
    return null;
  if (
    has(row.artifactFraction) &&
    (!finite(row.artifactFraction) ||
      row.artifactFraction < 0 ||
      row.artifactFraction > 1)
  )
    return null;
  if (
    (has(row.deviceKey) && !boundedKey(row.deviceKey)) ||
    (has(row.sourceRecordId) && !boundedKey(row.sourceRecordId))
  )
    return null;
  if (
    (has(row.position) && !member(row.position, positions)) ||
    (has(row.protocol) && !member(row.protocol, protocols)) ||
    (has(row.quality) && !member(row.quality, qualities))
  )
    return null;
  if (has(row.origin) && !member(row.origin, origins)) return null;
  return Object.freeze({
    source: row.source,
    origin: member(row.origin, origins) ? row.origin : "unknown",
    metric: row.metric,
    unit: units[row.metric],
    value: row.value,
    method,
    startMs,
    endMs,
    sourceRecordId: boundedKey(row.sourceRecordId) ? row.sourceRecordId : null,
    deviceKey: boundedKey(row.deviceKey) ? row.deviceKey : null,
    receivedAtMs: epoch(row.receivedAtMs) ? row.receivedAtMs : null,
    offsetMinutes: safeInteger(row.offsetMinutes) ? row.offsetMinutes : null,
    durationMs,
    position: member(row.position, positions) ? row.position : "unknown",
    protocol: member(row.protocol, protocols) ? row.protocol : "unknown",
    quality: member(row.quality, qualities) ? row.quality : "unknown",
    artifactFraction: finite(row.artifactFraction)
      ? row.artifactFraction
      : null,
  });
}
/** Caller must supply observations from ONE local person/profile. Policy is conservative QA eligibility,
 * NOT clinical validated cutoffs. No pooling different durations, methods, sources or conditions. */
export function comparableCohortKey(o: Observation): string | null {
  if (
    !isVariability(o.metric) ||
    o.deviceKey === null ||
    o.startMs === null ||
    o.endMs === null ||
    o.method === "unknown" ||
    o.quality !== "good" ||
    o.position === "unknown" ||
    o.protocol === "unknown" ||
    o.durationMs === null ||
    o.durationMs < 300000 ||
    o.artifactFraction === null ||
    o.artifactFraction > 0.05 ||
    o.endMs - o.startMs < o.durationMs
  )
    return null;
  return JSON.stringify([
    o.source,
    o.deviceKey,
    o.metric,
    o.unit,
    o.method,
    o.durationMs,
    o.position,
    o.protocol,
  ]);
}
/** Remove only repeats with explicit same source record/device/time and exact observation. Keep conflicts
 * and missing-identity rows for review; do not merge coincident measurements from separate sources. */
export function deduplicateObservations(
  rows: readonly Observation[],
): Observation[] {
  const seen = new Set<string>();
  return rows.filter((x) => {
    if (
      x.sourceRecordId === null ||
      x.deviceKey === null ||
      x.startMs === null ||
      x.endMs === null
    )
      return true;
    const k = JSON.stringify(x);
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}

/** Display measured method, not implied diagnosis. */
export function measurementLabel(o: Observation): string {
  if (!isVariability(o.metric)) return o.metric;
  const metric = o.metric.toUpperCase();
  switch (o.method) {
    case "ecg-rr":
      return `ECG-derived HRV (${metric})`;
    case "ppg-prv":
      return `PPG-derived PRV (${metric})`;
    case "wearable-reported":
      return `Wearable-reported HRV (${metric})`;
    default:
      return `Unknown method (${metric})`;
  }
}

/** Existing health bridges report only typed scalar values, time, source and origin.
 * Do not infer sensor, quality, duration, posture or HRV from pulse readings.
 * Sleep stages, blood pressure pairs and provider-specific indices have their own adapters. */
export function normalizeImportedObservation(raw: unknown): Observation | null {
  const row = obj(raw);
  if (
    !row ||
    (row.source !== "apple-health" && row.source !== "health-connect") ||
    !member(row.kind, ["heartRate", "spo2", "respiratoryRate"] as const) ||
    !member(row.origin, origins) ||
    !epoch(row.startMs) ||
    !epoch(row.endMs)
  )
    return null;
  return normalizeObservation({
    source: row.source,
    origin: row.origin,
    metric: row.kind,
    unit: units[row.kind],
    value: row.value,
    startMs: row.startMs,
    endMs: row.endMs,
  });
}
