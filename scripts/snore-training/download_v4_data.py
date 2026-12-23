#!/usr/bin/env python3
"""Stream the v4 audio sources into git-ignored training-data/ directories.

Setup (in a local clone of this repository):
    python -m pip install datasets soundfile librosa huggingface_hub
    export HF_TOKEN='your-replacement-read-token'
    python scripts/snore-training/download_v4_data.py

Set HF_TOKEN in your local shell to a newly created read token. The script reads
only that environment variable, never prints it, and never writes it into the
repository. Unset it after the run. Only a bounded sample of audio is saved;
source files remain local and git-ignored.
"""
from __future__ import annotations

import argparse
import hashlib
import io
import json
import os
import re
import sys
from collections import Counter
from pathlib import Path, PurePosixPath
from typing import Any, Iterable

ROOT = Path(__file__).resolve().parents[2]
TRAINING_DATA = ROOT / "training-data"

DREAMCATCHER_ID = "THU-PI-Sensing/DreamCatcher"
EN_SPEECH_ID = "openslr/librispeech_asr"
RU_SPEECH_ID = "bond005/rulibrispeech"
DREAMCATCHER_LABELS = {"snore", "somniloquy", "cough", "breathe", "noise"}
# Soft per-label targets sum to 3,500. Rare event labels may have fewer rows;
# the script reports actual counts instead of fabricating or relabeling clips.
DREAMCATCHER_TARGETS = {
    "snore": 1_700,
    "somniloquy": 500,
    "cough": 100,
    "breathe": 600,
    "noise": 600,
}
SPEECH_SPLIT_TARGETS = {"train": 1_000, "validation": 250, "test": 250}
SAMPLE_RATE = 16_000
SPEECH_SECONDS = 5.0
SEED = 42
MAX_DREAMCATCHER_SCAN_PER_SPLIT = 20_000
SHUFFLE_BUFFER = 5_000


def require_dependencies():
    try:
        import librosa
        import numpy as np
        import soundfile as sf
        from datasets import load_dataset
    except ImportError as error:
        missing = error.name or "an audio/Hugging Face dependency"
        raise SystemExit(
            f"Missing {missing}. Install with: python -m pip install "
            "datasets soundfile librosa huggingface_hub"
        ) from error
    token = os.environ.get("HF_TOKEN")
    if not token:
        raise SystemExit(
            "HF_TOKEN is not set. Revoke any token pasted into chat, create a "
            "replacement read token, then export it in your local shell."
        )
    return load_dataset, token, librosa, np, sf


def parse_args():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--dreamcatcher-max-scan",
        type=int,
        default=MAX_DREAMCATCHER_SCAN_PER_SPLIT,
        help="maximum streamed rows to inspect in each DreamCatcher split",
    )
    parser.add_argument(
        "--speech-per-language",
        type=int,
        default=sum(SPEECH_SPLIT_TARGETS.values()),
        help="target number of five-second speech clips per language (default 1500)",
    )
    parser.add_argument("--seed", type=int, default=SEED)
    parser.add_argument(
        "--overwrite",
        action="store_true",
        help="replace generated manifests and selected WAV files",
    )
    return parser.parse_args()


def safe_component(value: Any, max_length: int = 100) -> str:
    text = re.sub(r"[^A-Za-z0-9._-]+", "_", str(value)).strip("._-")
    return (text or "recording")[:max_length]


def stable_fraction(seed: int, key: str) -> float:
    # Match scripts/snore-training/core.ts deterministicHash exactly, so its
    # splitForGroup() produces the same group assignment from manifest metadata.
    digest = hashlib.sha256(f"{seed}:{key}".encode("utf-8")).digest()
    return int.from_bytes(digest[:4], "big") / 2**32


def split_for_participant(seed: int, source: str, participant_id: str) -> str:
    value = stable_fraction(seed, f"{source}:{participant_id}")
    if value < 0.7:
        return "train"
    if value < 0.85:
        return "validation"
    return "test"


def recording_id_from_row(row: dict[str, Any]) -> str:
    for key in ("id", "audio_id", "audio_file", "audio_filepath", "file", "path"):
        value = row.get(key)
        if value is None:
            continue
        if isinstance(value, dict):
            value = value.get("path")
        if value:
            candidate = PurePosixPath(str(value).replace("\\", "/")).stem
            if candidate:
                return candidate
    raise ValueError("Dataset row has no stable source recording ID/path")


