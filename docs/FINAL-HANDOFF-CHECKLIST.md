# Final handoff checklist — stages 1–20 → local Mac / Codex

Inventory date: 2026-12-18. Current branch: `arena/01e6bee2-snoring-app` (`pr_open`). Supplied branch base: `80eb119996bbb776efa3ba7b5baf7d5e24145c69`. Current HEAD: `9f1a3ee6d63fc63bb535f930d16f5348698cc15b`. Package/Tauri version: `0.1.0`.

## Prepared change set and commit boundary

- This handoff stages one pending worktree patch; **it does not create a commit or push**. No branch switch, merge, GitHub Actions, DMG, release or version update is permitted by this task.
- There are already 64 commits on the current branch after the supplied base. The pending set below is the additional worktree delta, not a rewritten/squashed replacement for that history. The proposed message applies to the next commit of the staged pending set; do not squash/rebase prior commits without separate approval.
- Before this checklist is added, the worktree delta vs HEAD contains 125 paths (98 added, 27 modified, 0 deleted), 21,153 text lines added and 1,006 deleted; four added binary WOFF2 font files are excluded from text-line totals. Final counts including this checklist are recorded below after staging.
- All staged changes remain local to this workspace until separately authorized commit/push or another secure transfer method. Codex on a separate Mac clone cannot see this uncommitted set yet.

### Proposed commit message (not executed)

```text
feat: complete development stages 1-20 and prepare macOS release candidate
```

## Branch/base and validation

- Branch: `arena/01e6bee2-snoring-app`; Arena status: `pr_open`.
- Base: `80eb119996bbb776efa3ba7b5baf7d5e24145c69` (`main`, as supplied in branch note).
- HEAD at inventory: `9f1a3ee6d63fc63bb535f930d16f5348698cc15b` (`fix recording integrity and alarm persistence`). The branch contains 64 commits after the supplied base; preserve them.
- Last full suite: **383/383 PASS**, with stage-17 validator at 383 unique named tests / 57 files. Typecheck, lint, format check and web build passed. No full QA rerun was performed for this inventory-only task.
- Version remains `0.1.0`. The 1.0.0/RC docs are internal drafts only.

## Pending file counts

| Scope                                                                    | Paths | Added / modified / deleted | Text lines + / − |          Binary paths |
| ------------------------------------------------------------------------ | ----: | -------------------------: | ---------------: | --------------------: |
| Pending staged patch vs current HEAD                                     |   126 |                99 / 27 / 0 |   21,382 / 1,006 |         4 added fonts |
| Entire branch + worktree vs supplied base (includes 64 existing commits) |   260 |                257 / 3 / 0 |      73,732 / 10 | 13 total binary paths |

Binary files do not contribute to text-line totals. Pending patch includes four WOFF2 assets (56,632 bytes total) and no binary deletions. The staged set is limited to the 126 pending paths; earlier branch commits are preserved, not squashed.

## Complete list of pending files

Status codes: `A` = added relative to HEAD, `M` = modified relative to HEAD. There are no pending deletions. Paths are generated from the complete worktree inventory; the final checklist itself is included.

