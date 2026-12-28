import {
  hasContinuousAudioClock,
  type Recording,
  type NightJournal,
} from "./recordings";
import {
  getValidSnoreEvents,
  getValidRespiratoryAcousticEvents,
} from "./sleep-insights";
import { observedCheckIn, type CheckInKey } from "./morning-check-in";

export type VoxBrief = {
  status: "empty" | "pending" | "partial" | "ready";
  nightId: string | null;
  heading: string;
  facts: { key: string; label: string; value: string }[];
  suggestions: string[];
  disclaimer: string;
  wellnessOnly: true;
};

const disclaimer =
  "Вокс объясняет локальные акустические наблюдения и записи дневника. Это не диагноз, не оценка риска апноэ и не замена консультации врача.";

/** A recovered/interrupted night becomes available only after recovery finishes. */
export function isVoxNightAvailable(night: Recording): boolean {
  return (
    (night.status === "ready" || night.status === "interrupted") &&
    !night.recoveryPending
  );
}

export function buildVoxBrief(
  recordings: readonly Recording[],
  journals: Readonly<Record<string, NightJournal>>,
): VoxBrief {
  const night = recordings
    .filter(isVoxNightAvailable)
    .filter((n) => Number.isFinite(n.startedAt))
    .reduce<Recording | undefined>(
      (latest, n) => (!latest || n.startedAt > latest.startedAt ? n : latest),
      undefined,
    );
  const base = { disclaimer, wellnessOnly: true as const };
  if (!night)
    return {
      ...base,
      status: "empty",
      nightId: null,
      heading: "Познакомимся поближе после первой ночи.",
      facts: [],
      suggestions: [
        "После записи я помогу разобраться в акустической картине и дневнике сна.",
      ],
    };
  const partial =
    night.status === "interrupted" ||
    night.snoreAnalysisStatus === "incomplete";
  const ready = night.snoreAnalysisStatus === "ready";
  const status = partial ? "partial" : ready ? "ready" : "pending";
  const facts: VoxBrief["facts"] = [];
  const suggestions: string[] = [];
  const add = (key: string, label: string, value: string) =>
    facts.push({ key, label, value });
  if (Number.isFinite(night.duration) && night.duration > 0) {
    const minutes = Math.floor(night.duration / 60);
    add(
      "duration",
      "Длительность записи",
      minutes >= 60
        ? `${Math.floor(minutes / 60)} ч ${minutes % 60} мин`
        : minutes > 0
          ? `${minutes} мин`
          : `${Math.floor(night.duration)} с`,
    );
  }
  if (ready || night.snoreAnalysisStatus === "incomplete") {
    const markers = getValidSnoreEvents(night);
    add("markers", "Звуки, отмеченные моделью", String(markers.length));
    if (ready && !markers.length)
      suggestions.push(
        "Отсутствие отметок модели не исключает храп или нарушения дыхания.",
      );
    if (markers.length)
      suggestions.push(
        "Прослушайте отдельные отметки на таймлайне, чтобы уточнить характер звука.",
      );
  } else
    suggestions.push(
      "Анализ звука пока недоступен. Отсутствие результата не означает отсутствие храпа.",
    );
  if (partial)
    suggestions.push(
      "Запись прервана или анализ неполный: итог не описывает всю ночь.",
    );
  if (night.bedroomMode === "partner")
    suggestions.push(
      "Показатели относятся к общей записи комнаты, а не только к вам.",
    );
  if (!hasContinuousAudioClock(night))
    suggestions.push(
      "Время событий приблизительное: непрерывность записи не подтверждена.",
    );
  const patterns = getValidRespiratoryAcousticEvents(night);
  if (patterns.length) {
    add("rhythm", "Акустические отметки ритма", String(patterns.length));
    suggestions.push(
      "Отметки ритма — описательный скрининг звука, не подтверждение остановок дыхания. Их можно обсудить с врачом-сомнологом.",
    );
  }
  const journal = journals[night.id];
  if (journal?.recordingId === night.id) {
    add("diary", "Дневник", "Сохранён");
    const observed = (keys: readonly CheckInKey[]) =>
      keys.map((key) =>
        observedCheckIn(night.id, key, journal, journal.observationsV1),
      );
    const symptomPositive = observed([
      "witnessedBreathingPause",
      "gaspingOrChoking",
      "daytimeSleepiness",
      "morningHeadache",
    ]).filter((obs) => obs.value === true);
    if (symptomPositive.length)
      suggestions.push(
        `${symptomPositive.some((obs) => obs.source === "legacy-nondefault") ? "В ранее сохранённых или подтверждённых ответах отмечены" : "Вы отметили"} наблюдения о сне или самочувствии. Обсудите их с врачом-сомнологом.`,
      );
    const factorPositive = observed([
      "alcohol",
      "caffeine",
      "nicotine",
      "lateMeal",
      "congestion",
    ]).filter((obs) => obs.value === true);
    if (factorPositive.length || journal.position !== "unknown")
      suggestions.push(
        `${factorPositive.some((obs) => obs.source === "legacy-nondefault") ? "Учтены и ранее сохранённые положительные отметки. " : ""}Сравнивайте отмеченные факторы по нескольким ночам: одна запись не доказывает причинную связь.`,
      );
  } else
    suggestions.push(
      "Заполните дневник, чтобы дополнить запись своим самочувствием и контекстом.",
    );
  if (night.biometrics?.length) add("wearable", "Данные часов", "Есть");
  if (night.abpm) add("abpm", "Данные СМАД", "Есть");
  return {
    ...base,
    status,
    nightId: night.id,
    heading: partial
      ? "Есть предварительные наблюдения."
      : ready
        ? "Вот что удалось заметить за ночь."
        : "Запись сохранена. Жду результаты анализа.",
    facts,
    suggestions,
  };
}