def speaker_id_from_row(row: dict[str, Any], corpus: str) -> str:
    """Return the dataset's ID, or derive a reader ID from its source path.

    No synthetic WAV name is accepted as a speaker ID. For Russian LibriSpeech,
    the original reader ID is the directory immediately below `audio/`.
    """
    for key in ("speaker_id", "client_id", "user_id", "speaker"):
        value = row.get(key)
        if value is not None and str(value).strip():
            return str(value).strip()
    for key in ("audio_filepath", "file", "path", "audio_file"):
        value = row.get(key)
        if isinstance(value, dict):
            value = value.get("path")
        if not value:
            continue
        parts = [part for part in re.split(r"[/\\]+", str(value)) if part]
        for index, part in enumerate(parts[:-1]):
            if part.lower() == "audio" and index + 1 < len(parts) - 1:
                return parts[index + 1]
        stem = PurePosixPath(str(value).replace("\\", "/")).stem
        # LibriSpeech IDs have the real reader/chapter/utterance tuple.
        match = re.match(r"^(\d+)-\d+-\d+$", stem)
        if match:
            return match.group(1)
    raise ValueError(
        f"{corpus} row lacks speaker_id and no source reader directory could be parsed; "
        "refusing to invent a speaker ID"
    )


def label_name(dataset: Any, value: Any) -> str:
    if isinstance(value, dict):
        value = value.get("label", value.get("name", value))
    if isinstance(value, int):
        feature = getattr(dataset, "features", {}).get("label")
        int2str = getattr(feature, "int2str", None)
        if callable(int2str):
            value = int2str(value)
    return str(value).strip().lower()


def audio_to_array(payload: Any, default_rate: int, np, sf):
    if isinstance(payload, dict):
        rate = int(payload.get("sampling_rate") or default_rate)
        if payload.get("array") is not None:
            samples = np.asarray(payload["array"], dtype=np.float32)
        elif payload.get("bytes") is not None:
            samples, rate = sf.read(
                io.BytesIO(payload["bytes"]), dtype="float32", always_2d=False
            )
        elif payload.get("path") and Path(payload["path"]).is_file():
            samples, rate = sf.read(
                payload["path"], dtype="float32", always_2d=False
            )
        else:
            raise ValueError("Audio field has no decoded samples, bytes, or local path")
    elif isinstance(payload, (bytes, bytearray, memoryview)):
        samples, rate = sf.read(
            io.BytesIO(bytes(payload)), dtype="float32", always_2d=False
        )
    elif isinstance(payload, (str, Path)) and Path(payload).is_file():
        samples, rate = sf.read(payload, dtype="float32", always_2d=False)
    else:
        raise ValueError(f"Unsupported audio payload: {type(payload).__name__}")
    samples = np.asarray(samples, dtype=np.float32)
    if samples.ndim == 2 and samples.shape[0] <= 8 and samples.shape[1] > samples.shape[0]:
        # Hugging Face Audio arrays are normally frames x channels; tolerate
        # channel-first arrays from other audio decoders as well.
        samples = samples.T
    return samples, int(rate)


def resample(samples, source_rate: int, target_rate: int, librosa, np):
    if source_rate == target_rate:
        return np.asarray(samples, dtype=np.float32)
    return librosa.resample(
        np.asarray(samples, dtype=np.float32),
        orig_sr=source_rate,
        target_sr=target_rate,
        axis=0,
    ).astype(np.float32, copy=False)


def mono(samples, np):
    if samples.ndim == 1:
        return samples
    if samples.ndim == 2:
        return samples.mean(axis=1, dtype=np.float32)
    raise ValueError(f"Expected mono/stereo audio array; got shape {samples.shape}")


def split_from_dataset_name(name: str) -> str | None:
    normalized = name.lower().replace("-", ".").replace("_", ".")
    if "test" in normalized:
        return "test"
    if "validation" in normalized or "valid" in normalized or "dev" in normalized:
        return "validation"
    if "train" in normalized:
        return "train"
    return None


