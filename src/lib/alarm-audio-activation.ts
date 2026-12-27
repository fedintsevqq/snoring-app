/** Audio output activation can wait forever on a blocked/suspended WebView.
 * Start resume synchronously in the caller's gesture, but bound the UI wait. */
export const ALARM_AUDIO_RESUME_TIMEOUT_MS = 3_000;
export type AlarmAudioActivation =
  "running" | "cancelled" | "timeout" | "unavailable";

/** State is a live getter and may change while an asynchronous resume/decode is pending. */
export function isAlarmAudioRunning(
  context: Pick<AudioContext, "state">,
): boolean {
  return context.state === "running";
}

export function resumeAlarmAudio(
  context: Pick<AudioContext, "state" | "resume">,
  signal?: AbortSignal,
): Promise<AlarmAudioActivation> {
  if (signal?.aborted) return Promise.resolve("cancelled");
  if (context.state === "running") return Promise.resolve("running");
  if (context.state === "closed") return Promise.resolve("unavailable");
  return new Promise((resolve) => {
    let settled = false;
    const finish = (result: AlarmAudioActivation) => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      signal?.removeEventListener("abort", cancel);
      resolve(result);
    };
    const cancel = () => finish("cancelled");
    const timer = window.setTimeout(
      () => finish("timeout"),
      ALARM_AUDIO_RESUME_TIMEOUT_MS,
    );
    signal?.addEventListener("abort", cancel, { once: true });
    if (signal?.aborted) {
      cancel();
      return;
    }
    try {
      // Do not defer the actual resume call to a timer/microtask: iOS and
      // other browsers may require the original user activation gesture.
      void context.resume().then(
        () => finish(context.state === "running" ? "running" : "unavailable"),
        () => finish("unavailable"),
      );
    } catch {
      finish("unavailable");
    }
  });
}