| `A` | `AGENTS.md` |
| `A` | `docs/ANALYTICS-FORMULAS.md` |
| `A` | `docs/ANALYTICS-PERFORMANCE.md` |
| `A` | `docs/ANALYTICS-STAGE-9.md` |
| `A` | `docs/ANALYTICS-TESTS.md` |
| `A` | `docs/ARENA-CODEX-INTEGRATION-ANALYSIS.md` |
| `A` | `docs/BACKUP-RESTORE-STAGE-13.md` |
| `A` | `docs/CODEX-FINAL-HANDOFF.md` |
| `A` | `docs/CODEX-HANDOFF-1.0.0.md` |
| `A` | `docs/COMPETITOR-COMPARISON.md` |
| `A` | `docs/DATA-STORAGE-MAP.md` |
| `A` | `docs/DETECTOR-PERFORMANCE.md` |
| `A` | `docs/EXPERIMENTS-STAGE-11.md` |
| `A` | `docs/FAQ-RU.md` |
| `A` | `docs/FEATURE-PRIORITIZATION.md` |
| `A` | `docs/FINAL-HANDOFF-CHECKLIST.md` |
| `A` | `docs/FINAL-STAGES-14-20-REPORT.md` |
| `A` | `docs/JOURNAL-COMPATIBILITY.md` |
| `A` | `docs/KNOWN-ISSUES-RC-1.0.0.md` |
| `A` | `docs/MAC-MANUAL-QA-CHECKLIST.md` |
| `A` | `docs/MORNING-REPORT-STAGE-8.md` |
| `A` | `docs/MORNING-REPORT-TESTS.md` |
| `A` | `docs/PDF-REPORT-STAGE-12.md` |
| `A` | `docs/PERFORMANCE-BASELINE.md` |
| `A` | `docs/PERSONAL-INSIGHTS-FORMULAS.md` |
| `A` | `docs/PERSONAL-INSIGHTS-STAGE-10.md` |
| `A` | `docs/PERSONAL-INSIGHTS-TESTS.md` |
| `A` | `docs/PRIVACY-AUDIT.md` |
| `A` | `docs/PRIVACY-RU.md` |
| `A` | `docs/PRODUCT-AUDIT-STAGE-7.md` |
| `A` | `docs/product-roadmap-stage-7.md` |
| `A` | `docs/QA-50-BUGS-REPORT.md` |
| `A` | `docs/QA-ARCHITECTURE-STAGE-6.md` |
| `A` | `docs/QA-DATA-INTEGRITY-STAGE-5.md` |
| `A` | `docs/QA-DEEP-AUDIT-STAGE-2.md` |
| `A` | `docs/QA-DETECTOR-AUDIT-STAGE-3.md` |
| `A` | `docs/QA-REGRESSION-AUDIT-STAGE-17.md` |
| `A` | `docs/QA-STAGES-11-13.md` |
| `A` | `docs/QA-UX-AUDIT-STAGE-4.md` |
| `A` | `docs/RELEASE-NOTES-1.0.0-RC.md` |
| `A` | `docs/RESOURCE-LIFECYCLE.md` |
| `A` | `docs/SIGKILL-INVESTIGATION.md` |
| `A` | `docs/STAGES-11-12-13-SUMMARY.md` |
| `A` | `docs/STAGES-14-15-IMPLEMENTATION.md` |
| `A` | `docs/STORAGE-CAPACITY.md` |
| `A` | `docs/TAURI-STATIC-READINESS-AND-MAC-QA.md` |
| `A` | `docs/TECHNICAL-DEBT-BACKLOG.md` |
| `A` | `docs/USER-GUIDE-RU.md` |
| `A` | `docs/USER-JOURNEYS.md` |
| `A` | `docs/UX-IMPROVEMENT-BACKLOG.md` |
| `M` | `package-lock.json` |
| `M` | `package.json` |
| `M` | `public/audio-worklets/pcm-capture.js` |
| `A` | `public/fonts/LICENSE-Manrope.txt` |
| `A` | `public/fonts/manrope-cyrillic-ext-wght-normal.woff2` |
| `A` | `public/fonts/manrope-cyrillic-wght-normal.woff2` |
| `A` | `public/fonts/manrope-latin-ext-wght-normal.woff2` |
| `A` | `public/fonts/manrope-latin-wght-normal.woff2` |
| `A` | `scripts/benchmark-analytics-stage9.ts` |
| `M` | `scripts/run-ui-tests.mjs` |
| `M` | `scripts/serve.mjs` |
| `A` | `scripts/snore-training/benchmark-worker-mock.ts` |
| `A` | `scripts/verify-stage17-regression-scenarios.mjs` |
| `A` | `src/app/backup-panel.tsx` |
| `A` | `src/app/experiments-panel.tsx` |
| `M` | `src/app/globals.css` |
| `M` | `src/app/journal-editor.tsx` |
| `A` | `src/app/morning-report.css` |
| `A` | `src/app/morning-report.tsx` |
| `A` | `src/app/night-automation-panel.tsx` |
| `M` | `src/app/page.tsx` |
| `A` | `src/app/pdf-report-panel.tsx` |
| `A` | `src/app/personal-insights-panel.tsx` |
| `A` | `src/app/remedy-use-picker.tsx` |
| `M` | `src/app/sleep-tools.css` |
| `M` | `src/app/sleep-tools.tsx` |
| `A` | `src/app/storage-panel.tsx` |
| `M` | `src/app/theme.css` |
| `A` | `src/app/trend-analytics.tsx` |
| `M` | `src/app/trend-tools.tsx` |
| `A` | `src/lib/analytics-stage9.ts` |
| `A` | `src/lib/audio-window-buffer.ts` |
| `A` | `src/lib/auto-stop.ts` |
| `A` | `src/lib/backup-archive.ts` |
| `A` | `src/lib/backup-format.ts` |
| `A` | `src/lib/daily-quote.ts` |
| `A` | `src/lib/experiments.ts` |
| `A` | `src/lib/history-filter.ts` |
| `A` | `src/lib/morning-report.ts` |
| `A` | `src/lib/personal-insights.ts` |
| `M` | `src/lib/personalization.ts` |
| `M` | `src/lib/recording-lifecycle.ts` |
| `M` | `src/lib/recordings.ts` |
| `M` | `src/lib/reports.ts` |
| `M` | `src/lib/sleep-insights.ts` |
| `M` | `src/lib/snore-detection.ts` |
| `A` | `src/lib/storage-management.ts` |
| `A` | `src/lib/worker-request-registry.ts` |
| `M` | `tests/accessibility-contrast.test.ts` |
| `M` | `tests/alarm-panel.test.tsx` |
| `A` | `tests/analytics-stage9.test.ts` |
| `A` | `tests/audio-window-buffer.test.ts` |
| `A` | `tests/backup-archive.test.ts` |
| `A` | `tests/backup-restore-stage13.test.ts` |
| `A` | `tests/daily-quote.test.ts` |
| `A` | `tests/data-integrity-stage5.test.ts` |
| `A` | `tests/deep-audit-property.test.ts` |
| `M` | `tests/desktop-actions.test.tsx` |
| `A` | `tests/experiments-stage11.test.ts` |
| `A` | `tests/morning-report-storage.test.ts` |
| `A` | `tests/morning-report-ui.test.tsx` |
| `A` | `tests/morning-report.test.ts` |
| `A` | `tests/night-automation-stage15.test.ts` |
| `A` | `tests/pcm-capture.test.ts` |
| `A` | `tests/personal-insights-stage10.test.ts` |
| `M` | `tests/psg-upload.test.ts` |
| `M` | `tests/recording-lifecycle.test.ts` |
| `M` | `tests/recording-recovery-audio-integrity.test.ts` |
| `A` | `tests/remedy-use-stage11.test.ts` |
| `M` | `tests/sleep-insights.test.ts` |
| `A` | `tests/stage17-load-audit.test.ts` |
| `A` | `tests/storage-management-stage14.test.ts` |
| `M` | `tests/storage.test.ts` |
| `M` | `tests/ui.test.tsx` |
| `A` | `tests/ux-history-scenarios.test.ts` |
| `A` | `tests/worker-request-registry.test.ts` |

