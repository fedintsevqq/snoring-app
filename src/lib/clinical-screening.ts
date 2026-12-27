import { observedCheckIn, type CheckInKey } from "./morning-check-in";
import { isAbpmSession, summarizeAbpm } from "./abpm";
import { isValidVitals, meanPressure, type Vitals } from "./bp-correlation";
import { analyzeEventResponse } from "./event-response";
import {
  hasContinuousAudioClock,
  type NightJournal,
  type Recording,
} from "./recordings";
import {
  getValidRespiratoryAcousticEvents,
  getValidSnoreEvents,
} from "./sleep-insights";
import {
  rhythmAnalysisDescription,
  snoreAnalysisAttribution,
} from "./snore-analysis-attribution";

/** Explicit adult self-report. Missing, unanswered or invalid entries are unknown, not no. */
export type ClinicalScreeningAnswers = {
  adultConfirmed?: boolean;
  excessiveDaytimeSleepiness?: boolean;
  habitualLoudSnoring?: boolean;
  witnessedBreathingPause?: boolean;
  gaspingOrChoking?: boolean;
  physicianDiagnosedHypertension?: boolean;
};
export const CLINICAL_SCREENING_QUESTIONS = [
  { key: "adultConfirmed", label: "Вам 18 лет или больше?" },
  {
    key: "excessiveDaytimeSleepiness",
    label: "Испытываете ли Вы выраженную дневную сонливость?",
  },
  {
    key: "habitualLoudSnoring",
    label: "Характерен ли для Вас регулярный громкий храп?",
  },
  {
    key: "witnessedBreathingPause",
    label: "Замечал ли кто-то остановки дыхания во время Вашего сна?",
  },
  {
    key: "gaspingOrChoking",
    label: "Бывают ли у Вас эпизоды хватания воздуха или удушья во сне?",
  },
  {
    key: "physicianDiagnosedHypertension",
    label: "Диагностировал ли врач у Вас артериальную гипертензию?",
  },
] as const satisfies readonly {
  key: keyof ClinicalScreeningAnswers;
  label: string;
}[];
export const CLINICAL_SCREENING_SOURCE = {
  title:
    "AASM: клиническое руководство по диагностическому обследованию взрослых при подозрении на обструктивное апноэ сна (2017)",
  doi: "10.5664/jcsm.6506",
  url: "https://pubmed.ncbi.nlm.nih.gov/28162150/",
} as const;

export type ClinicalFact = { label: string; value: string };
export type ClinicalSection = { heading: string; rows: ClinicalFact[] };
export type ClinicalSummary = {
  status: "insufficient-data" | "observed-signs" | "referral-guidance";
  heading: string;
  guidance: string;
  /** True ONLY when the explicit adult self-report meets the cited AASM clinical history criteria. */
  aasmAdultCriteriaMet: boolean;
  symptoms: ClinicalFact[];
  somnologist: ClinicalSection;
  cardiologist: ClinicalSection;
  limitations: string[];
  privacy: string;
};
const unknown = "Нет данных";
const flag = (value: unknown) =>
  value === true ? "Да" : value === false ? "Нет" : unknown;
const fmt = (n: number) => n.toFixed(1).replace(".", ",").replace(/,0$/, "");
const fact = (label: string, value: string): ClinicalFact => ({ label, value });
const clinicalLimitations = [
  "Это информация для обсуждения с врачом, а не диагностика или валидированная оценка вероятности апноэ; по ней нельзя определить тяжесть заболевания или назначить лечение.",
  "Отсутствие симптомов, акустических меток или совпадений по времени не исключает апноэ. Запись звука и бытовые носимые устройства не измеряют все параметры медицинского исследования сна.",
  "Акустические интервалы являются экспериментальными признаками. Их число и длительность не являются числом остановок дыхания, длительностью апноэ или индексом апноэ-гипопноэ (AHI).",
  "Совпадение звука, пульса, SpO₂ и давления по времени не устанавливает причинную связь. Повышенное давление само по себе не подтверждает гипертензию или апноэ. Не изменяйте лечение по этому отчёту.",
];

