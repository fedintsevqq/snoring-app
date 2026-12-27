"use client";

import { useMemo, useRef, useState, type ReactNode } from "react";
import { createPortal, flushSync } from "react-dom";
import { Printer } from "lucide-react";
import { CHECK_IN_QUESTIONS } from "../lib/morning-check-in";
import {
  buildClinicianPeriod,
  type ClinicianPeriodReport,
  type ReportDays,
} from "../lib/period-clinical-report";
import type { Recording, NightJournal } from "../lib/recordings";
import type { HealthDeviceSummary } from "../lib/health-device-sync";
import { isNativeMobile } from "../lib/mobile-night-recorder";
import {
  isNativeMacPrint,
  printLocalMacReport,
  printLocalMobileReport,
  saveLocalMacReport,
  serializePrintReport,
} from "../lib/mobile-print-report";

export const PERIOD_CLINICAL_PRINT_SELECTOR =
  "body > .period-clinical-print-report";
type Props = {
  recordings: readonly Recording[];
  journals: Readonly<Record<string, NightJournal | undefined>>;
  checkIns?: Readonly<Record<string, unknown>>;
  healthByRecording?: Readonly<
    Record<string, readonly HealthDeviceSummary[] | undefined>
  >;
  healthReadState?: "loading" | "ready" | "error";
  nowMs?: number;
  timeZone?: string;
  onPrint?: (selector: string) => Promise<void> | void;
  healthControls?: ReactNode;
};
const n = new Intl.NumberFormat("ru-RU", { maximumFractionDigits: 2 });
const num = (value: number | null | undefined) =>
  typeof value === "number" && Number.isFinite(value)
    ? n.format(value)
    : "нет данных";
const when = (ms: number | null, timeZone: string) =>
  ms === null
    ? "нет данных"
    : new Date(ms).toLocaleString("ru-RU", {
        timeZone,
        day: "2-digit",
        month: "2-digit",
        year: "numeric",
        hour: "2-digit",
        minute: "2-digit",
      });
