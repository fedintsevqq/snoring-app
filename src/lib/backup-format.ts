import {
  BACKUP_FORMAT,
  BACKUP_FORMAT_VERSION,
  checkedJsonObject,
  parseUtf8Json,
  readZipStream,
  safeArchiveName,
  sha256Hex,
  type ExtractedEntry,
} from "./backup-archive";

export type BackupKind = "full" | "compact" | "selective";
export type BackupAudioIndex = {
  name: string;
  recordingId: string;
  index: number;
  endSecond?: number;
  size: number;
};
export type BackupManifest = {
  format: typeof BACKUP_FORMAT;
  formatVersion: 1;
  appVersion: string;
  schemaVersion: number;
  createdAt: string;
  kind: BackupKind;
  recordingsCount: number;
  journalsCount: number;
  audioPartsCount: number;
  estimatedBytes: number;
  contents: string[];
  selectedPeriod?: { from: string; through: string };
  audioIndex: BackupAudioIndex[];
};
export type ValidatedBackup = {
  manifest: BackupManifest;
  checksums: Record<string, string>;
  metadata: Record<string, unknown>;
  audioIndex: BackupAudioIndex[];
  compressedBytes: number;
  expandedBytes: number;
};
const EXPECTED_METADATA = new Set([
  "metadata/recordings.json",
  "metadata/journals.json",
  "settings/app.json",
  "settings/alarm-runtime.json",
  "experiments/data.json",
  "personalization/data.json",
]);
function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}
export function validateBackupManifest(value: unknown): BackupManifest {
  const row = checkedJsonObject(value);
  if (
    row.format !== BACKUP_FORMAT ||
    row.formatVersion !== BACKUP_FORMAT_VERSION
  )
    throw new Error("Неподдерживаемый формат или версия резервной копии.");
  if (row.kind !== "full" && row.kind !== "compact" && row.kind !== "selective")
    throw new Error("В манифесте указан неизвестный тип копии.");
  if (
    !Array.isArray(row.contents) ||
    !row.contents.every(
      (name) => typeof name === "string" && safeArchiveName(name),
    )
  )
    throw new Error("Состав архива имеет неверный формат.");
  if (!Array.isArray(row.audioIndex) || row.audioIndex.length > 20_000)
    throw new Error("Индекс аудиофрагментов не прошёл проверку.");
  const names = new Set<string>();
  const audioIndex = row.audioIndex.map((raw) => {
    const item = checkedJsonObject(raw);
    if (
      typeof item.name !== "string" ||
      !safeArchiveName(item.name) ||
      !item.name.startsWith("audio/") ||
      typeof item.recordingId !== "string" ||
      item.recordingId.length < 1 ||
      item.recordingId.length > 128 ||
      !Number.isSafeInteger(item.index) ||
      Number(item.index) < 0 ||
      !Number.isSafeInteger(item.size) ||
      Number(item.size) < 0 ||
      Number(item.size) > 64 * 1024 * 1024 ||
      (item.endSecond !== undefined &&
        (!Number.isFinite(item.endSecond) || Number(item.endSecond) < 0))
    )
      throw new Error("Аудиоиндекс содержит неверные значения.");
    if (names.has(item.name))
      throw new Error("В аудиоиндексе повторяется путь.");
    names.add(item.name);
    return {
      name: item.name,
      recordingId: item.recordingId,
      index: Number(item.index),
      ...(Number.isFinite(item.endSecond)
        ? { endSecond: Number(item.endSecond) }
        : {}),
      size: Number(item.size),
    };
  });
  if (
    row.contents.some(
      (name) =>
        !EXPECTED_METADATA.has(String(name)) &&
        !String(name).startsWith("audio/"),
    )
  )
    throw new Error("Архив содержит неизвестный компонент.");
  const createdAt =
    typeof row.createdAt === "string" &&
    Number.isFinite(Date.parse(row.createdAt))
      ? row.createdAt
      : "";
  if (
    !createdAt ||
    !Number.isFinite(row.recordingsCount) ||
    !Number.isInteger(row.recordingsCount) ||
    Number(row.recordingsCount) < 0 ||
    !Number.isFinite(row.journalsCount) ||
    !Number.isInteger(row.journalsCount) ||
    Number(row.journalsCount) < 0 ||
    !Number.isFinite(row.audioPartsCount) ||
    Number(row.audioPartsCount) !== audioIndex.length ||
    !Number.isFinite(row.estimatedBytes) ||
    Number(row.estimatedBytes) < 0
  )
    throw new Error("Поля манифеста некорректны.");
  return {
    format: BACKUP_FORMAT,
    formatVersion: 1,
    appVersion:
      typeof row.appVersion === "string"
        ? row.appVersion.slice(0, 40)
        : "unknown",
    schemaVersion: Number.isInteger(row.schemaVersion)
      ? Number(row.schemaVersion)
      : 1,
    createdAt,
    kind: row.kind as BackupKind,
    recordingsCount: Number(row.recordingsCount),
    journalsCount: Number(row.journalsCount),
    audioPartsCount: audioIndex.length,
    estimatedBytes: Number(row.estimatedBytes),
    contents: [...row.contents] as string[],
    ...(isRecord(row.selectedPeriod) &&
    typeof row.selectedPeriod.from === "string" &&
    typeof row.selectedPeriod.through === "string"
      ? {
          selectedPeriod: {
            from: row.selectedPeriod.from,
            through: row.selectedPeriod.through,
          },
        }
      : {}),
    audioIndex,
  };
}
export async function validateBackupFile(
  file: Blob,
  signal?: AbortSignal,
): Promise<ValidatedBackup> {
  const files = new Map<string, Uint8Array>();
  const actual = new Map<string, string>();
  const total = new Map<string, number>();
  await readZipStream(
    file,
    async ({ name, bytes }) => {
      if (
        name === "manifest.json" ||
        name === "checksums.json" ||
        EXPECTED_METADATA.has(name)
      )
        files.set(name, bytes);
      else if (name.startsWith("audio/"))
        actual.set(name, await sha256Hex(bytes));
      else throw new Error(`Неожиданный файл в архиве: ${name}`);
      if (name !== "manifest.json" && name !== "checksums.json")
        actual.set(name, await sha256Hex(bytes));
      total.set(name, bytes.byteLength);
    },
    { signal },
  );
  const manifestBytes = files.get("manifest.json");
  const checksumBytes = files.get("checksums.json");
  if (!manifestBytes || !checksumBytes)
    throw new Error("Архив неполный: нет manifest.json или checksums.json.");
  const manifest = validateBackupManifest(parseUtf8Json(manifestBytes));
  const checkObject = checkedJsonObject(parseUtf8Json(checksumBytes));
  const checksums: Record<string, string> = {};
  for (const [name, hash] of Object.entries(checkObject)) {
    if (
      !safeArchiveName(name) ||
      typeof hash !== "string" ||
      !/^[a-f0-9]{64}$/.test(hash)
    )
      throw new Error("Файл контрольных сумм некорректен.");
    checksums[name] = hash;
  }
  const expectedNames = new Set(manifest.contents);
  if (
    expectedNames.size !== manifest.contents.length ||
    expectedNames.size !== Object.keys(checksums).length ||
    expectedNames.size !== actual.size
  )
    throw new Error("Список файлов и контрольных сумм расходится.");
  if (
    !expectedNames.has("metadata/recordings.json") ||
    !expectedNames.has("metadata/journals.json")
  )
    throw new Error("Состав архива не содержит индексы записей и дневников.");
  for (const descriptor of manifest.audioIndex)
    if (!expectedNames.has(descriptor.name))
      throw new Error(`Аудио отсутствует в составе копии: ${descriptor.name}`);
  for (const name of expectedNames)
    if (
      name.startsWith("audio/") &&
      !manifest.audioIndex.some((item) => item.name === name)
    )
      throw new Error(`Аудиофайл отсутствует в индексе: ${name}`);
  for (const name of expectedNames) {
    if (
      !actual.has(name) ||
      !checksums[name] ||
      actual.get(name) !== checksums[name]
    )
      throw new Error(`Проверка целостности не пройдена: ${name}`);
  }
  for (const descriptor of manifest.audioIndex) {
    if (
      !expectedNames.has(descriptor.name) ||
      total.get(descriptor.name) !== descriptor.size
    )
      throw new Error(
        `Аудиофрагмент не совпадает с индексом: ${descriptor.name}`,
      );
  }
  for (const name of expectedNames) {
    if (!EXPECTED_METADATA.has(name) && !name.startsWith("audio/"))
      throw new Error("Недопустимый путь в составе копии.");
  }
  const recordings = files.get("metadata/recordings.json");
  const journals = files.get("metadata/journals.json");
  if (!recordings || !journals)
    throw new Error(
      "В архиве отсутствует обязательный индекс записей или дневников.",
    );
  const recordRows = parseUtf8Json(recordings);
  const journalRows = parseUtf8Json(journals);
  if (
    !Array.isArray(recordRows) ||
    recordRows.length !== manifest.recordingsCount ||
    !Array.isArray(journalRows) ||
    journalRows.length !== manifest.journalsCount
  )
    throw new Error("Количество записей/дневников не совпадает с манифестом.");
  const ids = new Set<string>();
  for (const raw of recordRows) {
    const row = checkedJsonObject(raw);
    if (
      typeof row.id !== "string" ||
      !row.id ||
      row.id.length > 128 ||
      ids.has(row.id) ||
      row.status === "recording"
    )
      throw new Error("Запись имеет пустой/повторный ID или активный статус.");
    ids.add(row.id);
    if (
      !Number.isFinite(row.startedAt) ||
      !Number.isFinite(row.duration) ||
      Number(row.duration) < 0 ||
      typeof row.mimeType !== "string"
    )
      throw new Error("Метаданные записи не прошли проверку.");
  }
  const journalIds = new Set<string>();
  for (const raw of journalRows) {
    const row = checkedJsonObject(raw);
    if (
      typeof row.recordingId !== "string" ||
      !ids.has(row.recordingId) ||
      journalIds.has(row.recordingId)
    )
      throw new Error(
        "Дневник ссылается на отсутствующую или повторную запись.",
      );
    journalIds.add(row.recordingId);
  }
  for (const descriptor of manifest.audioIndex)
    if (!ids.has(descriptor.recordingId))
      throw new Error("Аудио ссылается на отсутствующую запись.");
  const metadata: Record<string, unknown> = {
    recordings: recordRows,
    journals: journalRows,
  };
  for (const [path, key] of [
    ["settings/app.json", "settings"],
    ["settings/alarm-runtime.json", "alarmRuntime"],
    ["experiments/data.json", "experiments"],
    ["personalization/data.json", "personalization"],
  ] as const) {
    const bytes = files.get(path);
    if (bytes) metadata[key] = parseUtf8Json(bytes);
  }
  return {
    manifest,
    checksums,
    metadata,
    audioIndex: manifest.audioIndex,
    compressedBytes: file.size,
    expandedBytes: [...total.values()].reduce((a, b) => a + b, 0),
  };
}
export async function scanBackupAudioAgain(
  file: Blob,
  validated: ValidatedBackup,
  consume: (descriptor: BackupAudioIndex, bytes: Uint8Array) => Promise<void>,
  signal?: AbortSignal,
) {
  const index = new Map(validated.audioIndex.map((item) => [item.name, item]));
  await readZipStream(
    file,
    async ({ name, bytes }) => {
      const descriptor = index.get(name);
      if (!descriptor) return;
      const hash = await sha256Hex(bytes);
      if (hash !== validated.checksums[name])
        throw new Error(
          `Контрольная сумма изменилась при восстановлении: ${name}`,
        );
      await consume(descriptor, bytes);
    },
    { signal },
  );
}
export type BackupPayloadEntry = { name: string; bytes: Uint8Array };
export async function checksumPayloads(entries: BackupPayloadEntry[]) {
  const checksums: Record<string, string> = {};
  for (const item of entries) {
    if (
      !safeArchiveName(item.name) ||
      item.name === "manifest.json" ||
      item.name === "checksums.json"
    )
      throw new Error("Имя файла для архива небезопасно.");
    if (checksums[item.name])
      throw new Error("Повторяется имя файла резервной копии.");
    checksums[item.name] = await sha256Hex(item.bytes);
  }
  return checksums;
}
export function backupEntryFromString(name: string, value: unknown) {
  return { name, bytes: utf8(value) };
}
function utf8(value: unknown) {
  return new TextEncoder().encode(JSON.stringify(value));
}
export type { ExtractedEntry };
