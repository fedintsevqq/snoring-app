import { invoke, isTauri } from "@tauri-apps/api/core";
import {
  commitNativeImport,
  commitNativeSoundSamples,
  commitNativeNightAnalysis,
  countNativeImportParts,
  getNativeImportPart,
  getNativeImportPartInfo,
  getRecording,
  saveNativeImportPart,
  type Recording,
  type SoundSample,
} from "./recordings";

export function isNativeMobile(
  tauri = isTauri(),
  userAgent = typeof navigator === "undefined" ? "" : navigator.userAgent,
  platform = typeof navigator === "undefined" ? "" : navigator.platform,
  touchPoints = typeof navigator === "undefined" ? 0 : navigator.maxTouchPoints,
) {
  return (
    tauri &&
    (/Android|iPhone|iPad|iPod/i.test(userAgent) ||
      (/MacIntel/i.test(platform) && touchPoints > 1))
  );
}
export function describeMobileNightError(
  error: unknown,
  fallback = "Произошла ошибка мобильной записи. Сохранённые фрагменты остаются на устройстве.",
): string {
  const value =
    error instanceof Error
      ? error.message
      : typeof error === "string"
        ? error
        : "";
  if (/microphone[ _]permission[ _](denied|revoked)/i.test(value))
    return "Нет доступа к микрофону. Разрешите его в системных настройках приложения и повторите запись.";
  if (/insufficient[ _]storage/i.test(value))
    return "Недостаточно свободного места для записи и её сохранения. Уже записанные фрагменты остаются на устройстве; освободите место перед восстановлением или новой записью.";
  if (/notification[ _]permission[ _]denied/i.test(value))
    return "Разрешите уведомления приложения: они нужны для безопасной остановки фоновой записи.";
  if (/already in progress|night_recorder_busy/i.test(value))
    return "Запуск уже выполняется. Дождитесь завершения операции.";
  if (/open the app before|foreground/i.test(value))
    return "Откройте приложение перед началом записи.";
  if (/previous native recording|pending/i.test(value))
    return "Сначала сохраните или освободите предыдущую запись.";
  if (
    /interrupted|discontinuous|buffers were lost|no native microphone audio/i.test(
      value,
    )
  )
    return "Запись прервана. Сохранённые фрагменты можно восстановить.";
  if (/[а-яё]/i.test(value)) return value;
  return fallback;
}
export type NativeNightStatus = {
  sessionId: string | null;
  state: "idle" | "recording" | "stopped" | "error";
  chunks: number;
  durationMs: number;
  error?: string;
};
type NativeChunk = { wavBase64: string; durationMs: number };
export type NightBridge = {
  status: () => Promise<NativeNightStatus>;
  start: () => Promise<NativeNightStatus>;
  stop: () => Promise<NativeNightStatus>;
  read: (sessionId: string, index: number) => Promise<NativeChunk>;
  discard: (sessionId: string) => Promise<unknown>;
};
export const nativeNightBridge: NightBridge = {
  status: () => invoke("plugin:night-recorder|status"),
  start: () => invoke("plugin:night-recorder|start"),
  stop: () => invoke("plugin:night-recorder|stop"),
  read: (sessionId, index) =>
    invoke("plugin:night-recorder|read_chunk", {
      payload: { sessionId, index },
    }),
  discard: (sessionId) =>
    invoke("plugin:night-recorder|discard", { payload: { sessionId } }),
};
// The page can remount the recorder when switching mobile tabs. Keep the
// operation guard outside the component, including during data deletion.
let nativeOperationBusy = false;
const nativeOperationListeners = new Set<() => void>();
export const getNativeNightBusy = () => nativeOperationBusy;
export function subscribeNativeNightBusy(listener: () => void) {
  nativeOperationListeners.add(listener);
  return () => {
    nativeOperationListeners.delete(listener);
  };
}
export function acquireNativeNightOperation(): (() => void) | null {
  if (nativeOperationBusy) return null;
  nativeOperationBusy = true;
  for (const listener of nativeOperationListeners) listener();
  let released = false;
  return () => {
    if (released) return;
    released = true;
    nativeOperationBusy = false;
    for (const listener of nativeOperationListeners) listener();
  };
}
const BYTE_RATE = 32000;
const MAX_CHUNK_BYTES = BYTE_RATE * 60 + 44;
const MAX_WAV_DATA = 0xffffffff - 36;

