import assert from "node:assert/strict";
import { test } from "node:test";
import {
  elapsedAtStop,
  elapsedSegmentSeconds,
  hasLiveAudioTrack,
  requestMicrophoneStream,
  sampleSecondForBucket,
  signalBucketStart,
  shouldFallbackToDefaultMicrophone,
  shouldRefreshRecordingLease,
  shouldRetryWakeLockRequest,
} from "../src/lib/recording-lifecycle";

test("a stale wake-lock request retries only when current recording state still needs it", () => {
  assert.equal(
    shouldRetryWakeLockRequest(1, 2, true, false, true, true, "recording"),
    true,
  );
  assert.equal(
    shouldRetryWakeLockRequest(1, 2, true, true, true, true, "paused"),
    false,
  );
  assert.equal(
    shouldRetryWakeLockRequest(1, 2, false, false, true, true, "recording"),
    false,
  );
  assert.equal(
    shouldRetryWakeLockRequest(2, 2, true, false, true, true, "recording"),
    false,
  );
});

test("falls back when a selected microphone disappears or no longer matches", () => {
  assert.equal(
    shouldFallbackToDefaultMicrophone("device-id", "NotFoundError"),
    true,
  );
  assert.equal(
    shouldFallbackToDefaultMicrophone("device-id", "OverconstrainedError"),
    true,
  );
  assert.equal(shouldFallbackToDefaultMicrophone("", "NotFoundError"), false);
  assert.equal(
    shouldFallbackToDefaultMicrophone("device-id", "NotAllowedError"),
    false,
  );
});

test("microphone capture retries with browser-default constraints after overconstraint failures", async () => {
  const calls: MediaStreamConstraints[] = [];
  const stream = {} as MediaStream;
  const mediaDevices = {
    getUserMedia: async (constraints: MediaStreamConstraints) => {
      calls.push(constraints);
      if (calls.length < 3) {
        const error = new Error("unsupported audio constraints");
        error.name = "OverconstrainedError";
        throw error;
      }
      return stream;
    },
  };
  const result = await requestMicrophoneStream(mediaDevices, "missing-device", {
    deviceId: { exact: "missing-device" },
    channelCount: 1,
    echoCancellation: false,
    noiseSuppression: false,
    autoGainControl: false,
  });

  assert.equal(result.stream, stream);
  assert.equal(result.usedDefaultMicrophone, true);
  assert.deepEqual(calls[0].audio && typeof calls[0].audio, "object");
  assert.equal(
    (calls[1].audio as MediaTrackConstraints).deviceId,
    undefined,
    "the second attempt should use the default device but preserve preferred audio settings",
  );
  assert.equal(calls[2].audio, true);
});

test("a stalled microphone permission request times out and stops any stream granted later", async () => {
  let resolveCapture!: (stream: MediaStream) => void;
  const pendingCapture = new Promise<MediaStream>((resolve) => {
    resolveCapture = resolve;
  });
  let stoppedTracks = 0;
  const lateStream = {
    getTracks: () => [{ stop: () => stoppedTracks++ }],
  } as unknown as MediaStream;
  const capture = requestMicrophoneStream(
    { getUserMedia: async () => pendingCapture },
    "",
    { echoCancellation: false },
    15,
  );
  await assert.rejects(
    capture,
    (error: unknown) =>
      error instanceof DOMException && error.name === "TimeoutError",
  );
  resolveCapture(lateStream);
  await new Promise<void>((resolve) => setImmediate(resolve));
  assert.equal(
    stoppedTracks,
    1,
    "a late permission grant must not leave a microphone track active after startup timed out",
  );
});

test("microphone permission failures do not retry with weaker constraints", async () => {
  let calls = 0;
  const denied = new Error("permission denied");
  denied.name = "NotAllowedError";
  await assert.rejects(
    requestMicrophoneStream(
      {
        getUserMedia: async () => {
          calls += 1;
          throw denied;
        },
      },
      "",
      { echoCancellation: false },
    ),
    (error) => error === denied,
  );
  assert.equal(calls, 1);
});

test("recording startup requires at least one live microphone track", () => {
  assert.equal(hasLiveAudioTrack(["live"]), true);
  assert.equal(hasLiveAudioTrack(["ended"]), false);
  assert.equal(hasLiveAudioTrack([]), false);
});

test("stopping a paused recorder does not add time from the paused segment", () => {
  assert.equal(elapsedAtStop(12, 20_000, 90_000, true), 12);
  assert.equal(elapsedAtStop(12, 20_000, 22_500, false), 14.5);
});

test("signal buckets preserve the valid zero-second start until their first samples are flushed", () => {
  const firstBucketStart = signalBucketStart(0, 1, 10.1);
  assert.equal(firstBucketStart, 0);
  assert.equal(sampleSecondForBucket(firstBucketStart, 10.1), 0);
  assert.equal(signalBucketStart(0, 0, 10.1), 10);
});

test("signal buckets use their start time so the final interval stays inside the recording", () => {
  assert.equal(sampleSecondForBucket(0, 10), 0);
  assert.equal(sampleSecondForBucket(10, 10), null);
  assert.equal(sampleSecondForBucket(10, 13.5), 10);
  assert.equal(sampleSecondForBucket(-1, 13.5), null);
  assert.equal(sampleSecondForBucket(0, Number.NaN), null);
});

test("elapsed recording segments use monotonic elapsed time and reject backward clocks", () => {
  assert.equal(elapsedSegmentSeconds(10_000, 12_500), 2.5);
  assert.equal(elapsedSegmentSeconds(12_500, 10_000), 0);
  assert.equal(elapsedSegmentSeconds(Number.NaN, 12_500), 0);
});

test("active preparation and finalization keep recording leases fresh without an active MediaRecorder", () => {
  assert.equal(shouldRefreshRecordingLease("preparing", "inactive"), true);
  assert.equal(shouldRefreshRecordingLease("saving", "inactive"), true);
  assert.equal(shouldRefreshRecordingLease("recording", "recording"), true);
  assert.equal(shouldRefreshRecordingLease("recording", "paused"), true);
  assert.equal(shouldRefreshRecordingLease("recording", "inactive"), false);
  assert.equal(shouldRefreshRecordingLease("idle", "inactive"), false);
});

test("50 pause/resume cycles preserve active elapsed time and never produce negative segments", () => {
  let activeSeconds = 0;
  let segmentStartedAt = 1_000;
  for (let cycle = 0; cycle < 50; cycle += 1) {
    const pausedAt = segmentStartedAt + 7_500;
    activeSeconds += elapsedSegmentSeconds(segmentStartedAt, pausedAt);
    assert.equal(elapsedSegmentSeconds(pausedAt, segmentStartedAt), 0);
    segmentStartedAt = pausedAt + 90_000;
  }
  const stoppedAt = segmentStartedAt + 2_500;
  const total = elapsedAtStop(
    activeSeconds,
    segmentStartedAt,
    stoppedAt,
    false,
  );
  assert.equal(total, 377.5);
  assert.ok(total >= activeSeconds);
  assert.equal(elapsedAtStop(total, stoppedAt, stoppedAt - 1, false), total);
});
