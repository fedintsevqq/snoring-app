import type { NightJournal, Recording, SleepDeviceId } from "@/lib/recordings";
import { hasJournalObservations, SLEEP_DEVICE_OPTIONS } from "@/lib/recordings";
import { mergeSnoreEpisodes } from "@/lib/morning-report";
import {
  filterAnalyticsPeriod,
  localDateKey,
  median,
  quantile,
} from "@/lib/analytics-stage9";

export type PersonalInsightsPeriod =
  | { kind: "days"; value: 14 | 30 | 90 | 180 }
  | { kind: "all" }
  | { kind: "custom"; from: string; through: string };
export type PersonalInsightMetric =
  "snoreShare" | "episodesPerAnalyzedHour" | "rested" | "durationHours";
export type PersonalInsightFactor =
  | "alcohol"
  | "caffeine"
  | "lateMeal"
  | "congestion"
  | "eveningExercise"
  | "nicotine"
  | "witnessedBreathingPause"
  | "gaspingOrChoking"
  | "daytimeSleepiness"
  | "morningHeadache"
  | "cold"
  | "openWindow"
  | "humidifier"
  | "highPillow"
  | "position"
  | "stressLevel"
  | "fatigueBeforeBed"
  | "bedroomTemperatureC"
  | "devicesUsed"
  | `device:${SleepDeviceId}`
  | "morningFeeling"
  | "morningPosition"
  | "morningCongestion"
  | "duration"
  | "bedtime"
  | "weekday"
  | "rested";

export const PERSONAL_INSIGHT_METRICS: {
  id: PersonalInsightMetric;
  label: string;
  unit: string;
}[] = [
  { id: "snoreShare", label: "Доля отмеченного времени храпа", unit: "%" },
  {
    id: "episodesPerAnalyzedHour",
    label: "Объединённые эпизоды на час покрытия",
    unit: "эпизодов/ч",
  },
  { id: "rested", label: "Самооценка отдыха утром", unit: "/ 5" },
  {
    id: "durationHours",
    label: "Длительность записи (не время сна)",
    unit: "ч",
  },
];
const BOOLEAN_FACTORS: {
  id: Exclude<
    PersonalInsightFactor,
    | "position"
    | "stressLevel"
    | "fatigueBeforeBed"
    | "bedroomTemperatureC"
    | "devicesUsed"
    | `device:${SleepDeviceId}`
    | "duration"
    | "bedtime"
    | "weekday"
    | "rested"
  >;
  label: string;
}[] = [
  { id: "alcohol", label: "Алкоголь" },
  { id: "caffeine", label: "Кофеин" },
  { id: "lateMeal", label: "Поздний приём пищи" },
  { id: "congestion", label: "Заложенность носа" },
  { id: "eveningExercise", label: "Физическая активность вечером" },
  { id: "nicotine", label: "Курение перед сном" },
  { id: "cold", label: "Простуда" },
  { id: "openWindow", label: "Открытое окно" },
  { id: "humidifier", label: "Увлажнитель" },
  { id: "highPillow", label: "Высокая подушка" },
  {
    id: "witnessedBreathingPause",
    label: "Паузы дыхания (отметка пользователя)",
  },
  { id: "gaspingOrChoking", label: "Удушье во сне (отметка пользователя)" },
  {
    id: "daytimeSleepiness",
    label: "Дневная сонливость (отметка пользователя)",
  },
  {
    id: "morningHeadache",
    label: "Головная боль утром (отметка пользователя)",
  },
];
export const PERSONAL_INSIGHT_FACTORS: {
  id: PersonalInsightFactor;
  label: string;
}[] = [
  ...BOOLEAN_FACTORS,
  { id: "position", label: "Положение тела (самоотметка)" },
  { id: "stressLevel", label: "Уровень стресса" },
  { id: "fatigueBeforeBed", label: "Усталость перед сном" },
  { id: "bedroomTemperatureC", label: "Температура спальни" },
  { id: "devicesUsed", label: "Любые средства/устройства" },
  ...SLEEP_DEVICE_OPTIONS.map(({ id, label }) => ({
    id: `device:${id}` as const,
    label: `Средство: ${label}`,
  })),
  { id: "morningFeeling", label: "Утреннее самочувствие (check-in)" },
  { id: "morningPosition", label: "Положение тела (утренний check-in)" },
  { id: "morningCongestion", label: "Заложенность (утренний check-in)" },
  { id: "duration", label: "Продолжительность записи" },
  { id: "bedtime", label: "Время начала записи" },
  { id: "weekday", label: "Будни / выходные" },
  { id: "rested", label: "Оценка отдыха утром" },
];

