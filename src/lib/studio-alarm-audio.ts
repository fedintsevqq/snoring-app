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

type AudioDecoder = Pick<
  BaseAudioContext,
  "createBuffer" | "decodeAudioData" | "sampleRate"
>;
type LoadOptions = {
  signal?: AbortSignal;
  /** Test-only injection; production uses same-origin fetch. */ fetch?: typeof fetch;
};
const TIMEOUT_MS = 5000;
function abortError() {
  return new DOMException("Studio alarm request aborted.", "AbortError");
}
/** The six SHA-pinned MP3 streams have a 1105-sample leading skip and the
 * following trailing padding at 48 kHz, verified using ffprobe packet side data.
 * Linux WebKit returns the full coded MPEG frames rather than gapless PCM.
 * Key by content hash, never infer padding from arbitrary decoder length. */
const mp3GaplessPadding: Readonly<Record<string, number>> = Object.freeze({
  "6124930fbc9826489303926e144a5289472e91235d225128727f8537bddd6c43": 760,
  c00743970cb2fe15f107bb46ddec08ef5602b5a7150874e5d5453f0fe5fe5b59: 47,
  ed4d7b68708e36de3b4896e294c57a0a29d9df08e1e6bb108d17e722c6e15158: 1070,
  e7577cdac8d7fd21ff1a2e324c19877dd93dec4b375f58670f67d91ab93e2590: 1095,
  "3b3c11727ff0107cae1ea6c14334af39a21de0fefa79424bacbabba33cae19c2": 815,
  "69e3fe5ef3f617c35827e3323271b02a3ebaa2bee5761399bb0530827fbee363": 1034,
});
const mp3LeadingSkip = 1105;
function normalizeDecoded(
  context: AudioDecoder,
  buffer: AudioBuffer,
  track: Readonly<StudioAlarmMelody>,
): AudioBuffer | null {
  const rate = buffer.sampleRate;
  if (
    !Number.isInteger(rate) ||
    rate < 8000 ||
    rate > 192000 ||
    rate !== context.sampleRate ||
    buffer.numberOfChannels !== track.channels ||
    !Number.isSafeInteger(buffer.length) ||
    buffer.length <= 0 ||
    !Number.isFinite(buffer.duration) ||
    Math.abs(buffer.duration - buffer.length / rate) > 2 / rate
  )
    return null;
  const resample = (frames: number) =>
    Math.round((frames * rate) / track.sampleRate);
  const expected = resample(track.frames);
  let offset = 0;
  let canonicalLength = buffer.length;
  if (Math.abs(buffer.length - expected) > 2) {
    const trailing = mp3GaplessPadding[track.sha256];
    if (trailing === undefined) return null;
    const codedFrames = track.frames + mp3LeadingSkip + trailing;
    // MPEG-1 Layer III frames are 1152 samples; no other raw lengths allowed.
    if (
      codedFrames % 1152 !== 0 ||
      Math.abs(buffer.length - resample(codedFrames)) > 2
    )
      return null;
    offset = resample(mp3LeadingSkip);
    canonicalLength = expected;
    if (offset + canonicalLength > buffer.length) return null;
  }
  let peak = 0;
  let energy = 0;
  const channels: Float32Array[] = [];
  for (let ch = 0; ch < buffer.numberOfChannels; ch++) {
    const data = buffer.getChannelData(ch);
    if (data.length !== buffer.length) return null;
    for (let i = 0; i < data.length; i++) {
      const x = data[i];
      if (!Number.isFinite(x) || Math.abs(x) >= 0.99) return null;
      if (i >= offset && i < offset + canonicalLength) {
        peak = Math.max(peak, Math.abs(x));
        energy += x * x;
      }
    }
    channels.push(data);
  }
  if (
    peak < 0.025 ||
    Math.sqrt(energy / (canonicalLength * buffer.numberOfChannels)) < 0.004
  )
    return null;
  if (offset === 0) return buffer;
  // Copy precisely the verified gapless passage; no resynthesis or fallback.
  const canonical = context.createBuffer(track.channels, canonicalLength, rate);
  if (
    canonical.length !== canonicalLength ||
    canonical.sampleRate !== rate ||
    canonical.numberOfChannels !== track.channels
  )
    return null;
  for (let ch = 0; ch < track.channels; ch++)
    canonical
      .getChannelData(ch)
      .set(channels[ch].subarray(offset, offset + canonicalLength));
  return canonical;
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
    const canonical = normalizeDecoded(context, buffer, track);
    if (!canonical) throw new Error("Studio alarm decoded audio mismatch.");
    return canonical;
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
