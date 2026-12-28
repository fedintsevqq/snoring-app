/** P1: local, foreground-only speech for existing check-in prompts. No audio capture. */
export type VoiceLanguage = "ru" | "en";
export type VoiceDescriptor = {
  id: string;
  name: string;
  lang: string;
  localService?: boolean;
};
export type VoiceState =
  | "idle"
  | "checking"
  | "speaking"
  | "stopping"
  | "blocked"
  | "unavailable"
  | "failed";
export interface SpeechPort {
  voices(): VoiceDescriptor[];
  /** Optional explicit provider proof; missing or throwing is UNKNOWN. */
  isQuiescent?(): boolean;
  speak(
    text: string,
    voiceId: string,
    language: VoiceLanguage,
    done: (failed: boolean) => void,
  ): () => void;
}
type AudioLockPort = {
  request(
    name: string,
    options: { ifAvailable: true },
    callback: (lock: unknown) => Promise<void>,
  ): Promise<unknown>;
};
const AUDIO_LOCK = "xrapa-local-audio-owner-v1";
const MAX_PROMPT_CHARS = 500;
const MAX_PROMPT_MS = 20_000;

export function localVoiceOptions(
  voices: readonly VoiceDescriptor[],
  language: VoiceLanguage,
): VoiceDescriptor[] {
  const available = new Map<string, VoiceDescriptor>();
  for (const voice of voices) {
    if (
      voice?.localService === true &&
      typeof voice.id === "string" &&
      voice.id &&
      typeof voice.name === "string" &&
      voice.name &&
      typeof voice.lang === "string" &&
      voice.lang.toLowerCase().split("-")[0] === language &&
      !available.has(voice.id)
    )
      available.set(voice.id, voice);
  }
  return [...available.values()];
}

const questions: Record<string, readonly [string, string]> = {
  rested: ["Насколько вы отдохнули?", "How rested do you feel?"],
  morningHeadache: [
    "Есть головная боль после пробуждения?",
    "Do you have a headache after waking up?",
  ],
  gaspingOrChoking: [
    "Просыпались ночью с ощущением удушья?",
    "Did you wake up feeling you were choking?",
  ],
  witnessedBreathingPause: [
    "Кто-то заметил паузы дыхания этой ночью?",
    "Did anyone notice pauses in your breathing last night?",
  ],
  congestion: [
    "Нос был заложен ночью?",
    "Was your nose blocked during the night?",
  ],
  alcohol: [
    "Употребляли алкоголь перед сном?",
    "Did you drink alcohol before sleep?",
  ],
  caffeine: [
    "Употребляли кофеин вечером?",
    "Did you have caffeine in the evening?",
  ],
  lateMeal: ["Ужинали поздно?", "Did you have a late dinner?"],
  nicotine: [
    "Употребляли никотин вечером?",
    "Did you use nicotine in the evening?",
  ],
  eveningExercise: [
    "Была интенсивная тренировка вечером?",
    "Did you exercise intensely in the evening?",
  ],
  daytimeSleepiness: [
    "Была выраженная сонливость днём перед этой ночью?",
    "Were you very sleepy during the day before this night?",
  ],
};
export function questionSpeechText(
  key: string,
  language: VoiceLanguage,
): string {
  return Object.hasOwn(questions, key)
    ? questions[key][language === "ru" ? 0 : 1]
    : "";
}

type LeaseResult =
  | { status: "acquired"; release: () => Promise<void> }
  | { status: "busy" | "unavailable" | "error" };

function lockError(error: unknown): LeaseResult {
  const name =
    error && typeof error === "object" && "name" in error ? error.name : "";
  return {
    status:
      name === "NotSupportedError" || name === "SecurityError"
        ? "unavailable"
        : "error",
  };
}
/** The lock is held until explicit release. Missing/busy/error is never voice permission. */
async function requestAudioLease(locks?: AudioLockPort): Promise<LeaseResult> {
  if (!locks) return { status: "unavailable" };
  return new Promise((resolve) => {
    try {
      const request: Promise<unknown> = locks
        .request(AUDIO_LOCK, { ifAvailable: true }, async (lock) => {
          if (!lock) {
            resolve({ status: "busy" });
            return;
          }
          await new Promise<void>((unlock) =>
            resolve({
              status: "acquired",
              release: async () => {
                unlock();
                await request;
              },
            }),
          );
        })
        .catch((error) => resolve(lockError(error)));
    } catch (error) {
      resolve(lockError(error));
    }
  });
}
export async function tryAcquireAudioLease(
  locks?: AudioLockPort,
): Promise<(() => Promise<void>) | null> {
  const result = await requestAudioLease(locks);
  return result.status === "acquired" ? result.release : null;
}

