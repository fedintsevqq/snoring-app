"use client";

import { useEffect, useState } from "react";
import { invoke, isTauri } from "@tauri-apps/api/core";
import {
  acquireAudioStorageLease,
  getAlarmRuntimeState,
  getLocalBackupSnapshot,
  getRecordingAudioPart,
  listRecordingAudioPartMetadata,
  mergeLocalBackupMetadata,
  restoreBackupAudioPart,
  type AudioStorageLease,
  type LocalBackupMetadata,
  type Recording,
} from "@/lib/recordings";
import {
  exportExperimentBundle,
  mergeExperimentBundle,
  type ExperimentDataBundle,
} from "@/lib/experiments";
import {
  getPersonalBackupData,
  mergePersonalBackupData,
} from "@/lib/personalization";
import {
  BACKUP_FORMAT,
  BACKUP_FORMAT_VERSION,
  MAX_BACKUP_ARCHIVE_BYTES,
  sha256Hex,
  utf8Json,
  writeZipStream,
} from "@/lib/backup-archive";
import {
  validateBackupFile,
  scanBackupAudioAgain,
  checksumPayloads,
  type BackupManifest,
  type BackupKind,
  type ValidatedBackup,
  type BackupPayloadEntry,
} from "@/lib/backup-format";
import { localDateKey } from "@/lib/analytics-stage9";

type Parts = {
  recordings: boolean;
  journals: boolean;
  settings: boolean;
  experiments: boolean;
  personalization: boolean;
  audio: boolean;
};
const full: Parts = {
  recordings: true,
  journals: true,
  settings: true,
  experiments: true,
  personalization: true,
  audio: true,
};
const compact: Parts = { ...full, audio: false };
const fileName = `HrapaNet-Backup-${new Date().toISOString().slice(0, 10)}.zip`;
const safeId = (id: string) => id.replace(/[^A-Za-z0-9_-]/g, "_").slice(0, 100);
type AudioRef = {
  recordingId: string;
  index: number;
  endSecond?: number;
  size: number;
  name: string;
};

