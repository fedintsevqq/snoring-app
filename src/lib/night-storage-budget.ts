/** Pure advisory storage policy: does not access files, start/stop capture or remove data. */
const MIB = 1024 * 1024;
const MAX_SECONDS = 24 * 60 * 60;
const CHUNK_SECONDS = 60;
// Deliberate conservative operating margin, not an OS capacity guarantee.
export const STORAGE_VOLUME_RESERVE_BYTES = 128 * MIB;
export const STORAGE_ORIGIN_RESERVE_BYTES = 32 * MIB;
export type NightEncoding =
  "pcm16-mono16k" | "opus-16kbps" | "opus-24kbps" | "aac-24kbps";

const isCount = (value: number) => Number.isSafeInteger(value) && value >= 0;
const assertCount = (value: number, max = Number.MAX_SAFE_INTEGER) => {
  if (!isCount(value) || value > max)
    throw new RangeError("Invalid storage budget input");
};
const codecs = {
  "opus-16kbps": 16_000,
  "opus-24kbps": 24_000,
  "aac-24kbps": 24_000,
} as const;

/** Current native PCM uses contiguous 16 kHz mono PCM16, canonical 44-byte WAV per minute.
 *  Compressed codecs are *planning estimates* only, not available native recording modes.
 *  Bitrate/container overhead can vary; benchmark and measure actual bytes before activation. */
export function estimateNightAudioBytes(
  seconds: number,
  encoding: NightEncoding,
) {
  assertCount(seconds, MAX_SECONDS);
  if (encoding === "pcm16-mono16k") {
    const payloadBytes = seconds * 32_000;
    return {
      payloadBytes,
      audioBytes: payloadBytes + Math.ceil(seconds / CHUNK_SECONDS) * 44,
      isEstimate: false,
    };
  }
  const bitrate = codecs[encoding];
  if (typeof bitrate !== "number" || bitrate <= 0)
    throw new RangeError("Unsupported encoding estimate");
  const payloadBytes = (seconds * bitrate) / 8;
  return {
    payloadBytes,
    audioBytes: Math.ceil(payloadBytes * 1.2),
    isEstimate: true,
  };
}

export type NightStorageBudgetInput = {
  /** Independent measurements: do not add origin quota to physical volume free. */
  volumeFreeBytes: number | null;
  originQuotaBytes: number | null;
  originUsedBytes: number | null;
  capture: "native" | "browser";
  encoding: NightEncoding;
  targetSeconds: number;
  elapsedSeconds: number;
  /** Native complete + pending bytes, not just the last flushed minute. Browser capture is already in IDB. */
  capturedBytes: number;
  /** Bytes already verified durably in IDB for this native session only. */
  stagedBytes: number;
};
export type NightStorageBudget = {
  level: "ok" | "warn" | "stop" | "unknown" | "complete";
  requiredVolumeBytes: number;
  requiredOriginBytes: number;
  minimumVolumeBytes: number;
  minimumOriginBytes: number;
  /** Additional safe seconds only if both measurements are known; never beyond requested duration. */
  maxAdditionalSeconds: number | null;
};
const available = (value: number | null) =>
  value !== null && isCount(value) ? value : null;
// IDB transaction/page/allocation overhead + WAV header, envelope and metadata reserve.
const importCost = (audioBytes: number) => Math.ceil(audioBytes * 1.1);

/** Calculate both pre-flight and rolling decisions. `stop` means preserve and stop gracefully
 * BEFORE another bounded segment rather than wait for ENOSPC. Unknown measurement is not proof
 * of adequate capacity; a known unsafe constraint still takes precedence. Never delete or
 * release the native original until the separate durable import verification has completed. */
export function evaluateNightStorageBudget(
  input: NightStorageBudgetInput,
): NightStorageBudget {
  const {
    capture,
    encoding,
    targetSeconds,
    elapsedSeconds,
    capturedBytes,
    stagedBytes,
  } = input;
  assertCount(targetSeconds, MAX_SECONDS);
  assertCount(elapsedSeconds, targetSeconds);
  // Max actual PCM length fits the bounded 24 h native protocol; invalid/stale counters fail closed.
  const maxAudio = estimateNightAudioBytes(
    MAX_SECONDS,
    "pcm16-mono16k",
  ).audioBytes;
  assertCount(capturedBytes, maxAudio);
  assertCount(stagedBytes, capturedBytes);
  if (capture !== "native" && capture !== "browser")
    throw new RangeError("Unsupported capture mode");
  if (capture === "browser" && stagedBytes !== 0)
    throw new RangeError("Unexpected native staging for browser session");
  const remaining = targetSeconds - elapsedSeconds;
  const volume = available(input.volumeFreeBytes);
  const quota = available(input.originQuotaBytes);
  const usage = available(input.originUsedBytes);
  const origin =
    quota === null || usage === null ? null : Math.max(0, quota - usage);
  const unimported = capture === "native" ? capturedBytes - stagedBytes : 0;
  const requirements = (seconds: number) => {
    const next = estimateNightAudioBytes(seconds, encoding).audioBytes;
    const idb = importCost(unimported + next);
    const device = idb + (capture === "native" ? next : 0);
    return {
      origin: idb + STORAGE_ORIGIN_RESERVE_BYTES,
      volume: device + STORAGE_VOLUME_RESERVE_BYTES,
    };
  };
  const minimum = requirements(Math.min(remaining, CHUNK_SECONDS));
  const desired = requirements(remaining);
  const exceeds = (required: ReturnType<typeof requirements>) =>
    (volume !== null && volume < required.volume) ||
    (origin !== null && origin < required.origin);
  let level: NightStorageBudget["level"];
  let max: number | null = null;
  if (volume !== null && origin !== null) {
    // Bounded monotonic integer search, not a floating-point bitrate guess.
    let lo = 0,
      hi = remaining;
    while (lo < hi) {
      const mid = Math.ceil((lo + hi) / 2);
      if (exceeds(requirements(mid))) hi = mid - 1;
      else lo = mid;
    }
    max = lo;
  }
  if (exceeds(minimum)) level = "stop";
  else if (remaining === 0) level = "complete";
  else if (exceeds(desired)) level = "warn";
  else if (volume === null || origin === null) level = "unknown";
  else level = "ok";
  return {
    level,
    requiredVolumeBytes: desired.volume,
    requiredOriginBytes: desired.origin,
    minimumVolumeBytes: minimum.volume,
    minimumOriginBytes: minimum.origin,
    maxAdditionalSeconds: max,
  };
}

