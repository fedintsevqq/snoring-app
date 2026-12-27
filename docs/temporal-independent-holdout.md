# Independent temporal holdout inference (research only)

The train script emits a small **binary** temporal head trained on pooled
apnea/hypopnea-overlap labels. It does not distinguish an apnea from a hypopnea,
measure airflow or estimate clinical AHI. Independent evaluation uses explicit
`respiratory` predicted intervals, matching either reviewed reference type once.
No model weights, threshold or application changes are made by this procedure.

## Freeze before the independent custodian opens holdout

Follow [clinical reference protocol](clinical-apnea-research-protocol.md),
[feature extraction](ast-temporal-feature-extraction.md) and
[temporal trainer](temporal-research-preparation.md). The custodian verifies
consents, isolation, physiological reference and source hashes. Preserve the
original clinical manifest, fit-phase feature manifest, independent receipt,
trained `head.pt`, `research.json` and `SHA256SUMS`. Before holdout scoring,
freeze externally (for example, in a dated read-only research record):

- SHA-256 of exact trained `research.json` and `head.pt`.
- SHA-256 of the fixed evaluation JSON. Example **research** protocol, not a
  clinical standard: `{"toleranceSeconds":5,"negativeWindowSeconds":15}`.
  Do not tune tolerance, false-positive denominator or threshold on holdout.
- Exact approved code version and extraction/annotation protocol.

On Windows the custodian can use `Get-FileHash -Algorithm SHA256 <path>` at the
freeze step; the output hashes are supplied explicitly. Do not compute new pins
after inspecting holdout results or trust a sidecar alone. The infer adapter
checks the frozen metadata and weight bytes against those pins, and verifies
the holdout receipt's exact selected rows, file SHA and provenance against the
fit manifest frozen by the trainer. The adapter opens **only holdout feature
arrays**, never train/calibration feature arrays or raw audio. It reads reference
metadata for coverage and identity preflight, not as model input; scoring is
separate. These checks do not prove the real-world custodian process was
independent.

A full clinical evaluation requires the 60-second blocks to cover every
prespecified scorable interval of every gold holdout recording. The adapter
rejects omitted recordings and partial coverage. If only complete 60-second
blocks can be used, determine these scoring intervals **before** extraction and
training with the custodian, never after predictions. Do not count unobserved
time as a negative.

## Commands on authorized Windows / WSL host

Use the CPU PyTorch environment after a synthetic runtime smoke test; the
adapter reads a bounded immutable byte copy of the explicitly pinned checkpoint,
calls `torch.load(..., map_location="cpu", weights_only=True)` with no unsafe
fallback, checks exact float32 finite state tensors and loads strictly with the
original architecture. FP32 CPU inference uses frozen training-only
normalization and the calibration threshold as written. Each contiguous run
of positive 5-second windows becomes a pooled predicted interval; disjoint
blocks do not join across gaps. The model produces no new calibration.

The following PowerShell command uses example paths. Replace placeholders with
the **previously frozen** SHA-256 values (not literal angle brackets):

```powershell
python scripts/snore-training/infer_temporal_holdout.py --infer-holdout --clinical E:/snore-v7/research/clinical-reference.json --features E:/snore-v7/research/ast-temporal-fit-001/ast-temporal-features.json --holdout-receipt E:/snore-v7/research/ast-temporal-holdout-001/holdout-receipt.json --holdout-dir E:/snore-v7/research/ast-temporal-holdout-001 --candidate-dir E:/snore-v7/research/temporal-head-research-001 --protocol E:/snore-v7/research/holdout-protocol.json --research-sha256 <frozen-research-sha> --weights-sha256 <frozen-weights-sha> --protocol-sha256 <frozen-protocol-sha> --output E:/snore-v7/research/temporal-holdout-001.json
node --import tsx scripts/snore-training/clinical-reference-cli.ts evaluate E:/snore-v7/research/clinical-reference.json E:/snore-v7/research/temporal-holdout-001.json E:/snore-v7/research/holdout-protocol.json
```

For WSL use `/mnt/e/...` paths. The prediction JSON must be a **new** file in an
existing private local directory outside the application/model directories;
nothing is overwritten. It contains pseudonymous recording IDs, analyzed
intervals, predicted pooled respiratory events, candidate SHA, threshold and
exact research, clinical, extraction, receipt and protocol SHAs. The evaluator
binds clinical and protocol byte hashes and returns one-to-one counts, pooled
sensitivity, precision, false-positive events per scorable hour and
negative-window FPR. In pooled mode reference AHI is also omitted as a value
(null). Existing typed evaluator mode remains supported for a future model that
actually has subtype outputs. These are descriptive research metrics; no
subtype performance, candidate AHI, clinical efficacy or release approval.

Keep all manifests, predictions, clinical and audio files private; synthetic
fixtures only in Git. Neither the adapter nor evaluator publishes results.
The independent holdout result is not used to select, tune or retrain this
candidate. If changes are needed after viewing it, reserve a new external
holdout before testing a new candidate.

## Verification status

```sh
PYTHONDONTWRITEBYTECODE=1 python3 -m unittest discover -s tests/research -p 'test_infer_temporal_holdout.py' -v
node --import tsx --test tests/research/clinical-*.test.ts
```

The Python unit tests use synthetic metadata, NumPy features, and a mocked
checkpoint loader/inference callback to prove policy and prediction assembly.
A conditional real CPU PyTorch checkpoint roundtrip is skipped where PyTorch
is unavailable. Run it on the authorized host before inference on actual data.
No real holdout predictions or clinical benchmarks have been run.
