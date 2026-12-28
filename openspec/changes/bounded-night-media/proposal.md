# Proposal: bounded night media

## Why
The pinned QA build opens a night using `exportRecording`, which collects all audio parts and creates one whole-night Blob, even if the user only wants the journal or a peak. Full-night export similarly builds the Blob before chunked writing. Eight or twelve hours of mobile PCM can be ~0.92 or ~1.38 GB; neither memory efficiency nor reliable long-night playback has been demonstrated.

## What Changes
- Separate metadata-only night opening from explicitly requested audio range playback and export.
- Introduce bounded local part access, exact sample/offset mapping where verified, cancellation, and distinct unavailable/partial/corrupt states.
- Stream explicitly selected full-night or fragment exports to a user-approved destination; validate completeness, keep originals, and never claim an incomplete write is successful.
- Establish hard owned-buffer limits and physical-device 8/12-hour acceptance evidence, with safe unsupported-codec fallback.

## Capabilities

### New Capabilities
- `bounded-night-media`: Local bounded playback, range selection, integrity and streaming export for existing nights.

### Modified Capabilities
None; this is the initial OpenSpec capability inventory.

## Impact
Future work touches `src/app/page.tsx`, `src/lib/recordings.ts`, `src/lib/mobile-night-recorder.ts`, `src/lib/mobile-file-export.ts`, timeline helpers, and possibly the desktop export bridge. Existing tests for storage/privacy/timeline remain mandatory. No implementation, release, real data, capture codec/ML modification, retention/deletion, cloud sync, medical classification, or schema migration execution is part of this proposal.