export type PersonalObservation = {
  localDate: string;
  recordingIds: string[];
  representativeRecordingId: string;
  startedAt: number;
  endedAt?: number;
  durationSeconds: number;
  coverage: number | null;
  analysisEligible: boolean;
  snoreShare: number | null;
  episodesPerAnalyzedHour: number | null;
  rested: number | null;
  diarySessions: number;
  diaryFilled: boolean;
  journals: (NightJournal | undefined)[];
  recordings: Recording[];
};
export type PersonalGroupSummary = {
  key: string;
  label: string;
  n: number;
  median: number | null;
  q1: number | null;
  q3: number | null;
  iqr: number | null;
  values: PersonalObservation[];
};
export type PersonalGroupComparison = {
  factor: PersonalInsightFactor;
  metric: PersonalInsightMetric;
  groups: PersonalGroupSummary[];
  referenceKey: string | null;
  comparisons: {
    reference: string;
    other: string;
    absoluteDifference: number | null;
    percentagePointDifference: number | null;
    relativePercentDifference: number | null;
    status: "insufficient" | "preliminary" | "extended" | "heterogeneous";
  }[];
  factorKnownCount: number;
  factorCoverage: number;
  diaryFilledCount: number;
  diaryCoverage: number;
  eligibleAnalysisCount: number;
  totalObservations: number;
  excludedAnalysisCount: number;
  status:
    | "diary-empty"
    | "factor-empty"
    | "no-comparison"
    | "insufficient"
    | "preliminary"
    | "extended"
    | "heterogeneous";
};

const validCoverage = (recording: Recording) =>
  Number.isFinite(recording.snoreAnalysisCoverage) &&
  recording.snoreAnalysisCoverage! > 0 &&
  recording.snoreAnalysisCoverage! <= 1
    ? recording.snoreAnalysisCoverage!
    : null;
