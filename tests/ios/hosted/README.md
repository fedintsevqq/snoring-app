# Hosted native keyboard/status proof (fixed candidate)

Restricted hosted QA draft only; no release or model training. The artifact is pinned to source
commit `d713811d5998735d54426d14d5b99badd7d842f4`, successful Mobile run
`52214705221`, unsigned simulator artifact `18018371568`, archive SHA-256
`89f245e045abfdcdddc1b4ba85dd4999ac7f6891a22efd35464317757f15d243`.
The artifact expires 2027-01-04; never substitute a newer build silently.

The job requires a fresh Apple Silicon GitHub-hosted macOS runner with an explicit
available **iOS 26.2** runtime and iPhone 16e simulator device type.
The original hosted run 52219611710 requested iOS 26.3.1 and stopped before
creating a simulator: the exact runner image did not include that runtime.
[Its official inventory](https://github.com/actions/runner-images/blob/macos-26-arm64/20261215.0569/images/macos/macos-26-arm64-Readme.md)
lists iOS 26.2 with iPhone 16e. This is a separate supported OS profile, not
a retest of iOS 26.3.1. No automatic alternative selection is permitted.
Availability is captured even if the required runtime is absent. The original
XCUITest proof/Smoke/project files are byte-pinned by Git blob hash. No native
application files, models or existing workflows are changed. Only exact synthetic
zero-PCM 60+1.3-second interrupted sessions are imported. Neither recording nor
analysis, playback, alarm, Health permissions or real user data is used.

Evidence includes exact source artifact/run metadata, executable SHA, runtime,
created simulator ID, fixture notes, XCUITest log and XCResult (including images).
Extracted and actually installed executable identity and SHA-256 must match before
launch; safe Unicode basenames are accepted (including `ХрапаНет`).
No success if either test is skipped, a runtime/device is unavailable, the actual
landscape software keyboard disappears, nav is not absent/restored, or the calibrated
status center/clock/icon proof fails. A failed stage ends the workflow; diagnostics
are always retained if produced. Only the newly created simulator is shut down/deleted.

Local validation from repo root: `bash -n tests/ios/hosted/fetch-candidate.sh && bash -n tests/ios/hosted/run-proof.sh`; `(cd tests/ios/hosted && python3 -m unittest -v
 test_fixture.py)`. Native commands, Swift compile, simulator runtime and artifact
extraction have not been executed in this draft. GitHub manual dispatch requires the
workflow to be present on the default branch. The alternative restricted `push`
trigger runs only on `feat/mobile-local` and only when this workflow or the pinned
QA marker `trigger-d713811.json` changes. Unrelated pushes do not start this proof.
The existing Mobile CI also runs on any push to that branch; adding this proof does
not promise a single total CI run. The new proof does not trigger research training.
No merge to main, release, or dispatch is required to review the candidate.
