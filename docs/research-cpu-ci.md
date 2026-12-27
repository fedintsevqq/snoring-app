# Synthetic research CPU CI

This narrowly scoped CI job is separate from application builds, clinical validation, device QA and real Windows research. It uses only checked-in synthetic test fixtures, no real audio, personal data, datasets, model assets, credentials, GPU training, upload artifacts or release operations.

The job runs on the hosted Ubuntu 24.04 x64 runner with repository `contents: read` and no persisted checkout credentials. It accepts `main` and `feat/mobile-local` only, pins the official setup actions by full commit SHA, and installs locked npm dependencies without lifecycle scripts. Dependencies are explicitly pinned: Node 24.24.0 ([official archive](https://nodejs.org/en/download/archive/v24)), Python 3.11.18 ([Actions tool manifest](https://github.com/actions/python-versions/blob/main/versions-manifest.json)), NumPy 2.2.6 ([release notes](https://numpy.org/devdocs/release/2.2.6-notes.html)), PyTorch `2.9.1+cpu` ([official CPU wheel index](https://download.pytorch.org/whl/cpu/torch/), [installation documentation](https://pytorch.org/get-started/previous-versions/)). Wheel-only installation; `pip check`; assert expected versions and no CUDA/HIP runtime/device.

The TypeScript command is `npm run test:research`; the Python runner discovers `tests/research/test_*.py` and verifies the real CPU forward/backward and safe state-dict round-trip tests are both present. **Any failure, missing required test, or skipped Python test fails the CI job.** CPU smoke uses synthetic tensors and temporary in-memory test checkpoints, never the application's AST/Rhythm weights. A green run demonstrates only synthetic CPU runtime and test-contract coverage, not ROCm BF16, real data accuracy, clinical validity or release readiness.

Pushes to `feat/mobile-local` automatically run this synthetic job only when `.github/workflows/research-qa.yml`, `scripts/snore-training/**`, or `tests/research/**` changes. No other branch, ordinary application change, PR, schedule, or release triggers it. This permits testing the research branch without merging it into `main`. Once GitHub registers the workflow on the default branch, it can also be run manually using the Actions UI or the explicit branch command:

```bash
gh workflow run research-qa.yml --ref feat/mobile-local
```

A newly added workflow may not be manually dispatchable until it exists on the default branch; the scoped push trigger needs no default-branch merge. This document and workflow do not authorize altering `main`, starting an actual training run, publishing anything, or installing PyTorch on the user's Mac. Real training remains an explicit separate action on the authorized Windows/WSL2 computer after validating ROCm and the research inputs.
