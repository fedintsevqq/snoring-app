# iOS simulator smoke

Run only on a dedicated test simulator, without a personal account or audio. These XCUITests were executed on iPhone 17/iOS 26.3.1 with the locally installed Tauri debug app.

1. For the fresh onboarding test, install the app on a separate clean simulator, then run only `-only-testing:XrapaUITests/Smoke/testFreshOnboarding`. For the two seeded-night tests, finish/skip onboarding before preparing the fixture.
2. Install the local `net.xrapa.hrapanet` app on a fresh Simulator, finish/skip onboarding. Do not start the microphone.
3. Prepare a dedicated synthetic 61.3-second PCM16/16 kHz WAV fixture with several loud peaks, using the native NightRecorder recovery protocol. Save it before running tests; it must be the newest (ideally only) history row. No real recording is required.
4. Run `cd tests/ios && xcodegen generate && xcodebuild -project XrapaQASmoke.xcodeproj -scheme XrapaUITests -destination "platform=iOS Simulator,id=SIMULATOR_UUID" -parallel-testing-enabled NO -only-testing:XrapaUITests/Smoke/testMobileTabsAndJournal -only-testing:XrapaUITests/Smoke/testSyntheticPeaksPlayback test`.

Tests verify five tabs, diary factor toggle/save/relaunch, and peak tap/play/stop. The diary test writes only to the fixture. The app is the preinstalled test target, not a new debug entrypoint. Ignore generated Xcode project and XCResult artifacts.
