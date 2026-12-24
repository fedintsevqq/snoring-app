# Codex handoff — final stages 14–20

Date: 2026-12-18. Repository: `fedintsevqq/snoring-app`. Arena session branch: `arena/01e6bee2-snoring-app` (PR-open), working baseline HEAD `9f1a3ee` plus preserved uncommitted/untracked session changes. Package/Tauri version: `0.1.0`. No commit, push, merge, release, DMG, GitHub Actions, signing or publication was performed.

## Mission

Finish the review on a real Apple Silicon Mac using disposable synthetic data. Confirm the current saved worktree is the code under test; do not assume the static web build proves Tauri readiness. Do not merge Codex's separate candidate branch, release or version-bump without explicit owner approval. Add only small, confirmed defect fixes with focused regression tests; do not add large features.

## Current evidence and limits

- Stage 14–17 implementation and audit: `docs/FINAL-STAGES-14-20-REPORT.md`, `docs/STAGES-14-15-IMPLEMENTATION.md`, `docs/QA-REGRESSION-AUDIT-STAGE-17.md`.
- Current full canonical suite: 383 runtime test cases pass. The source catalog contains 383 distinct test names in 57 files; the 25 Stage 10 generated titles are now included.
- Web production build, typecheck, lint, formatter and diff checks pass in the Arena sandbox (see final report for command-by-command output).
- No source TODO/FIXME/XXX/HACK/NotImplemented markers or Rust `todo!`/`unimplemented!` macros were found by the static scan. Manual/device work remains open; this is not a claim of complete product QA.
- Static target configuration includes `aarch64-apple-darwin`, `x86_64-apple-darwin`, macOS minimum 12.3, microphone usage description and Tauri static frontend path. No native compile, `.app`, DMG, signing/notarization or actual Apple Silicon launch has been verified.

## Codex branch candidate — review only

Remote ref `origin/qa/mcp-batch-12966f7` points to `7f6d2f772ad4a9b55892e057bcef71cc88ddde95`, parent/common base `12966f794ed743797baed1d6e46f1a701d4af39b`. It is not merged. Its patch touches bounded MCP IPC, settings privacy filtering, recording-mirror path filtering, chunk writes, listener lifecycle, navigation/recording acknowledgements and alarm/MCP/UI tests.

The three-way comparison reports a textual conflict in `src/app/page.tsx`; `src/app/sleep-tools.tsx`, `tests/alarm-panel.test.tsx`, and `tests/ui.test.tsx` also overlap semantically. Review `docs/ARENA-CODEX-INTEGRATION-ANALYSIS.md` before any integration. Keep all existing Arena edits; never replace the large page/test files wholesale. The Codex patch was not built or tested as part of this session.

## Recommended real-Mac sequence

### A. Confirm environment and run non-native checks

1. Record the exact tested commit/tree, Mac model/chip, macOS version, date, Xcode Command Line Tools, Node/npm and Rust versions. Avoid logging personal profile/audio.
2. Use a clean clone or disposable worktree of the authorized current branch state; do not overwrite the Arena working tree. Do not switch or push the Arena session branch.
3. Use `npm ci` (not `npm update`). Run in order:
   ```sh
   npm test
   npm run typecheck
   npm run lint
   npm run format:check
   npm run build
   git diff --check
   ```
   Preserve complete output, test counts and nonzero exits. Do not hide failures behind retries.
4. Ensure the verified local AST model artifact/checksum is available if testing inference; do not fetch an unverified model or use real user audio.

### B. Apple Silicon compile and app launch (no DMG)

5. Confirm native tools are present (`xcode-select -p`, `rustc -V`, `cargo -V`, `node -v`, `npm -v`). Build web/static assets first with `npm run build`.
6. Build only the local `.app` bundle for Apple Silicon, not a DMG or release artifact:
   ```sh
   npx tauri build --config src-tauri/security.generated.conf.json --target aarch64-apple-darwin --bundles app
   ```
   If the installed Tauri CLI does not accept `app` as a bundle selector, stop and report the exact CLI help/error rather than silently producing a DMG. Record rust target and build logs. Check resulting binary architecture with `file`/`lipo -info`; do not claim arm64 from an x86 build under Rosetta.
7. Launch the app from the build output. Verify app identifier/version and inspect permissions/security configuration. Do not change version or commit generated binary artifacts.

### C. Hardware and user-flow matrix

8. Use a separate macOS user/profile and synthetic disposable recordings only. Exercise microphone allow, deny, revoke/re-grant; unplug/reconnect; initial failure; stop, pause/resume, app quit/relaunch and recovery. Verify audio remains local and stop remains available in locked night mode.
9. Record a controlled short test, then an authorized overnight run: sleep/wake, screen lock, power/battery behavior, background/suspend, restart/recovery, measured duration and playback. Do not treat a short smoke as overnight proof.
10. Verify duration/time/alarm auto-stop, primary-alarm stop-consent setting, multiple schedules, missed alarms, local midnight, time-zone/manual-clock changes and DST. Test reminders while open, denied permission, notification delivery, app suspended and skipped day; document OS limitations.
11. Compare IndexedDB figures with Tauri mirror and actual test-file sizes without calling browser quota “free disk”. Exercise active-recording cleanup refusal, audio-only removal preserving analytics/journal, tab/lease conflicts, low-space and interrupted mirror writes.
12. Test full/compact/selective backup with synthetic data; inspect the plaintext warning; restore add-only; repeat import; conflict ID; cancel/force-quit; Tauri save dialog and atomic finish/cancel. Keep archive small and synthetic.
13. Print/save a synthetic PDF locally; inspect page breaks, Cyrillic, Manrope embedding/fallback, tables/graphs, privacy toggles and absence of audio/network content.
14. Keyboard-only and VoiceOver on the real app: focus order/trap/return, alarm and recording announcements, labels, dialogs, high contrast, zoom 100–200%, narrow/wide window. Complete `docs/MAC-MANUAL-QA-CHECKLIST.md` M-01–M-44, recording PASS/FAIL/NOT RUN and reproducible detail.

### D. Results and stop conditions

15. Report failures with exact screen/state, steps, Mac/OS/webview versions and synthetic fixture. Do not attach real audio, profile, screenshots containing personal information, or signing secrets.
16. If a confirmed regression is found, add a focused test and minimal fix, then re-run its targeted tests and the full ordered pipeline. If fix touches Codex-overlap files, document the resolution against the conflict map.
17. Stop before DMG, GitHub Actions, signing/notarization, tag/release, publication, merge, commit, push or version bump. These require explicit separate authorization. Never paste secrets, certificates, Apple IDs/passwords or tokens into chat.

## Mac checklist files

- `docs/MAC-MANUAL-QA-CHECKLIST.md` — M-01–M-44.
- `docs/TAURI-STATIC-READINESS-AND-MAC-QA.md` — static target/config observations and non-tested boundaries.
- `docs/macos-distribution.md` — later signed/notarized distribution requirements. Read only; no workflow or signing in this handoff.

## Handoff result format

For each step: `PASS` / `FAIL` / `NOT RUN`, command or test ID, app commit/tree id, Mac/chip, OS, date, short evidence, and whether a regression fix was made. Explicitly separate Web PASS, native compile PASS, runtime PASS, hardware overnight PASS and release-signing PASS. Never infer one from another.
