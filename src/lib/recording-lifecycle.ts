export type RecordingLifecycleMode =
  "idle" | "preparing" | "recording" | "saving";

export function shouldRefreshRecordingLease(
  mode: RecordingLifecycleMode,
  recorderState: RecordingState | undefined,
): boolean {
  return (
    mode === "preparing" ||
    mode === "saving" ||
    recorderState === "recording" ||
    recorderState === "paused"
  );
}

export function shouldRetryWakeLockRequest(
  requestVersion: number,
  currentVersion: number,
  keepAwake: boolean,
  paused: boolean,
  visible: boolean,
  activeRecording: boolean,
  recorderState: RecordingState | undefined,
): boolean {
  return (
    requestVersion !== currentVersion &&
    keepAwake &&
    !paused &&
    visible &&
    activeRecording &&
    recorderState !== "inactive"
  );
}

export function shouldFallbackToDefaultMicrophone(
  selectedDeviceId: string,
  errorName: string,
): boolean {
  return (
    selectedDeviceId !== "" &&
    (errorName === "OverconstrainedError" || errorName === "NotFoundError")
  );
}

function getUserMediaWithTimeout(
  mediaDevices: Pick<MediaDevices, "getUserMedia">,
  constraints: MediaTrackConstraints | true,
  timeoutMs: number,
): Promise<MediaStream> {
  const capture = mediaDevices.getUserMedia({ audio: constraints });
  return new Promise((resolve, reject) => {
    let settled = false;
    const timeout = setTimeout(() => {
      settled = true;
      reject(
        new DOMException(
          "Микрофон не ответил вовремя. Проверьте системный запрос разрешения и попробуйте снова.",
          "TimeoutError",
        ),
      );
    }, timeoutMs);
    void capture.then(
      (stream) => {
        clearTimeout(timeout);
        if (settled) {
          stream.getTracks().forEach((track) => track.stop());
          return;
        }
        settled = true;
        resolve(stream);
      },
      (error: unknown) => {
        clearTimeout(timeout);
        if (!settled) {
          settled = true;
          reject(error);
        }
      },
    );
  });
}

export async function requestMicrophoneStream(
  mediaDevices: Pick<MediaDevices, "getUserMedia">,
  selectedDeviceId: string,
  audioConstraints: MediaTrackConstraints,
  timeoutMs = 60_000,
): Promise<{ stream: MediaStream; usedDefaultMicrophone: boolean }> {
  if (!Number.isFinite(timeoutMs) || timeoutMs <= 0)
    throw new Error("Microphone request timeout must be positive and finite.");
  const request = (constraints: MediaTrackConstraints | true) =>
    getUserMediaWithTimeout(mediaDevices, constraints, timeoutMs);
  const errorName = (error: unknown) =>
    error instanceof Error && "name" in error ? String(error.name) : "";

  try {
    return {
      stream: await request(audioConstraints),
      usedDefaultMicrophone: false,
    };
  } catch (error) {
    const name = errorName(error);
    if (shouldFallbackToDefaultMicrophone(selectedDeviceId, name)) {
      const defaultConstraints = { ...audioConstraints };
      delete defaultConstraints.deviceId;
      try {
        return {
          stream: await request(defaultConstraints),
          usedDefaultMicrophone: true,
        };
      } catch (fallbackError) {
        if (errorName(fallbackError) !== "OverconstrainedError")
          throw fallbackError;
        return {
          stream: await request(true),
          usedDefaultMicrophone: true,
        };
      }
    }
    if (name === "OverconstrainedError")
      return {
        stream: await request(true),
        usedDefaultMicrophone: false,
      };
    throw error;
  }
}

export function hasLiveAudioTrack(states: readonly string[]): boolean {
  return states.includes("live");
}

export function elapsedSegmentSeconds(start: number, end: number): number {
  if (!Number.isFinite(start) || !Number.isFinite(end)) return 0;
  return Math.max(0, end - start) / 1_000;
}

export function signalBucketStart(
  bucketStart: number,
  sampleCount: number,
  activeSeconds: number,
): number {
  return sampleCount > 0 ? bucketStart : Math.floor(activeSeconds / 10) * 10;
}

export function sampleSecondForBucket(
  bucketStart: number,
  duration: number,
): number | null {
  if (
    !Number.isFinite(bucketStart) ||
    !Number.isFinite(duration) ||
    bucketStart < 0 ||
    duration <= bucketStart
  )
    return null;
  return Math.floor(bucketStart);
}

export function elapsedAtStop(
  elapsed: number,
  segmentStart: number,
  stoppedAt: number,
  paused: boolean,
): number {
  return (
    elapsed + (paused ? 0 : elapsedSegmentSeconds(segmentStart, stoppedAt))
  );
}