// Envelope is calculated from stored original PCM independently of ML. It does not
// alter the samples, inference input, thresholds or medical interpretation.
export class PcmSoundEnvelope {
  readonly values: SoundSample[] = [];
  private count = 0;
  private energy = 0;
  private peak = 0;
  add(pcm: Uint8Array) {
    if (pcm.byteLength % 2) throw new Error("Неверный PCM16");
    const view = new DataView(pcm.buffer, pcm.byteOffset, pcm.byteLength);
    for (let i = 0; i < pcm.byteLength; i += 2) {
      const sample = view.getInt16(i, true) / 32768;
      this.energy += sample * sample;
      this.peak = Math.max(this.peak, Math.abs(sample));
      if (++this.count === 16000) this.flush();
    }
  }
  flush() {
    if (!this.count) return;
    this.values.push({
      second: this.values.length,
      rms: Math.min(1, Math.sqrt(this.energy / this.count)),
      peak: this.peak,
    });
    this.count = 0;
    this.energy = 0;
    this.peak = 0;
  }
}

const fourCC = (a: Uint8Array, from: number) =>
  String.fromCharCode(...a.subarray(from, from + 4));

export function decodeNativeChunk(chunk: NativeChunk): Uint8Array<ArrayBuffer> {
  const { wavBase64, durationMs } = chunk;
  if (
    typeof wavBase64 !== "string" ||
    wavBase64.length > Math.ceil(MAX_CHUNK_BYTES / 3) * 4 ||
    !Number.isFinite(durationMs) ||
    durationMs <= 0 ||
    durationMs > 60001
  )
    throw new Error("Invalid native WAV size or duration");
  const raw = atob(wavBase64);
  if (raw.length < 46 || raw.length > MAX_CHUNK_BYTES)
    throw new Error("Invalid WAV length");
  const bytes = Uint8Array.from(raw, (c) => c.charCodeAt(0));
  const dv = new DataView(bytes.buffer);
  // Native protocol: canonical 44-byte PCM16 mono16k RIFF.
  const length = dv.getUint32(40, true);
  if (
    fourCC(bytes, 0) !== "RIFF" ||
    fourCC(bytes, 8) !== "WAVE" ||
    fourCC(bytes, 12) !== "fmt " ||
    fourCC(bytes, 36) !== "data" ||
    dv.getUint32(4, true) !== bytes.length - 8 ||
    dv.getUint32(16, true) !== 16 ||
    dv.getUint16(20, true) !== 1 ||
    dv.getUint16(22, true) !== 1 ||
    dv.getUint32(24, true) !== 16000 ||
    dv.getUint32(28, true) !== BYTE_RATE ||
    dv.getUint16(32, true) !== 2 ||
    dv.getUint16(34, true) !== 16 ||
    length !== bytes.length - 44 ||
    length % 2 !== 0 ||
    Math.abs(durationMs - (length / BYTE_RATE) * 1000) > 1
  )
    throw new Error("Invalid PCM16 mono16k WAV");
  return bytes.slice(44);
}
export function makeNightWavHeader(dataBytes: number): Uint8Array<ArrayBuffer> {
  if (
    !Number.isSafeInteger(dataBytes) ||
    dataBytes <= 0 ||
    dataBytes % 2 !== 0 ||
    dataBytes > MAX_WAV_DATA
  )
    throw new Error("WAV exceeds RIFF capacity");
  const h = new Uint8Array(44);
  const v = new DataView(h.buffer);
  const write = (offset: number, s: string) =>
    h.set(
      [...s].map((c) => c.charCodeAt(0)),
      offset,
    );
  write(0, "RIFF");
  v.setUint32(4, 36 + dataBytes, true);
  write(8, "WAVE");
  write(12, "fmt ");
  v.setUint32(16, 16, true);
  v.setUint16(20, 1, true);
  v.setUint16(22, 1, true);
  v.setUint32(24, 16000, true);
  v.setUint32(28, BYTE_RATE, true);
  v.setUint16(32, 2, true);
  v.setUint16(34, 16, true);
  write(36, "data");
  v.setUint32(40, dataBytes, true);
  return h;
}

