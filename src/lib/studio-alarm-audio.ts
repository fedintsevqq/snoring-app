/** Offline, locally bundled original studio compositions. Never contacts a music service. */
import assetManifest from "../../public/audio/alarm/manifest.json";
import {
  createAlarmMelodyBuffer,
  isBuiltInAlarmSound,
  type BuiltInAlarmSound,
} from "./alarm-melodies";

const ids = [
  "studio-firstlight",
  "studio-cedar",
  "studio-neon",
  "studio-sunlit",
  "studio-city",
  "studio-chamber",
] as const;
export type StudioAlarmSound = (typeof ids)[number];
export type StudioAlarmMelody = {
  id: StudioAlarmSound;
  label: string;
  description: string;
  fallbackId: BuiltInAlarmSound;
  file: string;
  bytes: number;
  sha256: string;
  sampleRate: number;
  channels: number;
  frames: number;
  durationSeconds: number;
};
export function isStudioAlarmSound(value: unknown): value is StudioAlarmSound {
  return typeof value === "string" && ids.some((id) => id === value);
}
// This JSON is imported into the application bundle at build time: served
// manifest changes cannot replace the expected content hashes at runtime.
export const STUDIO_ALARM_MELODIES: readonly Readonly<StudioAlarmMelody>[] =
  Object.freeze(
    assetManifest.tracks.map((track) => {
      if (
        !isStudioAlarmSound(track.id) ||
        !isBuiltInAlarmSound(track.fallbackId) ||
        track.file !== track.id + ".mp3" ||
        !/^[a-f0-9]{64}$/.test(track.sha256) ||
        !Number.isInteger(track.bytes) ||
        track.bytes <= 0 ||
        track.bytes > 1024 * 1024 ||
        track.sampleRate !== 48000 ||
        track.channels !== 2 ||
        !Number.isInteger(track.frames) ||
        track.frames <= 0 ||
        track.frames >= 30 * track.sampleRate ||
        Math.abs(track.durationSeconds - track.frames / track.sampleRate) > 1e-8
      )
        throw new Error("Invalid bundled studio alarm metadata.");
      return Object.freeze({
        ...track,
        id: track.id,
        fallbackId: track.fallbackId,
      });
    }),
  );
if (
  STUDIO_ALARM_MELODIES.length !== ids.length ||
  new Set(STUDIO_ALARM_MELODIES.map((x) => x.id)).size !== ids.length
)
  throw new Error("Invalid bundled studio alarm catalog.");

export type StudioAlarmLoadResult =
  | { buffer: AudioBuffer; status: "studio" }
  | {
      buffer: AudioBuffer;
      status: "fallback";
      reason: "fetch" | "integrity" | "decode" | "timeout";
      fallbackId: BuiltInAlarmSound;
    };

type AudioDecoder = Pick<BaseAudioContext, "createBuffer" | "decodeAudioData">;
type LoadOptions = {
  signal?: AbortSignal;
  /** Test-only injection; production uses same-origin fetch. */ fetch?: typeof fetch;
};
const TIMEOUT_MS = 5000;
function abortError() {
  return new DOMException("Studio alarm request aborted.", "AbortError");
}
function validateDecoded(
  buffer: AudioBuffer,
  track: Readonly<StudioAlarmMelody>,
) {
  const rate = buffer.sampleRate;
  const expected = Math.round((track.frames * rate) / track.sampleRate);
  // A decoder may resample to the context rate; allow at most two rounding
  // frames, never codec frame padding or a missing leading/trailing passage.
  if (
    !Number.isFinite(rate) ||
    rate < 8000 ||
    rate > 192000 ||
    buffer.numberOfChannels !== track.channels ||
    !Number.isInteger(buffer.length) ||
    Math.abs(buffer.length - expected) > 2 ||
    !Number.isFinite(buffer.duration) ||
    Math.abs(buffer.duration - buffer.length / rate) > 2 / rate
  )
    return false;
  let peak = 0,
    energy = 0;
  for (let ch = 0; ch < buffer.numberOfChannels; ch++) {
    const data = buffer.getChannelData(ch);
    if (data.length !== buffer.length) return false;
    for (const x of data) {
      if (!Number.isFinite(x) || Math.abs(x) >= 0.99) return false;
      peak = Math.max(peak, Math.abs(x));
      energy += x * x;
    }
  }
  return (
    peak >= 0.025 &&
    Math.sqrt(energy / (buffer.length * buffer.numberOfChannels)) >= 0.004
  );
}

