# v6 AST fine-tuning trainer

This package fine-tunes the top AST transformer layers on subject-isolated, five-second, mono/16 kHz labelled audio and exports a raw-waveform ONNX encoder plus its small JSON linear head. It contains code and manifest tooling only: **audio, PSG records, checkpoints, and trained weights are intentionally not included**. Keep those private/local and verify the licences for every dataset and pretrained checkpoint used.

## Local install and run (CPU, NVIDIA CUDA, or AMD ROCm)

Use Python 3.10–3.12 in a separate environment. Install the PyTorch build appropriate to your OS/GPU first. The standard CPU/NVIDIA example is:

```sh
python -m venv .venv-v6
# Linux/macOS: source .venv-v6/bin/activate
# Windows PowerShell: .venv-v6\Scripts\Activate.ps1
python -m pip install --upgrade pip
python -m pip install torch transformers soundfile scipy librosa onnx
```

For AMD GPUs on supported Linux distributions, install a **ROCm-enabled PyTorch wheel matching the locally installed ROCm version** using the official PyTorch ROCm installation selector; then install the remaining Python packages above. PyTorch ROCm exposes the `torch.cuda` device API, which this script detects. On unsupported hardware or if no accelerator is available, `--device auto` runs on CPU. `--device cuda` fails clearly when an accelerator is unavailable, while `--device cpu` forces CPU execution.

Prepare a local JSONL manifest whose `audio` paths resolve relative to the manifest directory. Required fields per row: `audio`, `source`, `subjectId`, and `label` (`snore` or non-snore). The bundled schema documents the contract. For this project, place the prepared v5 manifest at `training-data/approved/manifest-v5-clinical.jsonl` and its referenced audio files in the corresponding relative locations. If you have the prepared v4 and PSG-Audio v3 data, `prepare-v5-clinical-manifest.py` creates that combined manifest; the preparation script checks rights fields and reserves ESC-50 fold 3. The PSG archive/audio is not part of this ZIP.

Run from the app repository root:

```sh
python scripts/snore-training/train_v6_finetune.py \
  --manifest training-data/approved/manifest-v5-clinical.jsonl \
  --checkpoint MIT/ast-finetuned-audioset-10-10-0.4593 \
  --device auto \
  --output-onnx public/models/snore-ast-v6.onnx \
  --output-head public/models/snore-ast-v6-head.json \
  --report training-artifacts/snore-v6-report.json
```

The checkpoint must already be cached or be downloadable by Transformers. The script groups rows by `source + subjectId`, verifies group isolation, requires both labels in all three partitions, unfreezes the configured top AST layers, chooses the score threshold using validation only, and reports test metrics separately. It supports `--device auto|cpu|cuda`.

## App-side ONNX discovery

Copy the resulting pair into the app's static model folder, retaining these exact names:

- `public/models/snore-ast-v6.onnx`
- `public/models/snore-ast-v6-head.json`

At runtime they are served as `/models/snore-ast-v6.onnx` and `/models/snore-ast-v6-head.json`. The detector checks for both files and automatically selects the ONNX provider when both are present; otherwise it stays on bundled YAMNet + v4. The ONNX input is raw `float32` mono waveform `[1, 80000]` at 16 kHz; first output is the 768-dimensional CLS embedding (`embedding`), followed by classifier logits. If the static files are added after a production build, rebuild/redeploy the app so they are copied into its static assets. Remove both files to return to v4.

No accuracy target is guaranteed by fine-tuning. Validate the exported graph in target browsers, subject-held-out snore recall, representative speech/noise false-positive rates, event-level calibration, performance, and licences before distributing or enabling it. The app does not interpret respiratory acoustic patterns as a clinical diagnosis.

### Shipped v6 model smoke evaluation (negative-only holdout)

When the approved local ESC-50 checkout and the trained model files are present, run:

```sh
npm run model:eval:v6
```

The exhaustive evaluation may be slow on CPU. For a quicker stratified smoke run (for example, two deterministic hash-selected clips per category), run `AST_EVAL_PER_CATEGORY=2 npm run model:eval:v6` (PowerShell: `$env:AST_EVAL_PER_CATEGORY="2"; npm run model:eval:v6`). The evaluator checks that ESC-50 fold 3 is absent from `manifest-v5-clinical.jsonl`, evaluates the shipped ONNX model and its shipped threshold without tuning, and writes an ignored local report to `training-artifacts/snore-v6-esc50-fold3.json`. Fold 3 is negative-only here: this can estimate false-positive behavior on environmental sounds, but cannot measure recall, home-recording performance, or clinical accuracy. It is a smoke benchmark, not validation for diagnosis or product claims.