const equalPart = async (stored: Blob | undefined, bytes: Uint8Array) => {
  if (!stored || stored.size !== bytes.length) return false;
  const persisted = new Uint8Array(await stored.arrayBuffer());
  return persisted.every((v, i) => v === bytes[i]);
};
const nativePartDigest = async (pcm: Uint8Array<ArrayBuffer>) =>
  Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", pcm)), (v) =>
    v.toString(16).padStart(2, "0"),
  ).join("");

export async function hasLocalNativeParts(sessionId: string | null) {
  return (
    !!sessionId &&
    /^[\w.-]{1,128}$/.test(sessionId) &&
    (await countNativeImportParts("native-night-" + sessionId)) > 0
  );
}
const imports = new Map<string, Promise<Recording>>();
export async function importNativeNight(
  status: NativeNightStatus,
  bridge: NightBridge = nativeNightBridge,
  onProgress?: (done: number, total: number) => void,
): Promise<Recording> {
  if (
    !status.sessionId ||
    !/^[\w.-]{1,128}$/.test(status.sessionId) ||
    !["stopped", "error"].includes(status.state) ||
    !Number.isSafeInteger(status.chunks) ||
    status.chunks < 0 ||
    status.chunks > Math.ceil(MAX_WAV_DATA / (BYTE_RATE * 60)) ||
    !Number.isFinite(status.durationMs) ||
    (status.chunks === 0 ? status.durationMs !== 0 : status.durationMs <= 0)
  )
    throw new Error("No stopped native session with valid audio");
  const id = "native-night-" + status.sessionId;
  const existing = imports.get(id);
  if (existing) return existing;
  const task = (async () => {
    const sessionId = status.sessionId!;
    const prior = await getRecording(id);
    const initialCount = (await countNativeImportParts(id)) - (prior ? 1 : 0);
    const parts = Math.max(status.chunks, initialCount);
    if (parts < 1 || parts > Math.ceil(MAX_WAV_DATA / (BYTE_RATE * 60)))
      throw new Error("No stopped native session with valid audio");
    let total = 0;
    const envelope = new PcmSoundEnvelope();
    for (let i = 0; i < parts; i++) {
      const stored = await getNativeImportPartInfo(id, i + 1);
      let pcm: Uint8Array<ArrayBuffer>;
      if (i < status.chunks) {
        pcm = decodeNativeChunk(await bridge.read(sessionId, i));
        const same = await equalPart(stored?.data, pcm);
        const digest = await nativePartDigest(pcm);
        if (
          (!same && (prior || stored?.nativeSha256)) ||
          (stored?.nativeSha256 && stored.nativeSha256 !== digest)
        )
          throw new Error(
            "Previously imported part differs; native copy retained",
          );
        if (!prior && (!same || !stored?.nativeSha256)) {
          await saveNativeImportPart(
            id,
            i + 1,
            new Blob([pcm], { type: "application/octet-stream" }),
            digest,
          );
          const persisted = await getNativeImportPartInfo(id, i + 1);
          if (
            persisted?.nativeSha256 !== digest ||
            !(await equalPart(persisted.data, pcm))
          )
            throw new Error(
              "Native part verification failed; native copy retained",
            );
        }
      } else {
        // Native recovery may expose only a shorter valid prefix after a crash.
        // Reuse a contiguous previously staged suffix only with its atomic SHA-256 metadata.
        if (
          !stored?.nativeSha256 ||
          !stored.data.size ||
          stored.data.size % 2 ||
          stored.data.size > MAX_CHUNK_BYTES - 44
        )
          throw new Error("Unexpected stored parts; native copy retained");
        pcm = new Uint8Array(await stored.data.arrayBuffer());
        if ((await nativePartDigest(pcm)) !== stored.nativeSha256)
          throw new Error("Unexpected stored parts; native copy retained");
      }
      total += pcm.byteLength;
      if (total > MAX_WAV_DATA)
        throw new Error("Night is too large for RIFF WAV");
      envelope.add(pcm);
      onProgress?.(i + 1, parts);
    }
    if ((await countNativeImportParts(id)) !== parts + (prior ? 1 : 0))
      throw new Error("Unexpected stored parts; native copy retained");
    envelope.flush();
    const duration = total / BYTE_RATE;
    const complete =
      status.state === "stopped" &&
      parts === status.chunks &&
      Math.abs(status.durationMs - duration * 1000) <=
        Math.max(1, status.chunks);
    const header = makeNightWavHeader(total);
    if (!prior) {
      // Native protocol supplies no original timestamps: reconstructed local time is approximate.
      const end = Date.now();
      await commitNativeImport(
        {
          id,
          startedAt: end - duration * 1000,
          endedAt: end,
          duration,
          size: total + 44,
          status: complete ? "ready" : "interrupted",
          mimeType: "audio/wav",
          samples: envelope.values,
          audioClockDiscontinuous: true,
          snoreAnalysisStatus: "unavailable",
          note:
            "Локальная мобильная запись (alpha). Время начала приблизительное; анализ запускается вручную." +
            (parts > status.chunks
              ? " Восстановлены ранее сохранённые локальные фрагменты; полнота записи не гарантируется."
              : ""),
        },
        new Blob([header], { type: "audio/wav" }),
      );
    }
    const persisted = await getRecording(id);
    if (
      !persisted ||
      persisted.mimeType !== "audio/wav" ||
      persisted.size !== total + 44 ||
      persisted.duration !== duration ||
      persisted.status === "recording" ||
      !(await equalPart(await getNativeImportPart(id, 0), header))
    )
      throw new Error(
        "Native import verification failed; native copy retained",
      );
    // Discard only after strict IDB commit plus all part/header and metadata read-backs.
    await bridge.discard(sessionId);
    return persisted;
  })();
  imports.set(id, task);
  try {
    return await task;
  } finally {
    imports.delete(id);
  }
}

