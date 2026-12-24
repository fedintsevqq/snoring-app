# Exhaustive Codex handoff — planned 1.0.0 candidate

**Internal working note; not an RC approval.** Date `2026-12-18`. Current branch `arena/01e6bee2-snoring-app`, PR-open status in Arena, based on `80eb119996bbb776efa3ba7b5baf7d5e24145c69`. Keep all future work on this branch unless the human explicitly redirects. Do not commit/push/merge/tag/release or start a GitHub workflow without a separate explicit request. The actual app/package/Tauri versions stay `0.1.0`.

## Objective and completed scope

Stages 1–17 were reviewed/preserved and stage documentation 18–20 was completed. Hand off for Codex's real-Mac verification and review; this does not declare public release readiness. Detailed results are in `FINAL-STAGES-14-20-REPORT.md` and `CODEX-FINAL-HANDOFF.md`.

- **14 — storage/archive:** local audit panel, storage forecast, filters/sort/selection, explicit audio-only deletion preserving diary/analytics, active recording guard, IndexedDB renewable operation lease for backup/export/restore/cleanup, and focused regressions.
- **15 — night automation:** backward-compatible default-off `nightAutomation` settings, minimal dark recording view, optional pause/secondary-control lock with stop preserved, duration/local-clock/alarm stop paths, opt-in local weekday reminders and skip-today, informational read-only readiness check. No setting starts the microphone.
- **16 — UX/accessibility/localization/responsive:** 44px targets, labels/focus/announcement behavior, reduced-motion CSS, small-screen rules, Russian copy consistent with existing app. Native screen reader and real-device layouts remain manual gates.
- **17 — independent regression audit:** named-scenario catalog of 383 unique test cases, including 25 dynamically registered Stage 10 cases; one load smoke for 10,000 metadata fixtures; parameterized suites counted once; and BUG-021–023 register. Final full test run status is recorded in `FINAL-STAGES-14-20-REPORT.md`.
- **18 — Arena/Codex:** `origin/qa/mcp-batch-12966f7` exists at `7f6d2f772ad4a9b55892e057bcef71cc88ddde95` (common base `12966f7`). It is not integrated; `src/app/page.tsx` has a textual merge conflict and related alarm/UI files require semantic review. See `ARENA-CODEX-INTEGRATION-ANALYSIS.md`.
- **19 — Tauri/Mac:** static workflow/config review only; exact manual QA plan is M-01–M-44 in `MAC-MANUAL-QA-CHECKLIST.md`. Native build, DMG, signing/notarization and workflows were not run.
- **20 — RC docs:** Russian user guide, FAQ, privacy note, known issues, release-notes draft, audit, static Mac handoff, and this Codex note. No app version change or published RC.

## Important source areas

| Path                                                    | Responsibility / caution                                                                                                                                                                |
| ------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/lib/recordings.ts`                                 | IndexedDB schema/default normalization, audio-only delete, archive restore, active recording & operation leases. Do not replace existing concurrency/migration safeguards wholesale.    |
| `src/lib/storage-management.ts`                         | Forecast math/list helpers; browser quota is not free disk. Observed median applies with enough valid nights; fallback is configured bitrate.                                           |
| `src/app/storage-panel.tsx`                             | Storage audit, user confirmation, no auto-delete, read-only diagnostics; audio-only purge preserves linked diary/analytics.                                                             |
| `src/app/backup-panel.tsx`, `src/lib/backup-archive.ts` | Plaintext ZIP export/import. Hash validates corruption only. Lease must release on success, cancel, error and exception.                                                                |
| `src/lib/auto-stop.ts`                                  | Pure duration/local-clock/reminder/alarm target helpers; auto-stop mode is off by default. Alarm/time use wall-clock targets; browser suspension may delay checks.                      |
| `src/app/night-automation-panel.tsx`                    | Consent-based notification permission, weekday reminder, no microphone call, readiness disclosure. Closed-app delivery not guaranteed.                                                  |
| `src/app/page.tsx`                                      | High-conflict integration point: page state, mobile navigation/focus, recorder start/stop, alarm, store panel placement. Preserve mobile navigation and focus behavior already present. |
| `src/app/globals.css`                                   | Night UI, responsive/accessibility overrides; verify cascade with theme/sleep-tool styles.                                                                                              |
| `tests/ui.test.tsx`, `tests/desktop-actions.test.tsx`   | UI and desktop interaction harnesses. Canonical `npm test` now includes every TSX suite as well as `.test.ts`.                                                                          |
| `docs/QA-REGRESSION-AUDIT-STAGE-17.md`                  | 383 unique named tests; parameterized loop/matrix remains one test.                                                                                                                     |

## Defects discovered/fixed during audit

- **BUG-021 (P2 test coverage):** desktop actions test suite was omitted from `npm test` and its JSDOM process lacked CSS/Tauri event shims. Underlying fixtures also violated live/size/duration invariants. Harness and fixtures fixed; 3/3 focused desktop tests pass, and all related TSX suites were added to the canonical command.
- **BUG-022 (P1 automation):** auto-stop evaluation ignored `alarm` mode even when the alarm target elapsed. Predicate now accepts alarm targets and the nearest enabled repeat is extracted/tested.

## Safety/product truth constraints

- Never claim diagnosis, clinical precision, causation, or “no snoring” from an absent result. Medical thresholds/model weights remain unchanged.
- No real personal data in test fixtures. No microphone access except after explicit user action/consent.
- No auto-delete. Active recording is non-deletable. Audio-only deletion leaves analytics/diary.
- Browser storage estimates are not physical disk capacity.
- ZIP is plaintext; SHA-256 is not encryption/signature/authentication.
- Static/test checks must not be represented as Mac QA or production network audit.
- Repository contains accumulated uncommitted/untracked stage 1–13 changes. Preserve all unknown edits and Codex work. Do not clean/revert broad trees.

## Required checks before an authorized handoff

1. `npm run format:check`
2. `npm run lint`
3. `npm run typecheck`
4. `npm test` (includes named UI tests, alarm UI, morning report, bedtime scene, desktop actions, modal focus, and `.test.ts` suite, then validates the 200+ scenario catalog)
5. `npm run build` (web static build only; not native)
6. `git diff --check`, `git status --short`, inspect changed/untracked files and generated artifact sizes
7. Review `QA-REGRESSION-AUDIT-STAGE-17.md`, `KNOWN-ISSUES-RC-1.0.0.md`, and `MAC-MANUAL-QA-CHECKLIST.md`; do not mark manual rows PASS from source/test output.

If memory pressure/SIGKILL occurs, stop repetitive high-count reruns and investigate once with isolated test commands and a resource log; do not label an interrupted run PASS. Existing earlier SIGKILL investigation remains in `SIGKILL-INVESTIGATION.md`.

## Human handoff path

- First review full diffs for `page.tsx`, `recordings.ts`, CSS, workflow, and mobile nav/focus overlaps.
- Then hand to Codex for one consolidated implementation review/one-time build preparation. Do not create a second branch or duplicate build stream.
- On an authorized Mac, execute the M-29–M-44 new-feature QA plus existing M-01–M-28 before any RC approval. Capture actual device versions/evidence and issue references.
- Only after separate release authorization may versioning, signing, notarization, DMG creation, release/tag/publish be considered.
