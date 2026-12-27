import type { Recording } from "./recordings";

let reportSequence = 0;

function exportTimestamp(now: number) {
  const date = new Date(now);
  if (Number.isNaN(date.getTime())) return "undated";
  const datePart = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
  const timePart = `${String(date.getHours()).padStart(2, "0")}-${String(date.getMinutes()).padStart(2, "0")}-${String(date.getSeconds()).padStart(2, "0")}-${String(date.getMilliseconds()).padStart(3, "0")}`;
  return `${datePart}-${timePart}`;
}

function uniqueExportToken() {
  reportSequence += 1;
  const randomId =
    typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
      ? crypto.randomUUID()
      : `${Date.now()}-${reportSequence}`;
  return `${reportSequence}-${randomId}`;
}

export function nightReportFileName(now = Date.now()) {
  return `xrapa-net-night-report-${exportTimestamp(now)}-${uniqueExportToken()}.csv`;
}

export function journalBackupFileName(now = Date.now()) {
  return `xrapa-net-diary-${exportTimestamp(now)}-${uniqueExportToken()}.json`;
}

export function recordingAudioFileName(
  recording: Pick<Recording, "id" | "startedAt" | "mimeType">,
  blobType = recording.mimeType,
) {
  const date = new Date(recording.startedAt);
  const datePart = Number.isNaN(date.getTime())
    ? "undated"
    : `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
  const timePart = Number.isNaN(date.getTime())
    ? "unknown-time"
    : `${String(date.getHours()).padStart(2, "0")}-${String(date.getMinutes()).padStart(2, "0")}-${String(date.getSeconds()).padStart(2, "0")}`;
  const safeId =
    recording.id.replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 36) || "recording";
  const ext = /^audio\/(wav|wave|x-wav)(?:;|$)/i.test(blobType)
    ? "wav"
    : blobType.includes("ogg")
      ? "ogg"
      : blobType.includes("mp4")
        ? "m4a"
        : "webm";
  return `xrapa-net-${datePart}-${timePart}-${safeId}.${ext}`;
}
