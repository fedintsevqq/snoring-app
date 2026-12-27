# Frozen AST temporal feature extraction (offline research)

**Not trained, not clinically validated.** The extractor is not app runtime,
does not download anything, does not update weights, and does not infer a
medical condition. It needs locally installed Python 3.11+, NumPy and ONNX
Runtime CPU. Synthetic tests exercise shape, masks, split isolation, pin checks
and compatibility with the read-only preparation script; actual ORT execution
and exact JS/CPU numerical parity on a known synthetic waveform still require
verification on the authorized Windows machine. No dependency installation
is performed by the script.

## Locked inputs

Run the clinical reference validator first (see
[temporal preparation](temporal-research-preparation.md)). Use only explicitly
authorized research recordings with expert reference and proven synchronization.
The manifest's `audioSha256` must hash the exact local PCM16 mono 16 kHz WAV
provided to the extractor, and its duration must match to the sample. For
converted inputs, obtain a separately verified clinical alignment/provenance
record and a new locked manifest; never silently relabel or replace hashes.

The selection plan is a separate private JSON, locked before extraction, with
all selected train/calibration/holdout IDs and exact nonoverlapping 60-second
starts on the 5-second grid; each block must be scorable and not truncate a
reference event. Example schema (IDs illustrative only):

```json
{
  "format": "snorvox-ast-extraction-plan-v1",
  "recordings": [
    {
      "recordingId": "train-001",
      "audioFile": "train-001.wav",
      "blockStartsSeconds": [0, 60]
    },
    {
      "recordingId": "cal-001",
      "audioFile": "cal-001.wav",
      "blockStartsSeconds": [0, 60]
    },
    {
      "recordingId": "hold-001",
      "audioFile": "hold-001.wav",
      "blockStartsSeconds": [0, 60]
    }
  ]
}
```

All files are direct basenames in an explicitly specified directory. Never
split a person, household or source audio across partitions. Holdout metadata
alone is permitted during fit preparation; the independent custodian must
control physical access to holdout WAVs/features and labels. Receipt checks bind
the full canonical clinical and plan metadata and feature checksums but are
not a signature or access control mechanism.

## Windows commands

From the repository, using the existing authorized local encoder/head assets
(names may differ by folder; exact SHA and size are enforced):

```powershell
$R = "E:/snore-v7/research"
$M = "E:/snore-v7"
python -c "import numpy, onnxruntime; print(numpy.__version__, onnxruntime.__version__)"
# Independent custodian only; separate machine/ACL or volume, not training operator.
python scripts/snore-training/extract_temporal_features.py --phase independent-holdout --clinical "$R/clinical-reference.json" --plan "$R/extraction-plan.json" --audio-dir "$R/heldout-wav" --encoder "$M/snore-ast-v6.2.onnx" --head "$M/snore-ast-v6.2-head.json" --output "$R/ast-temporal-holdout-001"
# Release only holdout-receipt.json to fit operator, NOT feature or audio files.
python scripts/snore-training/extract_temporal_features.py --phase fit --clinical "$R/clinical-reference.json" --plan "$R/extraction-plan.json" --audio-dir "$R/fit-wav" --encoder "$M/snore-ast-v6.2.onnx" --head "$M/snore-ast-v6.2-head.json" --holdout-receipt "$R/holdout-receipt.json" --output "$R/ast-temporal-fit-001"
python scripts/snore-training/prepare_temporal_research.py --clinical "$R/clinical-reference.json" --features "$R/ast-temporal-fit-001/ast-temporal-features.json" --feature-dir "$R/ast-temporal-fit-001"
```

Fit refuses a missing or stale receipt. It never opens the holdout WAV or
feature file. The independent phase never opens fit/calibration WAVs. The
output is a new research directory outside the repository/models/public and
audio roots; existing output is refused. No implicit training. On failure it
removes only output created by that invocation. Do not copy private audio,
embeddings or manifests to Git, shared logs or public CI artifacts.

## Feature contract

- AST ONNX SHA-256 `5ac2c04d5d3fecbaf4a38da9556f54ed7fa3d7df13d31a4d2946e0ea53d1e77c`, JSON head SHA-256 `47aeb0c175efd192342cac9f7997012bd2e8ba3b99b9d0233baaaf0064b68427`, both size-pinned. Run CPU ORT with verified immutable model bytes, two intra-op and one inter-op threads; memory usage of ORT is not yet measured.
- Direct PCM16 little endian divided by 32768, float32 waveform `[1,80000]`.
  Exact output float32 `embedding[1,768]` and `logits[1]`, all finite. No
  gain, padding, resampling, centroid normalization or recalibration. Score
  from sigmoid of ONNX logit clamped ±30 (production v6.2 path, not linear head).
- Each little-endian float32 NPY is `[blocks,12,776]`: raw 768 embedding,
  four values in preparation order `silence_before_s, delta_dbfs,
high_low_ratio, snore_probability`, then four masks in the same order.
  Fifty-millisecond envelope, causal prior block-local envelope p90×0.1
  silence cutoff (floor 1e-4); delta RMS relative to prior window, floor
  1e-8 and ±60 dB cap. First window silence/delta missing (zero values/masks).
  Hann-windowed exact-length FFT energy bands 80–500 Hz and 1000–4000 Hz,
  high/low ratio capped 1000, low energy floor 1e-8. Ratio and model
  probability observed for all full windows. This follows the live rhythm
  feature formulas but reorders values and adds explicit masks; it is not the
  existing deployed rhythm model input.
- One recording is streamed with one block at a time; NPY memory-mapped.
  WAV SHA and duration checked, full declared payload tail and each window
  checked, same input handle rehashed after extraction. No files outside the
  requested inputs/outputs are required. No identifying details printed.

Synthetic regression:

```powershell
python -B -m unittest discover -s tests/research -p "test_extract_temporal_features.py" -v
```

Clinical validity, real cohort access/consent, independent holdout evaluation,
and runtime parity must be separately established before future training or
product decisions.
