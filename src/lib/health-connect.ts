import { invoke, isTauri } from "@tauri-apps/api/core";

export type HealthConnectKind =
  "heartRate" | "spo2" | "respiratoryRate" | "sleepStage" | "bloodPressure";
export type HealthConnectBloodPressure = {
  systolic: number;
  diastolic: number;
};
export type HealthConnectSample = {
  kind: HealthConnectKind;
  startMs: number;
  endMs: number;
  value: number | string | HealthConnectBloodPressure;
  source: "health-connect";
  origin: "watch" | "other" | "unknown";
  clipped?: boolean;
};
export type HealthConnectNightRequest = {
  startMs: number;
  endMs: number;
  confirmed: boolean;
  includeBloodPressure?: boolean;
};
export type HealthConnectNightResult = {
  state: "available" | "partial" | "empty_or_denied" | "unavailable" | "error";
  samples: HealthConnectSample[];
  truncated: boolean;
  failedKinds: HealthConnectKind[];
};
export type HealthConnectBridge = {
  status: () => Promise<unknown>;
  read: (request: HealthConnectNightRequest) => Promise<unknown>;
};
const KINDS: readonly HealthConnectKind[] = [
  "heartRate",
  "spo2",
  "respiratoryRate",
  "sleepStage",
  "bloodPressure",
];
const STAGES = new Set([
  "unknown",
  "awake",
  "asleep",
  "light",
  "deep",
  "rem",
  "outOfBed",
  "awakeInBed",
]);
const LIMIT = 5000;
const record = (v: unknown): Record<string, unknown> | null =>
  v !== null && typeof v === "object" && !Array.isArray(v)
    ? (v as Record<string, unknown>)
    : null;
const isKind = (v: unknown): v is HealthConnectKind =>
  typeof v === "string" && KINDS.includes(v as HealthConnectKind);
const finite = (v: unknown): v is number =>
  typeof v === "number" && Number.isFinite(v);
const empty = (
  state: HealthConnectNightResult["state"],
): HealthConnectNightResult => ({
  state,
  samples: [],
  truncated: false,
  failedKinds: [],
});
export function isNativeHealthConnectPlatform() {
  return (
    isTauri() &&
    typeof navigator !== "undefined" &&
    /Android/i.test(navigator.userAgent)
  );
}
const nativeBridge: HealthConnectBridge = {
  status: () => invoke("plugin:night-recorder|health_connect_status"),
  read: (payload) =>
    invoke("plugin:night-recorder|read_health_connect", { payload }),
};
/** Availability does not prompt, request permissions or read wearable records. */
export async function healthConnectAvailability(
  bridge?: HealthConnectBridge,
): Promise<"available" | "unavailable"> {
  if (!bridge && !isNativeHealthConnectPlatform()) return "unavailable";
  try {
    return record(await (bridge ?? nativeBridge).status())?.state ===
      "available"
      ? "available"
      : "unavailable";
  } catch {
    return "unavailable";
  }
}
function normalizeValue(
  kind: HealthConnectKind,
  value: unknown,
): HealthConnectSample["value"] | null {
  if (kind === "sleepStage")
    return typeof value === "string" && STAGES.has(value) ? value : null;
  if (kind === "bloodPressure") {
    const pair = record(value);
    if (
      !pair ||
      Object.keys(pair).sort().join(",") !== "diastolic,systolic" ||
      !finite(pair.systolic) ||
      !finite(pair.diastolic) ||
      pair.systolic <= pair.diastolic ||
      pair.systolic > 300 ||
      pair.diastolic <= 0
    )
      return null;
    return { systolic: pair.systolic, diastolic: pair.diastolic };
  }
  if (!finite(value)) return null;
  if (kind === "heartRate") return value > 0 && value <= 300 ? value : null;
  if (kind === "spo2") return value >= 0 && value <= 100 ? value : null;
  return value > 0 && value <= 120 ? value : null;
}
/** Explicit selected-night read only. The caller must preview before persisting.
 * No cloud/provider APIs, background polling, or Health Connect writes.
 */
