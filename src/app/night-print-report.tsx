"use client";
import { createPortal } from "react-dom";
import { useState } from "react";
import { healthDeviceClock } from "@/lib/health-device-time";
import { hasContinuousAudioClock } from "@/lib/recordings";
import type {
  HealthDeviceKind,
  HealthDeviceSummary,
} from "@/lib/health-device-sync";
import {
  buildClinicalSummary,
  CLINICAL_SCREENING_SOURCE,
  type ClinicalScreeningAnswers,
  type ClinicalSection,
} from "@/lib/clinical-screening";
import {
  isNativeMacPrint,
  printLocalMacReport,
  printLocalMobileReport,
  saveLocalMacReport,
} from "@/lib/mobile-print-report";
import { isNativeMobile } from "@/lib/mobile-night-recorder";
import type { NightJournal, Recording } from "@/lib/recordings";
import {
  getValidRespiratoryAcousticEvents,
  getValidSnoreEvents,
} from "@/lib/sleep-insights";

type DisplayClock = ReturnType<typeof healthDeviceClock>;
const formatTime = (clock: DisplayClock, time: number) =>
  Number.isFinite(time) && !Number.isNaN(new Date(time).getTime())
    ? clock.format(time)
    : "Неизвестно";
function formatEventTime(
  clock: DisplayClock,
  night: Recording,
  second: number,
) {
  if (
    !Number.isFinite(night.startedAt) ||
    night.startedAt <= 0 ||
    !Number.isFinite(second) ||
    second < 0
  )
    return "Неизвестно";
  const wallTime = formatTime(clock, night.startedAt + second * 1000);
  if (wallTime === "Неизвестно") return wallTime;
  return `${hasContinuousAudioClock(night) && night.status !== "interrupted" ? "" : "≈"}${wallTime}`;
}
const flag = (value: boolean | undefined) =>
  value === undefined ? "Нет данных" : value ? "Да" : "Нет";

type NightReportProps = {
  night: Recording;
  journal?: NightJournal;
  clinicalAnswers?: ClinicalScreeningAnswers;
  healthSummaries?: readonly HealthDeviceSummary[];
};