const providerNames = {
  "apple-health": "Apple Health",
  "health-connect": "Health Connect",
} as const;
const clockNames = {
  consistent: "время согласуется",
  discontinuous: "разрыв времени",
  unknown: "время неизвестно",
} as const;
const statusNames = {
  ready: "Сохранена",
  interrupted: "Прервана",
  recording: "Идёт запись",
} as const;
const scopeNames: Record<string, string> = {
  solo: "Один",
  "shared-room": "Звук общей комнаты",
  "unknown-room": "Режим комнаты неизвестен",
};
const reasons: Record<string, string> = {
  "capture-not-complete": "Запись не завершена / метаданные не подтверждены",
  "clock-not-confirmed": "Время не подтверждено",
  "analysis-not-ready": "Анализ неполный или неизвестен",
  "window-coverage-low-or-unknown": "Недостаточное / неизвестное покрытие окон",
  "model-unconfirmed": "Версия модели неизвестна",
  "event-rows-unconfirmed": "Метки не подтверждены метаданными",
  "bedroom-scope-unknown": "Режим спальни неизвестен",
};
function observed(
  metric: {
    median: number | null;
    min: number | null;
    max: number | null;
    nights: number;
    missingNights: number;
  },
  unit: string,
) {
  return metric.nights
    ? `${num(metric.median)} ${unit} (диапазон ${num(metric.min)}–${num(metric.max)}; ${metric.nights} дат; пропусков ${metric.missingNights})`
    : `Нет данных; пропусков ${metric.missingNights}`;
}
function pair(v: { sys: number; dia: number } | null) {
  return v ? `${num(v.sys)}/${num(v.dia)}` : "нет данных";
}
const healthKindLabels: Record<string, string> = {
  heartRate: "пульс",
  spo2: "SpO₂",
  respiratoryRate: "дыхание",
  sleepStage: "стадии (по устройству)",
  breathingDisturbances: "нарушения дыхания (Apple)",
  bloodPressure: "АД",
};
function SectionTable({
  heading,
  rows,
}: {
  heading: string;
  rows: readonly [string, string][];
}) {
  return (
    <section>
      <h2>{heading}</h2>
      <table>
        <thead>
          <tr>
            <th scope="col">Показатель</th>
            <th scope="col">Наблюдения</th>
          </tr>
        </thead>
        <tbody>
          {rows.map(([label, value]) => (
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

export function PeriodClinicalReportBody({
  report,
  healthReadState,
}: {
  report: ClinicianPeriodReport;
  healthReadState?: Props["healthReadState"];
}) {
  const { period, inventory } = report;
  const acousticN = report.acousticGroups.reduce((sum, g) => sum + g.nights, 0);
  return (
    <div className="period-clinical-body">
      <h1>ХрапаНет · Наблюдения для врача за период</h1>
      <p>
        {period.start} — {period.end} · {period.days} календарных дат · часовой
        пояс {period.timeZone}. Составлено{" "}
        {when(period.generatedAt, period.timeZone)}.
      </p>
      <p>
        <strong>
          Для обсуждения с сомнологом или кардиологом. Это не диагноз, не оценка
          тяжести апноэ и не подтверждение его отсутствия.
        </strong>
      </p>
      <h2>Покрытие и полнота данных</h2>
      <p>
        Дат с записями: {inventory.datesWithSessions}; без записи:{" "}
        {inventory.datesWithoutSessions}. Основных завершённых сессий:{" "}
        {inventory.representativeNights}; сохранено всего:{" "}
        {inventory.readySessions}; прервано: {inventory.interruptedSessions};
        незавершённых: {inventory.recordingSessions}. Дополнительных/невыбранных
        сессий: {inventory.notRepresentative}; дубликатов исключено:{" "}
        {inventory.duplicateRows}; дат с недействительными метаданными (в
        доступных записях): {inventory.invalidDateRows}.
      </p>
      <p>
        В сводке одна самая длинная завершённая сессия на дату начала. Это время
        записи, не время сна. Дополнительные сессии видны ниже, но не повышают
        вес дня.
      </p>
      <h2>Акустические наблюдения</h2>
      <p>
        В сводке {acousticN} из {inventory.representativeNights} основных сессий
        с известным источником, согласованным временем, готовым анализом и
        покрытием не менее 95% окон (инженерная граница, не клиническая
        точность). Доля окон не равна доле времени. Группы разных моделей и
        режимов спальни не суммируются. Отметки не являются числом апноэ или
        AHI.
      </p>
      {report.acousticGroups.length ? (
        <table>
          <thead>
            <tr>
              <th>Источник / режим</th>
              <th>Сессии и часы записи</th>
              <th>Метки / час записи</th>
            </tr>
          </thead>
          <tbody>
            {report.acousticGroups.map((g) => (
              <tr key={`${g.modelVersion}|${g.scope}`}>
                <th scope="row">
                  {g.modelVersion} · {scopeNames[g.scope]}
                </th>
                <td>
                  {g.nights} · {num(g.recordedSeconds / 3600)} ч
                </td>
                <td>
                  {g.observedMarkers} / {num(g.markersPerRecordedHour)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : (
        <p>Недостаточно подтверждённых данных для сводки меток.</p>
      )}
      <p>
        Меткам ритма v7.2 соответствует участок записи, не измеренная
        длительность остановки дыхания. Положительные сохранённые метки
        приведены в детализации; покрытие ритма неизвестно. В общей комнате
        нельзя считать все слышимые звуки звуком пользователя.
      </p>
      <SectionTable
        heading="Дневник — ответы пользователя"
        rows={report.symptoms.map((s) => {
          const title = CHECK_IN_QUESTIONS.find((q) => q.key === s.key)!.label;
          return [
            title,
            s.rating
              ? `${observed(s.rating, "из 5")}; старых немедианных ответов без подтверждения ${s.legacyNondefault}`
              : `Да ${s.yes}; нет ${s.no}; явно не знаю ${s.explicitUnknown}; пропуск ${s.unanswered}; старых положительных отметок без подтверждения ${s.legacyNondefault}`,
          ];
        })}
      />
      <p>
        Пропуск, старые значения по умолчанию и «Не знаю» не считаются
        отрицательным симптомом. Это отдельные ночные ответы, не анкета о
        привычных симптомах.
      </p>
      <SectionTable
        heading="Ручной дневник АД и пульса"
        rows={[
          [
            "Утро · систолическое",
            observed(report.manual.morning.systolic, "мм рт. ст."),
          ],
          [
            "Утро · диастолическое",
            observed(report.manual.morning.diastolic, "мм рт. ст."),
          ],
          ["Утро · пульс", observed(report.manual.morning.pulse, "уд/мин")],
          ["Утро · пар измерений АД", num(report.manual.morning.pairCount)],
          [
            "Вечер · систолическое",
            observed(report.manual.evening.systolic, "мм рт. ст."),
          ],
          [
            "Вечер · диастолическое",
            observed(report.manual.evening.diastolic, "мм рт. ст."),
          ],
          ["Вечер · пульс", observed(report.manual.evening.pulse, "уд/мин")],
          ["Вечер · пар измерений АД", num(report.manual.evening.pairCount)],
        ]}
      />
      <p>
        Медиана наблюдений по датам; если два корректных ручных замера, берётся
        их среднее для даты. Утренние, вечерние и приборные данные не
        объединены. Не изменяйте лечение по этому отчёту.
      </p>
      <h2>Носимые устройства — раздельные источники</h2>
      {healthReadState !== "ready" && (
        <p>
          Сводки Apple Health / Health Connect не подтверждены полностью (
          {healthReadState === "error" ? "ошибка чтения" : "не загружены"}).
          Отсутствие сведений не означает отсутствие измерений.
        </p>
      )}
      <p>
        Медиана средних наблюдавшихся значений по сессиям, не непрерывное
        измерение и не медицинская норма; выборки по источникам не смешиваются.
        Точность устройств не проверена приложением.
      </p>
      {report.health.map((source) => (
        <SectionTable
          key={source.source}
          heading={providerNames[source.source]}
          rows={[
            [
              "Импортировано / отсутствует",
              `${source.importedNights} / ${source.missingNights} дат; неполных ${source.partialNights}; приближённых интервалов ${source.approximateNights}`,
            ],
            [
              "Пульс",
              `${observed(source.heartRate, "уд/мин")}; образцов ${source.heartRate.sampleCount}`,
            ],
            [
              "SpO₂",
              `${observed(source.spo2, "%")}; образцов ${source.spo2.sampleCount}`,
            ],
          ]}
        />
      ))}
      <SectionTable
        heading="JSON-биометрия (источник устройства неизвестен)"
        rows={[
          [
            "Пульс",
            `${observed(report.jsonWearable.heartRate, "уд/мин")}; прямых секундных отсчётов ${report.jsonWearable.heartRate.measuredSeconds}`,
          ],
          [
            "SpO₂",
            `${observed(report.jsonWearable.spo2, "%")}; прямых секундных отсчётов ${report.jsonWearable.spo2.measuredSeconds}`,
          ],
        ]}
      />
      <h2>СМАД (отдельный импорт)</h2>
      <p>
        Основных сессий с корректным импортом: {report.abpmNights}. Дневной и
        ночной интервалы заданы пользователем. Описательные наблюдения, не
        диагноз.
      </p>
      <h2>Детализация сессий и пропусков</h2>
      {report.sessions.length ? (
        <table>
          <thead>
            <tr>
              <th scope="col">Сессия</th>
              <th scope="col">Акустика / качество</th>
              <th scope="col">Ручные измерения / приборы</th>
            </tr>
          </thead>
          <tbody>
            {report.sessions.map((row, index) => (
              <tr key={index}>
                <th scope="row">
                  {when(row.startedAt, period.timeZone)}
                  <br />
                  {statusNames[row.status]}
                  {row.recoveryPending ? " · восстановление" : ""}
                  <br />
                  {row.representative
                    ? "Основная"
                    : "Дополнительная / исключена"}
                  <br />
                  {num(
                    row.recordedSeconds === null
                      ? null
                      : row.recordedSeconds / 3600,
                  )}{" "}
                  ч записи
                </th>
                <td>
                  {clockNames[row.clock]}
                  <br />
                  {row.acoustics.modelVersion ?? "Модель неизвестна"} ·{" "}
                  {scopeNames[row.acoustics.scope]}
                  <br />
                  Окна:{" "}
                  {row.acoustics.coverage === null
                    ? "нет данных"
                    : `${num(row.acoustics.coverage * 100)}%`}
                  <br />
                  Точное проанализированное время:{" "}
                  {num(row.acoustics.analyzedSeconds)} с<br />
                  Сохранённые отметки: {num(row.acoustics.observedMarkers)}
                  <br />
                  {row.acoustics.positiveRhythmIntervals === null
                    ? "Нет подтверждения покрытия ритма"
                    : `Положительные интервалы ритма: ${row.acoustics.positiveRhythmIntervals}`}
                  <br />
                  {row.acoustics.reasons
                    .map(
                      (reason) =>
                        reasons[reason] ?? "Метаданные не подтверждены",
                    )
                    .join("; ")}
                  {row.acoustics.roomSourceCounts && (
                    <>
                      <br />
                      Мои подтверждённые:{" "}
                      {row.acoustics.roomSourceCounts.confirmedUser}; вероятные:{" "}
                      {row.acoustics.roomSourceCounts.likelyUser}; партнёр:{" "}
                      {row.acoustics.roomSourceCounts.partner}; неизвестные:{" "}
                      {row.acoustics.roomSourceCounts.unknown}
                    </>
                  )}
                </td>
                <td>
                  АД утром: {pair(row.manual.morning.pressure)}; вечером:{" "}
                  {pair(row.manual.evening.pressure)} мм рт. ст.
                  <br />
                  Пульс вручную утром {num(row.manual.morning.pulse)}, вечером{" "}
                  {num(row.manual.evening.pulse)} уд/мин.
                  <br />
                  JSON: пульс {row.wearable.heartRate.count}, SpO₂{" "}
                  {row.wearable.spo2.count} секундных отсчётов
                  <br />
                  {row.health.map((h) => (
                    <span key={h.source}>
                      {providerNames[h.source]}:{" "}
                      {h.state === "missing" || h.state === "duplicate"
                        ? "нет подтверждённой сводки"
                        : `${h.state === "partial" ? "неполные" : "сохранённые"} · пульс ${h.heartRate?.count ?? "нет данных"}, SpO₂ ${h.spo2?.count ?? "нет данных"}${h.truncated ? "; ограничен импорт" : ""}${h.approximate ? "; приближённый интервал" : ""}`}
                      {h.originCounts && (
                        <>
                          <br />
                          Метаданные источника: часы {h.originCounts.watch},
                          другое {h.originCounts.other}, неизвестно{" "}
                          {h.originCounts.unknown}.
                        </>
                      )}
                      {h.failedKinds.length > 0 && (
                        <>
                          <br />
                          Ошибка чтения:{" "}
                          {h.failedKinds
                            .map((k) => healthKindLabels[k])
                            .join(", ")}
                          .
                        </>
                      )}
                      {h.missingKinds.length > 0 && (
                        <>
                          <br />
                          Нет измерений:{" "}
                          {h.missingKinds
                            .map((k) => healthKindLabels[k])
                            .join(", ")}
                          .
                        </>
                      )}
                      {h.respiratoryRate && (
                        <>
                          <br />
                          Частота дыхания: {num(h.respiratoryRate.mean)} /мин,
                          образцов {h.respiratoryRate.count}.
                        </>
                      )}
                      {h.sleepStageObservations !== null && (
                        <>
                          <br />
                          Образцов стадий по устройству:{" "}
                          {h.sleepStageObservations} (не время сна).
                        </>
                      )}
                      {h.breathingDisturbanceObservations !== null && (
                        <>
                          <br />
                          Образцов нарушений дыхания Apple:{" "}
                          {h.breathingDisturbanceObservations} (не число апноэ).
                        </>
                      )}
                      {h.bloodPressure && (
                        <>
                          <br />
                          АД прибора: {num(h.bloodPressure.systolic.min)}–
                          {num(h.bloodPressure.systolic.max)}/
                          {num(h.bloodPressure.diastolic.min)}–
                          {num(h.bloodPressure.diastolic.max)} мм рт. ст., пар{" "}
                          {h.bloodPressure.count}.
                        </>
                      )}
                      <br />
                    </span>
                  ))}
                  {row.abpm
                    ? `СМАД: ${row.abpm.readingCount} замеров; день ${pair(row.abpm.day)} (n=${row.abpm.dayCount}), указанный ночной интервал ${pair(row.abpm.night)} (n=${row.abpm.nightCount})`
                    : "СМАД: нет данных"}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : (
        <p>Записей за выбранные даты нет.</p>
      )}
      <footer>
        <p>
          Не содержит аудио, эмбеддингов, личных заметок и идентификаторов
          записей. Данные не отправляются автоматически. Совпадения по времени
          не устанавливают причинной связи. Отсутствие симптомов или меток не
          исключает апноэ. Обсудите повторяющиеся паузы дыхания, удушье или
          выраженную сонливость со специалистом.
        </p>
        <p>
          Клинический источник: AASM, Diagnostic Testing for Adult OSA, 2017,
          DOI 10.5664/jcsm.6506; Consumer Sleep Technology, PMID 29734997. Для
          диагностики требуется соответствующее исследование сна.
        </p>
      </footer>
    </div>
  );
}

export function PeriodClinicalReportPanel({
  recordings,
  journals,
  checkIns,
  healthByRecording,
  healthReadState,
  nowMs,
  timeZone,
  onPrint,
  healthControls,
}: Props) {
  const [days, setDays] = useState<ReportDays>(7);
  const [previewOpen, setPreviewOpen] = useState(false);
  const [defaultNow] = useState(() => Date.now());
  const [printSnapshot, setPrintSnapshot] = useState<{
    report: ClinicianPeriodReport;
    healthState?: Props["healthReadState"];
  } | null>(null);
  const [printing, setPrinting] = useState(false);
  const [error, setError] = useState("");
  const [status, setStatus] = useState("");
  const guard = useRef(false);
  const zone =
    timeZone ?? Intl.DateTimeFormat().resolvedOptions().timeZone ?? "UTC";
  const readState =
    healthReadState ?? (healthByRecording ? "ready" : undefined);
  const report = useMemo(
    () =>
      buildClinicianPeriod({
        recordings,
        journals,
        checkIns,
        health: healthByRecording,
        days,
        nowMs: nowMs ?? defaultNow,
        timeZone: zone,
      }),
    [
      recordings,
      journals,
      checkIns,
      healthByRecording,
      days,
      nowMs,
      defaultNow,
      zone,
    ],
  );
  const macNative = isNativeMacPrint();
  const allowed =
    report.sessions.length > 0 && readState !== "loading" && !printing;
  async function execute(saveHtml = false) {
    if (!allowed || guard.current) return;
    guard.current = true;
    setError("");
    setStatus("");
    flushSync(() => {
      setPrinting(true);
      setPrintSnapshot({ report, healthState: readState });
    });
    try {
      const element = document.querySelector<HTMLElement>(
        PERIOD_CLINICAL_PRINT_SELECTOR,
      );
      if (
        !element ||
        new TextEncoder().encode(serializePrintReport(element)).length >
          1024 * 1024
      )
        throw new Error("Report too large");
      if (saveHtml) {
        const saved = await saveLocalMacReport(PERIOD_CLINICAL_PRINT_SELECTOR);
        setStatus(
          saved ? "HTML-отчёт сохранён локально." : "Сохранение отменено.",
        );
      } else if (onPrint) await onPrint(PERIOD_CLINICAL_PRINT_SELECTOR);
      else if (isNativeMobile())
        await printLocalMobileReport(PERIOD_CLINICAL_PRINT_SELECTOR);
      else if (macNative)
        await printLocalMacReport(PERIOD_CLINICAL_PRINT_SELECTOR);
      else {
        for (const previous of document.querySelectorAll(
          "[data-native-print-selected]",
        ))
          previous.removeAttribute("data-native-print-selected");
        element.setAttribute("data-native-print-selected", "");
        window.print();
      }
    } catch {
      setError(
        "Не удалось подготовить печать. Повторите попытку или сократите период.",
      );
    } finally {
      guard.current = false;
      setPrinting(false);
      if (!macNative || saveHtml) setPrintSnapshot(null);
    }
  }
  return (
    <section
      className="clinician-panel period-clinical-panel"
      aria-label="Отчёт для врача за период"
    >
      <header className="clinician-panel-heading">
        <span className="clinician-panel-icon" aria-hidden>
          <Printer size={21} />
        </span>
        <div>
          <h2>Отчёт для врача</h2>
          <p>Акустика, дневник, АД и носимые устройства</p>
        </div>
      </header>
      <p>
        Локальные наблюдения для обсуждения с сомнологом или кардиологом. Не
        диагноз, без аудио и личных заметок.
      </p>
      <div
        role="group"
        aria-label="Период отчёта"
        className="clinician-period-switch"
      >
        {([7, 30, 90] as const).map((value) => (
          <button
            type="button"
            className="outline-button"
            aria-pressed={days === value}
            disabled={printing}
            onClick={() => {
              setDays(value);
              setStatus("");
              setError("");
            }}
            key={value}
          >
            {value} дней
          </button>
        ))}
      </div>
      {healthControls}
      <div className="clinician-summary-grid">
        <div>
          <strong>{report.inventory.representativeNights}</strong>
          <span>основных сессий</span>
        </div>
        <div>
          <strong>{report.inventory.datesWithoutSessions}</strong>
          <span>дат без записей</span>
        </div>
        <div>
          <strong>
            {report.acousticGroups.reduce((sum, g) => sum + g.nights, 0)}
          </strong>
          <span>с акустическим анализом</span>
        </div>
      </div>
      {readState === "loading" && (
        <p role="status">Читаем локальные сводки приборов…</p>
      )}
      {readState === "error" && (
        <p role="status">
          Часть сводок приборов прочитать не удалось; это будет явно отмечено в
          отчёте.
        </p>
      )}
      <details
        className="clinician-preview"
        onToggle={(event) => setPreviewOpen(event.currentTarget.open)}
      >
        <summary>Предпросмотр отчёта</summary>
        {previewOpen && (
          <PeriodClinicalReportBody
            report={report}
            healthReadState={readState}
          />
        )}
      </details>
      <div className="clinician-actions">
        <button
          type="button"
          className="button-primary small"
          disabled={!allowed}
          onClick={() => void execute()}
        >
          <Printer aria-hidden size={16} />{" "}
          {printing ? "Готовим отчёт…" : "Печатный отчёт за период"}
        </button>
        {macNative && (
          <button
            type="button"
            className="outline-button"
            disabled={!allowed}
            onClick={() => void execute(true)}
          >
            Сохранить отчёт (HTML)
          </button>
        )}
      </div>
      {!report.sessions.length && <p>Нет записей в выбранном периоде.</p>}
      {status && <p role="status">{status}</p>}
      {error && (
        <p className="clinician-error" role="alert">
          {error}
        </p>
      )}
      {printSnapshot &&
        typeof document !== "undefined" &&
        createPortal(
          <article className="night-print-report doctor-report-period period-clinical-print-report">
            <PeriodClinicalReportBody
              report={printSnapshot.report}
              healthReadState={printSnapshot.healthState}
            />
          </article>,
          document.body,
        )}
    </section>
  );
}