export async function syncHealthConnectNight(
  request: HealthConnectNightRequest,
  bridge?: HealthConnectBridge,
): Promise<HealthConnectNightResult> {
  if (
    request.confirmed !== true ||
    !Number.isSafeInteger(request.startMs) ||
    !Number.isSafeInteger(request.endMs) ||
    request.startMs <= 0 ||
    request.endMs <= request.startMs ||
    request.endMs - request.startMs > 86400000 ||
    request.endMs > Date.now() + 300000 ||
    (request.includeBloodPressure !== undefined &&
      typeof request.includeBloodPressure !== "boolean")
  )
    throw new Error(
      "Выберите одну завершённую ночь и подтвердите чтение Health Connect.",
    );
  if (!bridge && !isNativeHealthConnectPlatform()) return empty("unavailable");
  try {
    const raw = record(await (bridge ?? nativeBridge).read(request));
    if (!raw || !Array.isArray(raw.samples)) return empty("error");
    if (
      raw.state === "unavailable" ||
      raw.state === "empty_or_denied" ||
      raw.state === "error"
    )
      return empty(raw.state);
    if (raw.state !== "available" && raw.state !== "partial")
      return empty("error");
    const samples: HealthConnectSample[] = [];
    const counts = new Map<HealthConnectKind, number>();
    const seen = new Set<string>();
    const maxRows = LIMIT * KINDS.length;
    let invalid = raw.samples.length > maxRows;
    let truncated = raw.truncated === true || raw.samples.length > maxRows;
    for (const item of raw.samples.slice(0, maxRows)) {
      const row = record(item);
      if (
        !row ||
        !isKind(row.kind) ||
        (row.kind === "bloodPressure" &&
          request.includeBloodPressure !== true) ||
        !finite(row.startMs) ||
        !finite(row.endMs) ||
        !Number.isSafeInteger(row.startMs) ||
        !Number.isSafeInteger(row.endMs) ||
        row.startMs < request.startMs ||
        row.startMs >= request.endMs ||
        row.endMs > request.endMs ||
        (row.kind === "sleepStage"
          ? row.endMs <= row.startMs
          : row.endMs !== row.startMs) ||
        row.source !== "health-connect" ||
        (row.origin !== "watch" &&
          row.origin !== "other" &&
          row.origin !== "unknown")
      ) {
        invalid = true;
        continue;
      }
      const value = normalizeValue(row.kind, row.value);
      if (value === null) {
        invalid = true;
        continue;
      }
      const normalized: HealthConnectSample = {
        kind: row.kind,
        value,
        startMs: row.startMs,
        endMs: row.endMs,
        source: "health-connect",
        origin: row.origin,
        ...(row.clipped === true && row.kind === "sleepStage"
          ? { clipped: true }
          : {}),
      };
      const key = JSON.stringify(normalized);
      if (seen.has(key)) continue;
      if ((counts.get(row.kind) ?? 0) >= LIMIT) {
        truncated = true;
        continue;
      }
      seen.add(key);
      counts.set(row.kind, (counts.get(row.kind) ?? 0) + 1);
      samples.push(normalized);
    }
    const failedKinds = Array.isArray(raw.failedKinds)
      ? [
          ...new Set(
            raw.failedKinds
              .filter(isKind)
              .filter(
                (k) =>
                  k !== "bloodPressure" ||
                  request.includeBloodPressure === true,
              ),
          ),
        ]
      : [];
    const partial =
      invalid || truncated || failedKinds.length > 0 || raw.state === "partial";
    return {
      state: samples.length
        ? partial
          ? "partial"
          : "available"
        : partial
          ? "error"
          : "empty_or_denied",
      samples: samples.sort(
        (a, b) => a.startMs - b.startMs || a.endMs - b.endMs,
      ),
      truncated,
      failedKinds,
    };
  } catch {
    return empty("error");
  }
}