export function canAnalyzeNativeNight(row: Recording) {
  return (
    row.id.startsWith("native-night-") &&
    row.mimeType === "audio/wav" &&
    row.status !== "recording" &&
    row.size > 44 &&
    row.snoreAnalysisStatus !== "ready" &&
    !(
      row.snoreEvents?.length ||
      row.snoreReviewCandidates?.length ||
      row.respiratoryAcousticEvents?.length ||
      row.cardioRms?.length
    )
  );
}
export type StoredNativeAnalysisOptions = {
  bedroomMode: "solo" | "partner";
  threshold: number;
  signal: AbortSignal;
  onProgress?: (coverage: number) => void;
  analyze?: typeof import("./mobile-night-analysis").analyzeMobileNight;
};
export async function* readNativeNightPcm(
  row: Recording,
  signal: AbortSignal,
): AsyncIterable<Uint8Array> {
  const count = await countNativeImportParts(row.id);
  if (
    count < 2 ||
    !(await equalPart(
      await getNativeImportPart(row.id, 0),
      makeNightWavHeader(row.size - 44),
    ))
  )
    throw new Error("Неверный WAV заголовок сохранённой записи");
  let remaining = row.size - 44;
  for (let i = 1; i < count; i++) {
    if (signal.aborted) throw new Error("Анализ отменён");
    const part = await getNativeImportPart(row.id, i);
    if (
      !part ||
      !part.size ||
      part.size > MAX_CHUNK_BYTES - 44 ||
      part.size % 2 ||
      part.size > remaining
    )
      throw new Error("Аудиофрагмент отсутствует или повреждён");
    remaining -= part.size;
    yield new Uint8Array(await part.arrayBuffer());
  }
  if (remaining !== 0)
    throw new Error("Размер записи не совпадает с сохранёнными фрагментами");
}
/** Backfill waveform for pre-envelope native sessions without rerunning inference. */
export async function fillNativeSoundSamples(
  row: Recording,
  signal: AbortSignal,
): Promise<Recording | null> {
  if (
    !row.id.startsWith("native-night-") ||
    row.samples.length ||
    row.status === "recording" ||
    row.mimeType !== "audio/wav"
  )
    return null;
  const envelope = new PcmSoundEnvelope();
  for await (const pcm of readNativeNightPcm(row, signal)) {
    if (signal.aborted) return null;
    envelope.add(pcm);
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
  }
  if (signal.aborted) return null;
  envelope.flush();
  await commitNativeSoundSamples(row, envelope.values, signal);
  return (await getRecording(row.id)) ?? null;
}
const analyses = new Set<string>();
export async function analyzeStoredNativeNight(
  id: string,
  options: StoredNativeAnalysisOptions,
): Promise<Recording> {
  if (analyses.has(id)) throw new Error("Анализ этой ночи уже выполняется");
  analyses.add(id);
  try {
    const row = await getRecording(id);
    if (!row || !canAnalyzeNativeNight(row))
      throw new Error("Нет записи для анализа или результаты уже сохранены");
    if (options.signal.aborted) throw new Error("Анализ отменён");
    const run =
      options.analyze ??
      (await import("./mobile-night-analysis")).analyzeMobileNight;
    const result = await run(readNativeNightPcm(row, options.signal), {
      bedroomMode: options.bedroomMode,
      threshold: options.threshold,
      expectedDurationSeconds: row.duration,
      signal: options.signal,
      onProgress: options.onProgress,
    });
    if (options.signal.aborted)
      throw new Error("Анализ отменён. Аудио не изменено.");
    if (result.status !== "ready")
      throw new Error(
        result.status === "unavailable"
          ? "Локальная модель недоступна. Аудио сохранено."
          : "Анализ не завершён. Аудио сохранено; можно повторить.",
      );
    // For interrupted capture, completeness of the whole night cannot be established.
    await commitNativeNightAnalysis(
      row,
      {
        bedroomMode: options.bedroomMode,
        bedroomDiarizationStatus:
          options.bedroomMode === "partner" ? "ambiguous" : "solo",
        snoreEvents: result.snoreEvents.map((event) => {
          const { partnerEmbedding, speakerClusterId, speakerLabel, ...safe } =
            event;
          void partnerEmbedding;
          void speakerClusterId;
          void speakerLabel;
          return {
            ...safe,
            ...(options.bedroomMode === "partner"
              ? { speakerLabel: "unknown" as const }
              : {}),
          };
        }),
        respiratoryAcousticEvents: result.respiratoryAcousticEvents,
        snoreReviewCandidates: result.snoreReviewCandidates,
        cardioRms: result.cardioRms,
        samples: result.samples,
        rhythmModelAvailable: result.rhythmModelAvailable,
        snoreAnalysisModelVersion: result.modelVersion,
        snoreAnalysisStatus:
          row.status === "interrupted" ? "incomplete" : "ready",
        snoreAnalysisCoverage:
          row.status === "interrupted" ? undefined : result.coverage,
      },
      options.signal,
    );
    const updated = await getRecording(id);
    if (!updated) throw new Error("Запись больше недоступна");
    return updated;
  } finally {
    analyses.delete(id);
  }
}
