#!/usr/bin/env python3
"""Build an audited v4 manifest from the v3 base and user-supplied v4 data."""
from __future__ import annotations

import hashlib
import json
import os
import wave
from collections import Counter
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
TRAINING_ROOT = ROOT / "training-data"
APPROVED = TRAINING_ROOT / "approved"
BASE_MANIFEST = APPROVED / "manifest-v3.jsonl"
OUTPUT_MANIFEST = APPROVED / "manifest-v4.jsonl"
WINDOW_SECONDS = 15_600 / 16_000
EXTERNAL_KAGGLE_ROOT = TRAINING_ROOT / "external-test" / "kaggle-data"


def read_jsonl(path: Path) -> list[dict]:
    return [json.loads(line) for line in path.read_text(encoding="utf-8").splitlines() if line.strip()]


def relative_audio(source_base: Path, audio_path: str, manifest_dir: Path) -> str:
    source = (source_base / audio_path).resolve()
    if not source.is_file():
        raise FileNotFoundError(source)
    return Path(os.path.relpath(source, manifest_dir)).as_posix()


def wav_duration(path: Path) -> float:
    with wave.open(str(path), "rb") as stream:
        return stream.getnframes() / stream.getframerate()


def sha256_file(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as stream:
        for chunk in iter(lambda: stream.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


def make_manifest() -> tuple[list[dict], dict]:
    if not BASE_MANIFEST.is_file():
        raise SystemExit(f"Missing v3 base manifest: {BASE_MANIFEST}")
    base_rows = read_jsonl(BASE_MANIFEST)
    rows = [row for row in base_rows if not str(row.get("source", "")).startswith("Google Speech Commands")]
    removed_keyword_rows = len(base_rows) - len(rows)
    details = Counter()
    manifest_dir = OUTPUT_MANIFEST.parent

    # Keep one row per already-cut speech file. These WAVs are exactly five
    # seconds long, so startSeconds must be zero rather than the offset in the
    # pre-cut source recording. Dedup handles repeated IDs in the supplied TSV.
    for language in ("en", "ru"):
        input_manifest = TRAINING_ROOT / "speech-ru-en" / f"manifest-v4-{language}.jsonl"
        if not input_manifest.is_file():
            raise SystemExit(f"Missing speech manifest: {input_manifest}")
        source_rows = read_jsonl(input_manifest)
        selected: dict[str, dict] = {}
        for row in source_rows:
            if not row.get("speaker_id") or not row.get("subjectId"):
                raise ValueError(f"Speech row lacks speaker ID: {input_manifest}")
            audio = row["audio"]
            selected[audio] = row
        for audio, row in sorted(selected.items()):
            resolved_audio = (input_manifest.parent / audio).resolve()
            if abs(wav_duration(resolved_audio) - 5.0) > 0.02:
                raise ValueError(f"Expected a pre-cut 5-second speech clip: {resolved_audio}")
            clean = dict(row)
            clean.update(
                {
                    "audio": relative_audio(input_manifest.parent, audio, manifest_dir),
                    "startSeconds": 0,
                    "label": "other",
                    "language": language,
                    "source": str(row["source"]),
                    "subjectId": str(row["speaker_id"]),
                    "license": "User-confirmed local training rights; original source terms remain applicable",
                    "rightsReference": str(row.get("rightsReference") or row.get("sourceUrl") or "user-provided archive"),
                    "rightsCleared": True,
                    "annotation": "strong",
                    **(
                        {"groupingQuality": "clip-ID proxy; user elected to proceed, speaker identity is unverified"}
                        if language == "ru"
                        else {}
                    ),
                }
            )
            rows.append(clean)
        details[f"speech_{language}_manifest_rows"] = len(source_rows)
        details[f"speech_{language}_unique_clips"] = len(selected)

    # The uploaded DreamCatcher manifest contains duplicate rows and some clips
    # shorter than the model's 0.975 s input. Deduplicate by WAV and skip only
    # too-short clips; keep participant grouping and original event metadata.
    dream_manifest = TRAINING_ROOT / "dreamcatcher" / "manifest-v4-download.jsonl"
    if not dream_manifest.is_file():
        raise SystemExit(f"Missing DreamCatcher manifest: {dream_manifest}")
    dream_rows = read_jsonl(dream_manifest)
    unique_dream: dict[str, dict] = {}
    short_dream = 0
    for row in dream_rows:
        if row.get("eventLabel") != "somniloquy":
            continue
        if not row.get("participant_id"):
            raise ValueError("DreamCatcher row lacks participant_id")
        audio = row["audio"]
        audio_path = (dream_manifest.parent / audio).resolve()
        if wav_duration(audio_path) < WINDOW_SECONDS:
            short_dream += 1
            continue
        unique_dream[audio] = row
    for audio, row in sorted(unique_dream.items()):
        clean = dict(row)
        clean.update(
            {
                "audio": relative_audio(dream_manifest.parent, audio, manifest_dir),
                "startSeconds": 0,
                "label": "other",
                "subjectId": str(row["participant_id"]),
                "source": "THU-PI-Sensing/DreamCatcher",
                "rightsCleared": True,
                "license": "CC BY 4.0; user confirmed local training rights; attribution required",
                "annotation": "strong",
            }
        )
        rows.append(clean)
    details["dream_manifest_rows"] = len(dream_rows)
    details["dream_unique_eligible_clips"] = len(unique_dream)
    details["dream_short_clips_skipped"] = short_dream

    # User chose to preserve the existing external 1,000-clip snore test.
    # The uploaded Kaggle files are byte-identical to that full test set, so
    # none may enter training without invalidating external recall.
    kaggle_root = TRAINING_ROOT / "kaggle-snore"
    external_root = EXTERNAL_KAGGLE_ROOT
    kaggle_files = sorted(kaggle_root.rglob("*.wav"))
    external_files = sorted(external_root.rglob("*.wav"))
    if not kaggle_files or not external_files:
        raise SystemExit("Kaggle training and external test WAV folders must both exist")
    external_hashes = {sha256_file(path) for path in external_files}
    overlap = [path for path in kaggle_files if sha256_file(path) in external_hashes]
    if overlap:
        details["kaggle_clips_excluded_for_external_test"] = len(overlap)
        details["external_kaggle_test_clips"] = len(external_files)
        details["kaggle_positive_clips_in_training"] = 0
    else:
        raise RuntimeError(
            "Uploaded Kaggle clips do not match the external set; review data identity before training"
        )

    for number, row in enumerate(rows, 1):
        required = ("audio", "source", "sourceUrl", "license", "rightsReference", "subjectId")
        missing = [key for key in required if not isinstance(row.get(key), str) or not row[key].strip()]
        if missing:
            raise ValueError(f"Manifest row {number} missing fields: {missing}")
        if row.get("rightsCleared") is not True:
            raise ValueError(f"Manifest row {number} has uncleared rights")
    return rows, {**details, "removed_google_speech_commands_rows": removed_keyword_rows}


def main() -> None:
    rows, details = make_manifest()
    OUTPUT_MANIFEST.write_text(
        "".join(json.dumps(row, ensure_ascii=False) + "\n" for row in rows),
        encoding="utf-8",
    )
    details["manifest_rows"] = len(rows)
    details["labels"] = dict(Counter(str(row["label"]) for row in rows))
    print(json.dumps(details, ensure_ascii=False, indent=2))
    print(f"Wrote {OUTPUT_MANIFEST}; training-data is Git-ignored.")


if __name__ == "__main__":
    main()
