import type { Recording, SnoreEvent } from "./recordings";
import { getValidSnoreEvents } from "./sleep-insights";

export const MIN_REPORT_DURATION_SECONDS = 60;
export const MIN_COMPARISON_DURATION_SECONDS = 30 * 60;
export const FULL_ANALYSIS_COVERAGE = 0.95;

export type SnoreEpisode = {
  startSecond: number;
  endSecond: number;
  durationSeconds: number;
  score: number;
  eventId: string;
  event: SnoreEvent;
};

export type MorningAnalysisState =
  | "complete"
  | "partial"
  | "detector-unavailable"
  | "interrupted"
  | "audio-missing"
  | "insufficient";

export type MorningReportSummary = {
  recording: Recording;
  endedAt: number | null;
  recordingDurationSeconds: number | null;
  detectedDurationSeconds: number | null;
  snoreSharePercent: number | null;
  episodeCount: number | null;
  longestEpisodeSeconds: number | null;
  coveragePercent: number | null;
  analysisState: MorningAnalysisState;
  analysisLabel: string;
  analysisDetail: string;
  episodes: SnoreEpisode[];
  modelVersion: string | null;
};

export type AnalysisTimelineSegment = {
  startSecond: number;
  endSecond: number;
  kind: "snore" | "no-snore" | "unprocessed";
};

export type ComparisonSummary = {
  id: string;
  label: string;
  ready: boolean;
  currentComparable: boolean;
  eligibleNights: number;
  requiredNights: number;
  currentSnoreSeconds: number | null;
  baselineSnoreSeconds: number | null;
  currentSharePercent: number | null;
  baselineSharePercent: number | null;
  durationDirection: "less" | "more" | "same" | null;
  shareDirection: "less" | "more" | "same" | null;
  nights: number;
};

export type MorningComparisonSet = {
  previous: ComparisonSummary;
  median7: ComparisonSummary;
  median30: ComparisonSummary;
};

const validTimestamp = (value: unknown): value is number =>
  typeof value === "number" &&
  Number.isFinite(value) &&
  !Number.isNaN(new Date(value).getTime());

export function getLatestFinishedRecording(
  recordings: Recording[],
): Recording | null {
  return (
    recordings
      .filter(
        (recording) =>
          recording.status !== "recording" &&
          validTimestamp(recording.startedAt),
      )
      .slice()
      .sort(
        (left, right) =>
          right.startedAt - left.startedAt || left.id.localeCompare(right.id),
      )[0] ?? null
  );
}

export function resolveRecordingModelVersion(
  recording: Recording,
): string | null {
  if (
    typeof recording.snoreModelVersion === "string" &&
    recording.snoreModelVersion.trim()
  )
    return recording.snoreModelVersion.trim();
  const models = [
    ...new Set(
      (recording.snoreEvents ?? [])
        .map((event) => event.model)
        .filter((model) => typeof model === "string" && model.trim()),
    ),
  ];
  return models.length === 1 ? models[0] : null;
}

/** Merge overlapping detector intervals so duplicated/overlapping outputs count as one episode. */
export function mergeSnoreEpisodes(recording: Recording): SnoreEpisode[] {
  const events = getValidSnoreEvents(recording);
  const merged: SnoreEpisode[] = [];
  for (const event of events) {
    const startSecond = Math.max(0, event.startSecond);
    const endSecond = Math.min(recording.duration, event.endSecond);
    const previous = merged.at(-1);
    if (previous && startSecond <= previous.endSecond) {
      previous.endSecond = Math.max(previous.endSecond, endSecond);
      previous.durationSeconds = previous.endSecond - previous.startSecond;
      if (event.score > previous.score) {
        previous.score = event.score;
        previous.eventId = event.id;
        previous.event = event;
      }
    } else {
      merged.push({
        startSecond,
        endSecond,
        durationSeconds: endSecond - startSecond,
        score: event.score,
        eventId: event.id,
        event,
      });
    }
  }
  return merged;
}

