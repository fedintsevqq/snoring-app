import type { Recording, SnoreEvent } from "./recordings";
import {
  getValidSoundSamples,
  getValidSnoreEvents,
  toRelativeDbfs,
} from "./sleep-insights";
export type TimelineBin = {
  startSecond: number;
  endSecond: number;
  peak: number | null;
  rms: number | null;
  peakSecond: number | null;
  event: SnoreEvent | null;
  clip: { startSecond: number; endSecond: number } | null;
};
export function buildAudioTimeline(
  recording: Recording,
  maxBins = 56,
): TimelineBin[] {
  const duration = recording.duration;
  if (!Number.isFinite(duration) || duration <= 0) return [];
  const count = Math.max(
    1,
    Math.min(76, Math.floor(maxBins) || 1, Math.ceil(duration)),
  );
  const bins: TimelineBin[] = Array.from({ length: count }, (_, i) => ({
    startSecond: (duration * i) / count,
    endSecond: (duration * (i + 1)) / count,
    peak: null,
    rms: null,
    peakSecond: null,
    event: null,
    clip: null,
  }));
  const sums = Array(count).fill(0) as number[],
    samplesCount = Array(count).fill(0) as number[];
  for (const sample of getValidSoundSamples(recording)) {
    const i = Math.min(
      count - 1,
      Math.floor((sample.second / duration) * count),
    );
    const b = bins[i];
    sums[i] += sample.rms;
    samplesCount[i]++;
    if (b.peak === null || sample.peak > b.peak) {
      b.peak = sample.peak;
      b.peakSecond = sample.second;
    }
  }
  const events = getValidSnoreEvents(recording);
  return bins.map((b, i) => {
    b.rms = samplesCount[i] ? sums[i] / samplesCount[i] : null;
    b.event =
      events
        .filter(
          (e) => e.startSecond < b.endSecond && e.endSecond > b.startSecond,
        )
        .sort(
          (a, c) => c.score - a.score || a.startSecond - c.startSecond,
        )[0] ?? null;
    if (b.event) {
      const start = Math.max(b.startSecond, b.event.startSecond);
      const end = Math.min(b.endSecond, b.event.endSecond);
      const peak =
        b.peakSecond !== null && b.peakSecond >= start && b.peakSecond < end
          ? b.peakSecond
          : start;
      const from = Math.max(0, peak - 2);
      b.clip = {
        startSecond: from,
        endSecond: Math.min(
          duration,
          Math.max(peak + 3, Math.min(end + 2, from + 12)),
        ),
      };
    } else if (b.peakSecond !== null) {
      b.clip = {
        startSecond: Math.max(0, b.peakSecond - 2),
        endSecond: Math.min(duration, b.peakSecond + 3),
      };
    }
    return b;
  });
}
export function timelineTime(second: number): string {
  const s = Math.max(0, Math.floor(second));
  return [Math.floor(s / 3600), Math.floor(s / 60) % 60, s % 60]
    .map((n) => String(n).padStart(2, "0"))
    .join(":");
}
export function timelineLabel(bin: TimelineBin): string {
  const time = timelineTime(
    bin.event
      ? Math.max(bin.startSecond, bin.event.startSecond)
      : (bin.peakSecond ?? bin.startSecond),
  );
  const level =
    bin.peak === null
      ? "уровень неизвестен"
      : `${toRelativeDbfs(bin.peak)?.toFixed(1)} dBFS`;
  return `${bin.event ? "Предполагаемый храп" : bin.peak !== null ? "Пик звука" : "Нет данных"} · ${time} · ${level}`;
}
