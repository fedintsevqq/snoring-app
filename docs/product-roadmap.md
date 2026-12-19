# Product roadmap decisions

This roadmap records the requested product direction and the limits that must remain visible while implementing it.

## Current release direction

- Mac is the first target. The main screen prioritizes starting a night and configuring an alarm before recording.
- The alarm supports multiple named weekly schedules, fixed time, a local experimental speaker/microphone reflection-based movement cue within a wake window, a quiet-window fallback, local sounds/custom audio, and optional stop-recording-at-wake. This estimates movement/wakefulness only; it does not determine sleep stages.
- Night results show candidate-event counts and a transparent share of recording time marked by the model. This is a personal acoustic trend measure, not an illness score and not comparable to competitors' proprietary scores.
- Journal events/factors and user-entered interventions are local observations, not causal treatment advice.
- QA MCP uses stdio, allowlisted test commands, isolated fixtures, and a redacted/bounded test report. It is not a remote-control API for real user data.

## Future work requiring separate design/validation

1. **Validated sleep-phase waking:** the current Mac motion proxy is not sleep-stage measurement. Access to Apple Health/Watch stages needs an iOS companion, explicit HealthKit permissions, a defined watch/phone-to-Mac data flow, missing-data fallback, battery/connectivity tests, and validation. Contactless sound/motion estimates also need real-device placement, calibration, interference, partner/pet, and overnight reliability studies before any stage-related claim.
2. **Opt-in sync:** current profile, audio, and alarm settings remain local. Cross-device sync needs a threat model, end-to-end encryption and key recovery, consent/retention/deletion design, and a server. No health/profile data is uploaded in the current release.
3. **Global localization:** extract all UI strings into locale catalogs, then add professionally reviewed English and locale-aware date/time/numbers. A partial translation toggle is intentionally not shipped because mixed-language screens would be confusing.
4. **Medical screening:** STOP-BANG, Epworth, BDI, or risk interpretations require proper attribution/licensing, clinician review, privacy consent, and careful screening-not-diagnosis language. Acoustic silence/snore events must not be presented as apnea events.
5. **Full E2E UI automation:** current QA MCP runs repository tests and build/lint checks locally. Browser-driven end-to-end tests/screenshots require a pinned browser/runtime and isolated disposable test profile; they must not touch real IndexedDB recordings.
6. **Reliability:** add alarm delivery / missed-alarm reporting tests for app suspension, system sleep, permission denial, audio output loss, daylight-saving transitions, and several overlapping schedules.
