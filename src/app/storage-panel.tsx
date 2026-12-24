"use client";

import { useEffect, useMemo, useState } from "react";
import { invoke, isTauri } from "@tauri-apps/api/core";
import {
  acquireAudioStorageLease,
  deleteAudioKeepAnalytics,
  getStorageAuditSnapshot,
  getStorageEstimate,
  type StorageAuditSnapshot,
  type StorageAuditPartSummary,
} from "@/lib/recordings";
import { getPersonalBackupData } from "@/lib/personalization";
import {
  buildStorageForecast,
  filterStorageRecords,
  formatBytes,
  sortStorageRecords,
  sumSelectedAudioBytes,
  type StorageFilter,
  type StorageRecord,
  type StorageSort,
} from "@/lib/storage-management";

const emptyPart: StorageAuditPartSummary = {
  bytes: 0,
  count: 0,
  indexes: [],
  maxEndSecond: 0,
  readErrors: 0,
};
const enc = new TextEncoder();
function serializedBytes(value: unknown) {
  try {
    return enc.encode(JSON.stringify(value)).byteLength;
  } catch {
    return null;
  }
}
function storageRows(snapshot: StorageAuditSnapshot): StorageRecord[] {
  return snapshot.recordings.map((recording) => {
    const found = snapshot.audioByRecording[recording.id] ?? emptyPart;
    const indexes = [...found.indexes].sort((a, b) => a - b);
    let missingPartCount = 0;
    let previous = -1;
    for (const index of indexes) {
      missingPartCount += Math.max(0, index - previous - 1);
      previous = index;
    }
    const expected = Math.max(
      Math.ceil(recording.duration / 10),
      indexes.length ? indexes[indexes.length - 1]! + 1 : 0,
    );
    if (recording.duration > found.maxEndSecond)
      missingPartCount += Math.max(
        0,
        expected - (indexes.length ? indexes[indexes.length - 1]! + 1 : 0),
      );
    return {
      recording,
      audio: {
        recordingId: recording.id,
        audioBytes: found.bytes,
        partCount: found.count,
        missingPartCount,
        sizeMismatch: found.bytes !== recording.size,
        hasAudio: found.count > 0,
        readErrors: found.readErrors,
      },
    };
  });
}

