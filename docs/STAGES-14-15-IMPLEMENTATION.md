# Stages 14–15 implementation notes

Date: 2026-12-18. Scope: local browser/Tauri front-end implementation only; this is not a public-release or native-QA sign-off.

## Stage 14 — storage and audio archive

- Added `src/lib/storage-management.ts` and `src/app/storage-panel.tsx` for an IndexedDB audit snapshot, actual per-recording audio-part totals, forecast estimates, list sorting/filtering, selection totals, and explicit audio-only removal.
- The browser quota figure is labeled as a browser-origin estimate, not physical free disk space. Forecasts use a sufficient sample of measured audio sizes when available; otherwise they use configured bitrate. Forecasted 8-hour/weekly/monthly use is a calculation, not a promise or device-capacity guarantee. Native mirror sizes remain estimates/metadata and are not treated as the browser's quota.
- `deleteAudioKeepAnalytics` removes only audio parts, records removal metadata, and preserves the recording row, analytics, and journal. Active recordings are refused. The UI refuses an open player and shows a confirmation before removal. Auto-delete is not enabled or implemented.
- ZIP backup data remains plaintext. SHA-256 in the backup workflow is a corruption check only, not encryption, identity verification, or authentication. Audio bytes and analytics are not uploaded by this work.
- Backup/export/restore and destructive cleanup coordinate through a renewable IndexedDB lease. Lease checks occur at mutation boundaries and while iterating audio parts. Read-only audit does not repair records or request microphone access.

## Stage 15 — night mode and automation

- Added backward-compatible `nightAutomation` settings, a settings panel, local-clock/duration helpers, and weekday reminder scheduling.
- Auto-stop is off by default. Duration mode counts active recording seconds and excludes paused time. Local-clock mode is evaluated while recording and when a visible page resumes. Alarm mode selects the next enabled local schedule (where the primary alarm's `stopRecordingAtAlarm` permits it). All stop causes route through the existing recorder stop/finalization path; the visible stop button remains available when pause/secondary controls are locked.
- A selected night screen can use a dark minimal view; configured lock controls disable pause and inert navigation/secondary header controls without disabling stop. CSS does not change hardware brightness or claim to prevent operating-system sleep.
- Bedtime reminders are opt-in, weekday/time based, and only run while the app is open. Notification permission is requested only by the user's reminder-toggle action. If notifications are unavailable/denied, an in-app notice still runs while the page is active. Browser timers are best-effort; closed/suspended tabs cannot guarantee punctual delivery. No reminder starts microphone capture.
- Readiness checks are informational and do not acquire audio. Microphone capability/permission state is not represented as a test recording. Browser storage headroom is explicitly approximate. Detector and storage readiness are not clinical assurances.

## Stage 16 progress — UX/accessibility/responsive polish

- Added 44px minimum touch targets for recording controls, visible focus styles, reduced-motion handling, status announcements for notification-permission state, labels for automation inputs, and small-screen layout rules for automation controls.
- The added copy and date/time formatting use the app's existing Russian locale; this change does not claim a translated English interface. Existing mobile navigation/focus handling from earlier work remains untouched.
- Screen-reader behavior, contrast across supported displays, responsive behavior on real phone/tablet hardware, keyboard-only end-to-end use, and localization review by native speakers remain to be checked in manual QA.

## Verification recorded

- `npm run typecheck`: PASS after stage 15 implementation.
- `npm run lint`: PASS with no warnings after stage 15 implementation.
- New focused tests: 4 automation/helper/settings tests and 3 stage-14 storage tests passed; a UI test verifies settings choices, explicit reminder skip behavior, and no microphone capture.
- `npm test`: PASS at the stage-15 implementation checkpoint: 30 UI tests, 25 alarm-panel tests, 7 morning-report tests, and 307 unit/integration tests (369 total). This is synthetic/browser-test coverage, not real-device QA.
- `git diff --check`: PASS at the focused-checkpoint run.
- The full test suite is intentionally not being repeated for later cosmetic-only changes; final type/lint/build checks and the final run status are recorded in the handoff.

## Known constraints / open checks

- The lease is an IndexedDB coordination mechanism, not a crash-proof OS lock. Expiry and tabs paused beyond the lease window require recovery/retry behavior; tests cover ownership and common conflict cases.
- Browser and native mirrors are separate storage domains. This panel does not prove parity with physical free disk space.
- Notification delivery, long suspension, clock/time-zone changes, native alarm delivery, very long recording, and power loss require device QA.
- No native build, Mac microphone/AST test, notarization/signing, DMG, or release has been run or prepared.
