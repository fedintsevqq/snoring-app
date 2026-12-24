import { createConnection } from "node:net";
import { randomUUID } from "node:crypto";

const frameLimit = 1_000_000;
// Earlier desktop versions embed up to 15 MiB of base64-encoded audio in status.
const legacyStatusLimit = 21 * 1024 * 1024;
const pages = ["overview", "record", "nights", "trends", "journal", "settings"];
const sounds = [
  "soft-chime",
  "wood-bird",
  "warm-bell",
  "ocean",
  "rain",
  "piano",
  "custom",
];

export function compactStatus(result) {
  if (
    !pages.includes(result?.page) ||
    typeof result.loaded !== "boolean" ||
    !["idle", "preparing", "recording", "saving"].includes(result.mode)
  )
    throw new Error("Некорректный статус приложения.");
  const a = result.alarm;
  const legacyCount =
    Number(a?.enabled === true) +
    (Array.isArray(a?.extraSchedules)
      ? a.extraSchedules.filter((item) => item?.enabled === true).length
      : 0);
  return {
    platform: result.platform === "macOS" ? "macOS" : undefined,
    desktop: result.desktop === true,
    loaded: result.loaded,
    page: result.page,
    mode: result.mode,
    paused: result.paused === true,
    elapsedSeconds: Number.isFinite(result.elapsedSeconds)
      ? result.elapsedSeconds
      : undefined,
    microphoneMeterAvailable: result.microphoneMeterAvailable === true,
    alarm: a
      ? {
          enabled: a.enabled === true,
          activeScheduleCount: Number.isSafeInteger(a.activeScheduleCount)
            ? a.activeScheduleCount
            : legacyCount,
          sound: sounds.includes(a.sound) ? a.sound : undefined,
          hasCustomSound:
            a.hasCustomSound === true || Boolean(a.customAudioData),
        }
      : undefined,
    recordingCount: Number.isSafeInteger(result.recordingCount)
      ? result.recordingCount
      : undefined,
    hasActiveRecording:
      result.hasActiveRecording === true || Boolean(result.activeRecordingId),
  };
}

export function parseReply(bytes, request) {
  let response;
  try {
    response = JSON.parse(
      new TextDecoder("utf-8", { fatal: true }).decode(bytes),
    );
  } catch {
    // SyntaxError messages can include fragments of the private response.
    throw new Error("Некорректный JSON или UTF-8 в ответе ХрапаНет.");
  }
  if (response?.id !== request.id)
    throw new Error("Ответ MCP относится к другому запросу.");
  if ("error" in response || Object.hasOwn(response.result ?? {}, "error")) {
    const error = response.error ?? response.result?.error;
    throw new Error(
      typeof error === "string" && error.trim()
        ? error.slice(0, 500)
        : "Ошибка команды ХрапаНет.",
    );
  }
  const result = response.result;
  if (!result || typeof result !== "object")
    throw new Error("Нет результата команды ХрапаНет.");
  if (request.method === "app.status") return compactStatus(result);
  if (request.method === "navigation.go" && result.page !== request.params.page)
    throw new Error("Приложение не подтвердило запрошенный экран.");
  if (request.method === "settings.update") {
    if (result.saved !== true)
      throw new Error("Сохранение настроек не подтверждено.");
    return { saved: true };
  }
  if (request.method === "settings.get" && result.alarm)
    delete result.alarm.customAudioData;
  return result;
}

export function callRunningApp(
  socketPath,
  method,
  params = {},
  signal,
  timeoutMs = 50000,
) {
  return new Promise((resolve, reject) => {
    signal?.throwIfAborted();
    const request = { id: randomUUID(), method, params };
    const frame = JSON.stringify(request) + "\n";
    if (Buffer.byteLength(frame) > frameLimit)
      throw new Error("Слишком большой запрос к ХрапаНет.");
    const limit = ["app.status", "settings.update", "settings.get"].includes(
      method,
    )
      ? legacyStatusLimit
      : frameLimit;
    const socket = createConnection(socketPath);
    const chunks = [];
    let size = 0;
    let settled = false;
    const abort = () => finish(new Error("Запрос MCP отменён."));
    const deadline = setTimeout(
      () => finish(new Error("Timed out waiting for ХрапаНет.")),
      timeoutMs,
    );
    function finish(error, value) {
      if (settled) return;
      settled = true;
      clearTimeout(deadline);
      signal?.removeEventListener("abort", abort);
      socket.destroy();
      if (error) reject(error);
      else resolve(value);
    }
    signal?.addEventListener("abort", abort, { once: true });
    socket.once("connect", () => socket.write(frame));
    socket.on("data", (chunk) => {
      const end = chunk.indexOf(10);
      const part = end < 0 ? chunk : chunk.subarray(0, end);
      size += part.length;
      if (size + 1 > limit)
        return finish(new Error("ХрапаНет вернула слишком большой ответ."));
      chunks.push(part);
      if (end < 0) return;
      try {
        const value = parseReply(Buffer.concat(chunks, size), request);
        if (Buffer.byteLength(JSON.stringify(value)) + 1 > frameLimit)
          throw new Error("ХрапаНет вернула слишком большой ответ.");
        finish(null, value);
      } catch (error) {
        finish(error);
      }
    });
    socket.once("error", (error) =>
      finish(
        new Error(
          "Не удалось подключиться к ХрапаНет (" +
            (error.code ?? "IPC") +
            "). Откройте приложение Mac и повторите запрос.",
        ),
      ),
    );
    socket.once("close", () =>
      finish(
        new Error(
          size
            ? "Неполный ответ ХрапаНет."
            : "ХрапаНет закрыла MCP-соединение.",
        ),
      ),
    );
  });
}
