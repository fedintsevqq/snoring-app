"use client";
import { createPortal } from "react-dom";
import { useState } from "react";
import { nightClockLabel } from "@/lib/audio-timeline";
import { hasContinuousAudioClock } from "@/lib/recordings";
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

const formatTime = (time: number) =>
  Number.isFinite(time) && !Number.isNaN(new Date(time).getTime())
    ? new Date(time).toLocaleString("ru-RU")
    : "Неизвестно";
const flag = (value: boolean | undefined) =>
  value === undefined ? "Нет данных" : value ? "Да" : "Нет";

export function NightPrintReport({
  night,
  journal,
}: {
  night: Recording;
  journal?: NightJournal;
}) {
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
        Период: {formatTime(night.startedAt)} —{" "}
        {formatTime(night.endedAt ?? night.startedAt + night.duration * 1000)}
      </p>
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
              <th>Начало (местное время)</th>
              <th>Конец (местное время)</th>
              <th>Интервал от начала записи, с</th>
              <th>Оценка модели</th>
            </tr>
          </thead>
          <tbody>
            {rhythm.map((e) => (
              <tr key={e.id}>
                <td>
                  {nightClockLabel(night, e.startSecond, true) ?? "Неизвестно"}
                </td>
                <td>
                  {nightClockLabel(night, e.endSecond, true) ?? "Неизвестно"}
                </td>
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
        Замеченные паузы дыхания: {flag(journal?.witnessedBreathingPause)}.
        Пробуждение с удушьем: {flag(journal?.gaspingOrChoking)}. Дневная
        сонливость: {flag(journal?.daytimeSleepiness)}. Утренняя головная боль:{" "}
        {flag(journal?.morningHeadache)}.
      </p>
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
}: {
  night: Recording;
  journal?: NightJournal;
}) {
  const [printing, setPrinting] = useState(false);
  const [error, setError] = useState("");
  const [saveStatus, setSaveStatus] = useState("");
  const [showHtmlFallback, setShowHtmlFallback] = useState(false);
  const selector = "body > .night-print-report:not(.doctor-report)";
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
        <NightPrintReport night={night} journal={journal} />,
        document.body,
      )}
    </>
  );
}