## Dependencies

- Added in the pending worktree delta: runtime dependency `fflate@^0.8.4`; lockfile entry is present in `package-lock.json`.
- No other dependency was added or removed by the pending package diff.
- Branch history already contains the application dependency set and local-font assets; do not confuse those with dependencies newly added by this final pending patch.

## Storage / persistence shape

- Main local IndexedDB: `hrapnet-local`, DB schema version 2; stores `recordings`, `parts` (indexed by recording ID), `journal`, and `settings`. Version-1 upgrade compatibility is covered by tests. Current data models also include the backward-compatible night automation settings, recording analysis/review metadata, journal check-in/remedy fields and audio cleanup metadata.
- Separate local IndexedDB `hrapanet-experiments`, version 1: `experiments` and `preferences` stores.
- Separate local IndexedDB `hrapanet-personalization`, version 1: `reviewed-embeddings` store.
- Browser audio parts remain local; Tauri may maintain a separate local audio mirror. ZIP backup/restore is local add-only with plaintext-warning/checksum semantics. There is no remote sync/cloud store in these stages.
- No new core DB-version migration is added by the pending change set. Do not infer browser IndexedDB and Tauri mirror are one transaction or one capacity domain.

## Inventory / artifact safety

- `.gitignore` was reviewed. It does **not** ignore the required source/docs/tests or `public/fonts/*`. It intentionally ignores `src-tauri/security.generated.conf.json` (generated by `npm run build`) and fetched model binaries such as `public/models/*.onnx`; source model-fetch/checksum logic remains included.
- Required new binary assets in the pending set: four small Manrope WOFF2 subsets used locally for PDF/print styling (about 56.6 KB total). The adjacent OFL license text is included. They are not logs, recordings, datasets or build outputs.
- Tracked `psg-scripts.zip` and `v6-trainer.zip`, YAMNet model shards and Tauri icons are already in branch history and are not new files in the pending worktree set. The two ZIPs contain source/training scripts, not personal audio.
- The changed/untracked candidate files were scanned for common private-key, GitHub/AWS/Slack token patterns and obvious email-like strings: no matches. No new `.env`, credentials, user audio, database, log, core dump, DMG or ONNX model artifact was found. This is a pattern/path scan, not a formal DLP guarantee.
- Candidate source files, test files, lockfile, docs, font resources and licenses are present. All named test suites are included in `npm test`; local model weights remain intentionally fetched/verified separately.