def choose_speech_split_keys(dataset_dict: Any, language: str) -> dict[str, str]:
    keys = list(dataset_dict.keys())
    selected: dict[str, str] = {}
    for target in ("train", "validation", "test"):
        candidates = [key for key in keys if split_from_dataset_name(str(key)) == target]
        if target == "train" and language == "en":
            clean_100 = [key for key in candidates if "100" in str(key)]
            if clean_100:
                candidates = clean_100
        if candidates:
            selected[target] = str(sorted(candidates, key=str)[0])
    missing = {"train", "validation", "test"} - set(selected)
    if missing:
        raise RuntimeError(
            f"{language} speech dataset has no official split(s) {sorted(missing)}; "
            "cannot produce a leakage-safe held-out speech set"
        )
    return selected


def find_audio_field(row: dict[str, Any], expected: tuple[str, ...]):
    for field in expected:
        if row.get(field) is not None:
            return field, row[field]
    raise ValueError(f"No audio field found; tried {', '.join(expected)}")


def append_jsonl(stream, row: dict[str, Any]):
    stream.write(json.dumps(row, ensure_ascii=False) + "\n")
    stream.flush()


def download_dreamcatcher(
    load_dataset,
    token: str,
    args,
    librosa,
    np,
    sf,
) -> Counter:
    output_root = TRAINING_DATA / "dreamcatcher"
    audio_root = output_root / "audio"
    audio_root.mkdir(parents=True, exist_ok=True)
    manifest_path = output_root / "manifest-v4-download.jsonl"
    if manifest_path.exists() and not args.overwrite:
        raise SystemExit(
            f"{manifest_path} already exists; move it aside or pass --overwrite"
        )
    if args.overwrite:
        manifest_path.unlink(missing_ok=True)
    counts: Counter = Counter()
    groups: dict[str, str] = {}
    seen_recordings: set[str] = set()

    try:
        dataset_dict = load_dataset(
            DREAMCATCHER_ID, streaming=True, token=token
        )
    except Exception as error:
        raise RuntimeError(
            "Could not open DreamCatcher. Verify that the logged-in Hugging Face "
            "account accepted the dataset conditions and can access its audio-classification subset."
        ) from None

    split_items = list(dataset_dict.items()) if hasattr(dataset_dict, "items") else [("train", dataset_dict)]
    with manifest_path.open("a", encoding="utf-8", newline="") as manifest:
        for split_number, (source_split, stream) in enumerate(split_items):
            if hasattr(stream, "shuffle"):
                stream = stream.shuffle(
                    seed=args.seed + split_number,
                    buffer_size=SHUFFLE_BUFFER,
                )
            scanned = 0
            for row in stream:
                scanned += 1
                if scanned > args.dreamcatcher_max_scan:
                    break
                label = label_name(stream, row.get("label"))
                if label not in DREAMCATCHER_LABELS:
                    continue
                if counts[label] >= DREAMCATCHER_TARGETS[label]:
                    continue
                participant_id = row.get("user_id") or row.get("participant_id")
                if participant_id is None or not str(participant_id).strip():
                    raise ValueError(
                        "DreamCatcher row lacks user_id/participant_id; refusing to split by WAV name"
                    )
                participant_id = str(participant_id).strip()
                row_id = recording_id_from_row(row)
                source_key = f"dreamcatcher:{source_split}:{row_id}"
                if source_key in seen_recordings:
                    continue
                audio_field, payload = find_audio_field(row, ("audio_data", "audio"))
                samples, rate = audio_to_array(payload, 24_000, np, sf)
                # Keep DreamCatcher's dual-channel recording at its original rate.
                target_dir = audio_root / label / str(source_split)
                target_dir.mkdir(parents=True, exist_ok=True)
                filename = f"{safe_component(row_id)}.wav"
                destination = target_dir / filename
                sf.write(destination, samples, rate, subtype="PCM_16")
                assignment = split_for_participant(args.seed, DREAMCATCHER_ID, participant_id)
                group_key = f"DreamCatcher:{participant_id}"
                previous = groups.get(group_key)
                if previous is not None and previous != assignment:
                    raise RuntimeError(f"Participant grouping changed unexpectedly: {participant_id}")
                groups[group_key] = assignment
                seen_recordings.add(source_key)
                append_jsonl(
                    manifest,
                    {
                        "sourceKey": source_key,
                        "audio": destination.relative_to(output_root).as_posix(),
                        "label": "snore" if label == "snore" else "other",
                        "startSeconds": 0,
                        "eventLabel": label,
                        "subjectId": participant_id,
                        "participant_id": participant_id,
                        "source": DREAMCATCHER_ID,
                        "sourceSplit": str(source_split),
                        "split": assignment,
                        "sourceRecordingId": row_id,
                        "startTime": row.get("start_time"),
                        "endTime": row.get("end_time"),
                        "audioField": audio_field,
                        "sampleRate": rate,
                        "channels": 1 if samples.ndim == 1 else int(samples.shape[1]),
                        "sourceUrl": "https://huggingface.co/datasets/THU-PI-Sensing/DreamCatcher",
                        "license": "CC BY 4.0 per DreamCatcher dataset card; attribution required",
                        "rightsReference": "https://huggingface.co/datasets/THU-PI-Sensing/DreamCatcher",
                        "rightsCleared": True,
                        "annotation": "strong",
                    },
                )
                counts[label] += 1
                if sum(counts[label] for label in DREAMCATCHER_LABELS) >= sum(DREAMCATCHER_TARGETS.values()):
                    break
    print(
        "DreamCatcher saved by original event label:",
        json.dumps({label: counts[label] for label in sorted(DREAMCATCHER_LABELS)}),
    )
    if any(counts[label] < DREAMCATCHER_TARGETS[label] for label in DREAMCATCHER_LABELS):
        print(
            "Note: one or more rare labels did not reach their soft quota within the scan limit; "
            "actual counts are recorded in the manifest. Increase --dreamcatcher-max-scan if needed."
        )
    return counts


