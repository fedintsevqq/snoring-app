import type { Recording } from "@/lib/recordings";
import { mergeSnoreEpisodes } from "@/lib/morning-report";

export type AnalyticsPeriod =
  | { kind: "days"; value: 7 | 14 | 30 | 90 }
  | { kind: "months"; value: 6 | 12 }
  | { kind: "custom"; from: string; through: string };
export type AnalyticsMetric =
  | "episodes"
  | "markedMinutes"
  | "longest"
  | "eventShare"
  | "coverage"
  | "duration"
  | "meanRms"
  | "peak"
  | "analysisNights"
  | "rested";
export const ANALYTICS_METRICS: {
  id: AnalyticsMetric;
  label: string;
  unit: string;
}[] = [
  { id: "episodes", label: "Объединённые эпизоды", unit: "шт." },
  { id: "markedMinutes", label: "Время отмеченных событий", unit: "мин" },
  { id: "longest", label: "Самый длинный эпизод", unit: "мин" },
  { id: "eventShare", label: "Доля отмеченного времени", unit: "%" },
  { id: "coverage", label: "Покрытие анализа", unit: "%" },
  { id: "duration", label: "Длительность записи", unit: "ч" },
  { id: "meanRms", label: "Средний уровень сигнала", unit: "RMS" },
  { id: "peak", label: "Пиковый уровень сигнала", unit: "RMS" },
  { id: "analysisNights", label: "Ночи с анализом", unit: "шт." },
  { id: "rested", label: "Самочувствие утром", unit: "/ 5" },
];
export const localDateKey = (timestamp: number) => {
  const date = new Date(timestamp);
  if (!Number.isFinite(date.getTime())) return "";
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
};
export function getPeriodBounds(period: AnalyticsPeriod, now: number) {
  if (period.kind === "custom") {
    const parseLocalDate = (value: string) => {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
      const [year, month, day] = value.split("-").map(Number);
      const date = new Date(year, month - 1, day);
      if (
        date.getFullYear() !== year ||
        date.getMonth() !== month - 1 ||
        date.getDate() !== day
      )
        return null;
      return date.getTime();
    };
    const start = parseLocalDate(period.from);
    const end = parseLocalDate(period.through);
    return start !== null && end !== null && end >= start
      ? { start, end: new Date(end).setDate(new Date(end).getDate() + 1) }
      : null;
  }
  const date = new Date(now);
  if (period.kind === "days")
    return { start: now - period.value * 86_400_000, end: now + 1 };
  const targetFirst = new Date(
    date.getFullYear(),
    date.getMonth() - period.value,
    1,
  );
  const targetLastDay = new Date(
    targetFirst.getFullYear(),
    targetFirst.getMonth() + 1,
    0,
  ).getDate();
  targetFirst.setDate(Math.min(date.getDate(), targetLastDay));
  return { start: targetFirst.getTime(), end: now + 1 };
}
export function filterAnalyticsPeriod<T extends { startedAt: number }>(
  rows: T[],
  period: AnalyticsPeriod,
  now: number,
) {
  const bounds = getPeriodBounds(period, now);
  return bounds
    ? rows.filter(
        (row) => row.startedAt >= bounds.start && row.startedAt < bounds.end,
      )
    : [];
}
export function median(values: number[]) {
  const sorted = values.filter(Number.isFinite).sort((a, b) => a - b);
  if (!sorted.length) return null;
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2
    ? sorted[middle]
    : (sorted[middle - 1] + sorted[middle]) / 2;
}
export function quantile(values: number[], probability: number) {
  const sorted = values.filter(Number.isFinite).sort((a, b) => a - b);
  if (!sorted.length) return null;
  const index = (sorted.length - 1) * Math.min(1, Math.max(0, probability));
  const lower = Math.floor(index);
  return (
    sorted[lower] + (sorted[Math.ceil(index)] - sorted[lower]) * (index - lower)
  );
}
export function getNightMetric(
  recording: Recording,
  metric: AnalyticsMetric,
  rested?: number | null,
): number | null {
  const duration =
    Number.isFinite(recording.duration) && recording.duration > 0
      ? recording.duration
      : null;
  const safeRecording = duration ? { ...recording, duration } : recording;
  const mergedEpisodes = duration ? mergeSnoreEpisodes(safeRecording) : [];
  const episodeCountValid =
    recording.snoreEpisodeCount === undefined ||
    (Number.isInteger(recording.snoreEpisodeCount) &&
      recording.snoreEpisodeCount >= 0);
  const markedValid =
    recording.snoreEventDurationSeconds === undefined ||
    (Number.isFinite(recording.snoreEventDurationSeconds) &&
      recording.snoreEventDurationSeconds >= 0 &&
      (duration === null || recording.snoreEventDurationSeconds <= duration));
  const longestValid =
    recording.snoreEventLongestSeconds === undefined ||
    (Number.isFinite(recording.snoreEventLongestSeconds) &&
      recording.snoreEventLongestSeconds >= 0 &&
      (duration === null || recording.snoreEventLongestSeconds <= duration));
  const episodeCount = recording.snoreEpisodeCount ?? mergedEpisodes.length;
  const marked =
    recording.snoreEventDurationSeconds ??
    mergedEpisodes.reduce((sum, episode) => sum + episode.durationSeconds, 0);
  const longest =
    recording.snoreEventLongestSeconds ??
    mergedEpisodes.reduce(
      (max, episode) => Math.max(max, episode.durationSeconds),
      0,
    );
  const coverage =
    Number.isFinite(recording.snoreAnalysisCoverage) &&
    recording.snoreAnalysisCoverage! >= 0 &&
    recording.snoreAnalysisCoverage! <= 1
      ? recording.snoreAnalysisCoverage!
      : null;
  const hasAnalysis =
    recording.snoreAnalysisStatus === "ready" ||
    recording.snoreEventCount !== undefined ||
    recording.snoreEpisodeCount !== undefined ||
    recording.snoreEvents !== undefined;
  switch (metric) {
    case "episodes":
      return hasAnalysis && episodeCountValid ? episodeCount : null;
    case "markedMinutes":
      return hasAnalysis && markedValid ? marked / 60 : null;
    case "longest":
      return hasAnalysis && longestValid ? longest / 60 : null;
    case "eventShare":
      return duration &&
        coverage === 1 &&
        hasAnalysis &&
        markedValid &&
        marked <= duration
        ? (marked / duration) * 100
        : null;
    case "coverage":
      return coverage === null ? null : coverage * 100;
    case "duration":
      return duration === null ? null : duration / 3600;
    case "meanRms":
      return Number.isFinite(recording.soundSignalSummary?.meanRms) &&
        recording.soundSignalSummary!.meanRms >= 0
        ? recording.soundSignalSummary!.meanRms
        : null;
    case "peak":
      return Number.isFinite(recording.soundSignalSummary?.peak) &&
        recording.soundSignalSummary!.peak >= 0
        ? recording.soundSignalSummary!.peak
        : null;
    case "analysisNights":
      return recording.snoreAnalysisStatus === "ready" ||
        recording.snoreAnalysisStatus === "incomplete"
        ? 1
        : null;
    case "rested":
      return Number.isFinite(rested) && rested! >= 0 && rested! <= 5
        ? rested!
        : null;
  }
}
export function makeCalendarMonth(
  year: number,
  month: number,
  recordings: Recording[],
) {
  const first = new Date(year, month, 1);
  const days = new Date(year, month + 1, 0).getDate();
  const offset = (first.getDay() + 6) % 7;
  const byDate = new Map<string, Recording[]>();
  for (const recording of recordings) {
    const key = localDateKey(recording.startedAt);
    if (!key) continue;
    const list = byDate.get(key) ?? [];
    list.push(recording);
    byDate.set(key, list);
  }
  return Array.from(
    { length: Math.ceil((offset + days) / 7) * 7 },
    (_, index) => {
      const date = new Date(year, month, index - offset + 1, 12);
      const rows = (byDate.get(localDateKey(date.getTime())) ?? []).sort(
        (a, b) => b.startedAt - a.startedAt,
      );
      return {
        date,
        inMonth: date.getMonth() === month,
        recordings: rows,
        analyzed: rows.filter(
          (row) =>
            row.snoreAnalysisStatus === "ready" ||
            row.snoreAnalysisStatus === "incomplete",
        ).length,
        partial: rows.some(
          (row) =>
            row.status === "interrupted" ||
            row.snoreAnalysisStatus === "incomplete",
        ),
        hasZero: rows.some(
          (row) =>
            row.snoreAnalysisStatus === "ready" &&
            (row.snoreEpisodeCount ?? row.snoreEventCount ?? 0) === 0,
        ),
      };
    },
  );
}
export function makeHourlyHeatmap(recordings: Recording[]) {
  const cells = Array.from({ length: 24 }, () => ({ events: 0, analyzed: 0 }));
  for (const recording of recordings)
    for (const bucket of recording.snoreTimelineBuckets ?? []) {
      if (
        Number.isInteger(bucket.hour) &&
        bucket.hour >= 0 &&
        bucket.hour < 24
      ) {
        cells[bucket.hour].events += bucket.eventSeconds;
        cells[bucket.hour].analyzed += bucket.analyzedSeconds;
      }
    }
  return cells.map((cell) => ({
    ...cell,
    rate: cell.analyzed ? cell.events / cell.analyzed : null,
  }));
}
export function describeMetric(values: number[], label: string) {
  const center = median(values);
  if (center === null || values.length < 3) return null;
  const low = quantile(values, 0.25)!;
  const high = quantile(values, 0.75)!;
  return `${label}: медиана ${center.toLocaleString("ru-RU", { maximumFractionDigits: 1 })}; середина половины значений — ${low.toLocaleString("ru-RU", { maximumFractionDigits: 1 })}–${high.toLocaleString("ru-RU", { maximumFractionDigits: 1 })} (${values.length} ночи). Это описание вашей истории, не норма и не причинный вывод.`;
}
