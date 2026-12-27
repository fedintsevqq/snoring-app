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
    !Number.isFinite(args.startMs) ||
    !Number.isFinite(args.endMs) ||
    args.startMs <= 0 ||
    args.endMs <= args.startMs ||
    args.endMs - args.startMs > MAX_NIGHT_MS ||
    args.endMs > Date.now() + 300_000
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
    let invalid = false;
    for (const value of raw.samples) {
      const row = record(value);
      if (
        !row ||
        !isKind(row.kind) ||
        (row.kind === "breathingDisturbances" &&
          args.includeBreathingDisturbances !== true) ||
        typeof row.startMs !== "number" ||
        typeof row.endMs !== "number" ||
        !Number.isFinite(row.startMs) ||
        !Number.isFinite(row.endMs) ||
        row.startMs < args.startMs ||
        row.endMs > args.endMs ||
        row.endMs < row.startMs ||
        row.source !== "apple-health" ||
        !validValue(row.kind, row.value) ||
        (row.origin !== "watch" &&
          row.origin !== "other" &&
          row.origin !== "unknown") ||
        (counts.get(row.kind) ?? 0) >= MAX_SAMPLES_PER_KIND
      ) {
        invalid = true;
        continue;
      }
      counts.set(row.kind, (counts.get(row.kind) ?? 0) + 1);
      samples.push({
        kind: row.kind,
        startMs: row.startMs,
        endMs: row.endMs,
        value: row.value,
        origin: row.origin,
        source: "apple-health",
        ...(row.clipped === true ? { clipped: true } : {}),
      });
    }
    const failedKinds = Array.isArray(raw.failedKinds)
      ? [...new Set(raw.failedKinds.filter(isKind))]
      : [];
    const truncated = raw.truncated === true;
    return {
      state: samples.length
        ? invalid || truncated || failedKinds.length || raw.state === "partial"
          ? "partial"
          : "available"
        : invalid || failedKinds.length || raw.state === "partial"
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