function browserLocks(): AudioLockPort | undefined {
  try {
    return typeof navigator !== "undefined" ? navigator.locks : undefined;
  } catch {
    return undefined;
  }
}
export function audioOwnershipAvailable(): boolean {
  return !!browserLocks();
}
export const acquireVoiceAudioLease = () =>
  tryAcquireAudioLease(browserLocks());
/** Capture remains usable on engines that reject or lack Web Locks; voice fails closed. */
export async function acquireCaptureAudioLease(
  locks = browserLocks(),
): Promise<(() => void | Promise<void>) | null> {
  const result = await requestAudioLease(locks);
  if (result.status === "busy" || result.status === "error") return null;
  return result.status === "acquired" ? result.release : () => {};
}

type StopOwner = { stop: () => Promise<boolean>; detached: boolean };
const cancellationOwners = new Set<StopOwner>();
async function stopOwner(owner: StopOwner): Promise<boolean> {
  let stopped = false;
  try {
    stopped = await owner.stop();
  } catch {
    /* retain unresolved owner */
  }
  if (stopped && owner.detached) cancellationOwners.delete(owner);
  return stopped;
}
export function registerVoxSpeechCancellation(
  stop: () => Promise<boolean>,
): () => void {
  void cancelVoxSpeech();
  const owner = { stop, detached: false };
  cancellationOwners.add(owner);
  return () => {
    owner.detached = true;
    // Do not discard an unresolved lease on UI unmount.
    void stopOwner(owner);
  };
}
export async function cancelVoxSpeech(): Promise<boolean> {
  const results = await Promise.all([...cancellationOwners].map(stopOwner));
  return results.every(Boolean);
}

type Release = () => void | Promise<void>;
class NoSpeechStartedError extends Error {}
type ActiveSpeech = {
  release: Release;
  cancel?: () => void;
  timer?: ReturnType<typeof setTimeout>;
  stopping: boolean;
};
const STOP_CHECK_MS = 50;
const STOP_BUDGET_MS = 1000;

/** Cancel is a request, not proof. Retain ownership until terminal or explicit
 * provider quiescence. The bounded stop attempt never grants capture on timeout. */
export function createVoiceSession({
  port,
  acquire,
  isAllowed,
  onState,
}: {
  port: SpeechPort;
  acquire: () => Promise<Release | null>;
  isAllowed: () => Promise<boolean>;
  onState: (state: VoiceState) => void;
}) {
  let generation = 0;
  let pendingLease: Release | undefined;
  let active: ActiveSpeech | undefined;
  let settling = Promise.resolve();
  let stopAttempt: Promise<boolean> | undefined;
  function releaseLease(unlock?: Release) {
    if (unlock) settling = settling.then(() => unlock()).catch(() => undefined);
    return settling;
  }
  function finish(utterance: ActiveSpeech, failed: boolean) {
    if (active !== utterance) return;
    if (utterance.timer !== undefined) clearTimeout(utterance.timer);
    active = undefined;
    void releaseLease(utterance.release);
    onState(failed ? "failed" : "idle");
  }
  function providerQuiescent() {
    try {
      return port.isQuiescent?.() === true;
    } catch {
      return false;
    }
  }
  function stop(): Promise<boolean> {
    generation += 1;
    const pending = pendingLease;
    pendingLease = undefined;
    void releaseLease(pending);
    if (!active) {
      onState("idle");
      return settling.then(() => true);
    }
    if (stopAttempt) return stopAttempt;
    const utterance = active;
    utterance.stopping = true;
    if (utterance.timer !== undefined) clearTimeout(utterance.timer);
    onState("stopping");
    const attempt = (async () => {
      try {
        utterance.cancel?.();
      } catch {
        /* cancellation failure is not terminal */
      }
      for (
        let elapsed = 0;
        elapsed <= STOP_BUDGET_MS;
        elapsed += STOP_CHECK_MS
      ) {
        if (active !== utterance) {
          await settling;
          return true;
        }
        if (providerQuiescent()) {
          finish(utterance, false);
          await settling;
          return true;
        }
        if (elapsed < STOP_BUDGET_MS)
          await new Promise<void>((resolve) =>
            setTimeout(resolve, STOP_CHECK_MS),
          );
      }
      // No perpetual polling, no false idle; terminal callback can release later.
      return false;
    })();
    stopAttempt = attempt;
    void attempt.then(() => {
      if (stopAttempt === attempt) stopAttempt = undefined;
    });
    return attempt;
  }
  async function start(text: string, voiceId: string, language: VoiceLanguage) {
    const stopped = stop();
    const current = generation;
    if (!(await stopped) || current !== generation) return;
    try {
      if (
        !text.trim() ||
        text.length > MAX_PROMPT_CHARS ||
        !localVoiceOptions(port.voices(), language).some(
          (v) => v.id === voiceId,
        )
      ) {
        onState("unavailable");
        return;
      }
      onState("checking");
      const lease = await acquire();
      if (current !== generation) {
        await lease?.();
        return;
      }
      if (!lease) {
        onState("blocked");
        return;
      }
      pendingLease = lease;
      const allowed = await isAllowed();
      if (current !== generation) return;
      if (
        !allowed ||
        !localVoiceOptions(port.voices(), language).some(
          (v) => v.id === voiceId,
        )
      ) {
        pendingLease = undefined;
        await releaseLease(lease);
        if (current === generation)
          onState(allowed ? "unavailable" : "blocked");
        return;
      }
      pendingLease = undefined;
      const utterance: ActiveSpeech = { release: lease, stopping: false };
      active = utterance;
      onState("speaking");
      try {
        utterance.cancel = port.speak(text, voiceId, language, (failed) =>
          finish(utterance, failed),
        );
      } catch (error) {
        // Only our adapter's pre-invocation refusal is known not to have spoken.
        // A provider can throw after starting sound; never assume silence or
        // cancel unrelated speech for which we have no own cancellation handle.
        if (active === utterance) {
          if (error instanceof NoSpeechStartedError || providerQuiescent())
            finish(utterance, true);
          else void stop();
        }
        return;
      }
      if (active !== utterance) return;
      utterance.timer = setTimeout(() => {
        if (active === utterance) void stop();
      }, MAX_PROMPT_MS);
    } catch {
      if (current !== generation) return;
      const pending = pendingLease;
      pendingLease = undefined;
      await releaseLease(pending);
      if (current === generation) onState("failed");
    }
  }
  return { start, stop };
}

