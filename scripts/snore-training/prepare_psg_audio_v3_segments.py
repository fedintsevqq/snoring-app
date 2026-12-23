#!/usr/bin/env python3
"""Extract curated microphone windows from local EDF files using an annotation TSV.

Input annotations must be reviewed, time-aligned rows derived from RML (or an
approved annotation source). This tool does not infer labels from event names.
It writes mono 16 kHz PCM WAVs and JSONL compatible with the existing snore
manifest plus an explicit respiratory-pattern auxiliary target.
"""
from __future__ import annotations

import argparse
import csv
import json
import math
import os
from pathlib import Path
import re
import sys

SAMPLE_RATE = 16_000
MIN_SECONDS = 0.975
SOURCE = "psg-audio-v3-unofficial-mirror"
SOURCE_URL = "https://huggingface.co/datasets/Samuelsantos777/psg-audio-v3-unofficial-mirror"


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--annotations", required=True, help="reviewed TSV with EDF time ranges and labels")
    parser.add_argument("--data-root", required=True, help="root containing downloaded EDF files")
    parser.add_argument("--output", default="training-data/psg-audio-v3-prepared")
    parser.add_argument("--window-seconds", type=float, default=5.0)
    parser.add_argument("--hop-seconds", type=float, default=2.5)
    parser.add_argument("--license", required=True, help="verified license for source/derivative use")
    parser.add_argument("--rights-reference", required=True, help="specific terms/permission reference")
    parser.add_argument("--rights-cleared", action="store_true", help="operator confirms training/derivative rights were checked")
    args = parser.parse_args()
    if not args.rights_cleared:
        parser.error("Pass --rights-cleared only after verifying rights to train and distribute derivative weights.")
    if not (args.window_seconds >= MIN_SECONDS and math.isfinite(args.window_seconds)):
        parser.error(f"--window-seconds must be at least {MIN_SECONDS} for YAMNet")
    if not (args.hop_seconds > 0 and math.isfinite(args.hop_seconds)):
        parser.error("--hop-seconds must be a finite positive number")
    return args