## Codex branch and conflicts (read-only; no merge)

Remote candidate: `qa/mcp-batch-12966f7`, commit `7f6d2f772ad4a9b55892e057bcef71cc88ddde95`, common base `12966f794ed743797baed1d6e46f1a701d4af39b`. The diff is 11 files, +284/−68, and `git diff --check` passed. The Codex changes are not integrated. Detailed analysis is in `docs/ARENA-CODEX-INTEGRATION-ANALYSIS.md`.

| Path                                                                 | Conflict/risk                                                                                                                                                                                                                                                                                                   | Recommendation for Codex resolution; preserve Arena behavior                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| -------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/app/page.tsx`                                                   | **Textual conflict; highest risk.** Codex edits mirror chunk writes, stop callback result, MCP actions/acknowledgements, settings filtering, navigation commit confirmation and listener lifecycle. Arena has broad page/features, recorder refs, auto-stop, mobile focus/nav, backup/storage and report state. | Resolve by section, never take either complete file. Retain all Arena handlers/UI and recording/auto-stop references. Merge chunking only through a tested writer; preserve MCP consent and local privacy. Confirm all settings updates report persistence failure; no custom audio leaks. Preserve dialog guard, actual rendered destination check, focus return/mobile-menu behavior and listener cleanup. Keep both UI test sets and unique titles. Re-run the current complete suite after authorized integration. |
| `src/app/sleep-tools.tsx`                                            | Shared alarm scheduler/UI edits; semantic timing risk.                                                                                                                                                                                                                                                          | Preserve Arena alarm settings merge, overdue/queued alarms, snooze and stop-consent semantics. Reconcile timer cleanup/ordering explicitly; run alarm-panel and Stage 15 tests.                                                                                                                                                                                                                                                                                                                                        |
| `src-tauri/src/main.rs`                                              | Codex-only changes, security-sensitive native mirror/socket code; no matching Arena worktree edits.                                                                                                                                                                                                             | Keep strict UUID shape validation; only enumerate/delete recognized recording mirror filenames (including scoped `.partial` recovery); preserve unrelated files. Keep socket frame byte limits/newline checks. Confirm IDs are `crypto.randomUUID()` shaped. Run Rust/native tests on Mac; do not claim web tests validate this.                                                                                                                                                                                       |
| `scripts/qa-mcp-server.mjs`                                          | Codex modifies request/reply framing and bounded response handling.                                                                                                                                                                                                                                             | Retain byte-based UTF-8 size limits, request-id matching, timeout and error propagation; test chunked/partial socket responses and malformed/oversize frames. Do not change the separate `scripts/mac-user-mcp-server.mjs` transport without a demonstrated need.                                                                                                                                                                                                                                                      |
| `src/lib/desktop-platform.ts`, `src/lib/mcp-status.ts`               | Codex-only shared bridge helpers, consumed by `page.tsx`.                                                                                                                                                                                                                                                       | Review return shape/state truthfulness, bridge teardown, no alarm sound/profile leakage, and rejection behavior before adoption; retain strict TS contracts and unit tests.                                                                                                                                                                                                                                                                                                                                            |
| `tests/alarm-panel.test.tsx`                                         | Both sides add timer/scheduling regressions.                                                                                                                                                                                                                                                                    | Combine tests/fixtures, don’t replace either suite; keep fake timers isolated and teardown reliable.                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `tests/ui.test.tsx`                                                  | Both sides extend a large runner-sensitive suite.                                                                                                                                                                                                                                                               | Preserve all existing cases plus Codex scenarios; avoid duplicate titles. Keep the sequential runner/resource isolation and recalculate dynamic named-test catalog.                                                                                                                                                                                                                                                                                                                                                    |
| `tests/mcp-status.test.ts`, `tests/qa-mcp.test.ts`, `docs/mcp-qa.md` | Codex-only bridge/protocol tests/docs.                                                                                                                                                                                                                                                                          | Review data redaction and destructive-action warnings; use disposable macOS profile for app-control E2E, never personal IndexedDB.                                                                                                                                                                                                                                                                                                                                                                                     |

## Known unresolved issues / gates

No known failing software test or unaddressed TODO/FIXME/NotImplemented marker was found in the final audit. These are still open and must not be marked PASS from static review:

1. No Apple Silicon Tauri/Rust compile, `.app` launch or architecture inspection has occurred.
2. Real microphone permission, device unplug/reconnect, overnight capture, system sleep/wake, force quit/recovery and power behavior require a Mac.
3. Alarm/reminder delivery during suspension, DST/time-zone/system-clock transitions and app-close behavior are OS-level checks; browser timers remain best-effort.
4. Tauri mirror vs IndexedDB size, low-disk, audio-only purge lease conflicts, backup/restore, save/cancel dialogs and atomic file completion need physical-device tests.
5. PDF page breaks/font embedding/system print, VoiceOver, keyboard-only, zoom and real responsive window checks remain manual. Stage 4 UX audit remains explicitly partial.
6. Codex candidate remains unmerged, with the `page.tsx` conflict and alarm/UI semantic overlaps described above.

## Mandatory actions after the set reaches Codex's Mac

1. Transfer only after the owner authorizes the needed commit/push or a separate secure handoff. Verify branch, exact commit/tree hash and `0.1.0`; keep this Arena branch unchanged.
2. In a clean/disposable clone, `npm ci`; run `npm test`, `npm run typecheck`, `npm run lint`, `npm run format:check`, `npm run build`, `git diff --check` in that order. Preserve outputs and do not mask failures with repeat retries.
3. Ensure verified model artifact/checksum only if detector inference is tested. Use synthetic recordings and a disposable macOS profile.
4. Build/test only an Apple Silicon `.app` initially; verify `aarch64` architecture and launch. Do not create a DMG or invoke GitHub Actions in this handoff.
5. Complete `docs/MAC-MANUAL-QA-CHECKLIST.md` M-01–M-44, including microphone, long recording/sleep, alarm/automation, storage/mirror, backup/restore, PDF, accessibility and clean install. Record PASS/FAIL/NOT RUN, hardware/OS and reproducible evidence.
6. If a confirmed defect appears, make the smallest fix with a regression test and rerun the affected test plus ordered checks. Resolve Codex overlap only after reviewing the table and with owner authorization.
7. Stop before merge, commit/push, DMG, signing/notarization, release/tag/publication, or version change unless separately authorized. Never send real audio/profile or credentials to logs/chat.

## Integration and subsequent build order

1. Review Codex base/ref and this file map; resolve `page.tsx` and alarm/test overlaps semantically, preserving both sides.
2. Run the canonical ordered suite after integration, then static type/lint/format/web build/diff checks.
3. On Apple Silicon, run an arm64 Tauri compile and `.app` smoke, then hardware/manual checklist. Web `npm run build` is not native readiness.
4. Only after separate approval consider a signed/notarized DMG or release process. Current assignment explicitly leaves merge and release to Codex/owner.
