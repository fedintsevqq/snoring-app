"use client";

import { useRef, useState } from "react";
import type { ReactNode } from "react";

const MAX_BYTES = 800 * 1024 * 1024;
const MIB = 1024 * 1024;
// scripts/serve.mjs accepts upload blocks up to 8 MiB.
const MAX_CHUNK_BYTES = 8 * MIB;

type ApiResponse = {
  error?: string;
  uploadId?: string;
  chunkBytes?: number;
  path?: string;
  bytes?: number;
};

export type ArchiveUploaderProps = {
  title: string;
  apiPrefix: "/api/psg-upload" | "/api/model-upload";
  successPath: string;
  description: ReactNode;
  fieldLabel: string;
};

async function postJson(url: string, body: unknown): Promise<ApiResponse> {
  const response = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const result = (await response.json()) as ApiResponse;
  if (!response.ok) throw new Error(result.error || "Ошибка запроса.");
  return result;
}

function formatBytes(bytes: number): string {
  return `${(bytes / MIB).toFixed(1)} МиБ`;
}

export function ArchiveUploader({
  title,
  apiPrefix,
  successPath,
  description,
  fieldLabel,
}: ArchiveUploaderProps) {
  const inputRef = useRef<HTMLInputElement>(null);
  const activeUploadRef = useRef(false);
  const [file, setFile] = useState<File | null>(null);
  const [uploadedBytes, setUploadedBytes] = useState(0);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState("");
  const [error, setError] = useState("");

  const upload = async () => {
    if (!file || activeUploadRef.current) return;
    setError("");
    setStatus("Подготавливаем загрузку…");
    setUploadedBytes(0);
    setBusy(true);
    activeUploadRef.current = true;
    let uploadId: string | undefined;
    try {
      const start = await postJson(`${apiPrefix}/start`, {
        filename: file.name,
        size: file.size,
      });
      if (typeof start?.uploadId !== "string" || !start.uploadId.trim())
        throw new Error("Сервер не подтвердил начало загрузки.");
      // A valid identifier must be retained for abort even when the remaining
      // start metadata is malformed. Never enter the loop with arbitrary sizes.
      uploadId = start.uploadId;
      const chunkBytes = start.chunkBytes;
      if (
        typeof chunkBytes !== "number" ||
        !Number.isSafeInteger(chunkBytes) ||
        chunkBytes <= 0 ||
        chunkBytes > MAX_CHUNK_BYTES
      )
        throw new Error("Сервер не подтвердил начало загрузки.");
      const chunkCount = Math.ceil(file.size / chunkBytes);
      for (let index = 0; index < chunkCount; index += 1) {
        const from = index * chunkBytes;
        const to = Math.min(file.size, from + chunkBytes);
        setStatus(`Загружаем часть ${index + 1} из ${chunkCount}…`);
        const response = await fetch(
          `${apiPrefix}/chunk?uploadId=${encodeURIComponent(uploadId)}&index=${index}`,
          {
            method: "POST",
            headers: { "Content-Type": "application/octet-stream" },
            body: file.slice(from, to),
          },
        );
        const result = (await response.json()) as ApiResponse;
        if (!response.ok)
          throw new Error(
            result.error || `Не удалось загрузить часть ${index + 1}.`,
          );
        setUploadedBytes(to);
      }
      setStatus("Проверяем ZIP и сохраняем архив в рабочую область…");
      const finished = await postJson(
        `${apiPrefix}/finish?uploadId=${encodeURIComponent(uploadId)}`,
        {},
      );
      setStatus(
        `Загрузка завершена: ${finished.path || successPath} (${formatBytes(finished.bytes || file.size)}).`,
      );
      setFile(null);
      if (inputRef.current) inputRef.current.value = "";
    } catch (cause) {
      if (uploadId) {
        void postJson(
          `${apiPrefix}/abort?uploadId=${encodeURIComponent(uploadId)}`,
          {},
        ).catch(() => undefined);
      }
      setError(
        cause instanceof Error
          ? `${cause.message} Можно выбрать архив и попробовать ещё раз.`
          : "Загрузка не удалась. Попробуйте ещё раз.",
      );
      setStatus("");
    } finally {
      activeUploadRef.current = false;
      setBusy(false);
    }
  };

  const progress = file ? Math.min(100, (uploadedBytes / file.size) * 100) : 0;

  return (
    <main
      style={{
        minHeight: "100vh",
        padding: "clamp(24px, 6vw, 72px) 20px",
        background: "#f5f2eb",
        color: "#1d2b27",
        fontFamily: "Manrope, system-ui, sans-serif",
      }}
    >
      <section
        aria-labelledby="archive-upload-title"
        style={{
          maxWidth: 720,
          margin: "0 auto",
          padding: "clamp(24px, 5vw, 48px)",
          border: "1px solid #d9dfd7",
          borderRadius: 24,
          background: "#fffefa",
          boxShadow: "0 20px 60px #1d2b2710",
        }}
      >
        <p
          style={{
            margin: "36px 0 8px",
            color: "#527664",
            fontSize: 13,
            fontWeight: 800,
            letterSpacing: ".12em",
          }}
        >
          ЛОКАЛЬНЫЙ ПЕРЕНОС ФАЙЛА
        </p>
        <h1
          id="archive-upload-title"
          style={{ margin: "0 0 12px", fontSize: "clamp(28px, 5vw, 42px)" }}
        >
          {title}
        </h1>
        <p style={{ color: "#53625c", lineHeight: 1.65 }}>{description}</p>
        <label
          htmlFor="archive-file"
          style={{ display: "block", margin: "28px 0 8px", fontWeight: 750 }}
        >
          {fieldLabel}
        </label>
        <input
          ref={inputRef}
          id="archive-file"
          type="file"
          accept=".zip,application/zip,application/x-zip-compressed"
          disabled={busy}
          onChange={(event) => {
            const selected = event.currentTarget.files?.[0] || null;
            setError("");
            setStatus("");
            setUploadedBytes(0);
            if (selected && !selected.name.toLowerCase().endsWith(".zip")) {
              setFile(null);
              setError("Выберите файл с расширением .zip.");
            } else if (
              selected &&
              (selected.size < 22 || selected.size > MAX_BYTES)
            ) {
              setFile(null);
              setError("Размер архива должен быть от 22 байт до 800 МиБ.");
            } else {
              setFile(selected);
            }
          }}
          style={{
            boxSizing: "border-box",
            display: "block",
            width: "100%",
            padding: 14,
            border: "1px solid #ccd5cd",
            borderRadius: 12,
            background: "#fff",
          }}
        />
        <p style={{ color: "#53625c", fontSize: 13 }}>
          Поддерживаются ZIP-файлы размером до 800 МиБ. Передача идёт блоками по
          8 МиБ.
        </p>
        {file && (
          <p style={{ color: "#53625c" }}>
            {file.name} · {formatBytes(file.size)}
          </p>
        )}
        {file && (
          <div style={{ margin: "20px 0" }}>
            <progress
              aria-label="Прогресс загрузки архива"
              max={100}
              value={progress}
              style={{ width: "100%", height: 12, accentColor: "#376454" }}
            />
            <div style={{ color: "#53625c", fontSize: 13 }}>
              {formatBytes(uploadedBytes)} из {formatBytes(file.size)} ·{" "}
              {progress.toFixed(0)}%
            </div>
          </div>
        )}
        <button
          type="button"
          disabled={!file || busy}
          onClick={() => void upload()}
          style={{
            marginTop: 14,
            padding: "14px 20px",
            border: 0,
            borderRadius: 12,
            color: "white",
            background: !file || busy ? "#83948c" : "#285b49",
            font: "inherit",
            fontWeight: 800,
            cursor: !file || busy ? "wait" : "pointer",
          }}
        >
          {busy ? "Загрузка…" : "Загрузить архив в рабочую область"}
        </button>
        <p
          role="status"
          aria-live="polite"
          style={{ minHeight: 24, color: "#285b49", lineHeight: 1.5 }}
        >
          {status}
        </p>
        {error && (
          <p role="alert" style={{ color: "#9b302d", lineHeight: 1.5 }}>
            {error}
          </p>
        )}
        <p style={{ color: "#66746e", fontSize: 13, lineHeight: 1.6 }}>
          Не закрывайте эту вкладку до сообщения об успешном сохранении. Архив
          сохраняется вне Git, в локальную рабочую область.
        </p>
      </section>
    </main>
  );
}
