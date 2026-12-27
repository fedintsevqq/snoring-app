import { snoreAnalysisAttribution } from "./snore-analysis-attribution";

/** A descriptive passport of recorded audio and inference evidence; never a
 * sleep score, apnea diagnosis, medical signal-quality grade or hardware test. */
export type PassportSource =
  | "recording-metadata"
  | "native-pcm-metadata-check"
  | "stored-envelope"
  | "detector-window-counter"
  | "recorded-model-version"
  | "verified-part-manifest"
  | "verified-window-intervals"
  | "unknown";
export type QualityFact<T> = Readonly<{
  value: T | null;
  source: PassportSource;
}>;
export type CaptureStopReason =
  | "user-stop"
  | "insufficient-storage"
  | "microphone-revoked"
  | "interruption"
  | "capture-error";
export type QualityIssue =
  | "metadata-invalid"
  | "native-size-mismatch"
  | "recording-active"
  | "recording-interrupted"
  | "recovery-pending"
  | "clock-discontinuous"
  | "clock-unknown"
  | "chunk-audit-unavailable"
  | "chunk-audit-invalid"
  | "chunk-gap-confirmed"
  | "capture-status-conflict"
  | "analysis-unavailable"
  | "analysis-incomplete"
  | "analysis-unknown"
  | "coverage-invalid"
  | "analysis-metadata-conflict"
  | "analysis-intervals-unavailable"
  | "analysis-intervals-invalid"
  | "model-unknown"
  | "model-fallback"
  | "envelope-missing"
  | "envelope-partial"
  | "envelope-invalid"
  | "possible-full-scale-peak"
  | "rhythm-windows-unconfirmed"
  | "rhythm-window-too-short";

/** Optional future evidence from already verified local storage/inference.
 * These fields are NOT currently in Recording. The caller must supply only
 * evidence actually verified, not infer expected chunks from duration or
 * fill an absent stop reason from free-text notes. Identity checks ID, size and duration only, not a content hash. A future
 * verified caller must independently bind these facts to the immutable payload. */
export type QualityEvidence = Readonly<{
  capture?: Readonly<{
    source: "verified-part-manifest";
    recordingId: string;
    size: number;
    duration: number;
    expectedChunks: number | null;
    verifiedChunks: number;
    stopReason?: CaptureStopReason;
  }>;
  analysis?: Readonly<{
    source: "verified-window-intervals";
    recordingId: string;
    size: number;
    duration: number;
    modelVersion: string;
    intervals: readonly Readonly<{ startSecond: number; endSecond: number }>[];
  }>;
}>;
export type NightQualityPassport = Readonly<{
  capture: {
    status: QualityFact<"ready" | "interrupted" | "recording">;
    recordedSeconds: QualityFact<number>;
    savedBytes: QualityFact<number>;
    recoveryPending: QualityFact<boolean>;
    clock: QualityFact<"consistent" | "discontinuous">;
    expectedChunks: QualityFact<number>;
    verifiedChunks: QualityFact<number>;
    missingChunks: QualityFact<number>;
    stopReason: QualityFact<CaptureStopReason>;
  };
  analysis: {
    status: QualityFact<"ready" | "incomplete" | "unavailable">;
    windowCoverage: QualityFact<number>;
    analyzedSeconds: QualityFact<number>;
    model: QualityFact<{
      family: "ast" | "yamnet";
      version: string;
      fallback: boolean;
    }>;
    rhythmAvailable: QualityFact<boolean>;
  };
  envelope: {
    expectedBuckets: QualityFact<number>;
    measuredBuckets: QualityFact<number>;
    missingBuckets: QualityFact<number>;
    bucketCoverage: QualityFact<number>;
    invalidRows: QualityFact<number>;
    peakMax: QualityFact<number>;
    medianRms: QualityFact<number>;
    fullScalePeakBuckets: QualityFact<number>;
    // Envelope peaks are not clipped-sample counts. No current source measures
    // clipping fraction, SNR, room noise, or microphone placement reliability.
    clippedSampleFraction: QualityFact<number>;
    signalToNoiseDb: QualityFact<number>;
  };
  issues: readonly QualityIssue[];
}>;

const MAX_EVIDENCE_ROWS = 1_000_000;
const PCM_BYTES_PER_SECOND = 32000;
const FULL_SCALE = 32767 / 32768;
const STOP_REASONS = [
  "user-stop",
  "insufficient-storage",
  "microphone-revoked",
  "interruption",
  "capture-error",
] as const;
const fact = <T>(value: T, source: PassportSource): QualityFact<T> => ({
  value,
  source,
});
const unknown = <T>(): QualityFact<T> => ({ value: null, source: "unknown" });
const record = (value: unknown): Record<string, unknown> | null =>
  value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