const eventCount = (recording: Recording) => {
  if (
    Number.isInteger(recording.snoreEpisodeCount) &&
    recording.snoreEpisodeCount! >= 0
  )
    return recording.snoreEpisodeCount!;
  if (
    recording.snoreAnalysisStatus === "ready" &&
    recording.snoreEvents === undefined &&
    recording.snoreEventCount === undefined
  )
    return 0;
  return recording.snoreEvents !== undefined
    ? mergeSnoreEpisodes(recording).length
    : null;
};
const markedSeconds = (recording: Recording) => {
  const value = recording.snoreEventDurationSeconds;
  if (
    Number.isFinite(value) &&
    value! >= 0 &&
    Number.isFinite(recording.duration) &&
    value! <= recording.duration
  )
    return value!;
  if (
    recording.snoreAnalysisStatus === "ready" &&
    recording.snoreEvents === undefined &&
    value === undefined
  )
    return 0;
  return recording.snoreEvents !== undefined
    ? mergeSnoreEpisodes(recording).reduce(
        (sum, event) => sum + event.durationSeconds,
        0,
      )
    : null;
};
const journalRested = (journal: NightJournal | undefined) => {
  const value = journal?.morningCheckIn?.rested ?? journal?.rested;
  return Number.isInteger(value) && value! >= 1 && value! <= 5 ? value! : null;
};
function aggregateJournalFactor(
  journals: (NightJournal | undefined)[],
  factor: PersonalInsightFactor,
): string | number | boolean | null {
  if (!journals.length || journals.some((journal) => !journal)) return null;
  const present = journals as NightJournal[];
  if (factor.startsWith("device:")) {
    const id = factor.slice("device:".length) as SleepDeviceId;
    if (present.some((journal) => journal.devicesUsed === undefined))
      return null;
    const values = present.map((journal) => journal.devicesUsed!.includes(id));
    return values.every((value) => value === values[0]) ? values[0] : null;
  }
  if (factor === "devicesUsed") {
    if (present.some((journal) => journal.devicesUsed === undefined))
      return null;
    const values = present.map((journal) => journal.devicesUsed!.length > 0);
    return values.every((value) => value === values[0]) ? values[0] : null;
  }
  if (factor === "position") {
    const values = present.map((journal) => journal.position);
    if (values.some((value) => value === undefined)) return null;
    const distinct = [...new Set(values)];
    return distinct.length === 1 ? positionLabel(distinct[0]!) : "mixed";
  }
  if (factor === "rested") {
    const values = present
      .map(journalRested)
      .filter((value): value is number => value !== null);
    return values.length === present.length ? median(values) : null;
  }
  if (factor === "morningFeeling" || factor === "morningPosition") {
    const values = present.map((journal) =>
      factor === "morningFeeling"
        ? journal.morningCheckIn?.feeling
        : journal.morningCheckIn?.position,
    );
    if (values.some((value) => value === undefined)) return null;
    return values.every((value) => value === values[0]) ? values[0]! : "mixed";
  }
  if (factor === "morningCongestion") {
    const values = present.map((journal) => journal.morningCheckIn?.congestion);
    return values.every(
      (value) => typeof value === "boolean" && value === values[0],
    )
      ? values[0]!
      : null;
  }
  if (factor === "duration" || factor === "bedtime" || factor === "weekday")
    return null;
  if (
    factor === "stressLevel" ||
    factor === "fatigueBeforeBed" ||
    factor === "bedroomTemperatureC"
  ) {
    const values = present.map((journal) => journal[factor]);
    if (
      values.some(
        (value) => typeof value !== "number" || !Number.isFinite(value),
      )
    )
      return null;
    const distinct = [...new Set(values)];
    return distinct.length === 1 ? distinct[0]! : median(values as number[]);
  }
  const values = present.map(
    (journal) =>
      journal[
        factor as Exclude<
          PersonalInsightFactor,
          | "device:nasal_aid"
          | "device:dental_appliance"
          | "device:chin_strap"
          | "device:pap_device"
          | "device:positional_aid"
          | "device:other"
          | "position"
          | "devicesUsed"
          | "rested"
          | "duration"
          | "bedtime"
          | "weekday"
          | "stressLevel"
          | "fatigueBeforeBed"
          | "bedroomTemperatureC"
          | "morningFeeling"
          | "morningPosition"
          | "morningCongestion"
        >
      ] as boolean | undefined,
  );
  if (values.some((value) => typeof value !== "boolean")) return null;
  const distinct = [...new Set(values)];
  return distinct.length === 1 ? distinct[0]! : null;
}

const positionLabel = (position: NonNullable<NightJournal["position"]>) =>
  ({
    back: "Спина",
    side: "Бок (сторона не различена)",
    "left-side": "Левый бок",
    "right-side": "Правый бок",
    stomach: "Живот",
    mixed: "Смешанное",
    unknown: "Неизвестно",
  })[position];

