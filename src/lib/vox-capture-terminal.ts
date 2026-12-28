/** Structural ports let terminal capture behavior be tested without a microphone. */
type CaptureTrack = { readonly readyState: string; stop(): void };
type CaptureStream = { getTracks(): readonly CaptureTrack[] };
type CaptureRecorder = { readonly state: string; stop(): void };
type Release = () => void | Promise<void>;

/** Inactive recorder is not evidence that the underlying MediaStream stopped. */
export function voxCaptureTracksEnded(stream: CaptureStream | null): boolean {
  try {
    return (
      !stream ||
      stream.getTracks().every((track) => track.readyState === "ended")
    );
  } catch {
    return false;
  }
}

/** Attempt all tracks, even if a different track fails. Never infer success from stop(). */
export function stopVoxCaptureTracks(stream: CaptureStream | null): boolean {
  if (!stream) return true;
  try {
    const tracks = stream.getTracks();
    let verified = true;
    for (const track of tracks) {
      try {
        if (track.readyState !== "ended") track.stop();
      } catch {
        verified = false;
      }
    }
    return (
      verified &&
      tracks.every((track) => track.readyState === "ended") &&
      voxCaptureTracksEnded(stream)
    );
  } catch {
    return false;
  }
}

/** Every terminal path must stop capture, including error or already-inactive recorder. */
export function stopVoxRecordingCapture(
  recorder: CaptureRecorder | null,
  stream: CaptureStream | null,
): boolean {
  let recorderStopped = true;
  try {
    if (recorder && recorder.state !== "inactive") recorder.stop();
  } catch {
    recorderStopped = false;
  }
  const tracksStopped = stopVoxCaptureTracks(stream);
  return recorderStopped && tracksStopped;
}

/** Verify again at the actual release boundary; unresolved ownership stays locked. */
export async function releaseVoxCaptureLeaseIfEnded(
  stream: CaptureStream | null,
  release: Release,
): Promise<boolean> {
  if (!voxCaptureTracksEnded(stream)) return false;
  try {
    await release();
    return true;
  } catch {
    return false;
  }
}
