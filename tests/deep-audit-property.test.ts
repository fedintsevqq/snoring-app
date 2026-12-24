import assert from "node:assert/strict";
import { IDBObjectStore } from "fake-indexeddb";
import "fake-indexeddb/auto";
import { test } from "node:test";
import {
  applySettingsPatch,
  settingsPatchBetween,
} from "../src/lib/settings-sync";
import {
  createRecording,
  DEFAULT_SETTINGS,
  getRecording,
  getRecordingBlob,
  getRecordingHistory,
  getSettings,
  savePart,
  saveSettings,
} from "../src/lib/recordings";
import type { Recording, SnoreEvent } from "../src/lib/recordings";
import {
  elapsedAtStop,
  sampleSecondForBucket,
  shouldFallbackToDefaultMicrophone,
  shouldRefreshRecordingLease,
  shouldRetryWakeLockRequest,
} from "../src/lib/recording-lifecycle";
import { createBoundedWriteQueue } from "../src/lib/bounded-write-queue";
import {
  getNightAudioMetrics,
  getValidSnoreEvents,
  toRelativeDbfs,
} from "../src/lib/sleep-insights";

const SEED = 0x6d2b79f5;

function makeRandom(seed = SEED) {
  let state = seed >>> 0;
  return () => {
    state ^= state << 13;
    state ^= state >>> 17;
    state ^= state << 5;
    return (state >>> 0) / 0x1_0000_0000;
  };
}

function independentUnionSeconds(events: SnoreEvent[]): number {
  const boundaries = [
    ...events.flatMap((event) => [event.startSecond, event.endSecond]),
  ].sort((left, right) => left - right);
  let total = 0;
  for (let index = 1; index < boundaries.length; index += 1) {
    const left = boundaries[index - 1];
    const right = boundaries[index];
    if (right <= left) continue;
    const midpoint = left + (right - left) / 2;
    if (
      events.some(
        (event) => event.startSecond <= midpoint && midpoint < event.endSecond,
      )
    )
      total += right - left;
  }
  return total;
}

test("100 injected IndexedDB transaction failures at different fragment indexes roll back atomically", async () => {
  const recordingId = "property-quota-faults";
  await createRecording({
    id: recordingId,
    startedAt: 1_800_000_000_000,
    duration: 0,
    size: 0,
    mimeType: "audio/webm",
    status: "recording",
    samples: [],
    snoreEvents: [],
  });
  const originalPut = IDBObjectStore.prototype.put;
  try {
    for (let index = 0; index < 100; index += 1) {
      let quotaTriggered = false;
      IDBObjectStore.prototype.put = function (value, ...args) {
        const request = originalPut.apply(this, [value, ...args]);
        if (
          !quotaTriggered &&
          typeof value === "object" &&
          value !== null &&
          "key" in value &&
          value.key === `${recordingId}:${index}`
        ) {
          quotaTriggered = true;
          queueMicrotask(() => this.transaction.abort());
        }
        return request;
      };
      await assert.rejects(
        savePart(
          recordingId,
          index,
          new Blob([`synthetic-${index}`]),
          (index + 1) * 10,
        ),
      );
      assert.equal(quotaTriggered, true, `failure at fragment ${index}`);
      const row = await getRecording(recordingId);
      assert.equal(row?.duration, 0);
      assert.equal(row?.size, 0);
      assert.equal((await getRecordingBlob(recordingId)).size, 0);
    }
  } finally {
    IDBObjectStore.prototype.put = originalPut;
  }
});

test("100 injected write failures at different queue positions do not poison later writes", async () => {
  for (let failedIndex = 0; failedIndex < 100; failedIndex += 1) {
    const queue = createBoundedWriteQueue(100);
    const executed: number[] = [];
    const writes = Array.from({ length: 100 }, (_, index) =>
      queue.enqueue(() => {
        executed.push(index);
        if (index === failedIndex)
          throw new Error(`injected write failure ${failedIndex}`);
        return index;
      }, 1),
    );
    const results = await Promise.allSettled(writes);
    await queue.drain();
    assert.deepEqual(
      executed,
      Array.from({ length: 100 }, (_, index) => index),
    );
    assert.equal(
      results.filter((result) => result.status === "rejected").length,
      1,
      `failed write index ${failedIndex}`,
    );
    assert.equal(results[failedIndex].status, "rejected");
    assert.equal(queue.pendingBytes, 0);
  }
});