def iter_speech_rows(dataset, split_key: str, seed: int) -> Iterable[dict[str, Any]]:
    stream = dataset[split_key]
    if hasattr(stream, "shuffle"):
        stream = stream.shuffle(seed=seed, buffer_size=SHUFFLE_BUFFER)
    yield from stream


def download_language_speech(
    load_dataset,
    token: str,
    language: str,
    repo_id: str,
    config: str | None,
    args,
    librosa,
    np,
    sf,
) -> Counter:
    output_root = TRAINING_DATA / "speech-ru-en"
    audio_root = output_root / "audio" / language
    audio_root.mkdir(parents=True, exist_ok=True)
    manifest_path = output_root / f"manifest-v4-{language}.jsonl"
    if manifest_path.exists() and not args.overwrite:
        raise SystemExit(
            f"{manifest_path} already exists; move it aside or pass --overwrite"
        )
    if args.overwrite:
        manifest_path.unlink(missing_ok=True)

    try:
        if config:
            dataset_dict = load_dataset(
                repo_id, config, streaming=True, token=token
            )
        else:
            dataset_dict = load_dataset(repo_id, streaming=True, token=token)
    except Exception:
        raise RuntimeError(
            f"Could not open {repo_id}; confirm the dataset ID, license, and Hugging Face access"
        ) from None
    split_keys = choose_speech_split_keys(dataset_dict, language)
    split_counts: Counter = Counter()
    actual_split_counts: Counter = Counter()
    seen_speakers: dict[str, str] = {}
    skipped = Counter()
    target_total = args.speech_per_language
    default_targets = dict(SPEECH_SPLIT_TARGETS)
    if target_total != sum(default_targets.values()):
        train = round(target_total * 0.7)
        validation = round(target_total * 0.15)
        default_targets = {
            "train": train,
            "validation": validation,
            "test": target_total - train - validation,
        }

    with manifest_path.open("a", encoding="utf-8", newline="") as manifest:
        for split_index, split in enumerate(("train", "validation", "test")):
            wanted = default_targets[split]
            if split_counts[split] >= wanted:
                continue
            upstream_split = split_keys[split]
            for row_index, row in enumerate(
                iter_speech_rows(
                    dataset_dict,
                    upstream_split,
                    args.seed + split_index + (0 if language == "en" else 10_000),
                )
            ):
                if split_counts[split] >= wanted:
                    break
                try:
                    speaker_id = speaker_id_from_row(row, repo_id)
                    row_id = recording_id_from_row(row)
                    source_key = f"{repo_id}:{upstream_split}:{row_id}"
                    group_key = f"{repo_id}:{speaker_id}"
                    assignment = split_for_participant(args.seed, repo_id, speaker_id)
                    previous_split = seen_speakers.get(group_key)
                    if previous_split is not None and previous_split != assignment:
                        raise RuntimeError(f"Speaker grouping changed unexpectedly: {speaker_id}")
                    field, payload = find_audio_field(
                        row,
                        ("audio", "speech", "audio_data"),
                    )
                    samples, rate = audio_to_array(payload, SAMPLE_RATE, np, sf)
                    samples = mono(samples, np)
                    samples = resample(samples, rate, SAMPLE_RATE, librosa, np)
                    clip_samples = int(round(SPEECH_SECONDS * SAMPLE_RATE))
                    if len(samples) < clip_samples:
                        skipped["shorter_than_five_seconds"] += 1
                        continue
                    max_start = len(samples) - clip_samples
                    fraction = stable_fraction(args.seed, f"{repo_id}:{row_id}")
                    start_sample = int(fraction * (max_start + 1))
                    excerpt = samples[start_sample : start_sample + clip_samples]
                    target_dir = audio_root / assignment
                    target_dir.mkdir(parents=True, exist_ok=True)
                    destination = target_dir / f"{safe_component(row_id)}.wav"
                    sf.write(destination, excerpt, SAMPLE_RATE, subtype="PCM_16")
                    seen_speakers[group_key] = assignment
                    append_jsonl(
                        manifest,
                        {
                            "sourceKey": source_key,
                            "audio": destination.relative_to(output_root).as_posix(),
                            "label": "other",
                            "language": language,
                            "subjectId": speaker_id,
                            "speaker_id": speaker_id,
                            "source": repo_id,
                            "sourceSplit": upstream_split,
                            "split": assignment,
                            "sourceRecordingId": row_id,
                            "startSeconds": start_sample / SAMPLE_RATE,
                            "durationSeconds": SPEECH_SECONDS,
                            "transcription": row.get("text") or row.get("transcription") or row.get("sentence"),
                            "audioField": field,
                            "sampleRate": SAMPLE_RATE,
                            "sourceUrl": f"https://huggingface.co/datasets/{repo_id}",
                            "license": (
                                "CC BY 4.0 (LibriSpeech; attribution required)"
                                if language == "en"
                                else "Unverified: review the Russian source dataset card before training"
                            ),
                            "rightsReference": f"https://huggingface.co/datasets/{repo_id}",
                            "rightsCleared": language == "en",
                            "annotation": "strong",
                        },
                    )
                    split_counts[split] += 1
                    actual_split_counts[assignment] += 1
                except (KeyError, TypeError, ValueError) as error:
                    skipped[type(error).__name__] += 1
                    continue
    print(
        f"{language.upper()} speech saved:",
        json.dumps(
            {
                "dataset": repo_id,
                "sourceSplitCounts": {split: split_counts[split] for split in ("train", "validation", "test")},
                "groupSplitCounts": {split: actual_split_counts[split] for split in ("train", "validation", "test")},
                "speakerGroups": len(seen_speakers),
                "skipped": dict(skipped),
            },
            ensure_ascii=False,
        ),
    )
    if sum(split_counts.values()) < target_total:
        print(
            f"Warning: {language.upper()} produced {sum(split_counts.values())}/{target_total} five-second clips; "
            "check source split names, segment lengths, and speaker metadata."
        )
    if not split_counts["test"]:
        raise RuntimeError(f"No held-out {language.upper()} speech rows were downloaded")
    return split_counts