/** Rank by model score first (not signal loudness), then duration and time dispersion. */
export function selectInformativeEpisodes(
  recording: Recording,
  limit = 5,
  minimumSeparationSeconds = 10 * 60,
): SnoreEpisode[] {
  if (recording.size <= 0 || !Number.isFinite(recording.duration)) return [];
  const episodes = mergeSnoreEpisodes(recording);
  const ranked = episodes
    .slice()
    .sort(
      (left, right) =>
        right.score - left.score ||
        right.durationSeconds - left.durationSeconds ||
        left.startSecond - right.startSecond,
    );
  const selected: SnoreEpisode[] = [];
  for (const episode of ranked) {
    if (selected.length >= Math.max(0, limit)) break;
    const separated = selected.every(
      (other) =>
        episode.endSecond + minimumSeparationSeconds <= other.startSecond ||
        other.endSecond + minimumSeparationSeconds <= episode.startSecond,
    );
    if (separated) selected.push(episode);
  }
  // If the night is too short for the preferred spacing, fill remaining slots
  // using the best distinct, non-overlapping episodes rather than duplicate clips.
  if (selected.length < limit) {
    for (const episode of ranked) {
      if (selected.length >= limit) break;
      const alreadySelected = selected.some(
        (other) =>
          other.startSecond === episode.startSecond &&
          other.endSecond === episode.endSecond,
      );
      const overlaps = selected.some(
        (other) =>
          episode.startSecond < other.endSecond &&
          other.startSecond < episode.endSecond,
      );
      if (!alreadySelected && !overlaps) selected.push(episode);
    }
  }
  return selected.sort((left, right) => left.startSecond - right.startSecond);
}

export function buildAnalysisTimeline(
  recording: Recording,
): AnalysisTimelineSegment[] {
  const duration =
    Number.isFinite(recording.duration) && recording.duration > 0
      ? recording.duration
      : 0;
  if (!duration) return [];
  const episodes = mergeSnoreEpisodes(recording);
  const windows = (recording.snoreAnalysisIntervals ?? [])
    .filter(
      (window) =>
        Number.isFinite(window.startSecond) &&
        Number.isFinite(window.endSecond) &&
        window.startSecond >= 0 &&
        window.endSecond > window.startSecond,
    )
    .map((window) => ({
      start: Math.max(0, window.startSecond),
      end: Math.min(duration, window.endSecond),
    }))
    .filter((window) => window.end > window.start)
    .sort((left, right) => left.start - right.start);
  const mergedWindows: Array<{ start: number; end: number }> = [];
  for (const window of windows) {
    const last = mergedWindows.at(-1);
    if (last && window.start <= last.end)
      last.end = Math.max(last.end, window.end);
    else mergedWindows.push({ ...window });
  }
  const segments: AnalysisTimelineSegment[] = [];
  const add = (
    startSecond: number,
    endSecond: number,
    kind: AnalysisTimelineSegment["kind"],
  ) => {
    if (endSecond > startSecond)
      segments.push({ startSecond, endSecond, kind });
  };
  if (!mergedWindows.length) {
    // Old recordings have only aggregate coverage. Do not fabricate where a
    // missing window occurred: mark locations unknown and still overlay events.
    add(0, duration, "unprocessed");
    for (const episode of episodes)
      add(episode.startSecond, episode.endSecond, "snore");
    return segments.sort((left, right) => left.startSecond - right.startSecond);
  }
  let cursor = 0;
  for (const window of mergedWindows) {
    if (window.start > cursor) add(cursor, window.start, "unprocessed");
    let analyzedCursor = window.start;
    for (const episode of episodes) {
      const start = Math.max(window.start, episode.startSecond);
      const end = Math.min(window.end, episode.endSecond);
      if (end <= start) continue;
      if (start > analyzedCursor) add(analyzedCursor, start, "no-snore");
      add(start, end, "snore");
      analyzedCursor = Math.max(analyzedCursor, end);
    }
    if (analyzedCursor < window.end)
      add(analyzedCursor, window.end, "no-snore");
    cursor = Math.max(cursor, window.end);
  }
  if (cursor < duration) add(cursor, duration, "unprocessed");
  return segments;
}