export function buildPersonalObservations(
  recordings: Recording[],
  journals: Record<string, NightJournal>,
  now: number,
  period: PersonalInsightsPeriod,
): PersonalObservation[] {
  let selected: Recording[];
  if (period.kind === "all")
    selected = recordings.filter(
      (row) => row.startedAt <= now && row.status !== "recording",
    );
  else if (period.kind === "days" && period.value !== 180)
    selected = filterAnalyticsPeriod(
      recordings,
      { kind: "days", value: period.value },
      now,
    );
  else if (period.kind === "days") {
    const from = new Date(now);
    from.setDate(from.getDate() - 179);
    selected = filterAnalyticsPeriod(
      recordings,
      {
        kind: "custom",
        from: localDateKey(from.getTime()),
        through: localDateKey(now),
      },
      now,
    );
  } else selected = filterAnalyticsPeriod(recordings, period, now);
  const byDate = new Map<string, Recording[]>();
  for (const recording of selected) {
    if (recording.status === "recording") continue;
    const date = localDateKey(recording.startedAt);
    if (!date) continue;
    const group = byDate.get(date) ?? [];
    group.push(recording);
    byDate.set(date, group);
  }
  return [...byDate.entries()]
    .map(([date, sessions]) => {
      sessions.sort((a, b) => a.startedAt - b.startedAt);
      const rowJournals = sessions.map((recording) => journals[recording.id]);
      const durationSeconds = sessions.reduce(
        (sum, recording) =>
          sum +
          (Number.isFinite(recording.duration) && recording.duration > 0
            ? recording.duration
            : 0),
        0,
      );
      const analyzedSessions = sessions.map((recording) => {
        const coverage = validCoverage(recording);
        const count = eventCount(recording);
        return (
          recording.duration > 0 &&
          coverage !== null &&
          coverage >= 0.95 &&
          (recording.snoreAnalysisStatus === "ready" ||
            recording.snoreAnalysisStatus === "incomplete") &&
          count !== null
        );
      });
      const analysisEligible =
        sessions.length > 0 && analyzedSessions.every(Boolean);
      const durationCoverage = sessions.reduce(
        (sum, recording) =>
          sum +
          (validCoverage(recording) ?? 0) * Math.max(0, recording.duration),
        0,
      );
      const totalDuration = sessions.reduce(
        (sum, recording) => sum + Math.max(0, recording.duration),
        0,
      );
      const coverage =
        totalDuration > 0 &&
        sessions.every((recording) => validCoverage(recording) !== null)
          ? durationCoverage / totalDuration
          : null;
      const episodes = analysisEligible
        ? sessions.reduce((sum, recording) => sum + eventCount(recording)!, 0)
        : null;
      const episodesPerAnalyzedHour =
        analysisEligible && durationCoverage > 0
          ? episodes! / (durationCoverage / 3_600)
          : null;
      const shareEligible = sessions.every(
        (recording) =>
          recording.snoreAnalysisStatus === "ready" &&
          validCoverage(recording) === 1,
      );
      const marks = shareEligible ? sessions.map(markedSeconds) : [];
      const snoreShare =
        shareEligible &&
        marks.every((value) => value !== null) &&
        totalDuration > 0
          ? (marks.reduce<number>((sum, value) => sum + value!, 0) /
              totalDuration) *
            100
          : null;
      const restedValues = rowJournals
        .map(journalRested)
        .filter((value): value is number => value !== null);
      const validEnds = sessions
        .filter((recording) => Number.isFinite(recording.endedAt))
        .map((recording) => recording.endedAt!);
      return {
        localDate: date,
        recordingIds: sessions.map((recording) => recording.id),
        representativeRecordingId: sessions.at(-1)!.id,
        startedAt: sessions[0].startedAt,
        ...(validEnds.length ? { endedAt: Math.max(...validEnds) } : {}),
        durationSeconds,
        coverage,
        analysisEligible,
        snoreShare,
        episodesPerAnalyzedHour,
        rested: restedValues.length ? median(restedValues) : null,
        diarySessions: rowJournals.filter(Boolean).length,
        diaryFilled: rowJournals.some(hasJournalObservations),
        journals: rowJournals,
        recordings: sessions,
      };
    })
    .sort((a, b) => a.localDate.localeCompare(b.localDate));
}

