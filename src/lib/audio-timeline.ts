import {
  hasContinuousAudioClock,
  type Recording,
  type SnoreEvent,
  type SoundSample,
} from "./recordings";
import {
  getValidSoundSamples,
  getValidSnoreEvents,
  toRelativeDbfs,
} from "./sleep-insights";
export type TimelineBin = {
  startSecond: number;
  endSecond: number;
  peak: number | null;
  /** Maximum measured peak inside this bin and the selected model event. */
  snorePeak: number | null;
  rms: number | null;
  peakSecond: number | null;
  /** Nominal legacy browser aggregation interval; the peak instant is unknown. */
  peakMeasurementWindow: TimelineWindow | null;
  snoreMeasurementWindow: TimelineWindow | null;
  event: SnoreEvent | null;
  clip: { startSecond: number; endSecond: number } | null;
};
export type TimelineSeverity =
  "quiet" | "light" | "loud" | "very-loud" | "noise" | "unknown" | "missing";

export type TimelineWindow = { startSecond: number; endSecond: number };

const legacyBucketSeconds = 10;

// Desktop/Web MediaRecorder historically stored one summary per ten-second
// bucket (including the partial last bucket). Native WAV samples and newer
// dense samples are not expanded. Old rows do not store cadence explicitly;
// require both known browser MIME and the legacy timestamp grid.
function isLegacyBrowserEnvelope(recording: Recording, samples: SoundSample[]) {
  return (
    /^audio\/(?:webm|ogg|mp4)(?:;|$)/i.test(recording.mimeType) &&
    samples.length > 0 &&
    samples.every((sample) => sample.second % legacyBucketSeconds === 0)
  );
}

export function buildAudioTimeline(
  recording: Recording,
  maxBins = 56,
  window?: TimelineWindow,
): TimelineBin[] {
  const duration = recording.duration;
  if (!Number.isFinite(duration) || duration <= 0) return [];
  if (
    window &&
    (!Number.isFinite(window.startSecond) || !Number.isFinite(window.endSecond))
  )
    return [];
  const first = Math.max(0, window?.startSecond ?? 0);
  const last = Math.min(duration, window?.endSecond ?? duration);
  if (last <= first) return [];
  const span = last - first;
  const validSamples = getValidSoundSamples(recording);
  const legacyEnvelope = isLegacyBrowserEnvelope(recording, validSamples);
  const gridStart =
    Math.floor(first / legacyBucketSeconds) * legacyBucketSeconds;
  const gridCount =
    Math.ceil(last / legacyBucketSeconds) -
    Math.floor(first / legacyBucketSeconds);
  const count = Math.max(
    1,
    Math.min(
      76,
      Math.floor(maxBins) || 1,
      legacyEnvelope ? gridCount : Math.ceil(span),
    ),
  );
  // Align legacy chart edges to actual summary buckets. Never split one
  // measurement into nine fictitious 1-second peaks or missing readings.
  // Coarser chart bins can group multiple original measurement intervals.
  const boundaries = Array.from({ length: count + 1 }, (_, i) =>
    i === 0
      ? first
      : i === count
        ? last
        : legacyEnvelope
          ? gridStart +
            Math.floor((gridCount * i) / count) * legacyBucketSeconds
          : first + (span * i) / count,
  );
  const measurementWindow = (sample: SoundSample): TimelineWindow | null =>
    legacyEnvelope
      ? {
          startSecond: sample.second,
          endSecond: Math.min(duration, sample.second + legacyBucketSeconds),
        }
      : null;
  const bins: TimelineBin[] = Array.from({ length: count }, (_, i) => ({
    startSecond: boundaries[i],
    endSecond: boundaries[i + 1],
    peak: null,
    snorePeak: null,
    rms: null,
    peakSecond: null,
    peakMeasurementWindow: null,
    snoreMeasurementWindow: null,
    event: null,
    clip: null,
  }));
  const samplesByBin = Array.from({ length: count }, () => [] as SoundSample[]);
  for (const sample of validSamples) {
    if (sample.second < first || sample.second >= last) continue;
    const measured = measurementWindow(sample);
    // A zoomed partial interval cannot establish its own peak from a summary
    // whose maximum could belong outside the selection.
    if (measured && measured.endSecond > last) continue;
    // Correct floating-point boundary rounding against the canonical edges.
    let i = Math.min(
      count - 1,
      Math.max(0, Math.floor(((sample.second - first) / span) * count)),
    );
    while (i > 0 && sample.second < boundaries[i]) i--;
    while (i < count - 1 && sample.second >= boundaries[i + 1]) i++;
    const b = bins[i];
    samplesByBin[i].push(sample);
    if (b.peak === null || sample.peak > b.peak) {
      b.peak = sample.peak;
      b.peakSecond = sample.second;
      b.peakMeasurementWindow = measured;
    }
  }
  const events = getValidSnoreEvents(recording).sort(
    (a, b) =>
      b.score - a.score ||
      a.startSecond - b.startSecond ||
      a.endSecond - b.endSecond ||
      (a.id < b.id ? -1 : a.id > b.id ? 1 : 0),
  );
  return bins.map((b, i) => {
    const samples = samplesByBin[i];
    b.rms = samples.length
      ? samples.reduce((sum, sample) => sum + sample.rms, 0) / samples.length
      : null;
    b.event =
      events.find(
        (e) => e.startSecond < b.endSecond && e.endSecond > b.startSecond,
      ) ?? null;
    if (b.event) {
      const start = Math.max(b.startSecond, b.event.startSecond);
      const end = Math.min(b.endSecond, b.event.endSecond);
      let eventPeakSecond = start;
      for (const sample of samples) {
        const measured = measurementWindow(sample);
        if (
          sample.second >= start &&
          sample.second < end &&
          (!measured || measured.endSecond <= end) &&
          (b.snorePeak === null || sample.peak > b.snorePeak)
        ) {
          b.snorePeak = sample.peak;
          b.snoreMeasurementWindow = measured;
          eventPeakSecond = sample.second;
        }
      }
      // Include context around the measured event peak (or the marker start
      // when no measurement exists), never the unrelated bin-wide peak.
      const from = Math.max(0, eventPeakSecond - 2);
      b.clip = b.snoreMeasurementWindow ?? {
        startSecond: from,
        endSecond: Math.min(
          duration,
          from + 12,
          Math.max(eventPeakSecond + 3, Math.min(end + 2, from + 12)),
        ),
      };
    } else if (b.peakSecond !== null) {
      b.clip = b.peakMeasurementWindow ?? {
        startSecond: Math.max(0, b.peakSecond - 2),
        endSecond: Math.min(duration, b.peakSecond + 3),
      };
    }
    return b;
  });
}