const finite = (value: unknown): value is number =>
  typeof value === "number" && Number.isFinite(value);
const count = (value: unknown): value is number =>
  finite(value) && Number.isSafeInteger(value) && value >= 0;
const ratio = (value: unknown): value is number =>
  finite(value) && value >= 0 && value <= 1;
const timestamp = (value: unknown): value is number =>
  finite(value) && value > 0 && Number.isFinite(new Date(value).getTime());
const present = (value: unknown) => value !== undefined && value !== null;
function knownModel(
  version: unknown,
): { family: "ast" | "yamnet"; version: string; fallback: boolean } | null {
  if (typeof version !== "string") return null;
  const attribution = snoreAnalysisAttribution(version, true);
  return attribution.family === "unknown"
    ? null
    : {
        family: attribution.family,
        version,
        fallback: version === "yamnet-audioset-fallback",
      };
}
function upperBoundDuration(row: Record<string, unknown>): number | null {
  return finite(row.duration) &&
    row.duration >= 0 &&
    Number.isSafeInteger(Math.ceil(row.duration))
    ? row.duration
    : null;
}
function identityMatches(
  evidence: Record<string, unknown>,
  row: Record<string, unknown>,
  duration: number | null,
  size: number | null,
): boolean {
  return (
    duration !== null &&
    size !== null &&
    typeof row.id === "string" &&
    row.id.length > 0 &&
    evidence.recordingId === row.id &&
    evidence.size === size &&
    evidence.duration === duration
  );
}

