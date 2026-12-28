import type { NightJournal, Recording } from "./recordings";
import { isVoxNightAvailable } from "./vox-assistant";
import {
  getValidSnoreEvents,
  getValidRespiratoryAcousticEvents,
} from "./sleep-insights";
import { buildNightQualityPassport } from "./night-quality-passport";
import { CHECK_IN_QUESTIONS, observedCheckIn } from "./morning-check-in";
import {
  confirmedDiaryFromObservationsV1,
  nightLocalDate,
  personalBaseline,
  type Metric,
} from "./personal-trends";

export const VOX_QUESTIONS = [
  { id: "night", label: "Что было этой ночью?" },
  { id: "quality", label: "Почему такой результат?" },
  { id: "changes", label: "Что изменилось?" },
  { id: "today", label: "Что сделать сегодня?" },
  { id: "doctor", label: "Что обсудить с врачом?" },
  { id: "data", label: "Как улучшить данные?" },
] as const;
export type VoxIntent = (typeof VOX_QUESTIONS)[number]["id"];
const aliases: Record<VoxIntent, readonly string[]> = {
  night: [
    "что было ночью",
    "что было за ночь",
    "итоги ночи",
    "what happened tonight",
    "what happened last night",
  ],
  quality: [
    "почему такой результат",
    "почему такое качество",
    "качество записи",
    "почему такой результат/качество",
    "why this result",
    "recording quality",
  ],
  changes: [
    "что изменилось",
    "сравни с предыдущими ночами",
    "what changed",
    "compare nights",
  ],
  today: [
    "что сделать сегодня",
    "что делать сегодня",
    "what to do today",
    "what should i do today",
  ],
  doctor: [
    "что обсудить с врачом",
    "отчет для врача",
    "what to discuss with a doctor",
    "doctor report",
  ],
  data: [
    "как улучшить данные",
    "как улучшить запись",
    "how to improve data",
    "improve recording",
  ],
};
function normalizeQuestion(text: string): string {
  return text
    .normalize("NFKC")
    .toLocaleLowerCase("ru-RU")
    .replace(/ё/g, "е")
    .trim()
    .replace(/[?!.]+$/u, "")
    .trim()
    .replace(/\s+/gu, " ");
}
/** Exact allow-list: no fuzzy matching to medical/off-topic requests. */
export function resolveVoxQuestion(text: string): VoxIntent | null {
  if (typeof text !== "string" || text.length > 160) return null;
  const normalized = normalizeQuestion(text);
  return (
    VOX_QUESTIONS.find((q) =>
      [q.id, q.label, ...aliases[q.id]].some(
        (label) => normalizeQuestion(label) === normalized,
      ),
    )?.id ?? null
  );
}
export type VoxContext = {
  recordings: readonly Recording[];
  journals: Readonly<Record<string, NightJournal>>;
  nightId?: string | null;
  asOf: number;
  timeZone: string;
};
export type VoxEvidence = {
  nightId: string;
  label: string;
  value: string;
  source: string;
};
export type VoxAction = {
  id: "open-night" | "trends" | "diary" | "settings" | "record" | "doctor";
  label: string;
  nightId?: string;
};
export type VoxAnswer = {
  intent: VoxIntent | "unsupported";
  status: "ready" | "limited" | "empty" | "unsupported";
  nightId: string | null;
  title: string;
  paragraphs: string[];
  evidence: VoxEvidence[];
  actions: VoxAction[];
  disclaimer: string;
};
const DISCLAIMER =
  "Вокс объясняет только локальные наблюдения. Это не диагноз, не оценка риска апноэ, не доказательство причинной связи и не замена консультации врача.";
const format = (v: number) =>
  new Intl.NumberFormat("ru-RU", { maximumFractionDigits: 2 }).format(v);
