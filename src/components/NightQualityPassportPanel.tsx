"use client";

import { useMemo } from "react";
import { Disclosure } from "./Disclosure";
import {
  buildNightQualityPassport,
  type QualityEvidence,
  type QualityFact,
} from "../lib/night-quality-passport";

const fmt = new Intl.NumberFormat("ru-RU", { maximumFractionDigits: 1 });
function percent(value: QualityFact<number>) {
  return value.value === null
    ? "Неизвестно"
    : `${fmt.format(value.value * 100)}%`;
}
function duration(value: QualityFact<number>) {
  if (value.value === null) return "Неизвестно";
  const seconds = value.value;
  return `${Math.floor(seconds / 3600)} ч ${Math.floor((seconds % 3600) / 60)} мин ${fmt.format(seconds % 60)} с`;
}
function number(value: QualityFact<number>) {
  return value.value === null ? "Неизвестно" : fmt.format(value.value);
}
const reasons = {
  "user-stop": "Остановлена пользователем",
  "insufficient-storage": "Недостаточно места",
  "microphone-revoked": "Доступ к микрофону отозван",
  interruption: "Прерывание записи",
  "capture-error": "Ошибка записи",
};

/** A compact descriptive summary, not a medical score. No storage reads,
 * health queries, playback or inference run from the component. */
