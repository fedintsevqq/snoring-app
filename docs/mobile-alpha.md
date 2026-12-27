# Mobile development (Android / iOS)

**Development alpha, not a released product.** The mobile branch reuses the local frontend and history; it does not change the AST v6.2 checkpoint, thresholds or desktop release branch. Native microphone capture is explicitly started by the user. Native files are excluded from standard OS backups; on Android the generated app also disables automatic backup of the app data. Verify iOS WebView storage backup behavior on a device before public release. No account, external audio upload or cloud inference is provided. The first mobile candidate supports an explicit, foreground-only local analysis of imported audio using the same model-loading and tracking logic: packaged YAMNet by default, verified AST v6.2/Rhythm v7.2 when those optional assets are explicitly staged. Native background capture does not run inference, and mobile performance/accuracy have not yet been measured. The default bundled YAMNet assets are verified when building.

## Recording path

- Android: an activity-initiated microphone foreground service and visible Stop notification. Microphone and notification permissions are checked before capture; no automatic restart. The 12-hour cap prevents unbounded recording.
- iOS: native AVAudioSession with the audio background mode; interruptions end capture and preserve committed fragments. The actual locked-screen behavior needs device verification.
- Both platforms commit bounded, mono 16 kHz PCM16 WAV chunks (up to 60 seconds). The native plugin exposes only the current session, not arbitrary paths. A stopped or interrupted session remains on-device until imported; the local import writes and verifies each portion before requesting native deletion.
- Full-night recordings need approximately 115 MB/hour for PCM, plus temporary import storage. Reserve at least twice the expected recording size before an overnight trial. Post-recording analysis streams bounded PCM chunks, reports actual processing coverage, preserves source audio, supports cancellation, and never turns an interrupted capture into a complete night. The imported wall-clock alignment is approximate, so longitudinal physiological alignment is not claimed. A partner-mode session keeps speaker attribution unknown unless separately reviewed.

## Build locally

Install platform prerequisites from [Tauri](https://v2.tauri.app/start/prerequisites/). Java, Android SDK/NDK and Rust Android targets are required for Android. Xcode and Apple Rust targets are required for iOS. Never add signing credentials or recorded audio to Git.

```sh
npm ci
npm run build
node scripts/fetch-snore-model.mjs --verify-packaged
npm run tauri -- android init --ci
node scripts/mobile-android-manifest.mjs
npm run tauri -- android build --ci --debug --apk --target aarch64 --config src-tauri/security.generated.conf.json
```

On macOS, regenerate the iOS app using `npm run tauri -- ios init --ci`; use the official Xcode simulator workflow, or `npm run tauri -- ios dev` with the appropriate simulator. The CI job builds an unsigned simulator app, not an IPA for an iPhone. Use a disposable checkout when applying generated CSP using `node scripts/mobile-apply-csp.mjs ios`.

## Acceptance before public mobile release

1. Check permission denial/revocation, notification Stop, microphone interruption, low storage, app termination, UI reopening, recovery and no duplicate night on retry.
2. Test on a physical Android device and iPhone for 8 hours with the screen locked; compare native sample counts and time, battery drain, thermal behavior and audio integrity. A simulator and a green compile cannot establish these properties.
3. Measure on-device post-recording recognition (YAMNet first, then verified AST/Rhythm only if latency/memory/power meet targets). Validate progress, cancellation, offline availability, and the partial-recording semantics. Do not advertise validated detection or respiratory diagnosis without independent evidence.
4. Review the mobile storage/export path, permission copy, backup exclusions, platform privacy disclosures, accessibility and offline behavior. No App Store or Google Play publishing occurs in the development CI.