function vitalsText(value: Vitals | undefined): string {
  if (!isValidVitals(value)) return unknown;
  const bp = meanPressure(value);
  const pieces = [
    bp
      ? `${fmt(bp.sys)}/${fmt(bp.dia)} мм рт. ст.${value?.sys2 !== undefined ? " (среднее двух замеров)" : " (один замер)"}`
      : "АД: нет данных",
  ];
  pieces.push(
    value?.hr !== undefined ? `пульс ${value.hr} уд/мин` : "пульс: нет данных",
  );
  pieces.push(
    `приём лекарства по дневнику: ${flag(value?.medication).toLowerCase()}`,
  );
  return pieces.join("; ");
}

function wearableRows(
  recording: Recording | undefined,
  clockUsable: boolean,
): ClinicalFact[] {
  const samples = Array.isArray(recording?.biometrics)
    ? recording.biometrics
    : [];
  if (!samples.length || !recording) return [fact("Биометрия", unknown)];
  const rows = [
    fact(
      "Происхождение биометрии",
      "Импортированные измерения; источник не подтверждён, точность устройства не проверена приложением.",
    ),
  ];
  if (!clockUsable)
    return [
      ...rows,
      fact(
        "Сопоставление по времени",
        "Сопоставление с аудио недоступно: время записи прерывистое, неизвестное или незавершённое.",
      ),
    ];
  // Count directly measured unique seconds, not fill-forward estimates. Values
  // use the same input-validation bounds as the wearable data import.
  const duration = recording.duration;
  type Sample = { timestamp: number; value: number };
  const pulse = new Map<number, Sample>();
  const oxygen = new Map<number, Sample>();
  const retain = (
    map: Map<number, Sample>,
    second: number,
    timestamp: number,
    value: number,
  ) => {
    if (timestamp >= (map.get(second)?.timestamp ?? -Infinity))
      map.set(second, { timestamp, value });
  };
  for (const sample of samples) {
    if (!sample || !Number.isFinite(sample.timestamp)) continue;
    const offset = (sample.timestamp - recording.startedAt) / 1000;
    if (offset < 0 || offset >= duration) continue;
    const second = Math.floor(offset);
    if (
      typeof sample.heartRate === "number" &&
      Number.isFinite(sample.heartRate) &&
      sample.heartRate >= 20 &&
      sample.heartRate <= 250
    )
      retain(pulse, second, sample.timestamp, sample.heartRate);
    if (
      typeof sample.spo2 === "number" &&
      Number.isFinite(sample.spo2) &&
      sample.spo2 >= 50 &&
      sample.spo2 <= 100
    )
      retain(oxygen, second, sample.timestamp, sample.spo2);
  }
  const observed = (map: Map<number, Sample>, unit: string) => {
    if (!map.size) return unknown;
    const mean =
      [...map.values()].reduce((sum, item) => sum + item.value, 0) / map.size;
    return `Среднее наблюдаемых значений: ${fmt(mean)} ${unit}; прямые измерения в ${map.size} из ${Math.ceil(duration)} секунд записи.`;
  };
  rows.push(
    fact("Пульс", observed(pulse, "уд/мин")),
    fact("SpO₂", observed(oxygen, "%")),
    fact(
      "Ограничения биометрии",
      "Это покрытие измерениями времени записи, не время сна. Между измерениями значения неизвестны; средние не характеризуют норму или гипоксическую нагрузку.",
    ),
  );
  return rows;
}