export function NightQualityPassportPanel({
  night,
  evidence,
  audioReadStatus,
}: {
  night: unknown;
  evidence?: QualityEvidence;
  audioReadStatus?:
    "loading" | "available" | "unreadable" | "empty" | "partial";
}) {
  const passport = useMemo(
    () => buildNightQualityPassport(night, evidence),
    [night, evidence],
  );
  const { capture, analysis, envelope, issues } = passport;
  const recordStatus =
    capture.status.value === "ready"
      ? "Завершена по метаданным"
      : capture.status.value === "interrupted"
        ? "Прервана / восстановлена"
        : capture.status.value === "recording"
          ? "Ещё записывается"
          : "Состояние неизвестно";
  const analysisStatus =
    analysis.status.value === "ready"
      ? "Завершён"
      : analysis.status.value === "incomplete"
        ? "Неполный"
        : analysis.status.value === "unavailable"
          ? "Недоступен"
          : "Неизвестно";
  const model = analysis.model.value;
  const incomplete =
    issues.includes("recording-interrupted") ||
    issues.includes("recording-active") ||
    issues.includes("capture-status-conflict") ||
    issues.includes("metadata-invalid") ||
    issues.includes("native-size-mismatch") ||
    issues.includes("recovery-pending") ||
    issues.includes("chunk-gap-confirmed");
  return (
    <section
      className="wearable-correlation"
      aria-label="Паспорт записи"
      style={{ minWidth: 0, overflowWrap: "anywhere" }}
    >
      <h3 style={{ fontSize: 16 }}>Паспорт записи</h3>
      <p style={{ fontSize: 13 }}>
        Какие данные удалось сохранить и обработать. Это не оценка качества сна
        и не диагностика апноэ.
      </p>
      <dl
        style={{
          display: "grid",
          gridTemplateColumns:
            "repeat(auto-fit, minmax(min(100%, 11rem), 1fr))",
          gap: 8,
          fontSize: 13,
          margin: "12px 0",
        }}
      >
        <div style={{ minWidth: 0 }}>
          <dt style={{ fontWeight: 600, marginBottom: 4 }}>Аудиозапись</dt>
          <dd style={{ margin: 0, lineHeight: 1.5 }}>
            {recordStatus}
            {audioReadStatus === "unreadable" && (
              <p role="status">Аудиофрагменты недоступны для чтения</p>
            )}
            {audioReadStatus === "empty" && (
              <p role="status">Аудиофайл отсутствует</p>
            )}
            {audioReadStatus === "partial" && (
              <p role="status">Доступны не все ожидаемые аудиофрагменты</p>
            )}
            <br />
            <b>{duration(capture.recordedSeconds)}</b>
          </dd>
        </div>
        <div style={{ minWidth: 0 }}>
          <dt style={{ fontWeight: 600, marginBottom: 4 }}>
            Акустический анализ
          </dt>
          <dd style={{ margin: 0, lineHeight: 1.5 }}>
            {analysisStatus}
            <br />
            <b>
              {analysis.windowCoverage.value === null
                ? "Доля окон неизвестна"
                : `${percent(analysis.windowCoverage)} окон`}
            </b>
          </dd>
        </div>
        <div style={{ minWidth: 0 }}>
          <dt style={{ fontWeight: 600, marginBottom: 4 }}>Детектор</dt>
          <dd style={{ margin: 0, lineHeight: 1.5 }}>
            {model
              ? `${model.family === "ast" ? "AST" : "YAMNet"} · ${model.version}${model.fallback ? " (резервный)" : ""}`
              : "Версия неизвестна"}
          </dd>
        </div>
        <div style={{ minWidth: 0 }}>
          <dt style={{ fontWeight: 600, marginBottom: 4 }}>
            Измерения уровня звука
          </dt>
          <dd style={{ margin: 0, lineHeight: 1.5 }}>
            {envelope.bucketCoverage.value === null
              ? "Нет оценки"
              : `${percent(envelope.bucketCoverage)} секундных отсчётов`}
          </dd>
        </div>
      </dl>
      {incomplete && (
        <p className="sleep-safety-note">
          Полнота записи не подтверждена. Отсутствие отметок не означает, что
          звук или события отсутствовали.
        </p>
      )}
      {(analysis.status.value !== "ready" ||
        analysis.windowCoverage.value === null ||
        issues.includes("analysis-metadata-conflict")) && (
        <p className="sleep-safety-note">
          Полнота анализа не подтверждена; это не подтверждает отсутствие
          подозрительных звуков.
        </p>
      )}
      <Disclosure title="Источники и ограничения записи">
        <ul style={{ fontSize: 13, lineHeight: 1.55 }}>
          <li>
            Записанное время: {duration(capture.recordedSeconds)}.{" "}
            {capture.recordedSeconds.source === "native-pcm-metadata-check"
              ? "Проверено соответствие размера и длительности PCM по метаданным; аудиофайл повторно не проверялся."
              : "По сохранённым метаданным, не длительность сна."}
          </li>
          <li>
            Точная длительность проанализированного звука:{" "}
            {duration(analysis.analyzedSeconds)}. Доля окон модели не равна доле
            времени записи.
          </li>
          <li>
            Точно недостающие аудиофрагменты: {number(capture.missingChunks)}.
            Пропуски уровней звука не доказывают потерю аудио.
          </li>
          <li>
            Причина завершения:{" "}
            {capture.stopReason.value === null
              ? "Неизвестно"
              : reasons[capture.stopReason.value]}
            .
          </li>
          <li>
            Привязка по времени:{" "}
            {capture.clock.value === "consistent"
              ? "Сохранённые отметки времени согласуются с длительностью; это не независимая проверка непрерывности."
              : capture.clock.value === "discontinuous"
                ? "Непрерывность временной шкалы не подтверждена."
                : "Неизвестно"}
            .
          </li>
          <li>
            Отсчёты уровня: {number(envelope.measuredBuckets)} из{" "}
            {number(envelope.expectedBuckets)}; невалидные строки:{" "}
            {number(envelope.invalidRows)}.
          </li>
          {envelope.fullScalePeakBuckets.value !== null &&
            envelope.fullScalePeakBuckets.value > 0 && (
              <li>
                В {number(envelope.fullScalePeakBuckets)} отсчётах пик достигал
                цифрового максимума. Это возможное насыщение, а не измеренный
                клиппинг.
              </li>
            )}
          <li>
            Клиппинг и отношение сигнал/шум не измерены. Оценка качества
            микрофона не выполнялась.
          </li>
          <li>
            Контекстная модель ритма:{" "}
            {analysis.rhythmAvailable.value === true
              ? "была доступна; полный набор 60-секундных окон не подтверждён"
              : analysis.rhythmAvailable.value === false
                ? "недоступна или анализ прервался"
                : "неизвестно"}
            .
          </li>
        </ul>
      </Disclosure>
    </section>
  );
}
