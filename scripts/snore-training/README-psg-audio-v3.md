# PSG-Audio v3 (local, selective preparation)

The mirror is very large (reported around 985 GB); do **not** clone or snapshot the full repository. Review the dataset card and its license/terms first. A license notice is not proof that every source file or a derivative model is cleared for the intended use. The helper downloads only paths explicitly named in a local list and supports the Hugging Face cache's resumable file transfers.

## Selective EDF/RML download (MacBook)

Install the lightweight client; no ML framework is needed to list or download files. Set the token in a hidden shell prompt (do not put it in a command, file list, or Git):

```bash
python3 -m pip install --upgrade huggingface_hub
read -s "HF_TOKEN?Hugging Face token: "; echo; export HF_TOKEN

# Metadata/path inventory only; downloads no EDF/RML audio.
python3 scripts/snore-training/download_psg_audio_v3_files.py \
  --catalog-only training-data/psg-audio-v3-catalog.tsv

# Deterministic preview of a compact 20-subject sample.
python3 scripts/snore-training/download_psg_audio_v3_files.py \
  --sample-patients 20 --dry-run \
  --write-selection training-data/psg-audio-v3-selected.txt

# Inspect the printed IDs and list, then fetch only those EDF+RML/XML files.
python3 scripts/snore-training/download_psg_audio_v3_files.py \
  --files-list training-data/psg-audio-v3-selected.txt \
  --output training-data/psg-audio-v3
unset HF_TOKEN
```

`--sample-patients` groups exact EDF/RML paths by normalized filename stem. Verify the printed pairs match the mirror's naming before download; if not, use the catalogue and prepare an exact path list. Selection can be constrained with `--patient-ids training-data/approved-subject-stems.txt` (exact/prefix stems, one per line). The helper never clones the dataset, never prints the token, and caps automatic selection at 100 groups. `--files-list` contains one repository-relative path per line. The catalogue is a filename inventory, not an annotation decoder or a guarantee that selected files are usable.

## Curated segment export

`parse_alice_rml_to_tsv.py` parses common namespace-aware Alice Sleepware RML/XML scored-event records and writes the extractor-ready TSV. It maps explicitly named apnea/hypopnea events to `snore_label=other, respiratory_pattern=1`, snoring to `snore,1`, and sampled normal sleep to `other,0`. If RML has sleep-stage intervals, it samples sparse normal windows only inside non-wake stages and outside annotated events. If not, normal windows are omitted unless you explicitly provide the verified EDF duration plus `--assume-sleep-throughout`. Always inspect the resulting annotations; PSG event timing is a weak temporal proxy for microphone sound, not proof that the event is audible.

`channel_label` must exactly match an EDF signal label. Inspect labels before parsing (pick the microphone by label; do not guess channel numbers or substitute a derived snore sensor):

```bash
python3 - <<'PY'
import pyedflib
edf = pyedflib.EdfReader('training-data/psg-audio-v3/APNEA_EDF/<file>.edf')
try:
    print(*[f'{i}: {label}' for i, label in enumerate(edf.getSignalLabels())], sep='\n')
finally:
    edf.close()
PY
```

Generate the reviewed TSV (substitute exact local paths and the verified microphone label):

```bash
python3 scripts/snore-training/parse_alice_rml_to_tsv.py \
  --rml training-data/psg-audio-v3/APNEA_RML/<file>.rml \
  --edf APNEA_EDF/<file>.edf \
  --participant-id <pseudonymous-subject-stem> \
  --channel-label '<exact microphone label from EDF>' \
  --output training-data/psg-audio-v3-curated.tsv
# For additional subjects, use --append with the same output TSV.
# If RML uses absolute timestamps, also pass --recording-start 'YYYY-MM-DDTHH:MM:SS+00:00'.
# If no sleep stages are scored, reviewed duration + --assume-sleep-throughout explicitly enables sparse normal rows.
python3 scripts/snore-training/parse_alice_rml_to_tsv.py --help
```

Then inspect the generated TSV and manually verify event names and time alignment against the EDF before the downstream export. Only after review and rights approval, run the EDF segment exporter below.

Required TSV columns:

```text
edf  participant_id  channel_label  start_seconds  duration_seconds  snore_label  respiratory_pattern
```

Use tabs, not spaces. `edf` is relative to `--data-root`; `participant_id` is a stable pseudonymous participant/group key (not a name); `snore_label` is `snore`, `other`, or `uncertain`; `respiratory_pattern` is `1`, `0`, blank, or `unknown`. Optionally include `rml_event` for a source event label. The respiratory target is a research annotation associated with an acoustic segment, **not** a diagnosis of apnea/hypopnea.

Install the extraction-only dependencies and run:

```bash
python -m pip install numpy pyedflib scipy soundfile
python scripts/snore-training/prepare_psg_audio_v3_segments.py \
  --annotations training-data/psg-audio-v3-curated.tsv \
  --data-root training-data/psg-audio-v3 \
  --output training-data/psg-audio-v3-prepared \
  --window-seconds 5 --hop-seconds 2.5 \
  --license 'CC-BY-4.0 (verify against downloaded file/source)' \
  --rights-reference 'https://huggingface.co/datasets/Samuelsantos777/psg-audio-v3-unofficial-mirror' \
  --rights-cleared
```

Only pass `--rights-cleared` after independently checking the rights to train and distribute derived weights. The exporter writes mono 16 kHz PCM windows plus `manifest.jsonl`. It keeps the participant key in `subjectId` so downstream group splits can keep one participant together. The extra `auxiliaryTargets.respiratoryAcousticPattern` is preserved by the manifest reader. Default `--format v4` ignores that target; `--format v5-clinical` trains separate snore and respiratory-acoustic-pattern linear outputs over the same YAMNet embeddings.

To train a candidate (not automatically deployed), the curated manifest must contain both auxiliary classes in each participant-grouped train/validation/test split:

```bash
npm run train:snore -- \
  --manifest training-data/psg-audio-v3-prepared/manifest.jsonl \
  --output training-artifacts/snore-head-v5-clinical.json \
  --report training-artifacts/snore-head-v5-clinical-report.json \
  --format v5-clinical --seed 42 --max-negative-per-positive 3
```

If those independent split requirements are not met, training stops instead of silently substituting weak labels or leaking participants across splits. No v5 model is included in the app unless an operator trains it, reviews rights and metrics, and explicitly replaces the model asset.

### Important scientific limitation

AASM apnea/hypopnea scoring requires physiological evidence and duration criteria (including airflow changes; hypopnea also uses desaturation or arousal). This app has microphone audio only. Even when a PSG annotation is used to train an acoustic proxy, the app may describe only *audio patterns temporally associated with annotated events*; it must not claim clinical apnea/hypopnea detection, AHI, diagnosis, or rule-out. Preserve an independent external test set and participant grouping; do not report metrics until a trainer and evaluation have actually run.
