"use client";

import { useEffect, useId, useRef, useState } from "react";
import { FileText } from "lucide-react";
import { createSingleFlight } from "../lib/single-flight";
import {
  currentSupportCapsule,
  supportCapsuleBlob,
  SUPPORT_CAPSULE_FILE_NAME,
} from "../lib/support-capsule";
import type { CopyPlatform } from "../lib/platform-copy";

// The lock survives navigating out of settings during the native picker.
const saveOnce = createSingleFlight(false);
export const SUPPORT_CAPSULE_SAVE_FAILURE =
  "Не удалось сохранить паспорт версии. Возможно, выбранный файл записан не полностью.";

export function SupportCapsulePanel({
  platform,
  onSave,
}: {
  platform: CopyPlatform;
  onSave: (blob: Blob, fileName: string) => Promise<boolean>;
}) {
  const id = useId();
  const [preview, setPreview] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState(false);
  const busy = useRef(false);
  const opener = useRef<HTMLButtonElement>(null);
  const previewHeading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    if (preview !== null) previewHeading.current?.focus();
  }, [preview]);

  function close() {
    if (busy.current) return;
    setPreview(null);
    setFailed(false);
    opener.current?.focus();
  }

  async function save() {
    if (busy.current || preview === null) return;
    busy.current = true;
    setSaving(true);
    setFailed(false);
    try {
      await saveOnce(() =>
        onSave(supportCapsuleBlob(preview), SUPPORT_CAPSULE_FILE_NAME),
      );
    } catch {
      setFailed(true);
    } finally {
      busy.current = false;
      setSaving(false);
    }
  }

  return (
    <div style={{ minWidth: 0, maxWidth: "100%" }}>
      <button
        type="button"
        className="outline-button"
        ref={opener}
        aria-expanded={preview !== null}
        aria-controls={preview !== null ? id : undefined}
        onClick={() => {
          if (preview !== null) {
            close();
            return;
          }
          setFailed(false);
          setPreview(currentSupportCapsule(platform));
        }}
      >
        <FileText size={14} /> Паспорт версии для поддержки
      </button>
      {preview !== null && (
        <section
          id={id}
          aria-labelledby={`${id}-heading`}
          style={{ minWidth: 0, maxWidth: "100%" }}
          onKeyDown={(event) => {
            if (event.key === "Escape" && !busy.current) {
              event.stopPropagation();
              close();
            }
          }}
        >
          <h3 id={`${id}-heading`} tabIndex={-1} ref={previewHeading}>
            Предпросмотр паспорта версии
          </h3>
          <p>
            Только версия приложения, платформа и состав файлов моделей при
            сборке. Наличие файла не подтверждает работоспособность модели. Это
            не медицинский отчёт.
          </p>
          <p>
            В файле нет записей сна и персональных данных. Он не отправляется
            автоматически. Сохраните его только если хотите передать в
            поддержку.
          </p>
          <pre
            aria-label="Содержимое JSON"
            style={{
              whiteSpace: "pre-wrap",
              overflowWrap: "anywhere",
              maxWidth: "100%",
              fontSize: "0.8rem",
              userSelect: "text",
            }}
          >
            {preview}
          </pre>
          <div style={{ display: "flex", flexWrap: "wrap", gap: "0.5rem" }}>
            <button
              type="button"
              className="outline-button"
              disabled={saving}
              onClick={close}
            >
              Отмена
            </button>
            <button
              type="button"
              className="outline-button"
              disabled={saving}
              onClick={() => void save()}
            >
              {saving ? "Сохранение…" : "Сохранить JSON"}
            </button>
          </div>
          {failed && <p role="alert">{SUPPORT_CAPSULE_SAVE_FAILURE}</p>}
        </section>
      )}
    </div>
  );
}
