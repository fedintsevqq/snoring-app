import {
  Zip,
  ZipPassThrough,
  Unzip,
  UnzipInflate,
  type UnzipFile,
} from "fflate";

export const BACKUP_FORMAT = "hrapanet-local-backup-zip";
export const BACKUP_FORMAT_VERSION = 1;
export const MAX_BACKUP_ARCHIVE_BYTES = 4 * 1024 * 1024 * 1024;
export const MAX_BACKUP_FILE_BYTES = 64 * 1024 * 1024;
export const MAX_BACKUP_ENTRIES = 20_000;
const encoder = new TextEncoder();
const decoder = new TextDecoder("utf-8", { fatal: true });

export function safeArchiveName(name: string) {
  return (
    name.length > 0 &&
    name.length <= 240 &&
    !name.startsWith("/") &&
    !name.includes("\\") &&
    !name.includes("\0") &&
    !name
      .split("/")
      .some((part) => part === ".." || part === "." || part === "") &&
    /^[A-Za-z0-9._/-]+$/.test(name)
  );
}
export function bytesToHex(bytes: Uint8Array) {
  return [...bytes].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}
export async function sha256Hex(bytes: Uint8Array) {
  if (!globalThis.crypto?.subtle)
    throw new Error("Проверка SHA-256 недоступна в этой среде.");
  const copy = bytes.slice();
  return bytesToHex(
    new Uint8Array(
      await crypto.subtle.digest("SHA-256", copy.buffer as ArrayBuffer),
    ),
  );
}
export function parseUtf8Json(
  bytes: Uint8Array,
  maxBytes = 16 * 1024 * 1024,
): unknown {
  if (bytes.byteLength > maxBytes)
    throw new Error("Файл метаданных превышает допустимый размер.");
  return JSON.parse(decoder.decode(bytes));
}
export function utf8Json(value: unknown) {
  return encoder.encode(JSON.stringify(value));
}
export type ZipSource = { name: string; bytes: Uint8Array };
export async function writeZipStream(
  entries: AsyncIterable<ZipSource>,
  sink: (chunk: Uint8Array) => Promise<void>,
  signal?: AbortSignal,
  onProgress?: (name: string) => void,
) {
  let queue = Promise.resolve();
  let outputError: unknown;
  let complete = false;
  const zip = new Zip((error, data, final) => {
    if (error) {
      outputError = error;
      return;
    }
    queue = queue
      .then(() => sink(data))
      .catch((e) => {
        outputError = e;
      });
    if (final) complete = true;
  });
  let count = 0;
  try {
    for await (const item of entries) {
      if (signal?.aborted)
        throw new DOMException("Операция отменена.", "AbortError");
      if (!safeArchiveName(item.name))
        throw new Error("В архиве обнаружено небезопасное имя файла.");
      if (item.bytes.byteLength > MAX_BACKUP_FILE_BYTES)
        throw new Error(
          `Файл ${item.name} слишком велик для безопасного поэлементного чтения.`,
        );
      const stream = new ZipPassThrough(item.name);
      zip.add(stream);
      count++;
      if (count > MAX_BACKUP_ENTRIES)
        throw new Error("В архиве слишком много элементов.");
      const chunkSize = 256 * 1024;
      for (let offset = 0; offset < item.bytes.length; offset += chunkSize) {
        if (signal?.aborted)
          throw new DOMException("Операция отменена.", "AbortError");
        const end = Math.min(item.bytes.length, offset + chunkSize);
        stream.push(
          item.bytes.subarray(offset, end),
          end === item.bytes.length,
        );
        await queue;
        if (outputError) throw outputError;
      }
      if (item.bytes.length === 0) {
        stream.push(new Uint8Array(0), true);
        await queue;
      }
      if (outputError) throw outputError;
      onProgress?.(item.name);
    }
    zip.end();
    await queue;
    if (outputError) throw outputError;
    if (!complete) await queue;
  } catch (error) {
    zip.terminate();
    throw error;
  }
}
export type ExtractedEntry = { name: string; bytes: Uint8Array };
export async function readZipStream(
  file: Blob,
  consume: (entry: ExtractedEntry) => Promise<void>,
  options: {
    signal?: AbortSignal;
    maxExpandedBytes?: number;
    maxEntries?: number;
  } = {},
) {
  if (file.size <= 0 || file.size > MAX_BACKUP_ARCHIVE_BYTES)
    throw new Error("Размер архива пустой или превышает лимит 4 ГБ.");
  const unzip = new Unzip();
  unzip.register(UnzipInflate);
  const reader = file.stream().getReader();
  let expanded = 0;
  let count = 0;
  let failure: unknown;
  const seen = new Set<string>();
  const pending: Promise<void>[] = [];
  unzip.onfile = (entry: UnzipFile) => {
    if (!safeArchiveName(entry.name)) {
      failure = new Error("В архиве найден небезопасный путь.");
      return;
    }
    if (seen.has(entry.name)) {
      failure = new Error(`В архиве повторяется имя файла: ${entry.name}`);
      return;
    }
    seen.add(entry.name);
    count++;
    if (count > (options.maxEntries ?? MAX_BACKUP_ENTRIES)) {
      failure = new Error("В архиве слишком много элементов.");
      return;
    }
    const parts: Uint8Array[] = [];
    let size = 0;
    entry.ondata = (error, chunk, final) => {
      if (error) {
        failure = error;
        return;
      }
      size += chunk.byteLength;
      expanded += chunk.byteLength;
      if (
        size > MAX_BACKUP_FILE_BYTES ||
        expanded > (options.maxExpandedBytes ?? 8 * 1024 * 1024 * 1024)
      ) {
        failure = new Error("Распакованные данные превышают безопасный лимит.");
        entry.terminate?.();
        return;
      }
      parts.push(chunk);
      if (final) {
        const bytes = new Uint8Array(size);
        let offset = 0;
        for (const part of parts) {
          bytes.set(part, offset);
          offset += part.length;
        }
        const task = consume({ name: entry.name, bytes }).catch((e) => {
          failure = e;
        });
        pending.push(task);
      }
    };
    entry.start();
  };
  try {
    while (true) {
      if (options.signal?.aborted)
        throw new DOMException("Операция отменена.", "AbortError");
      const { done, value } = await reader.read();
      if (done) break;
      unzip.push(value, false);
      if (failure) throw failure;
      await Promise.all(pending.splice(0));
      if (failure) throw failure;
    }
    unzip.push(new Uint8Array(0), true);
    await Promise.all(pending);
    if (failure) throw failure;
  } catch (error) {
    await reader.cancel().catch(() => undefined);
    throw error;
  } finally {
    reader.releaseLock();
  }
}
export function checkedJsonObject(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value))
    throw new Error("Некорректная структура JSON в архиве.");
  return value as Record<string, unknown>;
}
