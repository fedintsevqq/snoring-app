## 0. Review gate (planning only)
- [ ] 0.1 Independent review of this proposal, 16 MiB owned budget and physical memory gates; confirm existing lazy-modal patch base and codec support scope. No implementation before agreement.

## 1. Baseline / contracts (RED first)
- [ ] 1.1 Synthetic 8h/12h virtual parts + instrumented IDB adapter; RED: metadata-only open must perform zero payload reads/decodes, no full array/Blob; preserve timeline/journal and disclaimers.
- [ ] 1.2 RED per-range ownership/revision, malformed/oversize parts, canonical keys, missing/reordered legacy index, reused IDs, decoder validity and digest status; verify no other-night/orphan audio exposed.
- [ ] 1.3 RED half-open integer frame/rational seek maps, cross-part/end/zero/invalid bounds, midnight/time-zone/DST, approximate clocks and event selection/replay/seek speed.

## 2. Bounded media adapters
- [ ] 2.1 Reuse reviewed lazy modal metadata-only workflow; preserve stable historical metadata; add explicit audio activation and capability fallback.
- [ ] 2.2 Implement narrow local part/range reader and optional versioned index; pin revision, bound metadata and payload reads, preserve native PCM header/SHA and legacy Blob/ArrayBuffer.
- [ ] 2.3 Implement shared 16 MiB owned-buffer budget, 60s/2 MiB PCM windows, cancel/seek generations and release; fail closed when unknown part size or decoder cannot fit. Add instrumented assertions and peak concurrency tests.
- [ ] 2.4 Implement range-aware player cursor and verified timeline mapping, explicit approximate wallclock, accessible controls and no stale URL/play after close/delete. Run RED-to-GREEN tests on all source variants.

## 3. Bounded export and failure recovery
- [ ] 3.1 RED synthetic export cancellation, short writes, ENOSPC, stale source, gap/hash mismatch, native bridge failure, unsupported browser destination; ensure original unchanged, no false success.
- [ ] 3.2 Implement user-selected destination, backpressured <=256 KiB writer calls, exact format/order/count/digest verification, explicit partial consent/naming and no unsafe whole-night Blob fallback; verify close/commit or label only initiated.
- [ ] 3.3 Test restart/retry/idempotence/rollback and safe abandoned partial file handling, no overwrite/delete without explicit permission; maintain source metadata unchanged.

## 4. Compatibility and release gates
- [ ] 4.1 Old records/optional index migration tests across IndexedDB/native; interruption and rollback, untouched originals, no cloud/telemetry/PII in logs. Source waveform, report, ML provenance and AST v6.2 unchanged.
- [ ] 4.2 Automated format/lint/typecheck/test/build/diff, targeted memory/part instrumentation, Chromium/WebKit responsive/keyboard regression, desktop Windows/macOS/Linux and Web supported capability matrix.
- [ ] 4.3 Physical Android and iPhone 8h/12h synthetic QA (consented local test devices): cold/warm, long playback+seek/end, export/cancel, background/foreground, low storage and process interruption; record owned max≤16 MiB, peak RSS/PSS delta≤128 MiB each, 12h-8h≤16 MiB same profile, verified byte counts/hashes, failures and unsupported paths. Simulator evidence separate.
- [ ] 4.4 Independent code/security/clinical-copy review with immutable receipts, no release until every applicable platform gate and owner approval. Do not infer clinical validation or physical success from unit tests.