/** A permission request cannot be cancelled by dropping its JS promise. Hold
 * the audio lease until rejection or all late tracks have actually stopped. */
export function createPendingCaptureGuard() {
  let lease: Release | undefined;
  let pending = false;
  let cancelled = false;
  let uncertain = false;
  const release = async () => {
    const unlock = lease;
    lease = undefined;
    await unlock?.();
  };
  return {
    isPending: () => pending || uncertain,
    adopt(unlock: Release) {
      if (lease || pending || uncertain)
        throw new Error("Audio ownership already held");
      lease = unlock;
      cancelled = false;
    },
    cancel(stopped: boolean = true) {
      cancelled = true;
      if (!stopped) uncertain = true;
      if (!pending && !uncertain) return release();
    },
    async request<T>(
      capture: () => Promise<T>,
      stopLate: (stream: T) => boolean,
      accept: (stream: T) => void,
    ): Promise<T | null> {
      if (!lease || pending || cancelled)
        throw new Error("Invalid capture ownership");
      pending = true;
      let terminal = false;
      try {
        let stream: T;
        try {
          stream = await capture();
        } catch (error) {
          terminal = true;
          throw error;
        }
        if (cancelled) {
          try {
            terminal = stopLate(stream);
          } catch {
            /* unknown; retain lease */
          }
          if (!terminal) uncertain = true;
          return null;
        }
        // Transfer synchronously; cleanup can now stop the live tracks before release.
        try {
          accept(stream);
        } catch (error) {
          cancelled = true;
          try {
            terminal = stopLate(stream);
          } catch {
            /* unknown; retain lease */
          }
          if (!terminal) uncertain = true;
          throw error;
        }
        return stream;
      } finally {
        pending = false;
        if (cancelled && terminal && !uncertain) await release();
      }
    },
  };
}

/** No default voice fallback: enumerate and recheck localService immediately before speaking. */
export function browserSpeechPort(): SpeechPort | null {
  if (
    typeof window === "undefined" ||
    !window.speechSynthesis ||
    typeof window.SpeechSynthesisUtterance !== "function"
  )
    return null;
  const synth = window.speechSynthesis;
  const descriptor = (voice: SpeechSynthesisVoice): VoiceDescriptor => ({
    id: voice.voiceURI,
    name: voice.name,
    lang: voice.lang,
    localService: voice.localService,
  });
  return {
    voices: () => synth.getVoices().map(descriptor),
    isQuiescent: () => !synth.speaking && !synth.pending && !synth.paused,
    speak(text, voiceId, language, done) {
      const actual = synth
        .getVoices()
        .find(
          (voice) =>
            voice.voiceURI === voiceId &&
            localVoiceOptions([descriptor(voice)], language).length === 1,
        );
      if (!actual || synth.speaking || synth.pending || synth.paused)
        throw new NoSpeechStartedError("Local speech unavailable");
      const utterance = new SpeechSynthesisUtterance(text);
      utterance.voice = actual;
      utterance.lang = actual.lang;
      utterance.rate = 0.9;
      utterance.onend = () => done(false);
      utterance.onerror = () => done(true);
      synth.speak(utterance);
      return () => synth.cancel();
    },
  };
}