function abpmRows(
  recording: Recording | undefined,
  clockUsable: boolean,
): ClinicalFact[] {
  if (!recording || !isAbpmSession(recording.abpm, recording))
    return [fact("СМАД", unknown)];
  const session = recording.abpm;
  const summary = summarizeAbpm(session);
  const pair = (bp: { sys: number; dia: number } | null) =>
    bp ? `${fmt(bp.sys)}/${fmt(bp.dia)} мм рт. ст.` : "Недостаточно данных";
  return [
    fact(
      "СМАД",
      `Импортировано: ${session.readings.length} замер(ов); интервал сна задан пользователем.`,
    ),
    fact(
      "Среднее СМАД вне указанного интервала сна",
      `${pair(summary.day)} (${summary.dayStats.count} замер(ов))`,
    ),
    fact(
      "Среднее СМАД в указанном интервале сна",
      `${pair(summary.night)} (${summary.nightStats.count} замер(ов))`,
    ),
    fact(
      "Разница средних систолических значений СМАД",
      summary.sysDip === null
        ? "Недостаточно данных"
        : `${fmt(summary.sysDip)}%; описательная разница, не диагноз`,
    ),
    fact(
      "Сопоставление СМАД и аудио",
      clockUsable
        ? "Возможно только в согласованных временных интервалах; замеры и звук не доказывают причинную связь."
        : "Недоступно: непрерывность времени аудио не подтверждена.",
    ),
  ];
}

/** Builds a deliberately non-diagnostic report. AASM adult guidance is deduced
 * only from explicit answers. Recording, BP and watch values cannot fill an answer. */