export function buildMorningReportSummary(
  recording: Recording,
  audioAvailable: boolean | null,
): MorningReportSummary {
  const duration =
    Number.isFinite(recording.duration) && recording.duration >= 0
      ? recording.duration
      : null;
  const coverage =
    Number.isFinite(recording.snoreAnalysisCoverage) &&
    recording.snoreAnalysisCoverage! >= 0 &&
    recording.snoreAnalysisCoverage! <= 1
      ? recording.snoreAnalysisCoverage! * 100
      : null;
  const hasEventDetails = Array.isArray(recording.snoreEvents);
  const episodes = mergeSnoreEpisodes(recording);
  const summaryDuration = Number.isFinite(recording.snoreEventDurationSeconds)
    ? Math.max(0, recording.snoreEventDurationSeconds!)
    : null;
  const summaryCount = Number.isInteger(recording.snoreEpisodeCount)
    ? Math.max(0, recording.snoreEpisodeCount!)
    : Number.isInteger(recording.snoreEventCount)
      ? Math.max(0, recording.snoreEventCount!)
      : null;
  const analysisState: MorningAnalysisState =
    recording.status === "interrupted"
      ? "interrupted"
      : audioAvailable === false ||
          (audioAvailable === null && recording.size <= 0)
        ? "audio-missing"
        : duration === null || duration < MIN_REPORT_DURATION_SECONDS
          ? "insufficient"
          : recording.snoreAnalysisStatus === "unavailable"
            ? "detector-unavailable"
            : recording.snoreAnalysisStatus === "ready" &&
                coverage !== null &&
                coverage >= FULL_ANALYSIS_COVERAGE * 100
              ? "complete"
              : "partial";
  const hasKnownEventOutput =
    recording.snoreAnalysisStatus === "ready" ||
    recording.snoreAnalysisStatus === "incomplete" ||
    episodes.length > 0 ||
    (summaryDuration !== null && summaryDuration > 0) ||
    (summaryCount !== null && summaryCount > 0);
  const detectedDurationSeconds = hasEventDetails
    ? episodes.reduce((sum, episode) => sum + episode.durationSeconds, 0)
    : summaryDuration;
  const eventCount = hasEventDetails ? episodes.length : summaryCount;
  const snoreSharePercent =
    duration !== null &&
    duration > 0 &&
    analysisState === "complete" &&
    detectedDurationSeconds !== null
      ? (detectedDurationSeconds / duration) * 100
      : null;
  const qualityCopy: Record<MorningAnalysisState, [string, string]> = {
    complete: [
      "Анализ завершён",
      "Покрытие не ниже 95%. Это полнота обработки, не точность модели.",
    ],
    partial: [
      "Анализ выполнен частично",
      "Часть записи могла не попасть в анализ; ноль меток не означает отсутствие звуков.",
    ],
    "detector-unavailable": [
      "Детектор недоступен",
      "Запись сохранена, но результаты модели для этой ночи недоступны.",
    ],
    interrupted: [
      "Запись прервана",
      "Показаны только сохранённые данные; итог может охватывать не всю ночь.",
    ],
    "audio-missing": [
      "Аудио отсутствует",
      "Нельзя проверить исходный звук. Доступные метаданные показаны отдельно.",
    ],
    insufficient: [
      "Недостаточно данных",
      "Запись короче минуты или её длительность не сохранена; показатели могут быть нестабильны.",
    ],
  };
  const [analysisLabel, analysisDetail] = qualityCopy[analysisState];
  const endedAt =
    validTimestamp(recording.endedAt) &&
    recording.endedAt >= recording.startedAt
      ? recording.endedAt
      : null;
  return {
    recording,
    endedAt,
    recordingDurationSeconds: duration,
    detectedDurationSeconds:
      hasKnownEventOutput && (hasEventDetails || summaryDuration !== null)
        ? detectedDurationSeconds
        : null,
    snoreSharePercent,
    episodeCount: hasKnownEventOutput ? eventCount : null,
    longestEpisodeSeconds:
      episodes.length > 0
        ? Math.max(...episodes.map((episode) => episode.durationSeconds))
        : hasKnownEventOutput &&
            Number.isFinite(recording.snoreEventLongestSeconds) &&
            recording.snoreEventLongestSeconds! >= 0
          ? recording.snoreEventLongestSeconds!
          : hasKnownEventOutput &&
              ((hasEventDetails && eventCount === 0) || summaryCount === 0)
            ? 0
            : null,
    coveragePercent: coverage,
    analysisState,
    analysisLabel,
    analysisDetail,
    episodes,
    modelVersion: resolveRecordingModelVersion(recording),
  };
}

export function isComparableMorningRecording(
  recording: Recording,
  expectedModelVersion: string | null,
): boolean {
  return (
    recording.status === "ready" &&
    recording.size > 0 &&
    Number.isFinite(recording.startedAt) &&
    Number.isFinite(recording.endedAt) &&
    recording.endedAt! >= recording.startedAt &&
    Number.isFinite(recording.duration) &&
    recording.duration >= MIN_COMPARISON_DURATION_SECONDS &&
    recording.snoreAnalysisStatus === "ready" &&
    Number.isFinite(recording.snoreAnalysisCoverage) &&
    recording.snoreAnalysisCoverage! >= FULL_ANALYSIS_COVERAGE &&
    recording.snoreAnalysisCoverage! <= 1 &&
    (Number.isFinite(recording.snoreEventDurationSeconds) ||
      Array.isArray(recording.snoreEvents)) &&
    expectedModelVersion !== null &&
    resolveRecordingModelVersion(recording) === expectedModelVersion
  );
}