export function BackupPanel({
  recordingActive = false,
}: {
  recordingActive?: boolean;
}) {
  const [kind, setKind] = useState<BackupKind>("full");
  const [parts, setParts] = useState<Parts>(full);
  const [from, setFrom] = useState("");
  const [through, setThrough] = useState("");
  const [progress, setProgress] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [plan, setPlan] = useState<ValidatedBackup | null>(null);
  const [conflicts, setConflicts] = useState<string[]>([]);
  const [summary, setSummary] = useState("");
  const [lastBackup, setLastBackup] = useState("");
  const [cancelRef, setCancelRef] = useState<AbortController | null>(null);
  useEffect(() => {
    let value = "";
    try {
      value = localStorage.getItem("hrapanet-last-backup") ?? "";
    } catch {}
    void Promise.resolve().then(() => setLastBackup(value));
  }, []);
  const changeKind = (value: BackupKind) => {
    setKind(value);
    setParts(
      value === "full"
        ? full
        : value === "compact"
          ? compact
          : { ...parts, audio: false },
    );
  };
  const buildEntries = async (
    lease: AudioStorageLease,
  ): Promise<{
    payloads: BackupPayloadEntry[];
    audio: AudioRef[];
    records: Recording[];
    settings?: unknown;
    experiments?: ExperimentDataBundle;
    personalization?: unknown;
    estimate: number;
  }> => {
    const snapshot = await getLocalBackupSnapshot();
    let rows = snapshot.recordings;
    if (kind === "selective" && from && through)
      rows = rows.filter(({ recording }) => {
        const date = localDateKey(recording.startedAt);
        return date >= from && date <= through;
      });
    const records = parts.recordings
      ? rows.map(({ recording }) => recording)
      : [];
    const journals = parts.journals
      ? rows.filter(({ journal }) => journal).map(({ journal }) => journal)
      : [];
    const settings = parts.settings
      ? kind === "compact"
        ? {
            ...snapshot.settings,
            alarm: {
              ...snapshot.settings.alarm,
              customAudioData: undefined,
              customAudioName: undefined,
            },
          }
        : snapshot.settings
      : undefined;
    const [experiments, personalization, alarmRuntime] = await Promise.all([
      parts.experiments ? exportExperimentBundle() : Promise.resolve(undefined),
      parts.personalization
        ? getPersonalBackupData()
        : Promise.resolve(undefined),
      parts.settings ? getAlarmRuntimeState() : Promise.resolve(undefined),
    ]);
    const payloads: BackupPayloadEntry[] = [];
    payloads.push({
      name: "metadata/recordings.json",
      bytes: utf8Json(records),
    });
    payloads.push({
      name: "metadata/journals.json",
      bytes: utf8Json(journals),
    });
    if (settings)
      payloads.push({ name: "settings/app.json", bytes: utf8Json(settings) });
    if (alarmRuntime)
      payloads.push({
        name: "settings/alarm-runtime.json",
        bytes: utf8Json(alarmRuntime),
      });
    if (experiments)
      payloads.push({
        name: "experiments/data.json",
        bytes: utf8Json(experiments),
      });
    if (personalization)
      payloads.push({
        name: "personalization/data.json",
        bytes: utf8Json(personalization),
      });
    const audio: AudioRef[] = [];
    if (parts.audio) {
      const usedNames = new Set<string>();
      for (const recording of records) {
        await lease.assertValid();
        for (const part of await listRecordingAudioPartMetadata(recording.id)) {
          if (part.size > 64 * 1024 * 1024)
            throw new Error(
              `Аудиофрагмент ${recording.id}/${part.index} слишком велик для безопасной потоковой обработки.`,
            );
          const name = `audio/${safeId(recording.id)}/${part.index}.bin`;
          if (usedNames.has(name))
            throw new Error(
              "ID записей конфликтуют при формировании путей архива.",
            );
          usedNames.add(name);
          audio.push({
            recordingId: recording.id,
            index: part.index,
            endSecond: part.endSecond,
            size: part.size,
            name,
          });
        }
      }
    }
    const estimate =
      payloads.reduce((n, item) => n + item.bytes.length, 0) +
      audio.reduce((n, item) => n + item.size, 0);
    if (estimate > MAX_BACKUP_ARCHIVE_BYTES)
      throw new Error(
        "Резервная копия превышает лимит 4 ГБ ZIP32; ограничьте период или выберите компактный вариант.",
      );
    return {
      payloads,
      audio,
      records,
      settings,
      experiments,
      personalization,
      estimate,
    };
  };
  const createBackup = async () => {
    if (recordingActive) {
      setError("Завершите активную запись перед созданием резервной копии.");
      return;
    }
    if (kind === "selective" && (!from || !through || from > through)) {
      setError("Для выборочной копии укажите корректный диапазон дат.");
      return;
    }
    if (kind === "selective" && !Object.values(parts).some(Boolean)) {
      setError("Выберите хотя бы один раздел для выборочной копии.");
      return;
    }
    setBusy(true);
    setError("");
    setProgress("Собираем состав и оцениваем размер…");
    const controller = new AbortController();
    setCancelRef(controller);
    let nativeSession: string | undefined;
    let operationLease: AudioStorageLease | undefined;
    let pickerWriter: FileSystemWritableFileStream | undefined;
    const chunks: Uint8Array[] = [];
    let outputSize = 0;
    const sink = async (chunk: Uint8Array) => {
      outputSize += chunk.length;
      if (outputSize > MAX_BACKUP_ARCHIVE_BYTES)
        throw new Error("Архив превысил ограничение ZIP32.");
      if (nativeSession) {
        for (let offset = 0; offset < chunk.length; offset += 64 * 1024) {
          const small = chunk.subarray(
            offset,
            Math.min(chunk.length, offset + 64 * 1024),
          );
          await invoke("write_export_chunk", {
            sessionId: nativeSession,
            bytes: Array.from(small),
          });
        }
        return;
      }
      if (pickerWriter) {
        const copy = chunk.slice();
        await pickerWriter.write(copy.buffer as ArrayBuffer);
        return;
      }
      if (outputSize > 180 * 1024 * 1024)
        throw new Error(
          "Этот браузер не поддерживает потоковое сохранение, а оценка превысила 180 МБ. Используйте режим компактной копии или другой браузер с системным выбором файла.",
        );
      chunks.push(chunk.slice());
    };
    try {
      operationLease = await acquireAudioStorageLease(
        "создание резервной копии",
      );
      await operationLease!.assertValid();
      if (isTauri()) {
        const session = await invoke<string | null>("begin_export_file", {
          defaultName: fileName,
        });
        if (!session)
          throw new DOMException("Сохранение отменено.", "AbortError");
        nativeSession = session;
      } else {
        const openPicker = (
          window as Window & {
            showSaveFilePicker?: (options?: unknown) => Promise<{
              createWritable: () => Promise<FileSystemWritableFileStream>;
            }>;
          }
        ).showSaveFilePicker;
        if (openPicker) {
          try {
            const handle = await openPicker({
              suggestedName: fileName,
              types: [
                {
                  description: "ХрапаНет backup ZIP",
                  accept: { "application/zip": [".zip"] },
                },
              ],
            });
            pickerWriter = await handle.createWritable();
          } catch (e) {
            if (e instanceof DOMException && e.name === "AbortError") throw e;
            throw new Error(
              "Не удалось открыть системный файл для резервной копии.",
            );
          }
        }
      }
      const prepared = await buildEntries(operationLease);
      const checksums = await checksumPayloads(prepared.payloads);
      for (const item of prepared.audio) {
        await operationLease!.assertValid();
        if (controller.signal.aborted)
          throw new DOMException("Операция отменена.", "AbortError");
        const blob = await getRecordingAudioPart(item.recordingId, item.index);
        const bytes = new Uint8Array(await blob.arrayBuffer());
        if (bytes.byteLength !== item.size)
          throw new Error(
            `Размер фрагмента изменился во время копирования: ${item.name}`,
          );
        checksums[item.name] = await sha256Hex(bytes);
      }
      const manifest: BackupManifest = {
        format: BACKUP_FORMAT,
        formatVersion: BACKUP_FORMAT_VERSION,
        appVersion: "0.1.0",
        schemaVersion: 2,
        createdAt: new Date().toISOString(),
        kind,
        recordingsCount: prepared.records.length,
        journalsCount: prepared.payloads.find(
          (p) => p.name === "metadata/journals.json",
        )
          ? JSON.parse(
              new TextDecoder().decode(
                prepared.payloads.find(
                  (p) => p.name === "metadata/journals.json",
                )!.bytes,
              ),
            ).length
          : 0,
        audioPartsCount: prepared.audio.length,
        estimatedBytes: prepared.estimate,
        contents: [
          ...prepared.payloads.map((p) => p.name),
          ...prepared.audio.map((p) => p.name),
        ],
        ...(kind === "selective" && from && through
          ? { selectedPeriod: { from, through } }
          : {}),
        audioIndex: prepared.audio,
      };
      const manifestBytes = utf8Json(manifest);
      const checksumBytes = utf8Json(checksums);
      const entries = async function* () {
        for (const item of prepared.payloads) yield item;
        for (const item of prepared.audio) {
          await operationLease!.assertValid();
          if (controller.signal.aborted)
            throw new DOMException("Операция отменена.", "AbortError");
          const blob = await getRecordingAudioPart(
            item.recordingId,
            item.index,
          );
          const bytes = new Uint8Array(await blob.arrayBuffer());
          if (
            bytes.byteLength !== item.size ||
            (await sha256Hex(bytes)) !== checksums[item.name]
          )
            throw new Error(
              `Аудиофрагмент изменился во время создания копии: ${item.name}`,
            );
          yield { name: item.name, bytes };
          setProgress(
            `Добавлено аудиофрагментов: ${item.index + 1} · ${item.recordingId.slice(0, 6)}`,
          );
        }
        yield { name: "manifest.json", bytes: manifestBytes };
        yield { name: "checksums.json", bytes: checksumBytes };
      };
      await writeZipStream(entries(), sink, controller.signal, (name) =>
        setProgress(`Добавлено: ${name}`),
      );
      if (pickerWriter) await pickerWriter.close();
      if (nativeSession) {
        await invoke("finish_export_file", { sessionId: nativeSession });
        nativeSession = undefined;
      } else if (chunks.length) {
        const blob = new Blob(chunks as BlobPart[], {
          type: "application/zip",
        });
        const url = URL.createObjectURL(blob);
        const anchor = document.createElement("a");
        anchor.href = url;
        anchor.download = fileName;
        anchor.hidden = true;
        document.body.append(anchor);
        anchor.click();
        anchor.remove();
        setTimeout(() => URL.revokeObjectURL(url), 60_000);
      }
      const date = new Date().toISOString();
      try {
        localStorage.setItem("hrapanet-last-backup", date);
      } catch {}
      setLastBackup(date);
      setProgress("");
      setSummary(
        `Копия создана: ${prepared.records.length} записей, ${prepared.audio.length} фрагментов аудио, около ${(prepared.estimate / 1024 / 1024).toFixed(1)} МиБ.`,
      );
    } catch (e) {
      if (nativeSession)
        await invoke("cancel_export_file", { sessionId: nativeSession }).catch(
          () => undefined,
        );
      if (pickerWriter) await pickerWriter.abort().catch(() => undefined);
      if (e instanceof DOMException && e.name === "AbortError")
        setError("Создание копии отменено. Исходные данные не изменены.");
      else
        setError(e instanceof Error ? e.message : "Не удалось создать архив.");
    } finally {
      await operationLease?.release().catch(() => undefined);
      setBusy(false);
      setCancelRef(null);
      setProgress("");
    }
  };
  const validate = async () => {
    if (!file) return;
    setBusy(true);
    setError("");
    setPlan(null);
    setSummary("");
    try {
      const validated = await validateBackupFile(file);
      const snapshot = await getLocalBackupSnapshot();
      const local = new Map(
        snapshot.recordings.map(({ recording }) => [recording.id, recording]),
      );
      const incoming = validated.metadata.recordings as Recording[];
      const found = incoming.filter((item) => local.has(item.id));
      const clash = found
        .filter((item) => {
          const current = local.get(item.id)!;
          return (
            current.startedAt !== item.startedAt ||
            current.duration !== item.duration ||
            current.mimeType !== item.mimeType
          );
        })
        .map((item) => item.id);
      setPlan(validated);
      setConflicts(clash);
      setSummary(
        `Архив проверен: ${validated.manifest.recordingsCount} записей, ${validated.audioIndex.length} аудиофрагментов, ${(validated.expandedBytes / 1024 / 1024).toFixed(1)} МиБ распакованных данных. Новых ID: ${incoming.length - found.length}; одинаковых ID: ${found.length - clash.length}; конфликтов: ${clash.length}. Контрольные суммы SHA-256 совпали.`,
      );
    } catch (e) {
      setError(e instanceof Error ? e.message : "Проверка архива не удалась.");
    } finally {
      setBusy(false);
    }
  };
  const restore = async () => {
    if (!file || !plan) return;
    setBusy(true);
    setError("");
    setProgress("Добавляем отсутствующие данные…");
    const controller = new AbortController();
    setCancelRef(controller);
    let operationLease: AudioStorageLease | undefined;
    try {
      if (recordingActive)
        throw new Error("Завершите активную запись перед восстановлением.");
      operationLease = await acquireAudioStorageLease(
        "восстановление резервной копии",
      );
      await operationLease!.assertValid();
      const journalsById = new Map(
        (
          (plan.metadata.journals as
            Array<import("@/lib/recordings").NightJournal> | undefined) ?? []
        ).map((journal) => [journal.recordingId, journal]),
      );
      const rows = (plan.metadata.recordings as Recording[]).map(
        (recording) => ({
          recording,
          journal: journalsById.get(recording.id) ?? null,
        }),
      );
      const metadata: LocalBackupMetadata = {
        recordings: rows,
        ...(plan.metadata.settings
          ? {
              settings: plan.metadata
                .settings as LocalBackupMetadata["settings"],
            }
          : {}),
        ...(plan.metadata.alarmRuntime
          ? {
              alarmRuntime: plan.metadata
                .alarmRuntime as LocalBackupMetadata["alarmRuntime"],
            }
          : {}),
      };
      const added = await mergeLocalBackupMetadata(metadata);
      if (plan.metadata.experiments)
        await mergeExperimentBundle(
          plan.metadata.experiments as ExperimentDataBundle,
        );
      if (plan.metadata.personalization) {
        const personal = plan.metadata.personalization as {
          examples?: unknown[];
          layer?: unknown;
        };
        await mergePersonalBackupData(personal);
      }
      let partsAdded = 0;
      const blocked = new Set(added.conflicts);
      await scanBackupAudioAgain(
        file,
        plan,
        async (descriptor, bytes) => {
          if (blocked.has(descriptor.recordingId)) return;
          await operationLease!.assertValid();
          if (controller.signal.aborted)
            throw new DOMException("Операция отменена.", "AbortError");
          const buffer = bytes.slice().buffer as ArrayBuffer;
          const blob = new Blob([buffer]);
          if (
            await restoreBackupAudioPart(
              descriptor.recordingId,
              descriptor.index,
              blob,
              descriptor.endSecond,
              operationLease,
            )
          )
            partsAdded++;
          setProgress(
            `Восстановлено аудиофрагментов: ${partsAdded}/${plan.audioIndex.length}`,
          );
        },
        controller.signal,
      );
      setSummary(
        `Добавлено записей: ${added.addedRecordings}; дневников: ${added.addedJournals}; аудиофрагментов: ${partsAdded}; конфликтующих записей пропущено: ${added.conflicts.length}. Существующие данные не перезаписаны.`,
      );
      setPlan(null);
      setFile(null);
    } catch (e) {
      setError(
        e instanceof Error
          ? `Восстановление остановлено: ${e.message}. Уже добавленные отсутствовавшие элементы сохранены; повторный импорт того же архива продолжит добавление без дубликатов.`
          : "Восстановление прервано.",
      );
    } finally {
      await operationLease?.release().catch(() => undefined);
      setBusy(false);
      setCancelRef(null);
      setProgress("");
    }
  };
  return (
    <section
      id="backup-panel"
      className="backup-panel"
      aria-labelledby="backup-title"
    >
      <h3 id="backup-title">Резервные копии и восстановление</h3>
      <p>
        Архив создаётся и проверяется локально. Он может содержать аудио, имя,
        дневники, заметки и пользовательские оценки. ZIP не зашифрован: храните
        копию в безопасном месте. SHA-256 обнаруживает случайное повреждение, но
        не защищает от намеренной подмены.
      </p>
      <div className="backup-controls">
        <label>
          Состав
          <select
            disabled={busy}
            value={kind}
            onChange={(e) => changeKind(e.target.value as BackupKind)}
          >
            <option value="full">Полная копия — включая аудио</option>
            <option value="compact">
              Компактная — без аудио и пользовательских мелодий
            </option>
            <option value="selective">Выборочная копия</option>
          </select>
        </label>
        {kind === "selective" && (
          <>
            <label>
              С даты
              <input
                type="date"
                value={from}
                onChange={(e) => setFrom(e.target.value)}
              />
            </label>
            <label>
              По дату
              <input
                type="date"
                value={through}
                onChange={(e) => setThrough(e.target.value)}
              />
            </label>
            <div className="backup-checkboxes">
              {Object.entries(parts).map(([key, value]) => (
                <label key={key}>
                  <input
                    type="checkbox"
                    checked={value}
                    onChange={(e) =>
                      setParts((p) =>
                        key === "recordings" && !e.target.checked
                          ? {
                              ...p,
                              recordings: false,
                              journals: false,
                              audio: false,
                            }
                          : {
                              ...p,
                              [key]: e.target.checked,
                              recordings:
                                key === "journals" || key === "audio"
                                  ? true
                                  : p.recordings,
                            },
                      )
                    }
                  />
                  {
                    (
                      {
                        recordings: "Записи",
                        journals: "Дневники",
                        settings: "Настройки",
                        experiments: "Эксперименты",
                        personalization: "Локальные примеры",
                        audio: "Аудио",
                      } as Record<string, string>
                    )[key]
                  }
                </label>
              ))}
            </div>
          </>
        )}
      </div>
      <p>
        Последняя копия в этом браузере:{" "}
        {lastBackup
          ? new Date(lastBackup).toLocaleString("ru-RU")
          : "неизвестно"}
        . Предварительно показывается объём исходных данных, но браузер не
        раскрывает надёжную оценку свободного места для выбранного файла; при
        отказе записи архив отменяется, исходные данные сохраняются. Если
        потокового сохранения нет, веб-режим ограничен 180 МиБ.
      </p>
      <div className="backup-actions">
        <button
          className="button-primary small"
          disabled={busy || recordingActive}
          onClick={() => void createBackup()}
        >
          {busy ? "Выполняется…" : "Создать резервную копию"}
        </button>
        <label className="backup-file-label">
          Выбрать архив
          <input
            type="file"
            accept=".zip,application/zip"
            disabled={busy || recordingActive}
            onChange={(e) => {
              setFile(e.target.files?.[0] ?? null);
              setPlan(null);
              setError("");
            }}
          />
        </label>
        <button
          className="outline-button"
          disabled={busy || !file || recordingActive}
          onClick={() => void validate()}
        >
          Проверить архив
        </button>
        {plan && (
          <button
            className="outline-button"
            disabled={busy || recordingActive}
            onClick={() => void restore()}
          >
            Добавить отсутствующие данные
          </button>
        )}
        {busy && (
          <button className="outline-button" onClick={() => cancelRef?.abort()}>
            Отмена
          </button>
        )}
      </div>
      {progress && (
        <p role="status" aria-live="polite">
          {progress}
        </p>
      )}
      {summary && (
        <p className="backup-summary" role="status">
          {summary}
        </p>
      )}
      {error && (
        <p className="backup-error" role="alert">
          {error}
        </p>
      )}
      {conflicts.length > 0 && (
        <details>
          <summary>
            Конфликты ID ({conflicts.length}) — эти записи не будут перезаписаны
          </summary>
          <ul>
            {conflicts.slice(0, 50).map((id) => (
              <li key={id}>{id}</li>
            ))}
          </ul>
        </details>
      )}
      <p>
        Компактная копия не восстанавливает аудиофрагменты и пользовательские
        мелодии; часть файловых копий Tauri хранится вне базы браузера. Нативные
        зеркала файлов в этой версии не включаются в архив. «Добавить
        отсутствующие» никогда не очищает и не заменяет существующие записи; при
        прерывании повторный импорт дополняет недостающие фрагменты. Полная
        замена пока недоступна, потому что надёжный атомарный откат
        многогигабайтной базы не подтверждён.
      </p>
    </section>
  );
}