/** Load one selected local track, verify integrity, decode and fail closed to a local procedural tune. */
export async function loadStudioAlarmAudio(
  context: AudioDecoder,
  id: StudioAlarmSound,
  options: LoadOptions = {},
): Promise<StudioAlarmLoadResult> {
  const track = STUDIO_ALARM_MELODIES.find((x) => x.id === id);
  if (!track) throw new Error("Unknown studio alarm sound.");
  if (options.signal?.aborted) throw abortError();
  const controller = new AbortController();
  const onAbort = () => controller.abort();
  options.signal?.addEventListener("abort", onAbort, { once: true });
  // Abort also races the non-abortable browser decoder; late results are
  // discarded and the alarm always has a bounded local fallback.
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, TIMEOUT_MS);
  let onInternalAbort: () => void = () => {};
  const cancelled = new Promise<never>((_, reject) => {
    onInternalAbort = () => reject(abortError());
    controller.signal.addEventListener("abort", onInternalAbort, {
      once: true,
    });
  });
  let reason: Extract<StudioAlarmLoadResult, { status: "fallback" }>["reason"] =
    "fetch";
  const operation = async () => {
    const response = await (options.fetch ?? fetch)(
      `/audio/alarm/${track.file}`,
      {
        credentials: "same-origin",
        redirect: "error",
        cache: "force-cache",
        signal: controller.signal,
      },
    );
    if (!response.ok || response.redirected || !response.body)
      throw new Error("Missing studio alarm asset.");
    if (
      response.url &&
      typeof location !== "undefined" &&
      new URL(response.url, location.href).origin !== location.origin
    )
      throw new Error("Unexpected studio alarm asset origin.");
    reason = "integrity";
    const advertised = response.headers.get("content-length");
    if (advertised !== null && Number(advertised) !== track.bytes)
      throw new Error("Studio alarm length mismatch.");
    const bytes = new Uint8Array(new ArrayBuffer(track.bytes));
    const reader = response.body.getReader();
    let offset = 0;
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (!value || offset + value.byteLength > bytes.length)
          throw new Error("Studio alarm body exceeds bound.");
        bytes.set(value, offset);
        offset += value.byteLength;
      }
    } finally {
      if (offset !== bytes.length) void reader.cancel().catch(() => {});
      reader.releaseLock();
    }
    if (offset !== bytes.length || !globalThis.crypto?.subtle)
      throw new Error("Studio alarm cannot be verified.");
    const digest = await crypto.subtle.digest("SHA-256", bytes);
    const sha = Array.from(new Uint8Array(digest), (x) =>
      x.toString(16).padStart(2, "0"),
    ).join("");
    if (sha !== track.sha256)
      throw new Error("Studio alarm checksum mismatch.");
    if (controller.signal.aborted) throw abortError();
    reason = "decode";
    const buffer = await context.decodeAudioData(bytes.buffer);
    if (controller.signal.aborted) throw abortError();
    if (!validateDecoded(buffer, track))
      throw new Error("Studio alarm decoded audio mismatch.");
    return buffer;
  };
  try {
    const buffer = await Promise.race([operation(), cancelled]);
    if (options.signal?.aborted) throw abortError();
    return { buffer, status: "studio" };
  } catch {
    if (options.signal?.aborted) throw abortError();
    return {
      buffer: createAlarmMelodyBuffer(context, track.fallbackId),
      status: "fallback",
      reason: timedOut ? "timeout" : reason,
      fallbackId: track.fallbackId,
    };
  } finally {
    clearTimeout(timer);
    options.signal?.removeEventListener("abort", onAbort);
    controller.signal.removeEventListener("abort", onInternalAbort);
    controller.abort();
  }
}