def main() -> int:
    args = parse_args()
    try:
        import numpy as np
        import pyedflib
        import soundfile as sf
        from scipy.signal import resample_poly
    except ImportError:
        print("Install extraction-only dependencies: python -m pip install numpy pyedflib scipy soundfile", file=sys.stderr)
        return 2

    data_root = Path(args.data_root).resolve()
    output = Path(args.output).resolve()
    audio_dir = output / "audio"
    audio_dir.mkdir(parents=True, exist_ok=True)
    manifest_path = output / "manifest.jsonl"
    required = {"edf", "participant_id", "channel_label", "start_seconds", "duration_seconds", "snore_label", "respiratory_pattern"}
    rows = []
    with open(args.annotations, newline="", encoding="utf-8-sig") as source:
        reader = csv.DictReader(source, delimiter="\t")
        if not reader.fieldnames or not required.issubset(reader.fieldnames):
            raise SystemExit("TSV header must include: " + ", ".join(sorted(required)))
        rows.extend(reader)

    manifest_rows = []
    for row_number, row in enumerate(rows, start=2):
        relative_edf = Path(row["edf"])
        if relative_edf.is_absolute() or ".." in relative_edf.parts:
            raise SystemExit(f"row {row_number}: EDF path must be relative and stay inside --data-root")
        edf_path = (data_root / relative_edf).resolve()
        if not edf_path.is_relative_to(data_root) or not edf_path.is_file():
            raise SystemExit(f"row {row_number}: EDF file not found within --data-root: {relative_edf}")
        participant = row["participant_id"].strip()
        if not participant or len(participant) > 120 or re.search(r"[^A-Za-z0-9._-]", participant):
            raise SystemExit(f"row {row_number}: participant_id must be a stable pseudonymous token")
        snore_label = row["snore_label"].strip().lower()
        if snore_label not in {"snore", "other", "uncertain"}:
            raise SystemExit(f"row {row_number}: snore_label must be snore, other, or uncertain")
        respiratory_text = row["respiratory_pattern"].strip().lower()
        if respiratory_text not in {"0", "1", "true", "false", "", "unknown"}:
            raise SystemExit(f"row {row_number}: respiratory_pattern must be 0, 1, or blank/unknown")
        respiratory_target = None if respiratory_text in {"", "unknown"} else respiratory_text in {"1", "true"}
        try:
            start = float(row["start_seconds"])
            duration = float(row["duration_seconds"])
        except ValueError as error:
            raise SystemExit(f"row {row_number}: invalid start/duration: {error}")
        if not math.isfinite(start) or not math.isfinite(duration) or start < 0 or duration < MIN_SECONDS:
            raise SystemExit(f"row {row_number}: range must be finite, nonnegative, and at least {MIN_SECONDS}s")

        reader = pyedflib.EdfReader(str(edf_path))
        try:
            labels = [label.strip() for label in reader.getSignalLabels()]
            channel = row["channel_label"].strip()
            if channel not in labels:
                raise SystemExit(f"row {row_number}: exact channel label {channel!r} not present; available: {labels}")
            channel_index = labels.index(channel)
            rate = float(reader.getSampleFrequency(channel_index))
            signal_length = reader.getNSamples()[channel_index]
            signal_start = int(start * rate)
            signal_end = min(signal_length, int((start + duration) * rate))
            if signal_start >= signal_end:
                raise SystemExit(f"row {row_number}: annotation range is outside the EDF channel")
            signal = reader.readSignal(channel_index, signal_start, signal_end - signal_start).astype(np.float32)
        finally:
            reader.close()
        if not math.isfinite(rate) or rate <= 0:
            raise SystemExit(f"row {row_number}: invalid EDF sample rate")
        gcd = math.gcd(int(round(rate)), SAMPLE_RATE)
        signal = resample_poly(signal, SAMPLE_RATE // gcd, int(round(rate)) // gcd).astype(np.float32)
        peak = float(np.max(np.abs(signal))) if signal.size else 0.0
        if peak > 1:
            signal = signal / peak

        segment_samples = int(round(args.window_seconds * SAMPLE_RATE))
        hop_samples = int(round(args.hop_seconds * SAMPLE_RATE))
        if signal.size < segment_samples:
            continue
        stem = re.sub(r"[^A-Za-z0-9._-]", "_", edf_path.stem)
        for offset in range(0, signal.size - segment_samples + 1, hop_samples):
            window = signal[offset:offset + segment_samples]
            segment_start = start + offset / SAMPLE_RATE
            safe_participant = re.sub(r"[^A-Za-z0-9._-]", "_", participant)
            filename = f"{safe_participant}-{stem}-{int(segment_start * 1000):012d}.wav"
            path = audio_dir / filename
            sf.write(path, window, SAMPLE_RATE, subtype="PCM_16")
            manifest_rows.append({
                "audio": os.path.relpath(path, output),
                "startSeconds": 0,
                "label": snore_label,
                "subjectId": participant,
                "source": SOURCE,
                "sourceUrl": SOURCE_URL,
                "license": args.license,
                "rightsReference": args.rights_reference,
                "rightsCleared": True,
                "annotation": "strong",
                "auxiliaryTargets": {
                    "respiratoryAcousticPattern": respiratory_target,
                    "annotationSource": "reviewed-time-aligned-annotation-tsv",
                    "rmlEventLabel": row.get("rml_event", "").strip() or None,
                },
                "sourceEdf": edf_path.name,
                "sourceChannelLabel": row["channel_label"].strip(),
                "sourceStartSeconds": round(segment_start, 4),
            })
        print(f"Prepared annotation row {row_number}/{len(rows)} ({len(manifest_rows)} windows)")

    with open(manifest_path, "w", encoding="utf-8") as destination:
        for item in manifest_rows:
            destination.write(json.dumps(item, ensure_ascii=False) + "\n")
    print(f"Wrote {len(manifest_rows)} WAV windows and manifest: {manifest_path}")
    print("Auxiliary respiratory labels remain acoustic research targets, not apnea/hypopnea diagnoses or AHI.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