const median = (values: number[]) => {
  if (!values.length) return null;
  const sorted = values.slice().sort((left, right) => left - right);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2
    ? sorted[middle]
    : (sorted[middle - 1] + sorted[middle]) / 2;
};

const metricsForComparison = (recording: Recording) => {
  const duration = recording.duration;
  const snoreSeconds = Number.isFinite(recording.snoreEventDurationSeconds)
    ? Math.max(0, recording.snoreEventDurationSeconds!)
    : mergeSnoreEpisodes(recording).reduce(
        (sum, episode) => sum + episode.durationSeconds,
        0,
      );
  return {
    snoreSeconds,
    sharePercent: duration > 0 ? (snoreSeconds / duration) * 100 : 0,
  };
};

const direction = (current: number, baseline: number) => {
  const difference = current - baseline;
  return Math.abs(difference) < 0.5 ? "same" : difference < 0 ? "less" : "more";
};

const emptyComparison = (
  id: string,
  label: string,
  eligibleNights: number,
  requiredNights: number,
  currentComparable = true,
): ComparisonSummary => ({
  id,
  label,
  ready: false,
  currentComparable,
  eligibleNights,
  requiredNights,
  currentSnoreSeconds: null,
  baselineSnoreSeconds: null,
  currentSharePercent: null,
  baselineSharePercent: null,
  durationDirection: null,
  shareDirection: null,
  nights: 0,
});

function makeComparison(
  current: Recording,
  id: string,
  label: string,
  eligible: Recording[],
  requiredNights: number,
): ComparisonSummary {
  if (eligible.length < requiredNights)
    return emptyComparison(id, label, eligible.length, requiredNights);
  const currentValues = metricsForComparison(current);
  const baselines = eligible.slice(0, requiredNights).map(metricsForComparison);
  const baselineSnoreSeconds = median(
    baselines.map((item) => item.snoreSeconds),
  );
  const baselineSharePercent = median(
    baselines.map((item) => item.sharePercent),
  );
  if (baselineSnoreSeconds === null || baselineSharePercent === null)
    return emptyComparison(id, label, eligible.length, requiredNights);
  return {
    id,
    label,
    ready: true,
    currentComparable: true,
    eligibleNights: eligible.length,
    requiredNights,
    currentSnoreSeconds: currentValues.snoreSeconds,
    baselineSnoreSeconds,
    currentSharePercent: currentValues.sharePercent,
    baselineSharePercent,
    durationDirection: direction(
      currentValues.snoreSeconds,
      baselineSnoreSeconds,
    ),
    shareDirection: direction(currentValues.sharePercent, baselineSharePercent),
    nights: requiredNights,
  };
}

export function buildMorningComparisons(
  current: Recording,
  recordings: Recording[],
): MorningComparisonSet {
  const model = resolveRecordingModelVersion(current);
  const eligible = recordings
    .filter(
      (recording) =>
        recording.id !== current.id &&
        recording.startedAt < current.startedAt &&
        isComparableMorningRecording(recording, model),
    )
    .slice()
    .sort(
      (left, right) =>
        right.startedAt - left.startedAt || left.id.localeCompare(right.id),
    );
  const currentIsComparable = isComparableMorningRecording(current, model);
  const make = (id: string, label: string, required: number) =>
    currentIsComparable
      ? makeComparison(current, id, label, eligible, required)
      : emptyComparison(id, label, eligible.length, required, false);
  return {
    previous: make("previous", "С предыдущей подходящей ночью", 1),
    median7: make("median7", "Медиана 7 предыдущих подходящих ночей", 7),
    median30: make("median30", "Медиана 30 предыдущих подходящих ночей", 30),
  };
}

export function formatDurationRu(seconds: number | null): string {
  if (seconds === null || !Number.isFinite(seconds) || seconds < 0) return "—";
  const totalSeconds = Math.floor(seconds);
  const hours = Math.floor(totalSeconds / 3_600);
  const minutes = Math.floor((totalSeconds % 3_600) / 60);
  const remainingSeconds = totalSeconds % 60;
  const parts: string[] = [];
  if (hours) parts.push(`${hours} ч`);
  if (minutes || (!hours && !remainingSeconds)) parts.push(`${minutes} мин`);
  if (!hours && !minutes && remainingSeconds)
    parts.push(
      `${remainingSeconds} ${russianPlural(remainingSeconds, "секунда", "секунды", "секунд")}`,
    );
  return parts.join(" ");
}

