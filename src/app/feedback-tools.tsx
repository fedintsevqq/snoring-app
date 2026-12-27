"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { X } from "lucide-react";
import { buildSupportReport } from "@/lib/feedback";
import { isTopmostModalEscape, useModalFocus } from "./modal-focus";

export function FeedbackDialog({ onClose }: { onClose: () => void }) {
  const dialogRef = useModalFocus();
  const [description, setDescription] = useState("");
  const [steps, setSteps] = useState("");
  const [status, setStatus] = useState("");
  const revision = useRef(0);
  const [copying, setCopying] = useState(false);
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (isTopmostModalEscape(event, dialogRef.current)) onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [dialogRef, onClose]);

  const report = useMemo(
    () =>
      description.trim()
        ? buildSupportReport(
            description,
            steps,
            typeof navigator === "undefined" ? "" : navigator.userAgent,
          )
        : "",
    [description, steps],
  );

  const copyReport = async () => {
    if (!report || copying) return;
    const version = revision.current;
    setCopying(true);
    setStatus("");
    try {
      await navigator.clipboard.writeText(report);
      if (version !== revision.current) return;
      setStatus("Отчёт скопирован. Вы сами решаете, куда его отправить.");
    } catch {
      if (version !== revision.current) return;
      setStatus(
        "Не удалось скопировать автоматически. Выделите и скопируйте текст отчёта ниже.",
      );
    } finally {
      setCopying(false);
    }
  };

  return (
    <div
      className="feedback-backdrop"
      role="presentation"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <section
        ref={dialogRef}
        className="feedback-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="feedback-title"
      >
        <button
          className="feedback-close"
          type="button"
          aria-label="Закрыть форму обратной связи"
          onClick={onClose}
        >
          <X size={18} />
        </button>
        <span className="modal-kicker">ТЕСТОВАЯ ВЕРСИЯ</span>
        <h2 id="feedback-title">Справка и обратная связь</h2>
        <section
          className="feedback-about"
          aria-labelledby="feedback-about-title"
        >
          <h3 id="feedback-about-title">Как читать результаты</h3>
          <p>
            Приложение хранит записи локально. Экспериментальный детектор лишь
            отмечает звуки, которые могут быть похожи на храп: он может
            ошибаться, не определяет апноэ и не заменяет консультацию врача.
          </p>
        </section>
        <p>
          Если заметили проблему, опишите, что произошло и как это повторить.
          Отчёт составляется на этом устройстве; приложение ничего не отправляет
          автоматически.
        </p>
        <label>
          Описание проблемы
          <textarea
            autoFocus
            required
            maxLength={3000}
            rows={4}
            value={description}
            onChange={(event) => {
              setDescription(event.target.value);
              revision.current += 1;
              setStatus("");
            }}
            placeholder="Что вы ожидали и что произошло? Не добавляйте личные или медицинские сведения."
          />
        </label>
        <label>
          Шаги для воспроизведения (необязательно)
          <textarea
            maxLength={3000}
            rows={3}
            value={steps}
            onChange={(event) => {
              setSteps(event.target.value);
              revision.current += 1;
              setStatus("");
            }}
            placeholder="1. Открыл раздел… 2. Нажал…"
          />
        </label>
        <p className="feedback-privacy">
          В отчёт включаются только введённое вами описание, шаги, версия
          приложения и техническая строка среды приложения (User-Agent). Аудио,
          профиль и личный дневник не прикрепляются. Перед копированием
          проверьте текст ниже.
        </p>
        {report && (
          <label>
            Предварительный просмотр отчёта
            <textarea
              className="feedback-preview"
              readOnly
              rows={8}
              value={report}
            />
          </label>
        )}
        <div className="feedback-actions">
          <button
            className="button-primary small"
            type="button"
            disabled={!description.trim() || copying}
            onClick={() => void copyReport()}
          >
            Скопировать отчёт
          </button>
          <button className="outline-button" type="button" onClick={onClose}>
            Закрыть
          </button>
        </div>
        {status && (
          <p className="feedback-status" role="status" aria-live="polite">
            {status}
          </p>
        )}
      </section>
    </div>
  );
}
