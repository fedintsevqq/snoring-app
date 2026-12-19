import assert from "node:assert/strict";
import test from "node:test";
import { buildNightReportCsv } from "../src/lib/reports";
import type { NightJournal, Recording } from "../src/lib/recordings";

const sampleRecording: Recording = {
  id: "night-1",
  startedAt: Date.UTC(2026, 11, 18, 22),
  endedAt: Date.UTC(2026, 11, 19, 6),
  duration: 28_800,
  size: 12_345,
  mimeType: "audio/webm",
  status: "ready",
  samples: [
    { second: 10, rms: 0.2, peak: 0.5 },
    { second: 20, rms: 0.4, peak: 0.7 },
  ],
  note: "Private free-text note must not be included in the report",
};
const sampleJournal: NightJournal = {
  recordingId: sampleRecording.id,
  alcohol: true,
  caffeine: false,
  lateMeal: true,
  congestion: false,
  position: "side",
  rested: 4,
  note: "Another private note that must not be exported",
  updatedAt: sampleRecording.startedAt,
};

test("CSV report exports useful aggregates without audio or free-text notes", () => {
  const csv = buildNightReportCsv([sampleRecording], {
    [sampleRecording.id]: sampleJournal,
  });
  const rows = csv.split("\r\n");

  assert.equal(rows.length, 2);
  assert.match(rows[0], /started_at_iso/);
  assert.match(rows[0], /mean_signal_rms/);
  assert.match(rows[1], /"0\.300000","0\.700000","2"/);
  assert.match(rows[1], /"yes","no","yes","no"$/);
  assert.doesNotMatch(
    csv,
    /Private free-text|Another private note|audio\/webm/,
  );
});

test("CSV report neutralizes spreadsheet formulas in untrusted string values", () => {
  const maliciousRecording: Recording = {
    ...sampleRecording,
    status:
      ' =HYPERLINK("https://example.invalid","open")' as Recording["status"],
  };
  const csv = buildNightReportCsv([maliciousRecording], {});

  assert.match(csv, /"' =HYPERLINK\(""https:\/\/example\.invalid""/);
});

test("CSV report tolerates invalid signal samples and omits invalid dates", () => {
  const corruptedRecording: Recording = {
    ...sampleRecording,
    startedAt: Number.NaN,
    samples: [{ second: 1, rms: Number.NaN, peak: Number.POSITIVE_INFINITY }],
  };
  const csv = buildNightReportCsv([corruptedRecording], {});
  const row = csv.split("\r\n")[1];

  assert.match(row, /^"","ready"/);
  assert.match(row, /"0\.000000","0\.000000","1"/);
});
