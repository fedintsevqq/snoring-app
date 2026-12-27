/** A missing engine audio API or a failed independent backend probe is a
 * coverage blocker, not product playback success. Preserve non-audio tests.
 * If a mute guard failed on an engine with an audio API, do not touch sound
 * controls that might accidentally play. */
export function audioCapabilityDecision(probe, guard) {
  const backendReady = probe.status === "PASS" || probe.status === "NOT_PROBED";
  const playbackAllowed = backendReady && guard.armed === true;
  const harnessFailure =
    !backendReady &&
    !["API_UNAVAILABLE", "RESUME_BLOCKED", "CLOCK_BLOCKED"].includes(
      probe.status,
    );
  const selectionAllowed =
    guard.armed === true ||
    (probe.status === "API_UNAVAILABLE" && guard.apiAvailable === false);
  return {
    playbackAllowed,
    selectionAllowed,
    guardedObservation: guard.armed === true,
    harnessFailure,
    reason: playbackAllowed
      ? null
      : !backendReady
        ? probe.status
        : "MUTE_GUARD_UNAVAILABLE",
  };
}

export function profileCoverageStatus({ failures, blocked, unsupported }) {
  if (failures.length) return "FAIL";
  if (blocked.length) return "BLOCKED";
  if (unsupported.length) return "PARTIAL";
  return "PASS";
}
