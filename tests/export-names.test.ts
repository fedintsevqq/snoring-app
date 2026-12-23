import assert from "node:assert/strict";
import { test } from "node:test";
import {
  journalBackupFileName,
  nightReportFileName,
  recordingAudioFileName,
} from "../src/lib/export-names";

test("repeated CSV exports get distinct, date-readable names", () => {
  const timestamp = new Date(2026, 11, 18, 23, 5, 9).getTime();
  const first = nightReportFileName(timestamp);
  const second = nightReportFileName(timestamp);
  assert.notEqual(first, second);
  assert.match(
    first,
    /^xrapa-net-night-report-2026-12-18-23-05-09-[0-9]{3}-[0-9]+-[0-9a-f-]{36}[.]csv$/i,
  );
});

test("repeated diary backups cannot silently reuse the same filename", () => {
  const timestamp = new Date(2026, 11, 18, 23, 5, 9).getTime();
  const first = journalBackupFileName(timestamp);
  const second = journalBackupFileName(timestamp);
  assert.notEqual(first, second);
  assert.match(
    first,
    /^xrapa-net-diary-2026-12-18-23-05-09-[0-9]{3}-[0-9]+-[0-9a-f-]{36}[.]json$/i,
  );
});

test("audio export names retain enough id characters to avoid prefix collisions", () => {
  const startedAt = new Date(2026, 11, 18, 23, 5, 9).getTime();
  const first = recordingAudioFileName({
    id: "commonprefix-one",
    startedAt,
    mimeType: "audio/webm",
  });
  const second = recordingAudioFileName({
    id: "commonprefix-two",
    startedAt,
    mimeType: "audio/webm",
  });

  assert.notEqual(first, second);
  assert.match(first, /commonprefix-one\.webm$/);
  assert.match(second, /commonprefix-two\.webm$/);
});

test("audio exports for separate recordings on the same date get distinct safe names", () => {
  const startedAt = new Date(2026, 11, 18, 23, 5, 9).getTime();
  const first = recordingAudioFileName(
    { id: "night-001", startedAt, mimeType: "audio/webm" },
    "audio/webm",
  );
  const second = recordingAudioFileName(
    { id: "night-002", startedAt, mimeType: "audio/webm" },
    "audio/webm",
  );

  assert.notEqual(first, second);
  assert.match(first, /^xrapa-net-2026-12-18-23-05-09-night-001\.webm$/);
  assert.match(
    recordingAudioFileName(
      { id: "night/with\\unsafe", startedAt, mimeType: "audio/mp4" },
      "audio/mp4",
    ),
    /^xrapa-net-2026-12-18-23-05-09-nightwithunsafe\.m4a$/,
  );
});

test("audio export names remain valid when stored start dates are corrupt", () => {
  assert.equal(
    recordingAudioFileName(
      { id: "legacy-id", startedAt: Number.NaN, mimeType: "audio/ogg" },
      "audio/ogg",
    ),
    "xrapa-net-undated-unknown-time-legacy-id.ogg",
  );
});
