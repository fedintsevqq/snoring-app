# Known issues / release blockers — proposed 1.0.0 RC

Status: internal handoff draft, not a public release note. The app/package/Tauri version remains `0.1.0`; no RC artifact exists.

## Functional / platform limitations

1. **Native Mac behavior not tested.** No Tauri/Rust build, real MediaRecorder/microphone capture, overnight run, sleep/wake, notification behavior, Finder Save dialog, Gatekeeper, signing or notarization was run in this task. See `TAURI-STATIC-READINESS-AND-MAC-QA.md` and manual checklist M-01–M-44.
2. **Browser reminders are best-effort.** Background throttling, app close, OS sleep, denied notifications and clock/time-zone changes can delay or suppress delivery.
3. **Browser estimate is not disk capacity.** Quota/usage are browser-origin estimates. Native mirror/physical disk must be evaluated separately.
4. **ZIP is not encrypted.** It is plaintext; SHA-256 only detects accidental corruption, not authenticity or encryption. Treat as sensitive.
5. **Local data can be lost.** Browser/profile cleanup, storage eviction, device failure, interrupted upgrade or app removal can make IndexedDB/local mirror unavailable. Make and verify backups.
6. **Audio-only deletion is irreversible without backup.** It preserves diary/analytics but removes chosen audio; active recording and open playback are blocked. No automatic deletion is enabled.
7. **Detector is not a medical device/diagnosis.** Missing, incomplete or unavailable results do not mean there were no events. No threshold/model retuning was made in this scope.
8. **Readiness checks are informational.** They do not test capture or guarantee that microphone, detector, wake-lock, storage or alarm will work throughout the night.
9. **Localization is Russian-first.** No second translated interface was added. Copy/locale review by Russian native users and formal English localization remain open.
10. **Accessibility requires device review.** Static contrast, DOM tests, focus code, 44px target rules and reduced-motion rules do not replace VoiceOver/keyboard/zoom evaluation on Mac/phone.
11. **Explicit data-transfer boundaries remain.** Same-origin archive upload can send a selected ZIP to a remote host if that server API is enabled; connected MCP can return user-selected local information. Do not represent all deployments/integrations as air-gapped.
12. **Codex integration is not applied.** `origin/qa/mcp-batch-12966f7` is available at `7f6d2f772ad4a9b55892e057bcef71cc88ddde95`; the patch is reviewed statically but not merged. A textual conflict exists in `src/app/page.tsx` and alarm/UI overlaps need semantic resolution. See `ARENA-CODEX-INTEGRATION-ANALYSIS.md`.

## Release gates still closed

- Current package and Tauri versions are 0.1.0.
- Version 1.0.0 is a proposed documentation target only; no version bump or tag.
- No GitHub Actions run, DMG, signing, notarization, release, publication, merge or push was performed.
- Full test/synthetic/build checks do not mark the Mac manual QA table PASS.