test("exhaustive lifecycle truth table covers 256 wake-lock races and all lease modes", () => {
  const recorderStates: Array<RecordingState | undefined> = [
    "inactive",
    "recording",
    "paused",
    undefined,
  ];
  for (const recorderState of recorderStates) {
    for (let flags = 0; flags < 64; flags += 1) {
      const [stale, keepAwake, paused, visible, activeRecording] = Array.from(
        { length: 5 },
        (_, bit) => Boolean(flags & (1 << bit)),
      );
      const actual = shouldRetryWakeLockRequest(
        stale ? 1 : 2,
        2,
        keepAwake,
        paused,
        visible,
        activeRecording,
        recorderState,
      );
      const expected =
        stale &&
        keepAwake &&
        !paused &&
        visible &&
        activeRecording &&
        recorderState !== "inactive";
      assert.equal(actual, expected);
    }
  }

  const modes = ["idle", "preparing", "recording", "saving"] as const;
  for (const mode of modes) {
    for (const recorderState of recorderStates) {
      assert.equal(
        shouldRefreshRecordingLease(mode, recorderState),
        mode === "preparing" ||
          mode === "saving" ||
          recorderState === "recording" ||
          recorderState === "paused",
      );
    }
  }

  const errorNames = [
    "NotFoundError",
    "OverconstrainedError",
    "NotAllowedError",
    "NotReadableError",
    "TimeoutError",
    "AbortError",
    "",
  ];
  for (const selectedDeviceId of ["", "selected-device"]) {
    for (const errorName of errorNames) {
      assert.equal(
        shouldFallbackToDefaultMicrophone(selectedDeviceId, errorName),
        selectedDeviceId !== "" &&
          ["NotFoundError", "OverconstrainedError"].includes(errorName),
      );
    }
  }
});

test("seeded 1,000-case event and duration properties preserve finite bounded metrics", () => {
  const random = makeRandom();
  for (let iteration = 0; iteration < 1_000; iteration += 1) {
    const duration = Math.floor(random() * 86_401);
    const recording: Recording = {
      id: `property-${iteration}`,
      startedAt: 1_800_000_000_000 + iteration,
      duration,
      size: Math.floor(random() * 10_000_000),
      mimeType: "audio/webm",
      status: "ready",
      samples: [],
      snoreEvents: Array.from(
        { length: Math.floor(random() * 14) },
        (_, eventIndex) => {
          const chooseInvalid = random();
          const startSecond = random() * (duration + 40) - 20;
          const endSecond =
            chooseInvalid < 0.08
              ? startSecond - random() * 10
              : startSecond + random() * 80;
          const score =
            chooseInvalid >= 0.96 ? Number.POSITIVE_INFINITY : random();
          return {
            id: `event-${Math.floor(random() * 10)}-${eventIndex % 3}`,
            startSecond,
            endSecond,
            score,
            model: "synthetic",
          };
        },
      ),
      snoreAnalysisCoverage: random() * 1.4 - 0.2,
    };

    const events = getValidSnoreEvents(recording);
    for (let index = 0; index < events.length; index += 1) {
      const event = events[index];
      assert.ok(event.startSecond >= 0 && event.startSecond < duration);
      assert.ok(
        event.endSecond > event.startSecond && event.endSecond <= duration,
      );
      assert.ok(
        Number.isFinite(event.score) && event.score >= 0 && event.score <= 1,
      );
      if (index > 0)
        assert.ok(events[index - 1].startSecond <= event.startSecond);
    }

    const metrics = getNightAudioMetrics({ ...recording, snoreEvents: events });
    assert.ok(Number.isFinite(metrics.estimatedEventMinutes));
    assert.ok(metrics.estimatedEventMinutes >= 0);
    assert.ok(metrics.estimatedEventMinutes <= duration / 60);
    assert.ok(
      metrics.eventsPerHour === null ||
        (Number.isFinite(metrics.eventsPerHour) && metrics.eventsPerHour >= 0),
    );
    const expectedEventsPerHour =
      duration === 0 ? null : (events.length * 3_600) / duration;
    assert.ok(
      metrics.eventsPerHour === null
        ? expectedEventsPerHour === null
        : expectedEventsPerHour !== null &&
            Math.abs(metrics.eventsPerHour - expectedEventsPerHour) < 1e-12,
    );
    assert.ok(
      metrics.candidateSnoreSharePercent === null ||
        (Number.isFinite(metrics.candidateSnoreSharePercent) &&
          metrics.candidateSnoreSharePercent >= 0 &&
          metrics.candidateSnoreSharePercent <= 100),
    );
    assert.ok(
      metrics.analysisCoveragePercent === null ||
        (Number.isFinite(metrics.analysisCoveragePercent) &&
          metrics.analysisCoveragePercent >= 0 &&
          metrics.analysisCoveragePercent <= 100),
    );
    const expectedMinutes = independentUnionSeconds(events) / 60;
    assert.equal(metrics.eventCount, events.length);
    assert.ok(
      Math.abs(metrics.estimatedEventMinutes - expectedMinutes) < 1e-9,
      `seed ${SEED.toString(16)}, case ${iteration}: interval union mismatch`,
    );
    assert.ok(
      duration === 0
        ? metrics.candidateSnoreSharePercent === null
        : Math.abs(
            metrics.candidateSnoreSharePercent! -
              (expectedMinutes * 60 * 100) / duration,
          ) < 1e-9,
    );

    const elapsed = random() * 86_400;
    const segmentStart = random() * 1_000_000;
    const segmentEnd = segmentStart + random() * 60_000;
    const paused = random() < 0.5;
    const stopped = elapsedAtStop(elapsed, segmentStart, segmentEnd, paused);
    assert.ok(Number.isFinite(stopped) && stopped >= 0);
    assert.ok(
      Math.abs(
        stopped -
          (elapsed + (paused ? 0 : (segmentEnd - segmentStart) / 1_000)),
      ) < 1e-9,
    );

    const bucket = sampleSecondForBucket(
      Math.floor(random() * Math.max(duration, 1)),
      duration,
    );
    assert.ok(bucket === null || (bucket >= 0 && bucket < duration));
    const dbfs = toRelativeDbfs(random());
    assert.ok(
      dbfs !== null && Number.isFinite(dbfs) && dbfs >= -100 && dbfs <= 0,
    );
  }
});