export function russianPlural(
  count: number,
  one: string,
  few: string,
  many: string,
): string {
  const lastTwo = count % 100;
  const last = count % 10;
  if (lastTwo >= 11 && lastTwo <= 14) return many;
  if (last === 1) return one;
  if (last >= 2 && last <= 4) return few;
  return many;
}

export function formatPercent(value: number | null): string {
  return value === null || !Number.isFinite(value)
    ? "—"
    : `${new Intl.NumberFormat("ru-RU", { maximumFractionDigits: 1 }).format(value)}%`;
}

export function formatPercentagePoints(value: number): string {
  const rounded = Math.round(value * 10) / 10;
  const sign = rounded > 0 ? "+" : "";
  return `${sign}${new Intl.NumberFormat("ru-RU", { maximumFractionDigits: 1 }).format(rounded)} п.п.`;
}

export function getEpisodeClockLabel(
  _recording: Recording,
  seconds: number,
): string {
  if (!Number.isFinite(seconds) || seconds < 0) return "—";
  const totalMinutes = Math.floor(seconds / 60);
  return `${String(Math.floor(totalMinutes / 60)).padStart(2, "0")}:${String(totalMinutes % 60).padStart(2, "0")}`;
}

export function buildMorningNarrative(summary: MorningReportSummary): string[] {
  const { recording, analysisState } = summary;
  if (analysisState === "audio-missing")
    return ["Аудио этой ночи не найдено. Анализ и воспроизведение недоступны."];
  if (analysisState === "interrupted") {
    const duration = formatDurationRu(summary.recordingDurationSeconds);
    return [
      `Запись прервана${duration !== "—" ? ` после ${duration}` : ""}. Доступны только сохранённые фрагменты.`,
      "Сравнение с полными ночами не выполняется.",
    ];
  }
  if (analysisState === "insufficient")
    return [
      "Недостаточно данных для надёжного краткого вывода по этой записи.",
    ];
  if (analysisState === "detector-unavailable")
    return [
      `Запись продолжалась ${formatDurationRu(summary.recordingDurationSeconds)}. Детектор не запустился, поэтому число эпизодов не вычисляется.`,
    ];
  if (analysisState === "partial")
    return [
      `Анализ выполнен частично${summary.coveragePercent === null ? "." : `: покрытие ${formatPercent(summary.coveragePercent)}.`}`,
      "Некоторые участки могли не попасть в анализ; отсутствие меток не подтверждает тишину.",
    ];
  const duration = formatDurationRu(summary.recordingDurationSeconds);
  const snoreDuration = formatDurationRu(summary.detectedDurationSeconds);
  const first = `Запись продолжалась ${duration}.`;
  if (summary.episodeCount === null)
    return [
      `${first} Число обнаруженных эпизодов не сохранено, поэтому длительность меток не указана.`,
    ];
  if (summary.episodeCount === 0)
    return [
      `${first} За проанализированное время эпизоды предполагаемого храпа не обнаружены.`,
    ];
  const episodeCount = summary.episodeCount;
  const body = `${first} Зафиксировано ${snoreDuration} предполагаемого храпа в ${episodeCount} ${russianPlural(episodeCount, "эпизоде", "эпизодах", "эпизодах")}.`;
  if (!summary.episodes.length) return [body];
  const longest = summary.episodes.reduce((best, episode) =>
    episode.durationSeconds > best.durationSeconds ? episode : best,
  );
  const activityByHour = new Map<number, number>();
  for (const episode of summary.episodes) {
    let cursor = episode.startSecond;
    while (cursor < episode.endSecond) {
      const hour = Math.floor(cursor / 3_600);
      const end = Math.min(episode.endSecond, (hour + 1) * 3_600);
      activityByHour.set(hour, (activityByHour.get(hour) ?? 0) + end - cursor);
      cursor = end;
    }
  }
  const busiestHour = [...activityByHour.entries()].sort(
    (left, right) => right[1] - left[1] || left[0] - right[0],
  )[0]?.[0];
  const period =
    busiestHour === undefined
      ? ""
      : ` Наибольшая суммарная длительность меток пришлась на ${String(busiestHour).padStart(2, "0")}:00–${String(busiestHour + 1).padStart(2, "0")}:00 по шкале записи.`;
  return [
    body,
    `Самый продолжительный объединённый эпизод — ${formatDurationRu(longest.durationSeconds)}; начало около ${getEpisodeClockLabel(recording, longest.startSecond)} от старта записи.${period}`,
  ];
}
