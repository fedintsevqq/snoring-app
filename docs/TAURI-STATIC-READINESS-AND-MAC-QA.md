# Tauri static readiness and Mac QA handoff

Date: 2026-12-18. Static source review only. No native compile/build, DMG, signing, notarization, GitHub Actions run, or release artifact was created.

## Static observations

- `package.json` and `src-tauri/tauri.conf.json` remain at version `0.1.0`; this work does not set 1.0.0.
- Tauri config points to the static export `../out`, `beforeBuildCommand: npm run build`, dev server `http://localhost:3000`, application identifier `net.xrapa.hrapanet`, macOS minimum `12.3`, and bundle icons are present in the repository. These facts do not establish that a build succeeds.
- The CSP is declared in `tauri.conf.json`; the repo has a generated security config and static security tests. The default capability file grants only event listen/unlisten for the main window. Review command permissions when changing native commands; do not add broad filesystem/shell grants without a documented user need.
- `ci.yml` runs formatting/lint/typecheck/tests/web build/advisory audit for PRs and main. `macos-dmg.yml` has a branch push trigger for this Arena branch plus manual dispatch; signed jobs fail closed when Apple secrets are absent. Its unsigned workflow-dispatch mode is marked personal-use-only with short retention. Desktop release workflows are tag/manual driven and require their own gates.
- Static workflow text was reviewed only. No workflow was started, and no GitHub Actions result is claimed.

## Apple Silicon static readiness (not a build result)

- The Tauri configuration is platform-neutral and sets macOS minimum `12.3`; the release/DMG workflows include explicit `aarch64-apple-darwin` and `x86_64-apple-darwin` Rust target entries. The frontend static export and local microphone usage description are present.
- These are configuration-level signals only. The sandbox did not run `cargo check` for an Apple target, Tauri compilation, `.app` launch, arm64 architecture inspection, model-runtime validation, or Apple Silicon hardware tests. The project is **configured for Apple Silicon but not yet verified build-ready on a real Apple Silicon host**.
- A no-DMG Mac compile/run path and result format are in `CODEX-FINAL-HANDOFF.md`. Do not run CI workflows or create a DMG as a substitute.

## Required local QA on Mac before RC approval

Use disposable, synthetic data and record exact app commit/build, Mac model/architecture, macOS version, browser/webview version, screen-reader version (if applicable), test date and PASS/FAIL. Never put real user audio/profile in logs or screenshots.

1. Run authorized browser/web and Tauri builds separately; capture compiler output and generated security config. Do not infer native readiness from `npm run build`.
2. Apple Silicon and Intel: launch from a clean install, update over a prior disposable test DB, restart after force quit, test file dialogs, audio permission deny/allow, stop and recover, backup and restore.
3. Exercise night mode, locked controls, pause/resume, duration/time/alarm stops, missed/background reminder caveats, skip-day, DST/time-zone/manual clock behavior, and app sleep/wake. Confirm the visible stop control works in every mode.
4. Inspect browser storage estimate and native mirror separately; compare to actual saved synthetic files without calling the estimate disk free space. Test audio-only purge, active-recording refusal, analytics/journal preservation, ZIP plaintext warning and restore lease conflict.
5. Keyboard-only, VoiceOver, zoom 100–200%, high-contrast/system appearance, 320–2560 px responsive sweep; capture every failure with route, viewport and relevant focus/announcement behavior. Static contrast/DOM checks do not count as screen-reader QA.
6. On an approved signed RC only: verify architecture, bundle ID/version, Developer ID signature, Gatekeeper assessment, notarization/staple, DMG verification and SHA-256 against release manifest. Never bypass Gatekeeper for an unverified artifact.

## Known not tested / release blockers

- Tauri/Rust build, generated permissions, command integration, actual Mac microphone/MediaRecorder/AST behavior, long overnight capture, sleep/power behavior, notification delivery while suspended, actual audio export/save dialog, cross-architecture packaging, signing/notarization and Gatekeeper install are NOT TESTED here.
- No public 1.0.0 claim, release, DMG, tag, workflow run, or publication is authorized by this task. The detailed Mac execution matrix is `MAC-MANUAL-QA-CHECKLIST.md` (M-01–M-44).