def main():
    args = parse_args()
    if args.dreamcatcher_max_scan < 1 or args.speech_per_language < 3:
        raise SystemExit("scan and speech counts must be positive")
    load_dataset, token, librosa, np, sf = require_dependencies()
    # The credential stays in-process and is neither printed nor written into the repo.
    print("Using the locally authenticated Hugging Face session (token hidden).")
    download_dreamcatcher(load_dataset, token, args, librosa, np, sf)
    download_language_speech(
        load_dataset,
        token,
        "en",
        EN_SPEECH_ID,
        "clean",
        args,
        librosa,
        np,
        sf,
    )
    download_language_speech(
        load_dataset,
        token,
        "ru",
        RU_SPEECH_ID,
        None,
        args,
        librosa,
        np,
        sf,
    )
    print("Downloads complete. Audio is local under training-data/ and is not committed.")
    print("Inspect the JSONL manifests before creating the balanced v4 training manifest.")


if __name__ == "__main__":
    try:
        main()
    except KeyboardInterrupt:
        print("Interrupted; completed manifest rows remain on disk for inspection.", file=sys.stderr)
        raise SystemExit(130)
    except Exception as error:
        # Do not print request exception details; they may contain private URLs or headers.
        print(f"Download stopped ({type(error).__name__}). Check access, metadata, and source IDs.", file=sys.stderr)
        raise SystemExit(1)