const actionLabels: Record<VoxAction["id"], string> = {
  "open-night": "Открыть запись",
  trends: "Открыть динамику",
  diary: "Открыть дневник",
  settings: "Открыть настройки",
  record: "Перейти к записи",
  doctor: "Открыть отчёт для врача",
};
const action = (id: VoxAction["id"], nightId?: string): VoxAction => ({
  id,
  label: actionLabels[id],
  ...(nightId ? { nightId } : {}),
});
function chooseNight(context: VoxContext): Recording | undefined {
  const completed = context.recordings.filter(
    (n) =>
      !!n.id &&
      isVoxNightAvailable(n) &&
      Number.isFinite(n.startedAt) &&
      n.startedAt > 0 &&
      n.startedAt <= context.asOf &&
      (n.endedAt === undefined ||
        (Number.isFinite(n.endedAt) &&
          n.endedAt <= context.asOf &&
          n.endedAt >= n.startedAt)),
  );
  const counts = new Map<string, number>();
  for (const row of context.recordings)
    counts.set(row.id, (counts.get(row.id) ?? 0) + 1);
  const unique = completed.filter((n) => counts.get(n.id) === 1);
  return context.nightId != null
    ? unique.find((n) => n.id === context.nightId)
    : unique.reduce<Recording | undefined>(
        (latest, n) => (!latest || n.startedAt > latest.startedAt ? n : latest),
        undefined,
      );
}
/** Local finite-state FAQ, no network, storage, audio reads, permission requests or free-text echo. */
export function answerVoxQuestion(
  context: VoxContext,
  query: VoxIntent | string,
): VoxAnswer {
  const resolved = resolveVoxQuestion(query);
  const question = VOX_QUESTIONS.find((q) => q.id === resolved);
  const answer: VoxAnswer = {
    intent: question?.id ?? "unsupported",
    status: "unsupported",
    nightId: null,
    title: question?.label ?? "Выберите вопрос о записи",
    paragraphs: [],
    evidence: [],
    actions: [],
    disclaimer: DISCLAIMER,
  };
  if (!question) {
    answer.paragraphs.push(
      "Я локальный помощник с ограниченным набором вопросов. Выберите тему из меню: свободные запросы и медицинские назначения я не обрабатываю.",
    );
    return answer;
  }
  const n = chooseNight(context);
  if (!n) {
    answer.status = "empty";
    answer.paragraphs.push(
      context.nightId != null
        ? "Выбранная завершённая запись недоступна."
        : "Пока нет завершённой записи, по которой можно ответить.",
    );
    answer.actions.push(action("record"));
    return answer;
  }
  answer.nightId = n.id;
  answer.status = "ready";
  const add = (label: string, value: string, source: string, nightId = n.id) =>
    answer.evidence.push({ nightId, label, value, source });
  const say = (text: string) => answer.paragraphs.push(text);
  const limitation = (text: string) => {
    answer.status = "limited";
    say(text);
  };
  const p = buildNightQualityPassport(n);
  const duration = p.capture.recordedSeconds.value;
  const partial =
    n.status === "interrupted" ||
    n.recoveryPending ||
    n.snoreAnalysisStatus === "incomplete";
  const coverage = p.analysis.windowCoverage.value;
  const model = p.analysis.model.value;
  const validAnalysis =
    (p.analysis.status.value === "ready" ||
      p.analysis.status.value === "incomplete") &&
    Array.isArray(n.snoreEvents);
  const markers = validAnalysis ? getValidSnoreEvents(n) : null;
  const journal =
    context.journals[n.id]?.recordingId === n.id
      ? context.journals[n.id]
      : undefined;
  const observations = journal
    ? CHECK_IN_QUESTIONS.map((q) => ({
        ...q,
        ...observedCheckIn(n.id, q.key, journal, journal.observationsV1),
      }))
    : [];
  const explicit = observations.filter(
    (o) => o.source === "explicit-check-in" && o.value !== null,
  );
  const positiveSymptoms = observations.filter(
    (o) =>
      [
        "witnessedBreathingPause",
        "gaspingOrChoking",
        "daytimeSleepiness",
        "morningHeadache",
      ].includes(o.key) && o.value === true,
  );
  const addObservation = (o: (typeof observations)[number]) =>
    add(
      o.label,
      typeof o.value === "number"
        ? `${o.value}/5`
        : o.value === true
          ? "Да"
          : "Нет",
      o.source === "explicit-check-in"
        ? "Подтверждённый чек-ин"
        : "Прежняя сохранённая положительная отметка",
    );
  const addMarks = () => {
    if (markers !== null)
      add(
        "Отметки модели",
        String(markers.length),
        model?.version ?? "Сохранённые отметки; версия неизвестна",
      );
  };
  const roomGuard = () => {
    if (n.bedroomMode !== "solo")
      limitation(
        n.bedroomMode === "partner"
          ? "Это общая запись комнаты; нельзя приписать все отметки именно вам."
          : "Режим спальни не указан; принадлежность звуков человеку неизвестна.",
      );
  };
  const captureGuard = () => {
    if (partial)
      limitation(
        "Запись прервана или анализ неполный: итог не описывает всю ночь.",
      );
    if (duration === null)
      limitation("Длительность записи достоверно не установлена.");
    else if (duration < 7200)
      limitation("Короткая запись не характеризует всю ночь.");
    if (p.capture.clock.value !== "consistent")
      limitation("Точная привязка событий ко времени не подтверждена.");
  };
  const markGuard = () => {
    if (markers === null)
      limitation(
        "Результат анализа отметок недоступен: неизвестное количество не равно нулю.",
      );
    else if (markers.length === 0)
      say(
        "Ноль сохранённых отметок модели не исключает храп или нарушения дыхания.",
      );
    if (coverage === null || coverage < 0.95 || !model)
      limitation("Полнота анализа или версия модели не подтверждена.");
  };
  switch (question.id) {
    case "night":
      if (duration !== null)
        add(
          "Длительность записи",
          `${format(duration / 3600)} ч`,
          "Метаданные записи",
        );
      say(
        "Это наблюдения по сохранённой аудиозаписи, а не измеренное время сна.",
      );
      addMarks();
      captureGuard();
      roomGuard();
      markGuard();
      if (explicit.length) explicit.forEach(addObservation);
      else
        say(
          "Подтверждённых ответов чек-ина нет; пропуск не означает отсутствие симптомов.",
        );
      answer.actions.push(action("open-night", n.id), action("diary", n.id));
      break;
    case "quality":
      if (model) add("Модель", model.version, p.analysis.model.source);
      else limitation("Версия акустической модели неизвестна.");
      if (model?.fallback)
        say(
          "Использована резервная модель YAMNet; результаты нельзя автоматически сравнивать с AST.",
        );
      if (coverage !== null)
        add(
          "Обработанные окна",
          `${format(coverage * 100)}%`,
          p.analysis.windowCoverage.source,
        );
      else limitation("Доля обработанных окон неизвестна.");
      if (p.envelope.bucketCoverage.value !== null)
        add(
          "Заполненность огибающей",
          `${format(p.envelope.bucketCoverage.value * 100)}%`,
          p.envelope.bucketCoverage.source,
        );
      if (p.issues.includes("possible-full-scale-peak"))
        say(
          "Есть пики около полного масштаба; по огибающей нельзя определить долю искажённых отсчётов.",
        );
      captureGuard();
      roomGuard();
      markGuard();
      say(
        "Целостность всех аудиофрагментов и клиническое качество сигнала не подтверждены этим паспортом; уровень шума и отношение сигнал/шум не измерены.",
      );
      if (duration !== null && duration < 60)
        say("Для 60-секундного окна ритма запись слишком короткая.");
      answer.actions.push(action("open-night", n.id), action("settings"));
      break;
    case "changes": {
      const inputs = context.recordings.map((recording) => ({
        recording,
        diary: confirmedDiaryFromObservationsV1(
          recording.id,
          context.journals[recording.id]?.observationsV1,
        ),
      }));
      let compared = 0;
      try {
        const targetDate = nightLocalDate(n.startedAt, context.timeZone);
        for (const metric of [
          "recordedHours",
          "candidateMarkersPerRecordedHour",
          "restedRating",
        ] as const satisfies readonly Metric[]) {
          const result = personalBaseline(inputs, {
            metric,
            targetDate,
            timeZone: context.timeZone,
            asOf: context.asOf,
          });
          if (
            result.status !== "observed" ||
            result.target?.nightId !== n.id ||
            !result.baseline
          )
            continue;
          compared++;
          const target = result.target;
          const baseline = result.baseline;
          say(
            `${result.label}: ${format(target.value)} ${target.unit}; личная медиана за ${baseline.n} сопоставимых ночей из 28 — ${format(baseline.median)} ${target.unit}. Не включено: ${result.exclusions.length}.`,
          );
          for (const obs of [target, ...baseline.observations])
            add(
              result.label,
              `${format(obs.value)} ${obs.unit}`,
              obs.provenance,
              obs.nightId,
            );
        }
      } catch {
        limitation("Не удалось определить сопоставимые календарные даты.");
      }
      if (!compared)
        limitation(
          "Для сравнения нужно не менее 7 сопоставимых прежних ночей с подтверждёнными данными и такой же методикой. Пока подходящего ряда нет.",
        );
      else
        say(
          "Это описательное сравнение с личной историей: оно не доказывает улучшение здоровья или влияние привычек.",
        );
      if (n.bedroomMode !== "solo") roomGuard();
      captureGuard();
      answer.actions.push(action("trends"), action("open-night", n.id));
      break;
    }
    case "today":
      say(
        "Можно уточнить сохранённые наблюдения: проверить отмеченные фрагменты и записать самочувствие в чек-ине. Не меняйте лечение на основании записи.",
      );
      if (!explicit.length)
        say("Дневник пока не содержит подтверждённых ответов.");
      else explicit.forEach(addObservation);
      if (positiveSymptoms.length)
        say("Если вас беспокоят отмеченные симптомы, обсудите их с врачом.");
      captureGuard();
      roomGuard();
      answer.actions.push(
        action("diary", n.id),
        action("open-night", n.id),
        action("record"),
      );
      break;
    case "doctor": {
      positiveSymptoms.forEach(addObservation);
      if (positiveSymptoms.length)
        say(
          "Обсудите отмеченные наблюдения с врачом-сомнологом; укажите, какие вы или другой человек действительно заметили.",
        );
      else
        say(
          "В сохранённых ответах нет подтверждённых положительных отметок этих симптомов; это не подтверждает их отсутствие.",
        );
      const rhythms = getValidRespiratoryAcousticEvents(n);
      if (rhythms.length && duration !== null && duration >= 60) {
        add(
          "Акустические отметки ритма",
          String(rhythms.length),
          "Сохранённые отметки ритма",
        );
        say(
          "Это акустические события для обсуждения с врачом, а не подтверждённые остановки дыхания.",
        );
      }
      addMarks();
      captureGuard();
      roomGuard();
      markGuard();
      answer.actions.push(action("doctor", n.id), action("open-night", n.id));
      break;
    }
    case "data":
      say(
        "Для следующей записи расположите микрофон рядом с кроватью, не закрывайте его, обеспечьте питание устройства и свободное место в хранилище. Проверьте режим спальни и добавьте собственные ответы чек-ина. Настройки не изменяются автоматически.",
      );
      if (model)
        add(
          "Сохранённая версия модели",
          model.version,
          p.analysis.model.source,
        );
      captureGuard();
      roomGuard();
      markGuard();
      answer.actions.push(
        action("settings"),
        action("diary", n.id),
        action("record"),
      );
      break;
  }
  return answer;
}
