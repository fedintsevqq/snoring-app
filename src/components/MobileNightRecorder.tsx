"use client";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { Moon } from "lucide-react";
import { MobileNightAnalysisPanel } from "./MobileNightAnalysisPanel";
import type { Recording } from "@/lib/recordings";
import {
  acquireNativeNightOperation,
  getNativeNightBusy,
  subscribeNativeNightBusy,
  describeMobileNightError,
  importNativeNight,
  hasLocalNativeParts,
  nativeNightBridge,
  type NativeNightStatus,
} from "@/lib/mobile-night-recorder";

export function MobileNightRecorder({
  onImported,
  threshold,
}: {
  onImported: () => Promise<void>;
  threshold: number;
}) {
  const [status, setStatus] = useState<NativeNightStatus | null>(null);
  const [hasStagedParts, setHasStagedParts] = useState(false);
  const [lastImported, setLastImported] = useState<Recording | null>(null);
  const busy = useSyncExternalStore(
    subscribeNativeNightBusy,
    getNativeNightBusy,
    () => false,
  );
  const [message, setMessage] = useState("");
  const live = useRef(false);
  useEffect(() => {
    live.current = true;
    let active = true;
    let fetching = false;
    const poll = async () => {
      if (getNativeNightBusy() || fetching) return;
      fetching = true;
      try {
        const result = await nativeNightBridge.status();
        const staged =
          result.chunks === 0 &&
          (result.state === "stopped" || result.state === "error") &&
          (await hasLocalNativeParts(result.sessionId));
        if (active && !getNativeNightBusy()) {
          setHasStagedParts(staged);
          setStatus(result);
          setMessage((previous) =>
            previous === "Мобильная служба записи недоступна." ? "" : previous,
          );
        }
      } catch {
        if (active && !getNativeNightBusy()) {
          setStatus(null);
          setMessage("Мобильная служба записи недоступна.");
        }
      } finally {
        fetching = false;
      }
    };
    void poll();
    const timer = window.setInterval(() => void poll(), 2000);
    return () => {
      active = false;
      live.current = false;
      window.clearInterval(timer);
    };
  }, []);
  const perform = async (
    action: "start" | "stop" | "import" | "discard-empty",
  ) => {
    const release = acquireNativeNightOperation();
    if (!release) return;
    setMessage("");
    try {
      // Re-read native state rather than relying on stale UI after navigation.
      const current = await nativeNightBridge.status();
      if (action === "start") {
        if (
          current.state !== "idle" &&
          !(current.state === "error" && !current.sessionId)
        )
          throw new Error("Сначала завершите или сохраните текущую ночь.");
        const started = await nativeNightBridge.start();
        if (started.state !== "recording")
          throw new Error(
            started.error || "Не удалось начать мобильную запись.",
          );
      } else if (action === "discard-empty") {
        if (
          !current.sessionId ||
          current.chunks !== 0 ||
          !["error", "stopped"].includes(current.state)
        )
          throw new Error("Сессия не пустая или ещё записывается.");
        if (await hasLocalNativeParts(current.sessionId))
          throw new Error(
            "Есть локальные фрагменты. Сначала восстановите и сохраните их.",
          );
        await nativeNightBridge.discard(current.sessionId);
      } else {
        const stopped =
          action === "stop" ? await nativeNightBridge.stop() : current;
        if (stopped.state === "recording")
          throw new Error("Запись ещё не остановлена.");
        const imported = await importNativeNight(
          stopped,
          nativeNightBridge,
          (done, total) => {
            if (live.current)
              setMessage(
                "Сохранение локальных фрагментов: " + done + " / " + total,
              );
          },
        );
        if (live.current) setLastImported(imported);
        await onImported();
        if (live.current)
          setMessage(
            "Запись сохранена в истории. Можно запустить локальный анализ.",
          );
      }
    } catch (error) {
      if (live.current) setMessage(describeMobileNightError(error));
    } finally {
      try {
        const current = await nativeNightBridge.status();
        const staged =
          current.chunks === 0 &&
          (current.state === "stopped" || current.state === "error") &&
          (await hasLocalNativeParts(current.sessionId));
        if (live.current) {
          setHasStagedParts(staged);
          setStatus(current);
        }
      } catch {
        if (live.current) setStatus(null);
      }
      release();
    }
  };
  const recoverable =
    status &&
    (status.state === "stopped" || status.state === "error") &&
    (status.chunks > 0 || hasStagedParts);
  const canStart =
    status?.state === "idle" ||
    (status?.state === "error" && !status.sessionId);
  const recording = status?.state === "recording";
  return (
    <section
      className={`record-card mobile-night-card ${recording ? "is-recording" : ""}`}
      aria-label="Локальная мобильная запись"
    >
      <div className="record-card-top">
        <div className="record-title">Мобильная запись (alpha)</div>
        <span className="local-pill">Локально</span>
      </div>
      <div className="record-main mobile-night-main">
        {canStart || !status ? (
          <button
            type="button"
            className="mobile-night-start-action"
            aria-label={canStart ? "Начать запись" : "Проверяем службу записи"}
            disabled={busy || !canStart}
            onClick={() => void perform("start")}
          >
            <span className="record-visual" aria-hidden="true">
              <span className="visual-orbit orbit-one" />
              <span className="visual-orbit orbit-two" />
              <span className="visual-core">
                <Moon size={34} fill="currentColor" strokeWidth={1.4} />
              </span>
            </span>
            <span className="mobile-night-start-label">
              {canStart ? "Начать запись" : "Проверяем…"}
            </span>
          </button>
        ) : recording ? (
          <div className="record-visual active" aria-hidden="true">
            <span className="visual-orbit orbit-one" />
            <span className="visual-orbit orbit-two" />
            <span className="visual-core">
              <Moon size={34} fill="currentColor" strokeWidth={1.4} />
            </span>
          </div>
        ) : null}
        <div
          className="record-state"
          role="status"
          aria-live="polite"
          aria-atomic="true"
        >
          {busy
            ? "Выполняется операция"
            : status?.state === "recording"
              ? "Идёт запись звука"
              : recoverable
                ? "Есть фрагменты для восстановления"
                : status?.state === "error"
                  ? "Запись прервана"
                  : status?.state === "idle"
                    ? "Готово к записи"
                    : "Проверка службы записи"}
        </div>
        <p className="record-support">
          Записывается звук с микрофона. Анализ храпа и дыхания после сохранения
          в мобильной alpha-версии запускается вручную. Запись не заменяет
          медицинское обследование.
        </p>
        {status?.state === "recording" && (
          <p>
            Сохранено фрагментов: {status.chunks}. Длительность по службе:{" "}
            {Math.floor(status.durationMs / 60000)} мин.{" "}
            {Math.floor((status.durationMs % 60000) / 1000)} сек.
          </p>
        )}
        {status?.error && (
          <p role="alert">{describeMobileNightError(status.error)}</p>
        )}
        {message && <p role="status">{message}</p>}
        <div className="record-buttons">
          {status?.state === "recording" && (
            <button
              type="button"
              className="button-stop"
              disabled={busy}
              onClick={() => void perform("stop")}
            >
              Остановить и сохранить
            </button>
          )}
          {status?.sessionId &&
            status.chunks === 0 &&
            !hasStagedParts &&
            (status.state === "stopped" || status.state === "error") && (
              <button
                type="button"
                className="outline-button"
                disabled={busy}
                onClick={() => void perform("discard-empty")}
              >
                Очистить пустую сессию
              </button>
            )}
          {recoverable && (
            <button
              type="button"
              className="outline-button"
              disabled={busy}
              onClick={() => void perform("import")}
            >
              Восстановить и сохранить
            </button>
          )}
        </div>
        <p className="record-support">
          При прерывании сохранённые фрагменты можно восстановить. Полнота
          записи не гарантируется. После сохранения запись доступна в истории.
        </p>
        {lastImported && status?.state !== "recording" && (
          <MobileNightAnalysisPanel
            night={lastImported}
            threshold={threshold}
            onUpdated={async (row) => {
              setLastImported(row);
              await onImported();
            }}
          />
        )}
      </div>
    </section>
  );
}
