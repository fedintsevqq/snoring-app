# Android smoke QA (dedicated emulator only)

The harness uses Python 3.10+ standard library and the installed Android SDK's
`adb`. It does not install or launch an APK, start the emulator, read recordings,
record sound, grant microphone permissions, change settings, reset the app or
delete data. It only navigates and toggles Vox's explanatory disclosure.

## Preconditions

1. Boot the dedicated ARM64 AVD named **Xrapa-QA-ARM64** and install the intended
   APK separately. Open ХрапаНет on the emulator.
2. Use a **synthetic, empty local profile with no personal data or recordings**
   and no active night recording. Manually tap «Пропустить» in onboarding if
   needed and wait for the five tabs. Some Android WebView builds expose a blank
   onboarding AX tree; the harness fails explicitly rather than guesses a tap.
3. Get the explicit emulator serial using `adb devices`. The harness refuses a
   physical serial and independently checks the AVD name and qemu property
   before any UI input/evidence.

```sh
# Set the serial from adb devices; don't assume emulator-5554 is yours.
python3 tests/android/smoke.py --serial emulator-5554 --synthetic-empty-profile
```

Optionally specify `--adb /path/to/adb`. No nondefault device or AVD may be used.

## Journey & evidence

- Verify the five named tabs and their geometry, including system bar exclusion
  from actual AX `android:id/navigationBarBackground` and
  `android:id/statusBarBackground` if present. Missing bar nodes are explicitly
  listed in JSON as unobserved; their bounds are not fabricated.
- Navigate to History and verify the empty nights state without opening records.
- Navigate to Record and assert the enabled start button exists, **without
  tapping it**.
- Navigate to Trends, Settings and Today; verify the actual page header, not just
  the tab label.
- Scroll within the observed safe bounds, inspect Vox's open and closed
  disclosure and empty-state/medical disclaimer, then leave it closed.

Evidence is placed in a new ignored `.qa/android-smoke/<timestamp>-<id>/`
directory, containing a JSON per-step verdict plus AX XML and PNG snapshots;
there is an additional expanded Vox capture. Failures stop the journey; remaining
steps are SKIPPED and exit code is nonzero. An inaccessible/ambiguous/overlapping
control is a failure. The previous 39888e5 Android snapshot exposed an overlap
between navigation tabs and the system navigation bar: the test intentionally
rejects this rather than tapping guessed coordinates.

## Offline parser tests

```sh
PYTHONDONTWRITEBYTECODE=1 python3 -m unittest discover -s tests/android -p 'test_smoke.py'
```

No UI, adb, networking or emulator is used by these tests. The smoke journey
does not establish microphone behavior, background recording, permissions,
medical accuracy, exports, physical-device battery performance, visual contrast,
or full QA coverage; those require separate authorized tests.