/** Future opt-in retention review only. Existing Recording lacks pin/export receipt fields;
 * callers must never manufacture affirmative values for missing metadata. Removal of audio
 * while retaining the journal/ML metadata requires a separate storage schema and explicit
 * per-night approval. Existing removeRecording deletes both; it is NOT this plan's executor. */
export type NightRetentionRow = {
  id: string;
  endedAt: number;
  status: "ready" | "recording" | "interrupted";
  audioBytes: number;
  pinned?: boolean;
  recovered?: boolean;
  recoveryPending?: boolean;
  active?: boolean;
  unexportedMlData?: boolean;
  linkedAcousticProfile?: boolean;
  audioSha256?: string;
  metadataSha256?: string;
  archive?: {
    audioSha256: string;
    metadataSha256: string;
    audioBytes: number;
    verifiedExternalArchive: boolean;
  };
};
export type NightRetentionOptions = {
  enabled: boolean;
  now: number;
  minAgeDays: number;
  keepRecent: number;
  targetBytes: number;
};
export type NightRetentionReview = {
  candidateIds: string[];
  potentialAudioBytes: number;
};
const verifiedDigest = (value: string | undefined): value is string =>
  !!value && /^[a-f0-9]{64}$/.test(value);

/** An opt-in suggestion only: oldest eligible recordings first; no mutation/deletion or automatic execution. */
export function suggestRetentionReview(
  rows: readonly NightRetentionRow[],
  options: NightRetentionOptions,
): NightRetentionReview {
  const result: NightRetentionReview = {
    candidateIds: [],
    potentialAudioBytes: 0,
  };
  if (options.enabled !== true) return result;
  const { now, minAgeDays, keepRecent, targetBytes } = options;
  assertCount(now);
  assertCount(minAgeDays, 36500);
  assertCount(keepRecent);
  assertCount(targetBytes);
  if (keepRecent < 1 || minAgeDays < 1)
    throw new RangeError(
      "Retention must preserve at least one recent night and one day",
    );
  if (!targetBytes) return result;
  const counts = new Map<string, number>();
  for (const row of rows) counts.set(row.id, (counts.get(row.id) ?? 0) + 1);
  const ordered = rows
    .filter((row) => !!row.id && isCount(row.endedAt) && row.endedAt <= now)
    .sort((a, b) => b.endedAt - a.endedAt || a.id.localeCompare(b.id));
  // Recent IDs are protected irrespective of their status, even if duplicates or already backed up.
  const recent = new Set(ordered.map((row) => row.id));
  const keep = new Set([...recent].slice(0, keepRecent));
  const cutoff = now - minAgeDays * 86400_000;
  for (const row of ordered.reverse()) {
    const a = row.archive;
    if (
      counts.get(row.id) !== 1 ||
      keep.has(row.id) ||
      row.endedAt > cutoff ||
      row.status !== "ready" ||
      row.active !== false ||
      row.pinned !== false ||
      row.recovered !== false ||
      row.recoveryPending !== false ||
      row.unexportedMlData !== false ||
      row.linkedAcousticProfile !== false ||
      !isCount(row.audioBytes) ||
      !row.audioBytes ||
      !verifiedDigest(row.audioSha256) ||
      !verifiedDigest(row.metadataSha256) ||
      a?.verifiedExternalArchive !== true ||
      a.audioSha256 !== row.audioSha256 ||
      a.metadataSha256 !== row.metadataSha256 ||
      a.audioBytes !== row.audioBytes ||
      !Number.isSafeInteger(result.potentialAudioBytes + row.audioBytes)
    )
      continue;
    result.candidateIds.push(row.id);
    result.potentialAudioBytes += row.audioBytes;
    if (result.potentialAudioBytes >= targetBytes) break;
  }
  return result;
}
