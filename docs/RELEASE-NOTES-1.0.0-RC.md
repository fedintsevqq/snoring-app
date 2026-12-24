# Release notes draft — planned 1.0.0 RC

**Not shipped. Not a public announcement.** This document is a draft for future review; repository package/Tauri versions remain `0.1.0`, and no RC build/release was created.

## Candidate highlights (subject to actual QA)

- Local storage overview with measured per-night audio sizes, read-only diagnostic summaries, configurable estimate/forecast, filters/sorting, and audio-only cleanup that retains diary and analytics.
- Backup/restore and audio cleanup coordinated with local lease checks; add-only restore protects existing entries.
- Optional dark night screen, UI control lock, off-by-default duration/local-time/alarm auto-stop, opt-in weekday reminders, and an informational before-bed readiness disclosure.
- Better touch targets, visible keyboard focus, reduced-motion handling, small-screen automation layouts, and Russian explanatory copy.
- Added stage-14/15 regression coverage, independent 383 named-case audit catalog, single-pass 10,000-record synthetic load smoke, and static Tauri/Mac handoff protocols.

## Important limitations

- Not a medical device or diagnostic service; sound labels do not prove snoring, cause, or absence.
- Auto-stop/reminders rely on browser/WebView scheduling and are not guaranteed during sleep, suspension, closed apps or power loss.
- Browser quota is not physical disk free space.
- ZIP is plaintext; SHA-256 is not encryption/authentication.
- No Mac native build, microphone/overnight/screen-reader QA, signing, notarization or release was performed. Public readiness requires completing the handoff gates and explicit release authorization.
