# Native QA: visual proof is a separate release gate

A defect reproduced only in a native UI or native compositor stays open until it has been checked through the real native interaction. Unit tests, DOM geometry, browser WebKit/Chromium screenshots, and a successful CI build are supporting evidence, **not** a native visual pass. This applies to iOS/iPadOS, Android, native macOS/Windows/Linux, and native-specific dialogs/permissions. Keep a separate physical-device scope; a simulator/emulator never implies a physical-device, overnight recording, clinical, or store-signing pass.

## Exact artifact and privacy

- Record source commit SHA, workflow run/job, artifact ID, archive SHA-256, installed executable/APK hash and signing scope, simulator/device model, OS/runtime, logical and screenshot resolution. Verify that the installed executable/APK matches the selected official artifact. If source changed, artifact is absent/cancelled, permissions are unavailable, or calibration cannot be verified, mark `BLOCKED` / `NOT TESTED`, not `PASS`.
- Reproduce the original failure on the exact baseline; preserve negative receipts, screenshots and failed tests. The candidate must use the same scenario, fixture, state, locale (RU and EN where those UIs are available), geometry and pixel criteria. Do not silently drop failures, substitute another artifact, tune thresholds to the candidate, or count a retry as erasing a failed attempt.
- Use only a dedicated synthetic QA profile and approved test scopes. Do not access user recordings, medical data, personal accounts, microphone, health APIs, Bluetooth, alarms, audio playback, system permissions or trust settings merely to prove a visual fix. No app deletion/reinstall destructive step, no release.

## P1 iOS status area (calibrated proof)

The original native keyboard/pan defect caused page text to paint under the system status clock, while browser mocks and functional Search tests passed. R2 (`80eeb0c`) had 3229 bright center pixels for question and 0 for glossary. R3 (`8aee68f`) had 3956 and 2603 on a same-artifact native retry; idle was 0. Both remained native visual failures. R4 changes the owning layer to a native UIKit host sibling, not another CSS coordinate hypothesis.

`tests/ios/Tests/StatusAreaProof.swift` is the required native visual + functional regression for the calibrated dedicated iPhone 16e portrait profile (390×844 pt, 1170×2532 px, Russian native application). Use an isolated simulator named `Xrapa QA…` containing exactly two synthetic recovered 61-second recordings. A profile identity skip or geometry failure is **not proof**. For other native resolutions/orientations, calibrate their independent status chrome exclusion regions against the baseline; never extrapolate from this one test.

Run only the specific read-only proof after verifying the exact artifact and installed executable. The broad smoke suite has other actions; do not run it incidentally.

```sh
cd tests/ios
xcodegen generate
xcodebuild -project XrapaQASmoke.xcodeproj -scheme XrapaUITests \
  -destination 'platform=iOS Simulator,id=DEDICATED_QA_UUID' \
  -parallel-testing-enabled NO \
  -resultBundlePath /path/to/unique-evidence.xcresult \
  -only-testing:XrapaUITests/StatusAreaProof/testVoxStatusAreaVisualAndSearch test
```

The test asserts actual native hit/focus, real Search action (not generic Return), local query result, clearing and keyboard dismissal, source disclaimer/citations, and both original synthetic histories. It captures the before, question-keyboard, question-idle, glossary-keyboard and glossary-idle screenshots; visual assertions are deferred until both interactions are captured. Pixel criterion: `min(R,G,B)>150` in center band x=230…899, y=20…119 must be **zero**; clock/icon controls x=80…224 and x=970…1119, y=45…94 must each contain ≥200 bright pixels so a blank or hidden system bar cannot pass. Inspect the screenshots visually as well, including whole field, touch target, content layout, no UI under the clock, no stale floating tab or unexplained paint gap. The mask must not hide the status bar or intercept touches. Additional orientation/layout/locale proofs are separate; an unsupported geometry is not a pass.

## Closing the work

A qualified report contains: exact evidence identities, baseline visual/functional failure, candidate screenshots/metric results, verified real interaction (including focus, scrolling, hit targets and positive controls), preserved fixture state, full source gates and platform-specific remaining limits. An independent reviewer must confirm the artifact and evidence before marking a native-only P1 fixed. A failed visual metric overrides a passing functional test. A source patch can be accepted as a **candidate** while native proof is still pending; the defect stays open. Do not publish a release as a consequence of this QA gate.