function ClinicalPrintSection({ section }: { section: ClinicalSection }) {
  return (
    <section>
      <h3>{section.heading}</h3>
      <table>
        <thead>
          <tr>
            <th>Источник / показатель</th>
            <th>Наблюдение</th>
          </tr>
        </thead>
        <tbody>
          {section.rows.map(({ label, value }) => (
            <tr key={label}>
              <th scope="row">{label}</th>
              <td>{value}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}

const healthKindLabels: Record<HealthDeviceKind, string> = {
  heartRate: "Пульс",
  spo2: "SpO₂",
  respiratoryRate: "Частота дыхания",
  sleepStage: "Стадии сна",
  breathingDisturbances: "Нарушения дыхания Apple",
  bloodPressure: "Артериальное давление",
};
const nfmt = (value: number) =>
  value.toLocaleString("ru-RU", { maximumFractionDigits: 2 });
const validCount = (value: unknown): value is number =>
  typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
function measureCount(count: number, labels: [string, string, string]) {
  const last = count % 10,
    lastTwo = count % 100;
  return `${count} ${lastTwo >= 11 && lastTwo <= 14 ? labels[2] : last === 1 ? labels[0] : last >= 2 && last <= 4 ? labels[1] : labels[2]}`;
}
function validRange(value: { min: number; max: number } | undefined) {
  return (
    !!value &&
    Number.isFinite(value.min) &&
    Number.isFinite(value.max) &&
    value.min <= value.max
  );
}
const rangeText = (value: { min: number; max: number }) =>
  `${nfmt(value.min)}–${nfmt(value.max)}`;

function HealthPrintSection({
  night,
  summaries,
  displayClock,
}: {
  night: Recording;
  summaries: readonly HealthDeviceSummary[];
  displayClock: DisplayClock;
}) {
  // The trusted storage returns summaries for one recording. Avoid printing a
  // stale/mismatched time window if the caller accidentally passes another night.
  const end = Number.isFinite(night.endedAt)
    ? night.endedAt!
    : night.startedAt + night.duration * 1000;
  const selected = summaries.filter(
    (summary) =>
      summary.window.startMs === Math.floor(night.startedAt) &&
      summary.window.endMs === Math.ceil(end) &&
      (summary.source === "apple-health" ||
        summary.source === "health-connect"),
  );
  return (
    <section aria-label="Импортированные данные здоровья">
      <h2>Импортированные данные здоровья</h2>
      {!selected.length ? (
        <p>
          Данные Apple Health и Health Connect не импортированы в эту запись или
          актуальный интервал не подтверждён.
        </p>
      ) : (
        <>
          <p>
            Показаны только сохранённые агрегаты. Число образцов и средние
            наблюдавшихся значений — не непрерывное измерение, не длительность
            сна и не диагноз. Точность устройства не проверена приложением;
            отсутствие данных не исключает апноэ.
          </p>
          {selected.map((summary) => {
            const apple = summary.source === "apple-health";
            const kinds: HealthDeviceKind[] = [
              "heartRate",
              "spo2",
              "respiratoryRate",
              "sleepStage",
              apple ? "breathingDisturbances" : "bloodPressure",
            ];
            const missing = kinds.filter((kind) =>
              summary.missingKinds.includes(kind),
            );
            const failed = kinds.filter((kind) =>
              summary.failedKinds.includes(kind),
            );
            const countText = (
              count: number | undefined,
              labels: [string, string, string],
            ) =>
              validCount(count) ? measureCount(count, labels) : "нет данных";
            const observedText = (
              kind:
                | "heartRate"
                | "spo2"
                | "respiratoryRate"
                | "breathingDisturbances",
              unit: string,
            ) => {
              const count = summary.counts[kind];
              if (!validCount(count) || count === 0)
                return "Нет сохранённых измерений";
              const number = countText(count, [
                "измерение",
                "измерения",
                "измерений",
              ]);
              const stats = summary.numeric[kind];
              if (
                !stats ||
                stats.count !== count ||
                !validRange(stats) ||
                !Number.isFinite(stats.mean) ||
                stats.mean < stats.min ||
                stats.mean > stats.max
              )
                return `${number}; числовая сводка: нет данных`;
              return `${number}; диапазон ${rangeText(stats)} ${unit}; среднее ${nfmt(stats.mean)} ${unit}.`;
            };
            const stageCount = summary.counts.sleepStage;
            const bp = summary.bloodPressure;
            const bpCount = summary.counts.bloodPressure;
            const bpText =
              !validCount(bpCount) || bpCount === 0
                ? "Нет сохранённых измерений"
                : bp &&
                    bp.count === bpCount &&
                    validRange(bp.systolic) &&
                    validRange(bp.diastolic)
                  ? `${countText(bpCount, ["пара", "пары", "пар"])}; систолическое ${rangeText(bp.systolic)}; диастолическое ${rangeText(bp.diastolic)} мм рт. ст. Отдельные диапазоны парных замеров, не диагноз гипертензии.`
                  : `${countText(bpCount, ["пара", "пары", "пар"])}; числовая сводка: нет данных`;
            return (
              <section key={summary.source}>
                <h3>{apple ? "Apple Health" : "Health Connect"}</h3>
                <p>
                  {summary.window.approximate || !hasContinuousAudioClock(night)
                    ? "Расчётный интервал (точное сопоставление недоступно)"
                    : "Интервал импорта (время отображения)"}
                  : {formatTime(displayClock, summary.window.startMs)} —{" "}
                  {formatTime(displayClock, summary.window.endMs)}.
                </p>
                <p>
                  {summary.state === "partial"
                    ? "Неполные данные."
                    : "Чтение завершено; полнота измерений неизвестна."}{" "}
                  {summary.truncated ? "Набор ограничен лимитом импорта." : ""}{" "}
                  Всего сохранено:{" "}
                  {countText(summary.observationCount, [
                    "образец",
                    "образца",
                    "образцов",
                  ])}
                  .
                </p>
                <p>
                  Происхождение по метаданным: часы —{" "}
                  {countText(summary.originCounts.watch, [
                    "образец",
                    "образца",
                    "образцов",
                  ])}
                  ; другие источники —{" "}
                  {countText(summary.originCounts.other, [
                    "образец",
                    "образца",
                    "образцов",
                  ])}
                  ; неизвестно —{" "}
                  {countText(summary.originCounts.unknown, [
                    "образец",
                    "образца",
                    "образцов",
                  ])}
                  . Это не подтверждает модель устройства или достоверность
                  показаний.
                </p>
                <table>
                  <thead>
                    <tr>
                      <th>Показатель</th>
                      <th>Сохранённые данные</th>
                    </tr>
                  </thead>
                  <tbody>
                    <tr>
                      <th scope="row">Пульс</th>
                      <td>{observedText("heartRate", "уд/мин")}</td>
                    </tr>
                    <tr>
                      <th scope="row">SpO₂</th>
                      <td>{observedText("spo2", "%")}</td>
                    </tr>
                    <tr>
                      <th scope="row">Частота дыхания</th>
                      <td>
                        {observedText("respiratoryRate", "дыханий в мин")}
                      </td>
                    </tr>
                    <tr>
                      <th scope="row">Стадии сна</th>
                      <td>
                        {validCount(stageCount) && stageCount > 0
                          ? `${countText(stageCount, ["интервал", "интервала", "интервалов"])}; число интервалов не является длительностью сна или отдельных стадий.`
                          : "Нет сохранённых интервалов"}
                      </td>
                    </tr>
                    {apple ? (
                      <tr>
                        <th scope="row">Нарушения дыхания Apple</th>
                        <td>
                          {observedText(
                            "breathingDisturbances",
                            "ед. Apple (count)",
                          )}{" "}
                          Исходный показатель Apple Health; не AHI, не число
                          подтверждённых эпизодов апноэ, не диагноз.
                        </td>
                      </tr>
                    ) : (
                      <tr>
                        <th scope="row">Артериальное давление</th>
                        <td>{bpText}</td>
                      </tr>
                    )}
                  </tbody>
                </table>
                {missing.length > 0 && (
                  <p>
                    Нет сохранённых данных по запрошенным типам:{" "}
                    {missing.map((kind) => healthKindLabels[kind]).join(", ")}.
                    Причина может быть неизвестна (нет измерений или доступ не
                    предоставлен).
                  </p>
                )}
                {failed.length > 0 && (
                  <p>
                    Ошибка чтения для типов:{" "}
                    {failed.map((kind) => healthKindLabels[kind]).join(", ")}.
                    Сохранилась только доступная часть данных.
                  </p>
                )}
              </section>
            );
          })}
          <p>
            Данные двух сервисов не суммируются: одна и та же запись может
            присутствовать в обоих. Пропуски не заполняются, показатели не
            участвуют в расчёте клинических ответов или оценке риска апноэ.
          </p>
        </>
      )}
    </section>
  );
}

export function NightPrintReport({
  night,
  journal,
  clinicalAnswers,
  healthSummaries = [],
}: NightReportProps) {
  const displayClock = healthDeviceClock(undefined, "second");
  const selectedJournal =
    journal?.recordingId === night.id ? journal : undefined;
  const clinical = buildClinicalSummary({
    answers: clinicalAnswers,
    recording: night,
    journal: selectedJournal,
  });
  const rhythm = getValidRespiratoryAcousticEvents(night).filter(
    (event) => event.kind === "rhythm-cycle",
  );
  const events = getValidSnoreEvents(night);
  const partner = night.bedroomMode === "partner";
  return (
    <article
      className="night-print-report"
      aria-hidden="true"
      aria-label="Отчёт о наблюдении за сном"
    >
      <h1>Отчёт о наблюдении за сном</h1>
      <p>
        Период: {formatTime(displayClock, night.startedAt)} —{" "}
        {formatTime(
          displayClock,
          night.endedAt ?? night.startedAt + night.duration * 1000,
        )}
      </p>
      <p>{displayClock.label}</p>
      {(!hasContinuousAudioClock(night) || night.status === "interrupted") && (
        <p>
          ≈ — расчётные часы; паузы и восстановление записи могут нарушать
          точное сопоставление с медицинскими измерениями.
        </p>
      )}
      <p>
        Длительность записи: {Math.floor(Math.max(0, night.duration) / 60)} мин.
        Статус:{" "}
        {night.status === "ready"
          ? "Завершена"
          : night.status === "interrupted"
            ? "Прервана"
            : "В процессе"}
        .
      </p>
      <p>
        Режим:{" "}
        {partner ? "С партнёром" : "Один источник / совместный режим не указан"}
        . Предполагаемые звуки храпа:{" "}
        {night.snoreAnalysisStatus === "unavailable" ||
        (night.snoreAnalysisStatus === undefined && !events.length)
          ? "нет данных"
          : events.length}
        . Покрытие анализа:{" "}
        {night.snoreAnalysisCoverage === undefined
          ? "неизвестно"
          : Math.round(night.snoreAnalysisCoverage * 100) + "%"}
        . Статус анализа:{" "}
        {night.snoreAnalysisStatus === "ready"
          ? "доступен"
          : night.snoreAnalysisStatus === "incomplete"
            ? "неполный"
            : "недоступен или неизвестен"}
        .
      </p>
      {partner && (
        <p>
          Атрибуция источников (экспериментальная): мои по профилю или выбору —{" "}
          {events.filter((e) => e.speakerLabel === "user").length}; вероятно мои
          — {events.filter((e) => e.speakerLabel === "likely_user").length};
          предположительно партнёр —{" "}
          {events.filter((e) => e.speakerLabel === "partner").length};
          неизвестно —{" "}
          {
            events.filter(
              (e) => !e.speakerLabel || e.speakerLabel === "unknown",
            ).length
          }
          .
        </p>
      )}
      <h2>Дыхательный ритм (акустические интервалы)</h2>
      <p>
        Контекстная модель:{" "}
        {night.rhythmModelAvailable === true
          ? "доступна"
          : night.rhythmModelAvailable === false
            ? "недоступна"
            : "статус неизвестен"}
        . Отмеченные интервалы:{" "}
        {night.rhythmModelAvailable === true || rhythm.length
          ? rhythm.length
          : "нет данных"}
        .
      </p>
      <p>
        Временной интервал — участок записи, не измеренная длительность события.
        Отмеченные интервалы основаны на 60-секундных окнах и являются
        экспериментальными акустическими признаками, не диагностикой апноэ и не
        подтверждением остановки дыхания. Отсутствие отметок не исключает
        нарушений. Оценки модели не являются медицинскими вероятностями.
      </p>
      {rhythm.length > 0 && (
        <table>
          <thead>
            <tr>
              <th>Начало (с UTC-смещением)</th>
              <th>Конец (с UTC-смещением)</th>
              <th>Интервал от начала записи, с</th>
              <th>Оценка модели</th>
            </tr>
          </thead>
          <tbody>
            {rhythm.map((e) => (
              <tr key={e.id}>
                <td>{formatEventTime(displayClock, night, e.startSecond)}</td>
                <td>{formatEventTime(displayClock, night, e.endSecond)}</td>
                <td>
                  {Math.round(e.startSecond)}–{Math.round(e.endSecond)}
                </td>
                <td>{e.score.toFixed(2)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      <h2>Дневник (сообщено пользователем)</h2>
      <p>
        Замеченные паузы дыхания:{" "}
        {flag(selectedJournal?.witnessedBreathingPause)}. Пробуждение с удушьем:{" "}
        {flag(selectedJournal?.gaspingOrChoking)}. Дневная сонливость:{" "}
        {flag(selectedJournal?.daytimeSleepiness)}. Утренняя головная боль:{" "}
        {flag(selectedJournal?.morningHeadache)}.
      </p>
      <section>
        <h2>Скрининг и сведения для врача</h2>
        <h3>{clinical.heading}</h3>
        <p>{clinical.guidance}</p>
        <p>
          Ответы сообщены пользователем. Они не подтверждают диагноз и не
          заменяют обследование.
        </p>
        <ClinicalPrintSection section={clinical.somnologist} />
        <ClinicalPrintSection section={clinical.cardiologist} />
        <h3>Ограничения интерпретации</h3>
        <ul>
          {clinical.limitations.map((item) => (
            <li key={item}>{item}</li>
          ))}
        </ul>
        <p>{clinical.privacy}</p>
        <p>
          Клинический источник: {CLINICAL_SCREENING_SOURCE.title}; DOI:{" "}
          {CLINICAL_SCREENING_SOURCE.doi}.
        </p>
      </section>
      <HealthPrintSection
        night={night}
        summaries={healthSummaries}
        displayClock={displayClock}
      />
      <p>
        Не содержит аудио, эмбеддингов и личных заметок. Предназначен для
        обсуждения наблюдений со специалистом по сну. Для медицинской
        диагностики требуется соответствующее исследование сна.
      </p>
    </article>
  );
}

export function PrintNightReportButton({
  night,
  journal,
  clinicalAnswers,
  healthSummaries,
}: NightReportProps) {
  const [printing, setPrinting] = useState(false);
  const [error, setError] = useState("");
  const [saveStatus, setSaveStatus] = useState("");
  const [showHtmlFallback, setShowHtmlFallback] = useState(false);
  const selector =
    "body > .night-print-report:not(.doctor-report):not(.period-clinical-print-report)";
  const macNative = isNativeMacPrint();
  const saveHtml = async () => {
    if (printing) return;
    setPrinting(true);
    setSaveStatus("");
    try {
      const saved = await saveLocalMacReport(selector);
      if (saved) setError("");
      setSaveStatus(
        saved
          ? "HTML-отчёт сохранён. Откройте его для печати или сохранения в PDF."
          : "Сохранение отменено.",
      );
    } catch {
      setError("Не удалось сохранить HTML-отчёт. Повторите попытку.");
    } finally {
      setPrinting(false);
    }
  };
  const print = async () => {
    if (printing) return;
    setError("");
    setSaveStatus("");
    setPrinting(true);
    if (macNative) setShowHtmlFallback(true);
    try {
      if (isNativeMobile()) await printLocalMobileReport(selector);
      else if (macNative) await printLocalMacReport(selector);
      else window.print();
    } catch {
      setError(
        macNative
          ? "Не удалось открыть диалог печати. Повторите попытку или сохраните локальный HTML-отчёт."
          : "Не удалось открыть диалог печати. Попробуйте ещё раз.",
      );
    } finally {
      setPrinting(false);
    }
  };
  return (
    <>
      <button
        type="button"
        className="button-secondary small"
        disabled={printing}
        onClick={print}
      >
        Печатный отчёт для сомнолога
      </button>
      {error && <p role="alert">{error}</p>}
      {showHtmlFallback && macNative && (
        <button
          type="button"
          className="button-secondary small"
          disabled={printing}
          onClick={saveHtml}
        >
          Сохранить отчёт (HTML)
        </button>
      )}
      {saveStatus && <p role="status">{saveStatus}</p>}
      {createPortal(
        <NightPrintReport
          night={night}
          journal={journal}
          clinicalAnswers={clinicalAnswers}
          healthSummaries={healthSummaries}
        />,
        document.body,
      )}
    </>
  );
}
