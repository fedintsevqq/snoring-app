# Android Health Connect: local selected-night read

The Android adapter is read-only. Health Connect must be available (Android 9 / API 28+, supported Google Play services; Android 14+ system component, older versions use the Health Connect app). The application still supports API 26; an unavailable provider leaves audio recording and local JSON import intact. Watch vendors must actually synchronize supported records into Health Connect; the app does not directly connect to all watch brands or medical devices.

- `health_connect_status` only checks SDK availability; no grants, data read, or UI prompt.
- `read_health_connect` requires a confirmed selected-night epoch-ms range (maximum 24 hours), foreground activity, and platform read permissions. Blood pressure is a separately selected read permission; each measurement is a paired mmHg value, not an automatic ABPM session or diary entry.
- Permission status is rechecked after the system screen and before each bounded page. No health write permission, background/history permission, network transfer, underlying device/package identifiers, notes or session title is requested/exported by the adapter.
- HR, SpO₂, respiratory rate and BP are timestamped observations. Sleep stages are intervals clipped to the selected recording range, with a clipping flag. Absence of stages is not proof of wake/sleep. No Apple Breathing Disturbances equivalent is invented on Android, and no AHI or diagnostic inference is produced.
- Limits: 200 records/page, up to 25 pages and 5,000 samples/type, repeated-token guard, local timeout and explicit partial/truncated states. Empty or denied results do not replace previous data. Historical data beyond Health Connect's default permission history may not be readable; no permission for wider history is requested.
- SDK pinned to stable 1.1.0, min SDK 26, Android-only capability. Before release, complete Google Play health data declarations and privacy-policy review; verify on real devices, not merely an emulator.

## Device QA (synthetic/test accounts only)

1. API 26/27, emulator without provider, API 28–33 without Health Connect, and supported Android 14+: availability must be graceful, recording unaffected.
2. Open one selected completed night; verify no permission prompt before tapping sync. Deny all grants; no stored data changes. Grant selected metrics only; ensure partial preview, no BP permission without explicit selection.
3. Revoke a read permission while testing; no crash or background read. Close app during permission dialog/query; verify no persistence without explicit preview confirmation.
4. Insert synthetic data from a separate test producer, including times on both range boundaries, sleep segments crossing the range, repeated readings and many pages. Inspect exact range, duplicate handling, clipped stage flags, and bounded partial result.
5. Confirm preview/save only on that night, repeat sync, reject/cancel preview, delete the local import, re-open. Verify training package excludes all health records and health source provenance.
6. Verify real-device capability with a paired vendor app that writes Health Connect; do not treat missing records as normal health metrics.

Official references: [availability](https://developer.android.com/health-and-fitness/health-connect/availability), [setup](https://developer.android.com/health-and-fitness/health-connect/get-started), [sleep](https://developer.android.com/health-and-fitness/health-connect/experiences/sleep), [vitals](https://developer.android.com/health-and-fitness/health-connect/experiences/vitals), [stable SDK releases](https://developer.android.com/jetpack/androidx/releases/health-connect).