/** Microphone-relative peak amplitude thresholds, not calibrated SPL or
 * clinical severity. Noise and missing observations are distinct. */
export function timelineSeverity(bin: TimelineBin): TimelineSeverity {
  if (!bin.event) return bin.peak === null ? "missing" : "noise";
  if (bin.snorePeak === null) return "unknown";
  if (bin.snorePeak < 10 ** (-45 / 20)) return "quiet";
  if (bin.snorePeak < 10 ** (-30 / 20)) return "light";
  if (bin.snorePeak < 10 ** (-15 / 20)) return "loud";
  return "very-loud";
}

export function timelineSeverityLabel(bin: TimelineBin): string {
  const labels: Record<TimelineSeverity, string> = {
    quiet: "Тихий предполагаемый храп",
    light: "Лёгкий предполагаемый храп",
    loud: "Громкий предполагаемый храп",
    "very-loud": "Очень громкий предполагаемый храп",
    noise: "Другие звуки / шум",
    unknown: "Предполагаемый храп, уровень неизвестен",
    missing: "Нет данных",
  };
  return labels[timelineSeverity(bin)];
}

export function timelineTime(second: number): string {
  const s = Number.isFinite(second) ? Math.max(0, Math.floor(second)) : 0;
  return [Math.floor(s / 3600), Math.floor(s / 60) % 60, s % 60]
    .map((n) => String(n).padStart(2, "0"))
    .join(":");
}
/** Display local wall clock without claiming synchronization across pauses.
 * For reconstructed/interrupted audio, `≈` is a calculated time from the
 * stored beginning, not a sensor measurement or a clinical alignment. */
export function nightClockLabel(
  recording: Recording,
  second: number,
  includeDate = false,
): string | null {
  if (
    !Number.isFinite(recording.startedAt) ||
    recording.startedAt <= 0 ||
    !Number.isFinite(second) ||
    second < 0
  )
    return null;
  const start = new Date(recording.startedAt);
  const actual = new Date(recording.startedAt + second * 1000);
  if (!Number.isFinite(actual.getTime()) || !Number.isFinite(start.getTime()))
    return null;
  const pad = (n: number) => String(n).padStart(2, "0");
  const time = [actual.getHours(), actual.getMinutes(), actual.getSeconds()]
    .map(pad)
    .join(":");
  const day = `${pad(actual.getDate())}.${pad(actual.getMonth() + 1)}`;
  const dated = includeDate || actual.toDateString() !== start.toDateString();
  return `${hasContinuousAudioClock(recording) && recording.status !== "interrupted" ? "" : "≈"}${dated ? `${day} ` : ""}${time}`;
}
export function nightTimelineTime(
  recording: Recording,
  second: number,
): string {
  const clock = nightClockLabel(recording, second);
  const offset = `+${timelineTime(second)}`;
  return clock ? `${clock} · ${offset}` : offset;
}
export function timelineLabel(bin: TimelineBin, recording?: Recording): string {
  const second = bin.event
    ? Math.max(bin.startSecond, bin.event.startSecond)
    : (bin.peakSecond ?? bin.startSecond);
  const formatTime = (offset: number) =>
    recording ? nightTimelineTime(recording, offset) : timelineTime(offset);
  const measuredWindow = bin.event
    ? bin.snoreMeasurementWindow
    : bin.peakMeasurementWindow;
  const time = measuredWindow
    ? formatTime(measuredWindow.startSecond) +
      " – " +
      formatTime(measuredWindow.endSecond)
    : formatTime(second);
  const aggregateNote = measuredWindow
    ? " · сводный замер, точное время пика неизвестно"
    : "";
  const measuredPeak = bin.event ? bin.snorePeak : bin.peak;
  const level =
    measuredPeak === null
      ? "уровень неизвестен"
      : `${toRelativeDbfs(measuredPeak)?.toFixed(1)} dBFS`;
  return `${bin.event ? "Предполагаемый храп" : bin.peak !== null ? "Пик звука" : "Нет данных"} · ${time} · ${level}${aggregateNote}`;
}
