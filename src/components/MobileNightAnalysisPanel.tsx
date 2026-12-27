"use client";
import { useEffect, useRef, useState } from "react";
import {
  analyzeStoredNativeNight,
  canAnalyzeNativeNight,
} from "@/lib/mobile-night-recorder";
import type { Recording } from "@/lib/recordings";

export function MobileNightAnalysisPanel({
  night,
  threshold,
  onUpdated,
}: {
  night: Recording;
  threshold: number;
  onUpdated: (row: Recording) => void | Promise<void>;
}) {
  const [mode, setMode] = useState<"" | "solo" | "partner">("");
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState(0);
  const [message, setMessage] = useState("");
  const controller = useRef<AbortController | null>(null);
  const live = useRef(false);
  useEffect(() => {
    live.current = true;
    const visibility = () => {
      if (document.visibilityState !== "visible") controller.current?.abort();
    };
    const leave = () => controller.current?.abort();
    document.addEventListener("visibilitychange", visibility);
    window.addEventListener("pagehide", leave);
    return () => {
      live.current = false;
      controller.current?.abort();
      document.removeEventListener("visibilitychange", visibility);
      window.removeEventListener("pagehide", leave);
    };
  }, []);
  const start = async () => {
    if (!mode || controller.current || document.visibilityState !== "visible")
      return;
    const c = new AbortController();
    controller.current = c;
    setBusy(true);
    setProgress(0);
    setMessage("");
    try {
      const updated = await analyzeStoredNativeNight(night.id, {
        bedroomMode: mode,
        threshold,
        signal: c.signal,
        onProgress: (coverage) => {
          if (live.current && !c.signal.aborted) setProgress(coverage);
        },
      });
      if (live.current) {
        setMessage(
          updated.status === "interrupted"
            ? "Анализ сохранённых фрагментов готов. Полнота ночи неизвестна."
            : "Локальный анализ сохранён.",
        );
        await onUpdated(updated);
      }
    } catch (error) {
      if (live.current)
        setMessage(
          c.signal.aborted
            ? "Анализ отменён. Аудио сохранено."
            : error instanceof Error
              ? error.message
              : "Не удалось завершить анализ. Аудио сохранено.",
        );
    } finally {
      if (controller.current === c) controller.current = null;
      if (live.current) setBusy(false);
    }
  };
  if (!canAnalyzeNativeNight(night) && !busy && !message) return null;
  return (
    <section
      className="settings-card mobile-analysis-card"
      aria-label="Локальный анализ мобильной записи"
    >
      <h3>Локальный анализ записи (alpha)</h3>
      <p>
        Анализ выполняется на устройстве только при открытом приложении.
        Выберите условия записи. При нескольких людях источник не определяется.
        Результаты — акустические признаки, не диагноз апноэ или других
        заболеваний.
      </p>
      {night.status === "interrupted" && (
        <p>
          Запись прервана: анализируется только сохранённый звук, полнота ночи
          неизвестна.
        </p>
      )}
      {canAnalyzeNativeNight(night) && (
        <div>
          <label>
            Условия записи
            <select
              value={mode}
              disabled={busy}
              onChange={(e) => setMode(e.target.value as typeof mode)}
            >
              <option value="">Выберите</option>
              <option value="solo">В комнате спал один человек</option>
              <option value="partner">Несколько или неизвестно</option>
            </select>
          </label>
          <div className="record-buttons">
            <button
              type="button"
              className="outline-button"
              disabled={!mode || busy}
              onClick={() => void start()}
            >
              Анализировать локально
            </button>
            {busy && (
              <button
                type="button"
                className="button-stop"
                onClick={() => controller.current?.abort()}
              >
                Отменить анализ
              </button>
            )}
          </div>
        </div>
      )}
      {busy && (
        <p role="status">
          Обработано окон сохранённого звука: {Math.floor(progress * 100)}%
        </p>
      )}
      {message && <p role="status">{message}</p>}
    </section>
  );
}