export function buildNightQualityPassport(
  input: unknown,
  evidence?: QualityEvidence,
): NightQualityPassport {
  const row = record(input) ?? {};
  const issues = new Set<QualityIssue>();
  const status: NightQualityPassport["capture"]["status"] =
    row.status === "ready" ||
    row.status === "recording" ||
    row.status === "interrupted"
      ? fact(row.status, "recording-metadata")
      : unknown<"ready" | "recording" | "interrupted">();
  const size = count(row.size) ? row.size : null;
  const duration = upperBoundDuration(row);
  let recordedSeconds = unknown<number>();
  if (
    size === null ||
    duration === null ||
    status.value === null ||
    (size === 0 && (duration > 0 || status.value !== "recording"))
  )
    issues.add("metadata-invalid");
  if (
    duration !== null &&
    size !== null &&
    !(size === 0 && (duration > 0 || status.value !== "recording"))
  ) {
    const nativePcm =
      typeof row.id === "string" &&
      row.id.startsWith("native-night-") &&
      row.mimeType === "audio/wav";
    if (nativePcm) {
      if (
        size < 44 ||
        (size - 44) % 2 !== 0 ||
        Math.abs(size - 44 - duration * PCM_BYTES_PER_SECOND) > 0.0001
      )
        issues.add("native-size-mismatch");
      else if (size === 44 && status.value !== "recording")
        issues.add("metadata-invalid");
      else recordedSeconds = fact(duration, "native-pcm-metadata-check");
    } else recordedSeconds = fact(duration, "recording-metadata");
  }
  if (status.value === "recording") issues.add("recording-active");
  if (status.value === "interrupted") issues.add("recording-interrupted");
  const recoveryPending =
    typeof row.recoveryPending === "boolean"
      ? fact(row.recoveryPending, "recording-metadata")
      : unknown<boolean>();
  if (recoveryPending.value === true) issues.add("recovery-pending");
  let clock = unknown<"consistent" | "discontinuous">();
  if (row.audioClockDiscontinuous === true)
    clock = fact("discontinuous", "recording-metadata");
  else if (
    recordedSeconds.value !== null &&
    timestamp(row.startedAt) &&
    timestamp(row.endedAt) &&
    row.endedAt >= row.startedAt &&
    status.value === "ready"
  ) {
    clock = fact(
      Math.abs(row.endedAt - row.startedAt - recordedSeconds.value * 1000) >
        10_000
        ? "discontinuous"
        : "consistent",
      "recording-metadata",
    );
  }
  if (clock.value === "discontinuous") issues.add("clock-discontinuous");
  if (clock.value === null) issues.add("clock-unknown");

  let expectedChunks = unknown<number>(),
    verifiedChunks = unknown<number>(),
    missingChunks = unknown<number>(),
    stopReason = unknown<CaptureStopReason>();
  const capture = record(evidence?.capture);
  if (!capture) issues.add("chunk-audit-unavailable");
  else if (
    capture.source !== "verified-part-manifest" ||
    !identityMatches(capture, row, recordedSeconds.value, size) ||
    !count(capture.verifiedChunks) ||
    (capture.expectedChunks !== null &&
      (!count(capture.expectedChunks) ||
        capture.expectedChunks < capture.verifiedChunks)) ||
    (present(capture.stopReason) &&
      !STOP_REASONS.includes(capture.stopReason as CaptureStopReason))
  )
    issues.add("chunk-audit-invalid");
  else {
    verifiedChunks = fact(capture.verifiedChunks, "verified-part-manifest");
    if (count(capture.expectedChunks)) {
      expectedChunks = fact(capture.expectedChunks, "verified-part-manifest");
      missingChunks = fact(
        capture.expectedChunks - capture.verifiedChunks,
        "verified-part-manifest",
      );
      if (missingChunks.value! > 0) {
        issues.add("chunk-gap-confirmed");
        if (status.value === "ready") issues.add("capture-status-conflict");
      }
    } else issues.add("chunk-audit-unavailable");
    if (STOP_REASONS.includes(capture.stopReason as CaptureStopReason)) {
      stopReason = fact(
        capture.stopReason as CaptureStopReason,
        "verified-part-manifest",
      );
      if (status.value === "ready" && stopReason.value !== "user-stop")
        issues.add("capture-status-conflict");
    }
  }

  const analysisStatus: NightQualityPassport["analysis"]["status"] =
    row.snoreAnalysisStatus === "ready" ||
    row.snoreAnalysisStatus === "incomplete" ||
    row.snoreAnalysisStatus === "unavailable"
      ? fact(row.snoreAnalysisStatus, "recording-metadata")
      : unknown<"ready" | "incomplete" | "unavailable">();
  if (analysisStatus.value === "unavailable")
    issues.add("analysis-unavailable");
  else if (analysisStatus.value === "incomplete")
    issues.add("analysis-incomplete");
  else if (analysisStatus.value === null) issues.add("analysis-unknown");
  let windowCoverage = unknown<number>();
  if (present(row.snoreAnalysisCoverage)) {
    if (!ratio(row.snoreAnalysisCoverage)) issues.add("coverage-invalid");
    else if (
      analysisStatus.value === "unavailable" ||
      analysisStatus.value === null
    )
      issues.add("analysis-metadata-conflict");
    else {
      windowCoverage = fact(
        row.snoreAnalysisCoverage,
        "detector-window-counter",
      );
      if (analysisStatus.value === "ready" && row.snoreAnalysisCoverage < 0.95)
        issues.add("analysis-metadata-conflict");
    }
  }
  let model = unknown<{
    family: "ast" | "yamnet";
    version: string;
    fallback: boolean;
  }>();
  const provenance = knownModel(row.snoreAnalysisModelVersion);
  if (
    provenance &&
    (analysisStatus.value === "ready" || analysisStatus.value === "incomplete")
  ) {
    model = fact(provenance, "recorded-model-version");
    if (provenance.fallback) issues.add("model-fallback");
  } else {
    issues.add("model-unknown");
    if (provenance && analysisStatus.value === "unavailable")
      issues.add("analysis-metadata-conflict");
  }
  let analyzedSeconds = unknown<number>();
  const inference = record(evidence?.analysis);
  if (!inference) issues.add("analysis-intervals-unavailable");
  else if (
    inference.source !== "verified-window-intervals" ||
    !identityMatches(inference, row, recordedSeconds.value, size) ||
    model.value === null ||
    inference.modelVersion !== model.value.version ||
    !Array.isArray(inference.intervals) ||
    inference.intervals.length > MAX_EVIDENCE_ROWS ||
    analysisStatus.value === "unavailable" ||
    analysisStatus.value === null
  )
    issues.add("analysis-intervals-invalid");
  else {
    const valid: { start: number; end: number }[] = [];
    for (const interval of inference.intervals) {
      const x = record(interval);
      if (
        !x ||
        !finite(x.startSecond) ||
        !finite(x.endSecond) ||
        x.startSecond < 0 ||
        x.endSecond <= x.startSecond ||
        x.endSecond > recordedSeconds.value!
      ) {
        valid.length = 0;
        break;
      }
      valid.push({ start: x.startSecond, end: x.endSecond });
    }
    if (valid.length !== inference.intervals.length)
      issues.add("analysis-intervals-invalid");
    else {
      valid.sort((a, b) => a.start - b.start || a.end - b.end);
      let seconds = 0,
        end = 0;
      for (const x of valid) {
        seconds += Math.max(0, x.end - Math.max(x.start, end));
        end = Math.max(end, x.end);
      }
      analyzedSeconds = fact(
        Math.min(seconds, recordedSeconds.value!),
        "verified-window-intervals",
      );
      if (
        (seconds === 0 &&
          ((windowCoverage.value ?? 0) > 0 ||
            analysisStatus.value === "ready")) ||
        (seconds > 0 && windowCoverage.value === 0)
      )
        issues.add("analysis-metadata-conflict");
    }
  }
  const rhythmAvailable =
    typeof row.rhythmModelAvailable === "boolean"
      ? fact(row.rhythmModelAvailable, "recording-metadata")
      : unknown<boolean>();
  if (rhythmAvailable.value !== false) issues.add("rhythm-windows-unconfirmed");
  if (
    rhythmAvailable.value === true &&
    recordedSeconds.value !== null &&
    recordedSeconds.value < 60
  )
    issues.add("rhythm-window-too-short");

  const expected =
    recordedSeconds.value === null ? null : Math.ceil(recordedSeconds.value);
  const expectedBuckets =
    expected === null
      ? unknown<number>()
      : fact(expected, "recording-metadata");
  let measuredBuckets = unknown<number>(),
    missingBuckets = unknown<number>(),
    bucketCoverage = unknown<number>(),
    invalidRows = unknown<number>(),
    peakMax = unknown<number>(),
    medianRms = unknown<number>(),
    fullScalePeakBuckets = unknown<number>();
  if (!Array.isArray(row.samples)) issues.add("envelope-missing");
  else if (row.samples.length > MAX_EVIDENCE_ROWS || expected === null)
    issues.add("envelope-invalid");
  else {
    const bySecond = new Map<number, { rms: number; peak: number }>();
    const ambiguous = new Set<number>();
    let invalid = 0;
    for (const sample of row.samples) {
      const value = record(sample);
      if (
        !value ||
        !count(value.second) ||
        value.second >= expected ||
        !ratio(value.rms) ||
        !ratio(value.peak) ||
        value.rms - value.peak > 1e-6
      ) {
        invalid++;
        continue;
      }
      if (ambiguous.has(value.second)) {
        invalid++;
        continue;
      }
      if (bySecond.has(value.second)) {
        bySecond.delete(value.second);
        ambiguous.add(value.second);
        invalid += 2;
        continue;
      }
      bySecond.set(value.second, { rms: value.rms, peak: value.peak });
    }
    measuredBuckets = fact(bySecond.size, "stored-envelope");
    missingBuckets = fact(expected - bySecond.size, "stored-envelope");
    if (expected > 0)
      bucketCoverage = fact(bySecond.size / expected, "stored-envelope");
    invalidRows = fact(invalid, "stored-envelope");
    if (invalid > 0) issues.add("envelope-invalid");
    if (bySecond.size === 0 && expected > 0) issues.add("envelope-missing");
    else if (bySecond.size < expected) issues.add("envelope-partial");
    if (bySecond.size > 0) {
      let peak = 0,
        fullScale = 0;
      const rms: number[] = [];
      for (const sample of bySecond.values()) {
        peak = Math.max(peak, sample.peak);
        if (sample.peak >= FULL_SCALE) fullScale++;
        rms.push(sample.rms);
      }
      rms.sort((a, b) => a - b);
      const mid = Math.floor(rms.length / 2);
      peakMax = fact(peak, "stored-envelope");
      medianRms = fact(
        rms.length % 2 ? rms[mid] : (rms[mid - 1] + rms[mid]) / 2,
        "stored-envelope",
      );
      fullScalePeakBuckets = fact(fullScale, "stored-envelope");
      if (fullScale > 0) issues.add("possible-full-scale-peak");
    }
  }
  return {
    capture: {
      status,
      recordedSeconds,
      savedBytes:
        size === null ? unknown<number>() : fact(size, "recording-metadata"),
      recoveryPending,
      clock,
      expectedChunks,
      verifiedChunks,
      missingChunks,
      stopReason,
    },
    analysis: {
      status: analysisStatus,
      windowCoverage,
      analyzedSeconds,
      model,
      rhythmAvailable,
    },
    envelope: {
      expectedBuckets,
      measuredBuckets,
      missingBuckets,
      bucketCoverage,
      invalidRows,
      peakMax,
      medianRms,
      fullScalePeakBuckets,
      clippedSampleFraction: unknown(),
      signalToNoiseDb: unknown(),
    },
    issues: [...issues],
  };
}
