import test from "node:test";
import assert from "node:assert/strict";
import {
  buildStorageForecast,
  filterStorageRecords,
  sortStorageRecords,
  sumSelectedAudioBytes,
  type StorageRecord,
} from "../src/lib/storage-management";

test("single-pass 10,000-night storage dashboard load smoke stays complete and ordered", (context) => {
  const beforeHeap = process.memoryUsage().heapUsed;
  const started = performance.now();
  const now = Date.UTC(2026, 11, 18);
  const rows: StorageRecord[] = Array.from({ length: 10_000 }, (_, index) => {
    const recording = {
      id: `load-night-${index}`,
      startedAt: now - index * 86_400_000,
      duration: 3_600 + (index % 12) * 300,
      size: 4_000_000 + (index % 12) * 500_000,
      mimeType: "audio/webm",
      status: index % 19 === 0 ? ("interrupted" as const) : ("ready" as const),
      samples: [],
    };
    return {
      recording,
      audio: {
        recordingId: recording.id,
        audioBytes: recording.size,
        partCount: Math.ceil(recording.duration / 10),
        missingPartCount: 0,
        sizeMismatch: false,
        hasAudio: true,
        readErrors: 0,
      },
    };
  });
  const sorted = sortStorageRecords(rows, "date", "desc");
  const interrupted = filterStorageRecords(rows, "interrupted");
  const forecast = buildStorageForecast({
    recordings: rows.map((row) => row.recording),
    headroomBytes: 512 * 1_000_000,
    bitrate: 20_000,
    includeNativeMirror: true,
    now,
  });
  const selected = sumSelectedAudioBytes(rows, [
    "load-night-0",
    "load-night-9999",
  ]);
  const elapsedMs = performance.now() - started;
  const heapDelta = Math.max(0, process.memoryUsage().heapUsed - beforeHeap);
  assert.equal(sorted.length, 10_000);
  assert.equal(sorted[0]?.recording.id, "load-night-0");
  assert.equal(interrupted.length, Math.ceil(10_000 / 19));
  assert.equal(forecast.sampleCount, 10_000);
  assert.equal(forecast.includesNativeMirror, true);
  assert.ok(selected > 0);
  context.diagnostic(
    `one pass; rows=10000; elapsedMs=${elapsedMs.toFixed(1)}; heapDeltaMiB=${(heapDelta / 1_000_000).toFixed(1)}; threshold=informational`,
  );
});