export function getPersonalMetric(
  row: PersonalObservation,
  metric: PersonalInsightMetric,
): number | null {
  switch (metric) {
    case "snoreShare":
      return row.snoreShare;
    case "episodesPerAnalyzedHour":
      return row.episodesPerAnalyzedHour;
    case "rested":
      return row.rested;
    case "durationHours":
      return Number.isFinite(row.durationSeconds) && row.durationSeconds > 0
        ? row.durationSeconds / 3_600
        : null;
  }
}
export function getPersonalFactorValue(
  row: PersonalObservation,
  factor: PersonalInsightFactor,
): string | number | boolean | null {
  if (factor === "duration")
    return row.durationSeconds > 0 ? row.durationSeconds : null;
  if (factor === "bedtime") {
    const hour = new Date(row.startedAt).getHours();
    return `${String(Math.floor(hour / 3) * 3).padStart(2, "0")}:00–${String((Math.floor(hour / 3) * 3 + 2) % 24).padStart(2, "0")}:59`;
  }
  if (factor === "weekday") {
    const day = new Date(`${row.localDate}T12:00:00`).getDay();
    return day === 0 || day === 6 ? "Выходные" : "Будни";
  }
  return aggregateJournalFactor(row.journals, factor);
}
const factorLabel = (
  factor: PersonalInsightFactor,
  value: string | number | boolean,
) => {
  if (typeof value === "boolean") return value ? "Да" : "Нет";
  if (factor === "position") return String(value);
  if (factor === "stressLevel") return `Уровень ${value}/5`;
  if (factor === "fatigueBeforeBed") return `Усталость ${value}/5`;
  if (factor === "bedroomTemperatureC") return `${value} °C`;
  if (factor === "rested") return `Отдых ${value}/5`;
  if (factor === "duration")
    return String(value) === "short" ? "Короче медианы" : "Не короче медианы";
  return String(value);
};
export function getPersonalGroups(
  rows: PersonalObservation[],
  factor: PersonalInsightFactor,
) {
  let raw = rows
    .map((row) => ({ row, value: getPersonalFactorValue(row, factor) }))
    .filter((item) => item.value !== null);
  if (factor === "duration" || factor === "bedroomTemperatureC") {
    const values = raw.map(({ value }) => Number(value));
    const center = median(values);
    raw =
      center === null
        ? []
        : raw.map(({ row, value }) => ({
            row,
            value: Number(value) <= center ? "short" : "long",
          }));
  }
  const groups = new Map<string, PersonalObservation[]>();
  for (const { row, value } of raw) {
    const label =
      factor === "duration" || factor === "bedroomTemperatureC"
        ? factor === "duration"
          ? value === "short"
            ? "Короче медианы"
            : "Не короче медианы"
          : value === "short"
            ? "Не выше медианы температуры"
            : "Выше медианы температуры"
        : factorLabel(factor, value!);
    const group = groups.get(label) ?? [];
    group.push(row);
    groups.set(label, group);
  }
  return [...groups.entries()].map(([label, values]) => ({
    key: label,
    label,
    values,
  }));
}
export function comparePersonalGroups(
  rows: PersonalObservation[],
  factor: PersonalInsightFactor,
  metric: PersonalInsightMetric,
): PersonalGroupComparison {
  const groups = getPersonalGroups(rows, factor)
    .map(({ key, label, values }): PersonalGroupSummary => {
      const measured = values
        .map((row) => getPersonalMetric(row, metric))
        .filter(
          (value): value is number => value !== null && Number.isFinite(value),
        );
      const med = median(measured);
      const q1 = quantile(measured, 0.25);
      const q3 = quantile(measured, 0.75);
      return {
        key,
        label,
        n: measured.length,
        median: med,
        q1,
        q3,
        iqr: q1 !== null && q3 !== null ? q3 - q1 : null,
        values: values.filter((row) => getPersonalMetric(row, metric) !== null),
      };
    })
    .filter((group) => group.n > 0);
  const preferredReference =
    factor === "position" ? "Спина" : factor === "weekday" ? "Будни" : "Нет";
  const reference =
    groups.find((group) => group.label === preferredReference) ?? groups[0];
  const comparisons = reference
    ? groups
        .filter((group) => group.key !== reference.key)
        .map((group) => {
          const enough = reference.n >= 2 && group.n >= 2;
          const difference = enough ? group.median! - reference.median! : null;
          const heterogeneous =
            enough &&
            difference !== null &&
            difference !== 0 &&
            Math.max(reference.iqr ?? 0, group.iqr ?? 0) >=
              Math.abs(difference);
          return {
            reference: reference.label,
            other: group.label,
            absoluteDifference: difference,
            percentagePointDifference:
              metric === "snoreShare" ? difference : null,
            relativePercentDifference:
              enough &&
              reference.median !== null &&
              reference.median !== 0 &&
              difference !== null
                ? (difference / Math.abs(reference.median)) * 100
                : null,
            status: !enough
              ? ("insufficient" as const)
              : heterogeneous
                ? ("heterogeneous" as const)
                : reference.n >= 5 && group.n >= 5
                  ? ("extended" as const)
                  : ("preliminary" as const),
          };
        })
    : [];
  const factorKnownCount = rows.filter(
    (row) => getPersonalFactorValue(row, factor) !== null,
  ).length;
  const diaryFilledCount = rows.filter((row) => row.diaryFilled).length;
  const eligibleAnalysisCount = rows.filter(
    (row) =>
      getPersonalMetric(row, metric) !== null &&
      metric !== "rested" &&
      metric !== "durationHours",
  ).length;
  const totalObservations = rows.length;
  const factorCoverage = totalObservations
    ? factorKnownCount / totalObservations
    : 0;
  const diaryCoverage = totalObservations
    ? diaryFilledCount / totalObservations
    : 0;
  const excludedAnalysisCount =
    metric === "rested" || metric === "durationHours"
      ? 0
      : totalObservations - eligibleAnalysisCount;
  const allFactorKnown = factorKnownCount > 0;
  const status: PersonalGroupComparison["status"] = !diaryFilledCount
    ? "diary-empty"
    : !allFactorKnown
      ? "factor-empty"
      : groups.length < 2
        ? "no-comparison"
        : comparisons.some((item) => item.status === "heterogeneous")
          ? "heterogeneous"
          : comparisons.every((item) => item.status === "extended")
            ? "extended"
            : comparisons.some((item) => item.status === "preliminary")
              ? "preliminary"
              : "insufficient";
  return {
    factor,
    metric,
    groups,
    referenceKey: reference?.key ?? null,
    comparisons,
    factorKnownCount,
    factorCoverage,
    diaryFilledCount,
    diaryCoverage,
    eligibleAnalysisCount,
    totalObservations,
    excludedAnalysisCount,
    status,
  };
}