export function StoragePanel({
  bitrate,
  now,
  recordingActive = false,
  openRecordingId = null,
  onOpenRecording,
  onDataChanged,
}: {
  bitrate: number;
  now: number;
  recordingActive?: boolean;
  openRecordingId?: string | null;
  onOpenRecording: (id: string) => void;
  onDataChanged: () => Promise<void> | void;
}) {
  const [snapshot, setSnapshot] = useState<StorageAuditSnapshot | null>(null);
  const [quota, setQuota] = useState<{
    used: number | null;
    quota: number | null;
  }>({ used: null, quota: null });
  const [personalBytes, setPersonalBytes] = useState<number | null>(null);
  const [mirrors, setMirrors] = useState<string[]>([]);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [sort, setSort] = useState<StorageSort>("date");
  const [direction, setDirection] = useState<"asc" | "desc">("desc");
  const [filter, setFilter] = useState<StorageFilter>("all");
  const [selected, setSelected] = useState<string[]>([]);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const refresh = async () => {
    setError("");
    const [audit, estimate, personal] = await Promise.allSettled([
      getStorageAuditSnapshot(),
      getStorageEstimate(),
      getPersonalBackupData(),
    ]);
    if (audit.status === "fulfilled") setSnapshot(audit.value);
    else
      setError(
        `Не удалось проверить локальные данные: ${audit.reason instanceof Error ? audit.reason.message : "ошибка чтения"}`,
      );
    if (estimate.status === "fulfilled") setQuota(estimate.value);
    if (personal.status === "fulfilled")
      setPersonalBytes(serializedBytes(personal.value));
    else setPersonalBytes(null);
    if (isTauri()) {
      try {
        const result = await invoke<unknown>("list_recording_mirrors");
        setMirrors(
          Array.isArray(result)
            ? result.filter((item): item is string => typeof item === "string")
            : [],
        );
      } catch {
        setMirrors([]);
      }
    } else setMirrors([]);
  };
  useEffect(() => {
    let live = true;
    void Promise.resolve()
      .then(() => refresh())
      .catch((e) => {
        if (live)
          setError(
            e instanceof Error ? e.message : "Не удалось прочитать хранилище.",
          );
      });
    return () => {
      live = false;
    };
  }, []);
  const rows = useMemo(
    () => (snapshot ? storageRows(snapshot) : []),
    [snapshot],
  );
  const visible = useMemo(
    () =>
      sortStorageRecords(filterStorageRecords(rows, filter), sort, direction),
    [rows, filter, sort, direction],
  );
  const selectedForDeletion = selected.filter((id) =>
    rows.some(
      (row) =>
        row.recording.id === id &&
        row.audio.hasAudio &&
        row.recording.status !== "recording" &&
        id !== openRecordingId,
    ),
  );
  const selectedBytes = sumSelectedAudioBytes(rows, selectedForDeletion);
  const audioBytes = rows.reduce((sum, row) => sum + row.audio.audioBytes, 0);
  const analyticsBytes = snapshot
    ? (serializedBytes({
        recordings: snapshot.recordings.map((row) =>
          Object.fromEntries(
            Object.entries(row).filter(
              ([key]) => key !== "size" && key !== "audioDeletedBytes",
            ),
          ),
        ),
        journals: snapshot.journals,
      }) ?? 0)
    : null;
  const alarmData = snapshot?.settings.alarm.customAudioData;
  const melodyBytes =
    typeof alarmData === "string"
      ? Math.max(0, Math.ceil((alarmData.length * 3) / 4))
      : 0;
  const settingsBytes = snapshot
    ? serializedBytes({
        ...snapshot.settings,
        alarm: {
          ...snapshot.settings.alarm,
          customAudioData: undefined,
          customAudioName: undefined,
        },
      })
    : null;
  const appBytes =
    audioBytes +
    (analyticsBytes ?? 0) +
    (settingsBytes ?? 0) +
    (personalBytes ?? 0) +
    melodyBytes;
  const quotaHeadroom =
    quota.quota !== null && quota.used !== null
      ? Math.max(0, quota.quota - quota.used)
      : null;
  const forecast = useMemo(
    () =>
      buildStorageForecast({
        recordings: rows.map((row) => row.recording),
        headroomBytes: quotaHeadroom,
        bitrate,
        includeNativeMirror: mirrors.length > 0,
        now,
      }),
    [rows, quotaHeadroom, bitrate, mirrors.length, now],
  );
  const totalDuration = rows.reduce(
    (sum, row) => sum + row.recording.duration,
    0,
  );
  const averageNight = rows.length ? audioBytes / rows.length : null;
  const largest = [...rows].sort(
    (a, b) => b.audio.audioBytes - a.audio.audioBytes,
  )[0];
  const toggleSelected = (id: string) =>
    setSelected((current) =>
      current.includes(id)
        ? current.filter((item) => item !== id)
        : [...current, id],
    );
  const selectableVisible = visible.filter(
    (row) =>
      row.audio.hasAudio &&
      row.recording.status !== "recording" &&
      row.recording.id !== openRecordingId,
  );
  const toggleAllVisible = () =>
    setSelected((current) => {
      const ids = selectableVisible.map((row) => row.recording.id);
      const allSelected =
        ids.length > 0 && ids.every((id) => current.includes(id));
      return allSelected
        ? current.filter((id) => !ids.includes(id))
        : Array.from(new Set([...current, ...ids]));
    });
  const confirmDelete = async () => {
    const ids = selectedForDeletion;
    if (!ids.length) return;
    if (ids.some((id) => id === openRecordingId)) {
      setError(
        "Закройте открытый аудиоплеер этой записи перед удалением аудио.",
      );
      return;
    }
    if (recordingActive) {
      setError("Завершите активную запись перед очисткой аудио.");
      return;
    }
    setBusy(true);
    setError("");
    setMessage("");
    let lease: Awaited<ReturnType<typeof acquireAudioStorageLease>> | undefined;
    let removed = 0;
    let freed = 0;
    const mirrorErrors: string[] = [];
    const rowErrors: string[] = [];
    try {
      lease = await acquireAudioStorageLease("удаление только аудио");
      for (const id of ids) {
        try {
          await lease.assertValid();
          const result = await deleteAudioKeepAnalytics(id, lease);
          if (result.removed) {
            removed++;
            freed += result.freedBytes;
          }
          if (mirrors.includes(id)) {
            try {
              await invoke("delete_recording_mirror", { recordingId: id });
            } catch (e) {
              mirrorErrors.push(
                `${id}: ${e instanceof Error ? e.message : "нативную копию удалить не удалось"}`,
              );
            }
          }
        } catch (e) {
          rowErrors.push(
            `${id}: ${e instanceof Error ? e.message : "ошибка удаления"}`,
          );
        }
      }
      await onDataChanged();
      await refresh();
      setSelected([]);
      setConfirmOpen(false);
      const partsLabel =
        removed === 1 ? "запись" : removed < 5 ? "записи" : "записей";
      setMessage(
        `Аудио очищено у ${removed} ${partsLabel}; по данным IndexedDB освобождено ${formatBytes(freed)}. Аналитика и дневники сохранены. Восстановить звук можно из ZIP-копии, если она содержит эти фрагменты.`,
      );
      if (rowErrors.length || mirrorErrors.length)
        setError(
          `Часть операций не завершилась. Данные IndexedDB и нативные копии проверяются отдельно; проверьте диагностику и повторите только неудавшиеся действия. ${[...rowErrors, ...mirrorErrors].join(" · ")}`,
        );
    } catch (e) {
      setError(
        e instanceof Error
          ? e.message
          : "Не удалось получить блокировку хранилища.",
      );
    } finally {
      await lease?.release().catch(() => undefined);
      setBusy(false);
    }
  };
  const diagnostics = useMemo(() => {
    if (!snapshot) return [] as string[];
    const issues: string[] = [];
    for (const row of rows) {
      if (row.audio.readErrors)
        issues.push(
          `${row.recording.id}: ${row.audio.readErrors} аудиофрагмент(ов) с ошибкой чтения`,
        );
      if (row.audio.missingPartCount)
        issues.push(
          `${row.recording.id}: обнаружены пропуски аудиофрагментов (${row.audio.missingPartCount})`,
        );
      if (row.audio.sizeMismatch)
        issues.push(
          `${row.recording.id}: размер метаданных ${formatBytes(row.recording.size)} отличается от файлов ${formatBytes(row.audio.audioBytes)}`,
        );
      if (row.recording.status === "recording")
        issues.push(`${row.recording.id}: запись помечена как незавершённая`);
      if (row.recording.audioDeletedAt !== undefined && !row.audio.hasAudio)
        issues.push(
          `${row.recording.id}: аудио ранее удалено пользователем; восстановление возможно только из архива`,
        );
    }
    for (const id of snapshot.orphanPartRecordingIds)
      issues.push(`${id}: аудиофрагменты без записи`);
    for (const id of snapshot.orphanJournalRecordingIds)
      issues.push(`${id}: дневник без записи`);
    return issues;
  }, [snapshot, rows]);
  return (
    <section className="storage-panel" aria-labelledby="storage-title">
      <div className="storage-panel-heading">
        <div>
          <h2 id="storage-title">Хранилище</h2>
          <p>
            Оценка локальных данных, управление аудиоархивом и read-only
            диагностика. Диагностика не исправляет данные автоматически.
          </p>
        </div>
        <button
          className="outline-button"
          onClick={() => void refresh()}
          disabled={busy}
        >
          Обновить сведения
        </button>
      </div>
      {error && (
        <p role="alert" className="storage-error">
          {error}
        </p>
      )}
      {message && (
        <p role="status" className="storage-success">
          {message}
        </p>
      )}
      {!snapshot ? (
        <p role="status">
          Читаем локальные метаданные и размеры аудиофрагментов…
        </p>
      ) : (
        <>
          <div className="storage-stat-grid">
            <article>
              <b>Логический объём приложения</b>
              <strong>{formatBytes(appBytes)}</strong>
              <small>
                Расчётная сумма категорий; не системный размер каталога.
              </small>
            </article>
            <article>
              <b>Аудиозаписи</b>
              <strong>{formatBytes(audioBytes)}</strong>
              <small>Сумма размеров сохранённых Blob-фрагментов.</small>
            </article>
            <article>
              <b>Аналитика и дневники</b>
              <strong>{formatBytes(analyticsBytes)}</strong>
              <small>Оценка JSON-представления метаданных.</small>
            </article>
            <article>
              <b>Персонализация</b>
              <strong>{formatBytes(personalBytes)}</strong>
              <small>Оценка локальных embeddings и примеров.</small>
            </article>
            <article>
              <b>Пользовательские мелодии</b>
              <strong>{formatBytes(melodyBytes)}</strong>
              <small>Расчёт decoded base64, не измерение файла на диске.</small>
            </article>
            <article>
              <b>Браузерный origin</b>
              <strong>
                {formatBytes(quota.used)} / {formatBytes(quota.quota)}
              </strong>
              <small>
                Quota браузерного origin (может включать другие данные/cache);
                это не свободное место физического диска.
              </small>
            </article>
            <article>
              <b>Нативные зеркала аудио</b>
              <strong>
                {isTauri()
                  ? `${mirrors.length} ${mirrors.length === 1 ? "копия" : "копий"}`
                  : "не применяется"}
              </strong>
              <small>
                Доступно только число известных файлов; их точные размеры не
                сообщаются API.
              </small>
            </article>
            <article>
              <b>Записей · длительность</b>
              <strong>
                {rows.length} ·{" "}
                {(totalDuration / 3600).toLocaleString("ru-RU", {
                  maximumFractionDigits: 1,
                })}{" "}
                ч
              </strong>
              <small>
                Средний размер ночи: {formatBytes(averageNight)} · максимум:{" "}
                {largest ? formatBytes(largest.audio.audioBytes) : "нет данных"}
                {largest
                  ? ` (${new Date(largest.recording.startedAt).toLocaleDateString("ru-RU")})`
                  : ""}
              </small>
            </article>
          </div>
          <div className="storage-forecast">
            <h3>Прогноз места</h3>
            <p>
              Следующая 8-часовая запись: около{" "}
              {formatBytes(forecast.eightHourBytes)}; источник:{" "}
              {forecast.source === "observed"
                ? "медиана фактических ночей"
                : "выбранный битрейт"}{" "}
              (n={forecast.sampleCount})
              {forecast.includesNativeMirror
                ? ", с расчётной второй нативной копией"
                : ""}
              .
            </p>
            <p>
              Приблизительно ночей в браузерном лимите:{" "}
              {forecast.nightsAtApproximateHeadroom === null
                ? "неизвестно"
                : `около ${forecast.nightsAtApproximateHeadroom.toLocaleString("ru-RU", { maximumFractionDigits: 1 })}`}
              ; ориентировочное потребление при 1 ночи/сутки —{" "}
              {formatBytes(forecast.expectedWeeklyBytes)} за неделю и{" "}
              {formatBytes(forecast.expectedMonthlyBytes)} за 30 дней.
            </p>
            <p>
              {forecast.caveat} Квота браузера — не измерение физического
              свободного диска; фактический размер зависит от кодека, пауз и
              системной копии.
            </p>
          </div>
          <div className="storage-controls">
            <label>
              Сортировка
              <select
                value={sort}
                onChange={(e) => setSort(e.target.value as StorageSort)}
              >
                <option value="date">Дата</option>
                <option value="size">Размер аудио</option>
                <option value="duration">Длительность</option>
              </select>
            </label>
            <label>
              Показать
              <select
                value={filter}
                onChange={(e) => setFilter(e.target.value as StorageFilter)}
              >
                <option value="all">Все записи</option>
                <option value="no-audio">Без аудио</option>
                <option value="interrupted">Прерванные</option>
                <option value="incomplete-analysis">Неполный анализ</option>
              </select>
            </label>
            <label>
              Порядок
              <select
                value={direction}
                onChange={(e) => setDirection(e.target.value as "asc" | "desc")}
              >
                <option value="desc">По убыванию</option>
                <option value="asc">По возрастанию</option>
              </select>
            </label>
            <button
              className="outline-button"
              onClick={toggleAllVisible}
              disabled={!selectableVisible.length}
            >
              Выбрать/снять видимые
            </button>
          </div>
          {visible.length === 0 ? (
            <div className="storage-empty">
              <h3>
                {rows.length
                  ? "По этому фильтру записей нет"
                  : "Пока нет сохранённых ночей"}
              </h3>
              <p>
                {rows.length
                  ? "Измените фильтр или сбросьте его на «Все записи»."
                  : "После первой записи здесь появятся фактические объёмы и диагностика."}
              </p>
            </div>
          ) : (
            <div
              className="storage-list"
              role="list"
              aria-label="Записи и аудиоархив"
            >
              {visible.map(({ recording, audio }) => (
                <article
                  className="storage-row"
                  role="listitem"
                  key={recording.id}
                >
                  <label className="storage-select">
                    <input
                      type="checkbox"
                      checked={selected.includes(recording.id)}
                      disabled={
                        !audio.hasAudio ||
                        recording.status === "recording" ||
                        recording.id === openRecordingId ||
                        busy
                      }
                      onChange={() => toggleSelected(recording.id)}
                    />
                    <span className="sr-only">
                      Выбрать ночь{" "}
                      {new Date(recording.startedAt).toLocaleDateString(
                        "ru-RU",
                      )}
                    </span>
                  </label>
                  <button
                    className="storage-open"
                    onClick={() => onOpenRecording(recording.id)}
                  >
                    <b>
                      {new Date(recording.startedAt).toLocaleString("ru-RU")}
                    </b>
                    <span>
                      {(recording.duration / 3600).toLocaleString("ru-RU", {
                        maximumFractionDigits: 1,
                      })}{" "}
                      ч · {formatBytes(audio.audioBytes)} · {audio.partCount}{" "}
                      фрагм.
                    </span>
                  </button>
                  <div className="storage-badges">
                    {recording.status === "interrupted" && (
                      <span>Прервана</span>
                    )}
                    {recording.snoreAnalysisCoverage !== undefined &&
                      recording.snoreAnalysisCoverage < 1 && (
                        <span>Неполный анализ</span>
                      )}
                    {recording.audioDeletedAt !== undefined && (
                      <span>Аудио удалено</span>
                    )}
                    {!audio.hasAudio &&
                      recording.audioDeletedAt === undefined && (
                        <span>Нет аудио</span>
                      )}
                  </div>
                </article>
              ))}
            </div>
          )}
          <div className="storage-bulk">
            <p>
              Выбрано для очистки: {selectedForDeletion.length}; объём аудио:{" "}
              {formatBytes(selectedBytes)}.
            </p>
            <button
              className="danger-button"
              disabled={!selectedBytes || busy || recordingActive}
              onClick={() => setConfirmOpen(true)}
            >
              Удалить выбранное аудио, сохранить результаты
            </button>
            <a href="#backup-panel">Открыть резервную копию перед удалением</a>
          </div>
          <details className="storage-diagnostics">
            <summary>
              Диагностика (только чтение):{" "}
              {diagnostics.length
                ? `${diagnostics.length} замечаний`
                : "замечаний не обнаружено"}
            </summary>
            {diagnostics.length ? (
              <ul>
                {diagnostics.slice(0, 500).map((item, index) => (
                  <li key={`${index}-${item}`}>{item}</li>
                ))}
              </ul>
            ) : (
              <p>
                Проверены связи записей, дневников и частей, размер, видимые
                пропуски и статусы. Повреждённые данные не менялись.
              </p>
            )}
          </details>
        </>
      )}
      {confirmOpen && (
        <div className="storage-confirm-backdrop" role="presentation">
          <section
            className="storage-confirm"
            role="dialog"
            aria-modal="true"
            aria-labelledby="storage-confirm-title"
          >
            <h3 id="storage-confirm-title">
              Удалить аудио, сохранить результаты?
            </h3>
            <p>
              Необратимо удалятся выбранные аудиофрагменты (
              {formatBytes(selectedBytes)} по данным Blob). Дата, длительность,
              анализ, статистика, дневник, пользовательские оценки и связь с
              экспериментами останутся. Открытая запись исключена; активная
              запись блокирует операцию.
            </p>
            <p>
              <strong>
                После удаления исходное воспроизведение невозможно.
              </strong>{" "}
              Вернуть аудио можно только из действительной резервной копии,
              содержащей эти фрагменты. Проверьте ZIP заранее; архив plaintext и
              сам по себе не защищён паролем.
            </p>
            <a href="#backup-panel" onClick={() => setConfirmOpen(false)}>
              Сначала перейти к созданию резервной копии
            </a>
            <div>
              <button
                className="outline-button"
                onClick={() => setConfirmOpen(false)}
                disabled={busy}
              >
                Отмена
              </button>
              <button
                className="danger-button"
                onClick={() => void confirmDelete()}
                disabled={busy || recordingActive}
              >
                {busy ? "Очищаем…" : "Подтвердить необратимое удаление"}
              </button>
            </div>
          </section>
        </div>
      )}
    </section>
  );
}
