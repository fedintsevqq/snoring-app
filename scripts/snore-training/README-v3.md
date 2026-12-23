# Reproducing snore head v3

All audio, manifests, reports, and model artifacts are under the existing ignored `training-data/` and `training-artifacts/` directories; no audio data is committed to Git. The v3 preparation script leaves `manifest-v2.jsonl` and the v1/v2 artifacts untouched.

```sh
python3 scripts/snore-training/prepare-v3-manifest.py
npm run train:snore -- --manifest training-data/approved/manifest-v3.jsonl \
  --output training-artifacts/approved-snore-head-v3.json \
  --report training-artifacts/approved-snore-report-v3.json \
  --seed 3 --max-per-source-label-split 2000

node --max-old-space-size=4096 node_modules/tsx/dist/cli.mjs \
  scripts/snore-training/evaluate-external.ts \
  training-data/external-test/kaggle-data \
  training-artifacts/approved-snore-head-v3.json \
  training-data/external-test/external-snoring-v3.json

node --max-old-space-size=4096 node_modules/tsx/dist/cli.mjs \
  scripts/snore-training/evaluate-esc50-false-positives.ts \
  training-data/external-test/esc50-repo \
  training-artifacts/approved-snore-head-v3.json \
  training-data/external-test/esc50-heldout-fold3-v3.json 3

node --max-old-space-size=4096 node_modules/tsx/dist/cli.mjs \
  scripts/snore-training/evaluate-speech-proxy.ts \
  training-data/approved/manifest-v3.jsonl \
  training-artifacts/approved-snore-head-v3.json \
  training-data/external-test/speech-proxy-v3.json
```

The preparer fetches only the 40 ESC-50 `snoring` files and the `yes`/`no` Speech Commands archives from pinned GitHub revisions when those files are absent. ESC-50 keeps whole-fold assignments (1/4/5 train, 2 validation, 3 test). The speech subset uses 900 one-second files per command, grouped by the corpus's pseudonymous filename speaker hash with no hash crossing train/validation/test. The mirror's LICENSE is CC BY 4.0; upstream audio rights are not independently verified beyond that source statement.

Speech Commands `yes`/`no` clips are a speech false-positive proxy only, not sleep-talking or conversational-speech validation. Because each recording has only one complete analysis window, the speech evaluator reports per-recording single-window false-positive fractions; it cannot estimate the app's two-consecutive-window event FPR. See `training-data/approved/v3-provenance.txt` and `training-data/external-test/v2-v3-comparison.json` for source/evaluation caveats and results.