export function circularMeanMinutes(values: number[]) {
  const valid = values.filter(
    (value) => Number.isFinite(value) && value >= 0 && value < 1_440,
  );
  if (!valid.length) return null;
  const sin = valid.reduce(
    (sum, value) => sum + Math.sin((value / 1_440) * 2 * Math.PI),
    0,
  );
  const cos = valid.reduce(
    (sum, value) => sum + Math.cos((value / 1_440) * 2 * Math.PI),
    0,
  );
  if (Math.hypot(sin, cos) < 1e-8) return null;
  return (
    Math.round(
      ((Math.atan2(sin, cos) / (2 * Math.PI)) * 1_440 + 1_440) % 1_440,
    ) % 1_440
  );
}
export function circularStdHours(values: number[]) {
  const valid = values.filter(
    (value) => Number.isFinite(value) && value >= 0 && value < 1_440,
  );
  if (valid.length < 2) return null;
  const sin =
    valid.reduce(
      (sum, value) => sum + Math.sin((value / 1_440) * 2 * Math.PI),
      0,
    ) / valid.length;
  const cos =
    valid.reduce(
      (sum, value) => sum + Math.cos((value / 1_440) * 2 * Math.PI),
      0,
    ) / valid.length;
  const resultant = Math.min(1, Math.hypot(sin, cos));
  return resultant <= 1e-8
    ? null
    : (Math.sqrt(-2 * Math.log(resultant)) * 24) / (2 * Math.PI);
}
export function minuteOfLocalTime(timestamp: number) {
  const date = new Date(timestamp);
  return Number.isFinite(date.getTime())
    ? date.getHours() * 60 + date.getMinutes()
    : null;
}
export function getRegularitySummary(rows: PersonalObservation[], now: number) {
  const startTimes = rows
    .map((row) => minuteOfLocalTime(row.startedAt))
    .filter((value): value is number => value !== null);
  const endTimes = rows
    .map((row) =>
      row.endedAt === undefined ? null : minuteOfLocalTime(row.endedAt),
    )
    .filter((value): value is number => value !== null);
  const recentStart = new Date(now);
  recentStart.setDate(recentStart.getDate() - 30);
  const priorStart = new Date(now);
  priorStart.setDate(priorStart.getDate() - 60);
  const recent = rows.filter((row) => row.startedAt >= recentStart.getTime());
  const prior = rows.filter(
    (row) =>
      row.startedAt >= priorStart.getTime() &&
      row.startedAt < recentStart.getTime(),
  );
  const recentSpread = circularStdHours(
    recent
      .map((row) => minuteOfLocalTime(row.startedAt))
      .filter((value): value is number => value !== null),
  );
  const priorSpread = circularStdHours(
    prior
      .map((row) => minuteOfLocalTime(row.startedAt))
      .filter((value): value is number => value !== null),
  );
  return {
    typicalStartMinute: circularMeanMinutes(startTimes),
    typicalEndMinute: circularMeanMinutes(endTimes),
    startCount: startTimes.length,
    endCount: endTimes.length,
    diaryFilledCount: rows.filter((row) => row.diaryFilled).length,
    diaryCoverage: rows.length
      ? rows.filter((row) => row.diaryFilled).length / rows.length
      : 0,
    analysisEligibleCount: rows.filter((row) => row.analysisEligible).length,
    analysisCoverage: rows.length
      ? rows.filter((row) => row.analysisEligible).length / rows.length
      : 0,
    recent30Days: { n: recent.length, spreadHours: recentSpread },
    previous30Days: { n: prior.length, spreadHours: priorSpread },
    spreadChangeHours:
      recentSpread !== null && priorSpread !== null
        ? recentSpread - priorSpread
        : null,
  };
}