test("seeded 1,000-case nested settings patches are reversible and become no-ops", () => {
  const random = makeRandom(SEED ^ 0x9e3779b9);
  const times = ["00:00", "05:30", "12:15", "23:59"];
  const bitrates = [16_000, 20_000, 32_000];
  for (let iteration = 0; iteration < 1_000; iteration += 1) {
    const current = structuredClone(DEFAULT_SETTINGS);
    const next = {
      ...current,
      bitrate: bitrates[Math.floor(random() * bitrates.length)],
      keepAwake: random() < 0.5,
      snoreThreshold: 0.5 + random() * 0.45,
      profile: {
        ...current.profile,
        name: `synthetic-${iteration}-${Math.floor(random() * 1_000_000)}`,
        setupComplete: random() < 0.5,
      },
      alarm: {
        ...current.alarm,
        time: times[Math.floor(random() * times.length)],
        volume: random(),
        repeatDays: Array.from({ length: 7 }, (_, day) => day).filter(
          () => random() < 0.5,
        ),
      },
    };
    const patch = settingsPatchBetween(current, next);
    assert.deepEqual(applySettingsPatch(current, patch), next);
    assert.deepEqual(settingsPatchBetween(next, next), {});
    assert.deepEqual(applySettingsPatch(next, patch), next);
  }
});

test("100 repeated normalized settings saves survive storage round trips unchanged", async () => {
  const random = makeRandom(SEED ^ 0x517cc1b7);
  const times = ["00:00", "05:30", "12:15", "23:59"];
  const bitrates = [16_000, 20_000, 32_000];
  for (let iteration = 0; iteration < 100; iteration += 1) {
    const saved = await saveSettings({
      bitrate: bitrates[Math.floor(random() * bitrates.length)],
      keepAwake: random() < 0.5,
      snoreThreshold: 0.5 + random() * 0.45,
      profile: {
        name: `persisted-${iteration}`,
        setupComplete: random() < 0.5,
      },
      alarm: {
        time: times[Math.floor(random() * times.length)],
        volume: random(),
      },
    });
    assert.deepEqual(await getSettings(), saved);
    assert.deepEqual(await saveSettings(saved), saved);
    assert.deepEqual(await getSettings(), saved);
  }
});

test("1,000 history rows with duplicate timestamps sort deterministically across repeat reads", async () => {
  const random = makeRandom(SEED ^ 0xa5a5a5a5);
  const expectedIds = Array.from(
    { length: 1_000 },
    (_, index) => `history-property-${String(index).padStart(4, "0")}`,
  );
  const startedAtById = new Map(
    expectedIds.map((id) => [
      id,
      1_800_000_000_000 + Math.floor(random() * 100),
    ]),
  );
  const expectedOrder = [...expectedIds].sort(
    (left, right) =>
      startedAtById.get(right)! - startedAtById.get(left)! ||
      left.localeCompare(right),
  );
  const insertionOrder = [...expectedIds];
  for (let index = insertionOrder.length - 1; index > 0; index -= 1) {
    const other = Math.floor(random() * (index + 1));
    [insertionOrder[index], insertionOrder[other]] = [
      insertionOrder[other],
      insertionOrder[index],
    ];
  }
  for (const id of insertionOrder) {
    await createRecording({
      id,
      startedAt: startedAtById.get(id)!,
      duration: 60,
      size: 0,
      mimeType: "audio/webm",
      status: "ready",
      samples: [],
      snoreEvents: [],
    });
  }
  const first = (await getRecordingHistory()).recordings
    .filter((recording) => recording.id.startsWith("history-property-"))
    .map((recording) => recording.id);
  const second = (await getRecordingHistory()).recordings
    .filter((recording) => recording.id.startsWith("history-property-"))
    .map((recording) => recording.id);
  assert.deepEqual(first, expectedOrder);
  assert.deepEqual(second, first);
});
