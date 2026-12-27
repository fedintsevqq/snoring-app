# Local QA installation (not public distribution)

The local QA build is separate from signed releases and the installer workflow. It does not publish artifacts, request a developer certificate, notarize a macOS app, or alter OS trust settings. It uses the checked-out source and models already available locally. Missing optional models remain optional; the usual YAMNet fallback remains available. Do not copy model weights or personal recordings into a public QA artifact.

## Desktop build on the target OS

1. Use a clean checkout of the candidate revision and install its locked dependencies (`npm ci`). Install the normal Tauri v2 build prerequisites for that OS first.
2. From the repository root run:

   ```sh
   node scripts/qa-desktop-build.mjs
   ```

   This runs `npm run build`, preserves the generated CSP with its actual frontend script hashes, then builds native Tauri bundles without rebuilding the frontend. The script prints the Cargo bundle location. Build tools may need their normal dependency downloads if not already cached; there is no publish/upload action.

3. Keep the output on the local test machine. Test first launch, settings, permission handling, sleep prevention, recording, history, exports and offline operation with synthetic test data; the installer's existence alone does not establish application QA.

| Host                        | Bundle                                    | Local installation                                                                                                                                                                                                                                            |
| --------------------------- | ----------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| macOS Apple Silicon / Intel | `.app`, local ad-hoc signed               | Launch `ХрапаНет QA.app` from Finder or copy it to `~/Applications/ХрапаНет QA.app`, never over the normal app. The builder runs strict deep `codesign` verification and confirms the signature is ad-hoc.                                                    |
| Windows x64                 | NSIS `.exe`, current-user installation    | Run the locally built installer as the test user; use its default per-user destination, not machine-wide installation. Local build avoids browser-download Mark-of-the-Web, but Windows trust policy or dependency provisioning can still block installation. |
| Linux x64                   | `.deb` and `.AppImage`, unsigned local QA | Run the AppImage as the test user after setting its executable bit; use the distro's standard package manager for the `.deb` if installation has been authorized. FUSE or system packages may be required.                                                    |

Unsupported host architectures fail rather than cross-compile silently. Build on each target OS: the script does not use another machine's signing identity. It intentionally produces no DMG/MSI/updater signature. On macOS, ad-hoc signing is not Developer ID distribution or notarization, and it does not guarantee Gatekeeper approval for a downloaded copy; on Windows, an unsigned NSIS installer does not establish a trusted publisher identity or SmartScreen reputation. Do not disable Gatekeeper/SmartScreen, bypass a denied installation, remove quarantine markers, or install a custom root certificate. If the device's policy rejects an artifact, use authorized local development tooling or arrange proper signing separately.

The desktop overlay uses the distinct name `ХрапаНет QA` on macOS and Windows, ASCII `XrapaNet QA` on Linux (Debian package metadata requires ASCII), identifier `net.xrapa.hrapanet.qa`, and binary `xrapa-net-qa`, matching CI and keeping ordinary production data and the installer identity separate. Windows uses a per-user NSIS install with the QA product name/identifier; verify that its destination and uninstall entry are distinct before installing. Use a clean OS test account/profile or dedicated device for first-run tests or whenever the data path is uncertain. Never overwrite an existing production installation or delete existing user data merely to make a test pass. Mobile signing configurations may still use the normal app identifier; keep their test data on dedicated devices/simulators.

## iOS / Android

- **iOS Simulator:** build the Tauri/Xcode simulator target on macOS and install into a dedicated simulator. Simulator builds are not distributable IPA files and cannot be installed on a real iPhone. They cannot establish real hardware microphone or background-recording behavior.
- **Physical iPhone:** use an authorized Apple ID/Personal Team in Xcode and select the connected development device. Personal Team signing has development-only limitations, including short-lived provisioning, restricted capabilities, and device/account constraints. It is not App Store/TestFlight distribution; do not purchase a membership or change trust policy as part of this QA setup. If provisioning or capability checks fail, record a device blocker separately.
- **Android:** use the debug QA APK built by the Android workflow/tooling. On a dedicated development device/emulator, use Android Studio or `adb install` with developer debugging explicitly authorized. Reinstallation/upgrade requires the same stable QA debug signing key; CI must store it as an approved restricted secret rather than publish the keystore. Never reuse the production release key for debug QA. A debug APK is not a Play-signed release. Record first-install, update, and permission behavior separately.

## Evidence

Keep build logs, artifact hashes, platform/architecture, candidate commit, signatures (local ad-hoc/unsigned), installation and launch observations, and synthetic test results. Never claim an installation or release gate passed when only the build ran. Real device, distribution signing, notarization and store submission remain separate gates.
