# Temporal-head research preparation (not a clinical model)

**Status: preparation and trainer control policies verified on synthetic fixtures; actual PyTorch training has not run.** The current Mac has NumPy but no PyTorch; no dependencies, models, personal audio or medical records were downloaded. Training is a separate explicit CLI and refuses missing runtime or invalid inputs. No APK, production checkpoint or `public/models` is written.

## Input and command

Follow [the pinned AST extraction flow](ast-temporal-feature-extraction.md) first: an independent holdout custodian releases only the holdout receipt, not holdout audio/feature files. The fit-phase extractor writes the manifest and train/calibration arrays together in `E:/snore-v7/research/ast-temporal-fit-001/` (WSL2: `/mnt/e/snore-v7/research/ast-temporal-fit-001/`). The commands below consume exactly that output.

Run the independent clinical-reference manifest validator first. It checks declared physiological ground truth and split integrity; validation is not proof of actual consent or clinical data quality. The temporal preparation only accepts referenced, expert-scored PSG/HSAT records with active research authorization, rights clearance, complete annotations and measured clock alignment residual ≤1 second. It rejects weak audio-only/self-reported labels as apnea/hypopnea truth. Participants, households and audio checksums must not cross train/calibration/holdout. Lock splits before window extraction. Use pseudonymous IDs and keep private manifests on the authorized local research volume.

```powershell
node node_modules/tsx/dist/cli.mjs scripts/snore-training/clinical-reference-cli.ts validate E:/snore-v7/research/clinical-reference.json
python scripts/snore-training/prepare_temporal_research.py --clinical E:/snore-v7/research/clinical-reference.json --features E:/snore-v7/research/ast-temporal-fit-001/ast-temporal-features.json --feature-dir E:/snore-v7/research/ast-temporal-fit-001
```

The feature manifest `format` is `snorvox-ast-temporal-features-v1`; set `astSha256` to `5ac2c04d5d3fecbaf4a38da9556f54ed7fa3d7df13d31a4d2946e0ea53d1e77c` (exact AST v6.2 ONNX pin). The feature extractor must itself verify the original artifact, frontend preprocessing and exact output tensor; the preparation checks declared provenance and file SHA, not actual inference provenance. No reconstruction of missing data.

- `windowSeconds: 5`, `windowsPerBlock: 12`.
- `physicalFields: []` or `["silence_before_s", "delta_dbfs", "high_low_ratio", "snore_probability"]` in this exact order. For each optional field, append four binary masks after four values: 1 = observed, 0 = unavailable; unavailable values must be exactly zero. Do not manufacture a physiological value or assume zero means silence when missing.
- `recordings`: entries with `recordingId`, direct basename `file` ending `.npy`, its `sha256`, and increasing, non-overlapping `blockStartsSeconds` aligned to 5 seconds. Each block contains 12 consecutive windows; an input is a read-only float32 little-endian `.npy` shaped `[number_of_blocks,12,768]` (or `[number_of_blocks,12,776]` with physical values/masks). No pickle or arbitrary file paths. Holdout metadata is checked for leakage, but the holdout feature file is **never opened** by preparation. Train/calibration files are individually bounded and memory-mapped. Require both classes in train and calibration; derived positive labels are 5-second windows overlapping reviewed apnea/hypopnea intervals. They are research event-overlap targets, not clinical event durations or a diagnosis.

The command prints aggregate counts and input manifest SHA-256, not participant IDs or raw samples. It refuses overlapping blocks, unscorable windows or a reference event only partly included in selected blocks. The calibration helper uses a fixed threshold grid (0.05 to 0.95), groups adjacent positive windows without bridging gaps, matches each reference interval at most once with temporal intersection-over-union ≥0.30 (rejecting degenerate overlong positive runs), and selects best sensitivity subject to a predeclared minimum precision and maximum false predicted runs per **analyzed** hour. No holdout tuning. This overlap proxy is not the independent clinical-reference event evaluation and does not report AHI/REI.

## Windows / WSL2 training runner (experimental, runtime validation pending)

After the preparation command succeeds and only on an authorized local research volume, run the new trainer. The output parent must already exist, must resolve directly (no links), and be outside the application repository and any `public` / `models` directories; the final `temporal-head-*` directory must not exist. Set precision and false-event limits **before** fitting. Example experimental acceptance constraints (not clinical targets):

```bash
# WSL2, only with a compatible AMD ROCm PyTorch installation
python scripts/snore-training/train_temporal_research.py --train-research --clinical /mnt/e/snore-v7/research/clinical-reference.json --features /mnt/e/snore-v7/research/ast-temporal-fit-001/ast-temporal-features.json --feature-dir /mnt/e/snore-v7/research/ast-temporal-fit-001 --output /mnt/e/snore-v7/research/temporal-head-research-001 --device rocm --min-precision 0.90 --max-false-events-per-hour 1 --epochs 15 --batch-size 16
```

Native Windows CPU mode uses the same arguments with `E:/...` paths and `--device cpu`; a failed HIP/BF16 capability or deterministic operation is not silently downgraded. First run a **synthetic fixture** smoke test with `--device cpu --epochs 1 --batch-size 2` and a new test output. The code only saves a checkpoint if the calibration proxy passes; `REJECTED_CALIBRATION` means no checkpoint written. Before real research, verify both CPU forward/backward and target ROCm/BF16 training and repeatability.

1. Confirm ROCm device support and actual PyTorch runtime against AMD documentation on the authorized Windows/WSL environment; RX 7700 XT BF16 is not assumed to be available on every installation. CPU training of the small head is acceptable. No new dependency installation during preparation. Record Python/NumPy/PyTorch/ROCm versions, device, deterministic seed `20261227`, train/validation manifest SHAs and extractor version. Set random, NumPy and torch seeds, use deterministic algorithms; BF16 numerical parity and unsupported-operation fallback need separate validation.
2. The separate explicit `--train-research` trainer requires a **new output directory** `E:/snore-v7/research/temporal-head-<run-id>/` outside application/model paths. Refuse existing directories, ambiguous paths/symlinks and production name collisions. Freeze AST v6.2, never load trainable AST weights or change detector thresholds. Train only on `train` blocks, standardize optional physical features from observed train values only; keep missing masks. Implemented small projection `768(+8)→64`, positional embeddings for 12 timesteps, two small temporal Transformer blocks, scalar logit per 5-second window. Fit weighted BCE from train class counts only. Fixed epochs: validation is not used for model selection. A 60-second head is for offline selected-night research, not continuous live diagnosis.
3. The trainer freezes head after fit and calibrates threshold using calibration blocks only, with precision and false-event/hour limits agreed in advance. If no threshold passes, reject candidate. Record calibration coverage and seed; output immutable weights, architecture, normalization/missing schema, threshold, provenance and SHA-256 sidecars. Do not call these a production model or guarantee improved accuracy. The checkpoint is CPU FP32 state_dict, not ONNX. Separate export requires checker and numerical parity; never overwrite `snore-rhythm-v7.2.onnx` or any `public/models` asset.
4. Independent evaluator receives frozen threshold and candidate predictions on holdout after training/calibration locked. Keep PSG/HSAT distinction, measured sleep vs recording time, confidence intervals, false alarms, calibration and reference coverage; no selection on holdout or relabeling missing events as negatives. Any future product decision requires independent validation and approval, not this preparation.

Synthetic test command (NumPy required):

```bash
PYTHONDONTWRITEBYTECODE=1 python3 -m unittest discover -s tests/research -p 'test_*temporal_research.py' -v
```

No diagnosis, treatment, clinical claims, or model publication follows from these checks.