export function generatePersonalObservationText(
  comparison: PersonalGroupComparison,
  factorLabelText: string,
  metricLabel: string,
  periodText: string,
) {
  if (!comparison.totalObservations)
    return ["Пока нет завершённых записей для личной аналитики."];
  const texts = [
    `За ${periodText} дневник заполнен для ${comparison.diaryFilledCount} из ${comparison.totalObservations} календарных дат.`,
  ];
  const valid = comparison.comparisons.find(
    (item) => item.absoluteDifference !== null,
  );
  if (valid && comparison.status !== "heterogeneous") {
    const direction =
      valid.absoluteDifference! < 0
        ? "ниже"
        : valid.absoluteDifference! > 0
          ? "выше"
          : "такой же";
    texts.push(
      `В отмеченных вами группах «${valid.other}» и «${valid.reference}» медиана показателя «${metricLabel}» ${direction} (${factorLabelText}). Различия могут зависеть от других факторов и не показывают причинность.`,
    );
  } else if (
    comparison.status === "factor-empty" ||
    comparison.status === "diary-empty"
  ) {
    texts.push(
      `Пока недостаточно заполненных данных для сравнения по фактору «${factorLabelText}».`,
    );
  } else if (comparison.status === "no-comparison") {
    texts.push(
      `Нет подходящей второй группы для сравнения фактора «${factorLabelText}».`,
    );
  } else if (comparison.status === "insufficient") {
    texts.push(
      `Пока мало наблюдений по фактору «${factorLabelText}»: нужно минимум 2 значения в каждой группе для предварительной сводки.`,
    );
  } else if (comparison.status === "heterogeneous") {
    texts.push(
      `Разброс значений показателя «${metricLabel}» сопоставим с разницей групп для фактора «${factorLabelText}»; данные слишком неоднородны для содержательного вывода.`,
    );
  }
  return texts;
}

export const PERSONAL_MIN_GROUP_PREVIEW = 2;
export const PERSONAL_MIN_GROUP_EXTENDED = 5;
