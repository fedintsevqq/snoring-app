import type { Recording } from "./recordings";

export type StorageAudioSummary = {
  recordingId: string;
  audioBytes: number;
  partCount: number;
  missingPartCount: number;
  sizeMismatch: boolean;
  hasAudio: boolean;
  readErrors: number;
};
export type StorageForecast = {
  source: "observed" | "configured-bitrate";
  sampleCount: number;
  eightHourBytes: number | null;
  nightsAtApproximateHeadroom: number | null;
  expectedDailyBytes: number | null;
  expectedWeeklyBytes: number | null;
  expectedMonthlyBytes: number | null;
  includesNativeMirror: boolean;
  caveat: string;
};
export type StorageSort = "date" | "size" | "duration";
export type StorageFilter =
  "all" | "no-audio" | "interrupted" | "incomplete-analysis";
export type StorageRecord = {
  recording: Recording;
  audio: StorageAudioSummary;
};
const median = (values: number[]) => {
  if (!values.length) return null;
  const ordered = [...values].sort((a, b) => a - b);
  const middle = Math.floor(ordered.length / 2);
  return ordered.length % 2
    ? ordered[middle]!
    : (ordered[middle - 1]! + ordered[middle]!) / 2;
};
export function formatBytes(bytes: number | null | undefined) {
  if (
    bytes === null ||
    bytes === undefined ||
    !Number.isFinite(bytes) ||
    bytes < 0
  )
    return "неизвестно";
  if (bytes < 1_000) return `${Math.round(bytes)} Б`;
  const units = ["КБ", "МБ", "ГБ", "ТБ"];
  let value = bytes / 1_000;
  let unit = 0;
  while (value >= 1_000 && unit < units.length - 1) {
    value /= 1_000;
    unit++;
  }
  return `${value.toLocaleString("ru-RU", { maximumFractionDigits: 1 })} ${units[unit]}`;
}
export function buildStorageForecast(args: {
  recordings: Recording[];
  headroomBytes: number | null;
  bitrate: number;
  includeNativeMirror: boolean;
  now: number;
}): StorageForecast {
  const eligible = args.recordings.filter(
    (row) =>
      row.status !== "recording" &&
      row.duration > 0 &&
      row.size > 0 &&
      Number.isFinite(row.duration) &&
      Number.isFinite(row.size),
  );
  const rates = eligible
    .map((row) => row.size / row.duration)
    .filter((value) => Number.isFinite(value) && value > 0);
  const useObserved = rates.length >= 3;
  const secondsRate = useObserved ? median(rates)! : args.bitrate / 8;
  const multiplier = args.includeNativeMirror ? 2 : 1;
  const eightHourBytes = secondsRate * 8 * 60 * 60 * multiplier;
  const nightsAtApproximateHeadroom =
    args.headroomBytes === null
      ? null
      : Math.max(0, args.headroomBytes) / Math.max(1, eightHourBytes);
  const daily = eightHourBytes;
  return {
    source: useObserved ? "observed" : "configured-bitrate",
    sampleCount: rates.length,
    eightHourBytes,
    nightsAtApproximateHeadroom,
    expectedDailyBytes: daily,
    expectedWeeklyBytes: daily * 7,
    expectedMonthlyBytes: daily * 30,
    includesNativeMirror: args.includeNativeMirror,
    caveat: useObserved
      ? `Оценка по медиане ${rates.length} сохранённых ночей; фактический кодек и длительность меняют размер.`
      : `Расчёт по выбранному битрейту ${(args.bitrate / 1_000).toLocaleString("ru-RU")} кбит/с и условным 8 часам; аудиофрагментов для прогноза недостаточно.`,
  };
}
export function sortStorageRecords(
  rows: StorageRecord[],
  sort: StorageSort,
  direction: "asc" | "desc" = "desc",
) {
  const sign = direction === "asc" ? 1 : -1;
  return [...rows].sort((a, b) => {
    const left =
      sort === "date"
        ? a.recording.startedAt
        : sort === "size"
          ? a.audio.audioBytes
          : a.recording.duration;
    const right =
      sort === "date"
        ? b.recording.startedAt
        : sort === "size"
          ? b.audio.audioBytes
          : b.recording.duration;
    return (
      (left - right) * sign || b.recording.startedAt - a.recording.startedAt
    );
  });
}
export function filterStorageRecords(
  rows: StorageRecord[],
  filter: StorageFilter,
) {
  if (filter === "no-audio") return rows.filter((row) => !row.audio.hasAudio);
  if (filter === "interrupted")
    return rows.filter((row) => row.recording.status === "interrupted");
  if (filter === "incomplete-analysis")
    return rows.filter(
      (row) =>
        row.recording.snoreAnalysisStatus === "incomplete" ||
        (row.recording.snoreAnalysisCoverage !== undefined &&
          row.recording.snoreAnalysisCoverage < 1),
    );
  return rows;
}
export function sumSelectedAudioBytes(
  rows: StorageRecord[],
  selectedIds: Iterable<string>,
) {
  const selected = new Set(selectedIds);
  return rows.reduce(
    (sum, row) =>
      sum + (selected.has(row.recording.id) ? row.audio.audioBytes : 0),
    0,
  );
}
