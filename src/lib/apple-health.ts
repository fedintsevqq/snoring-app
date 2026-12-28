import { invoke, isTauri } from "@tauri-apps/api/core";

export type HealthKitKind =
  | "heartRate"
  | "spo2"
  | "respiratoryRate"
  | "sleepStage"
  | "breathingDisturbances";
export type HealthKitSample = {
  kind: HealthKitKind;
  startMs: number;
  endMs: number;
  value: number | string;
  origin: "watch" | "other" | "unknown";
  source: "apple-health";
  clipped?: boolean;
};
export type HealthKitNightRequest = {
  startMs: number;
  endMs: number;
  confirmed: boolean;
  includeBreathingDisturbances?: boolean;
};
export type HealthKitNightResult = {
  state: "available" | "partial" | "empty_or_denied" | "unavailable" | "error";
  samples: HealthKitSample[];
  truncated: boolean;
  failedKinds: HealthKitKind[];
};
export type HealthKitBridge = {
  status: () => Promise<unknown>;
  read: (args: HealthKitNightRequest) => Promise<unknown>;
};

const KINDS: readonly HealthKitKind[] = [
  "heartRate",
  "spo2",
  "respiratoryRate",
  "sleepStage",
  "breathingDisturbances",
];
const STAGES = ["inBed", "asleep", "awake", "core", "deep", "rem"];
const MAX_SAMPLES_PER_KIND = 5000;
const MAX_NIGHT_MS = 24 * 3600_000;
const emptyResult = (
  state: HealthKitNightResult["state"],
): HealthKitNightResult => ({
  state,
  samples: [],
  truncated: false,
  failedKinds: [],
});
const record = (value: unknown): Record<string, unknown> | null =>
  value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
function isKind(value: unknown): value is HealthKitKind {
  return typeof value === "string" && KINDS.includes(value as HealthKitKind);
}
export function isNativeHealthKitPlatform() {
  return (
    isTauri() &&
    typeof navigator !== "undefined" &&
    (/iPhone|iPad|iPod/i.test(navigator.userAgent) ||
      (/MacIntel/i.test(navigator.platform) && navigator.maxTouchPoints > 1))
  );
}
const nativeHealthBridge: HealthKitBridge = {
  status: () => invoke("plugin:night-recorder|health_status"),
  read: (payload) => invoke("plugin:night-recorder|read_health", { payload }),
};

/** Availability only; never requests permissions or reads personal data. */
export async function healthKitAvailability(
  bridge?: HealthKitBridge,
): Promise<"available" | "unavailable"> {
  if (!bridge && !isNativeHealthKitPlatform()) return "unavailable";
  try {
    return record(await (bridge ?? nativeHealthBridge).status())?.state ===
      "available"
      ? "available"
      : "unavailable";
  } catch {
    return "unavailable";
  }
}

function validValue(
  kind: HealthKitKind,
  value: unknown,
): value is string | number {
  if (kind === "sleepStage")
    return typeof value === "string" && STAGES.includes(value);
  if (typeof value !== "number" || !Number.isFinite(value)) return false;
  switch (kind) {
    case "heartRate":
      return value > 0 && value <= 300;
    case "spo2":
      return value >= 0 && value <= 100;
    case "respiratoryRate":
      return value > 0 && value <= 120;
    // Apple nightly breathing-disturbance quantity is not AHI or an apnea count.
    case "breathingDisturbances":
      return value >= 0 && value <= 1_000_000;
  }
}

/** Call only from the user's explicit sync action for one selected recording.
 * Returns local observations; does not persist, upload, diagnose or poll.
 */
export async function syncHealthKitNight(
  args: HealthKitNightRequest,
  bridge?: HealthKitBridge,
): Promise<HealthKitNightResult> {
  if (
    args.confirmed !== true ||
    !Number.isSafeInteger(args.startMs) ||
    !Number.isSafeInteger(args.endMs) ||
    args.startMs <= 0 ||
    args.endMs <= args.startMs ||
    args.endMs - args.startMs > MAX_NIGHT_MS ||
    args.endMs > Date.now() + 300_000 ||
    (args.includeBreathingDisturbances !== undefined &&
      typeof args.includeBreathingDisturbances !== "boolean")
  )
    throw new Error(
      "Выберите одну завершённую ночь и подтвердите импорт Apple Health.",
    );
  if (!bridge && !isNativeHealthKitPlatform())
    return emptyResult("unavailable");
  try {
    const raw = record(await (bridge ?? nativeHealthBridge).read(args));
    if (!raw || !Array.isArray(raw.samples)) return emptyResult("error");
    if (
      raw.state === "unavailable" ||
      raw.state === "error" ||
      raw.state === "empty_or_denied"
    )
      return emptyResult(raw.state);
    if (raw.state !== "available" && raw.state !== "partial")
      return emptyResult("error");
    const samples: HealthKitSample[] = [];
    const counts = new Map<HealthKitKind, number>();
    const seen = new Set<string>();
    const requestedKinds = KINDS.filter(
      (kind) =>
        kind !== "breathingDisturbances" ||
        args.includeBreathingDisturbances === true,
    );
    const maxRows = MAX_SAMPLES_PER_KIND * requestedKinds.length;
    let invalid = raw.samples.length > maxRows;
    let truncated = raw.truncated === true || raw.samples.length > maxRows;
    for (const value of raw.samples.slice(0, maxRows)) {
      const row = record(value);
      if (
        !row ||
        !isKind(row.kind) ||
        !requestedKinds.includes(row.kind) ||
        typeof row.startMs !== "number" ||
        typeof row.endMs !== "number" ||
        !Number.isFinite(row.startMs) ||
        !Number.isFinite(row.endMs) ||
        row.startMs < args.startMs ||
        row.startMs >= args.endMs ||
        row.endMs > args.endMs ||
        row.endMs < row.startMs ||
        (row.kind === "sleepStage" && row.endMs <= row.startMs) ||
        row.source !== "apple-health" ||
        !validValue(row.kind, row.value) ||
        (row.origin !== "watch" &&
          row.origin !== "other" &&
          row.origin !== "unknown")
      ) {
        invalid = true;
        continue;
      }
      // HealthKit Date can carry fractional milliseconds. Preserve the exact
      // epoch and coarse origin; only identical normalized rows are duplicates.
      const normalized: HealthKitSample = {
        kind: row.kind,
        startMs: row.startMs,
        endMs: row.endMs,
        value: row.value,
        origin: row.origin,
        source: "apple-health",
        ...(row.clipped === true && row.kind === "sleepStage"
          ? { clipped: true }
          : {}),
      };
      const key = JSON.stringify(normalized);
      if (seen.has(key)) continue;
      if ((counts.get(row.kind) ?? 0) >= MAX_SAMPLES_PER_KIND) {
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
              .filter((kind) => requestedKinds.includes(kind)),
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
    return emptyResult("error");
  }
}