export function buildClinicalSummary({
  answers = {},
  recording,
  journal,
}: {
  answers?: ClinicalScreeningAnswers;
  recording?: Recording;
  journal?: NightJournal;
} = {}): ClinicalSummary {
  const adult = answers.adultConfirmed === true;
  const threeClinicalGroups = [
    answers.habitualLoudSnoring === true,
    answers.witnessedBreathingPause === true ||
      answers.gaspingOrChoking === true,
    answers.physicianDiagnosedHypertension === true,
  ];
  const aasmAdultCriteriaMet =
    adult &&
    answers.excessiveDaytimeSleepiness === true &&
    threeClinicalGroups.filter(Boolean).length >= 2;
  const symptoms = CLINICAL_SCREENING_QUESTIONS.map(({ key, label }) =>
    fact(label, flag(answers[key])),
  );
  // A journal belongs to this recording only. Its individual-night symptoms
  // are not equivalent to explicit habitual loud snoring or excessive sleepiness.
  const reported =
    recording && journal?.recordingId === recording.id ? journal : undefined;
  const reportedFlag = (key: CheckInKey) =>
    reported
      ? observedCheckIn(
          reported.recordingId,
          key,
          reported,
          reported.observationsV1,
        ).value
      : undefined;
  const journalFacts = [
    fact(
      "Дневник: замеченные паузы дыхания",
      flag(reportedFlag("witnessedBreathingPause")),
    ),
    fact(
      "Дневник: пробуждение с удушьем",
      flag(reportedFlag("gaspingOrChoking")),
    ),
    fact(
      "Дневник: дневная сонливость",
      flag(reportedFlag("daytimeSleepiness")),
    ),
    fact(
      "Дневник: утренняя головная боль",
      flag(reportedFlag("morningHeadache")),
    ),
  ];
  const usableRecord =
    recording &&
    recording.status !== "recording" &&
    Number.isFinite(recording.duration) &&
    recording.duration > 0
      ? recording
      : undefined;
  const clockUsable = Boolean(
    usableRecord &&
    usableRecord.status === "ready" &&
    Number.isFinite(usableRecord.startedAt) &&
    Number.isFinite(usableRecord.startedAt + usableRecord.duration * 1000) &&
    hasContinuousAudioClock(usableRecord),
  );
  const snore = usableRecord
    ? getValidSnoreEvents(usableRecord).filter(
        (event) => event.userReview !== "other_sound",
      )
    : [];
  const respiratory = usableRecord
    ? getValidRespiratoryAcousticEvents(usableRecord)
    : [];
  const rhythms = respiratory.filter((event) => event.kind === "rhythm-cycle");
  const otherRespiratory = respiratory.length - rhythms.length;
  const signs =
    threeClinicalGroups.some(Boolean) ||
    answers.excessiveDaytimeSleepiness === true ||
    reportedFlag("witnessedBreathingPause") === true ||
    reportedFlag("gaspingOrChoking") === true ||
    reportedFlag("daytimeSleepiness") === true ||
    reportedFlag("morningHeadache") === true ||
    snore.length > 0 ||
    respiratory.length > 0;
  const status = aasmAdultCriteriaMet
    ? "referral-guidance"
    : signs
      ? "observed-signs"
      : "insufficient-data";
  const heading =
    status === "referral-guidance"
      ? "Обсудите обследование сна с врачом"
      : status === "observed-signs"
        ? "Есть наблюдения для обсуждения с врачом"
        : "Недостаточно данных для выводов";
  const guidanceBase = aasmAdultCriteriaMet
    ? "По Вашим явным ответам присутствует сочетание симптомов и анамнеза, используемое руководством AASM при выборе диагностического обследования взрослых. Обсудите с врачом-сомнологом комплексную оценку сна и подходящее диагностическое исследование. Вид медицинского исследования выбирает врач."
    : signs
      ? "Отдельные ответы или наблюдения стоит обсудить с врачом-сомнологом. Они не подтверждают апноэ и не оценивают его тяжесть. Отсутствие других признаков не исключает апноэ."
      : "Данных недостаточно для оценки. Отсутствие отметок и отрицательные ответы не исключают апноэ. Если есть жалобы или подозрение на нарушения дыхания во сне, обратитесь к врачу не дожидаясь новых записей.";
  const guidance =
    answers.adultConfirmed === false
      ? `${guidanceBase} Для детей и подростков требуется отдельная оценка у врача; критерии для взрослых неприменимы.`
      : guidanceBase;
  const aasmText = aasmAdultCriteriaMet
    ? "По явным ответам: присутствует сочетание избранных клинических признаков из руководства AASM для взрослых; это не диагностический критерий."
    : !adult
      ? "Взрослый возраст явно не подтверждён, критерии AASM для взрослых не применены."
      : "По явным ответам сочетание не установлено. Это не означает низкий риск и не исключает апноэ.";
  const somnologistRows = [
    fact("Явные ответы (со слов пользователя)", aasmText),
    ...symptoms,
    ...journalFacts,
  ];
  if (usableRecord) {
    const snoreModel = snoreAnalysisAttribution(
      usableRecord.snoreAnalysisModelVersion,
      usableRecord.snoreAnalysisStatus !== "unavailable" &&
        (usableRecord.snoreAnalysisStatus !== undefined || snore.length > 0),
    );
    somnologistRows.push(
      fact(
        "Запись",
        `${fmt(usableRecord.duration / 60)} мин аудио, не время сна; ${usableRecord.status === "ready" ? "завершена" : "прервана"}.`,
      ),
      fact(
        "Модель звука",
        `${snoreModel.family === "unknown" ? "Версия модели не подтверждена" : snoreModel.label}; статус ${usableRecord.snoreAnalysisStatus === "ready" ? "доступен" : usableRecord.snoreAnalysisStatus === "incomplete" ? "неполный" : "недоступен или неизвестен"}.`,
      ),
      fact(
        "Покрытие анализа звука",
        typeof usableRecord.snoreAnalysisCoverage === "number" &&
          Number.isFinite(usableRecord.snoreAnalysisCoverage) &&
          usableRecord.snoreAnalysisCoverage >= 0 &&
          usableRecord.snoreAnalysisCoverage <= 1
          ? `${fmt(usableRecord.snoreAnalysisCoverage * 100)}% записи; это не качество клинического измерения`
          : unknown,
      ),
      fact(
        "Сохранённые метки предполагаемых звуков храпа",
        snore.length || usableRecord.snoreAnalysisStatus === "ready"
          ? `${snore.length}; отсутствие меток не исключает храп или апноэ`
          : unknown,
      ),
      fact(
        "Атрибуция",
        usableRecord.bedroomMode === "partner"
          ? "Режим с партнёром: общие акустические признаки комнаты не относятся автоматически к конкретному человеку."
          : usableRecord.bedroomMode === "solo"
            ? "Указан режим сна в одиночку; источник звука медицински не подтверждён."
            : "Режим спальни неизвестен; источник звука не подтверждён.",
      ),
      fact(
        "Экспериментальные интервалы дыхательного ритма",
        `${rhythms.length} сохранённых интервал(ов); ${rhythmAnalysisDescription(usableRecord.rhythmModelAvailable, usableRecord.duration)} Это участки записи, не измеренная длительность остановки дыхания.`,
      ),
      fact(
        "Другие экспериментальные звуковые метки дыхания",
        otherRespiratory
          ? `${otherRespiratory}; акустическое наблюдение, не подтверждение состояния дыхания`
          : "Нет сохранённых отметок; выполнение анализа полностью неизвестно",
      ),
      fact(
        "Время аудио",
        clockUsable
          ? "Непрерывность времени записи не опровергнута; совпадение не доказывает причинную связь."
          : "Точное сопоставление недоступно: время записи неполное или неизвестное.",
      ),
    );
  } else {
    somnologistRows.push(
      fact("Завершённая или сохранённая аудиозапись", unknown),
    );
  }
  const cardiologistRows = [
    fact(
      "Диагностированная врачом гипертензия",
      flag(answers.physicianDiagnosedHypertension),
    ),
    fact(
      "Вечерние показатели по дневнику",
      vitalsText(reported?.eveningVitals),
    ),
    fact(
      "Утренние показатели по дневнику",
      vitalsText(reported?.morningVitals),
    ),
    ...abpmRows(usableRecord, clockUsable),
    ...wearableRows(usableRecord, clockUsable),
  ];
  if (
    clockUsable &&
    usableRecord &&
    usableRecord.biometrics?.length &&
    (snore.length || respiratory.length) &&
    (!usableRecord.abpm || isAbpmSession(usableRecord.abpm, usableRecord))
  ) {
    // Existing descriptive response analysis: controls, cuff guard, measured
    // coverage. Never use associations or their numeric values in triage.
    const response = analyzeEventResponse(usableRecord);
    cardiologistRows.push(
      fact(
        "ChronoSense: сопоставление звуковых меток (вдвоём — только подтверждённых как свои)",
        `${response.count} из ${response.total}; сравнимых тихих участков: ${response.control.count}. Совпадение не доказывает причинную связь.`,
      ),
    );
    if (response.count > 0) {
      const hrDelta = response.meanHrDelta;
      const spo2Delta = response.meanSpo2Delta;
      const { observed } = response;
      cardiologistRows.push(
        fact(
          "ChronoSense: среднее описательное изменение пульса",
          hrDelta !== null
            ? `${fmt(hrDelta)} уд/мин; прямые измерения до/после: ${observed.hrBeforePercent === null ? unknown : fmt(observed.hrBeforePercent) + "%"} / ${observed.hrAfterPercent === null ? unknown : fmt(observed.hrAfterPercent) + "%"}`
            : unknown,
        ),
        fact(
          "ChronoSense: среднее описательное изменение SpO₂",
          spo2Delta !== null
            ? `${fmt(spo2Delta)} п. п.; прямые измерения до/после: ${observed.spo2BeforePercent === null ? unknown : fmt(observed.spo2BeforePercent) + "%"} / ${observed.spo2AfterPercent === null ? unknown : fmt(observed.spo2AfterPercent) + "%"}`
            : unknown,
        ),
      );
    }
  }
  return {
    status,
    heading,
    guidance,
    aasmAdultCriteriaMet,
    symptoms,
    somnologist: {
      heading: "Наблюдения для врача-сомнолога",
      rows: somnologistRows,
    },
    cardiologist: {
      heading: "Наблюдения для врача-кардиолога",
      rows: cardiologistRows,
    },
    limitations: [...clinicalLimitations],
    privacy:
      "Расчёты выполняются на устройстве. В сводку не включаются аудио, эмбеддинги, идентификаторы записей, имя, дата рождения, свободные заметки или другие личные записи.",
  };
}
