#!/usr/bin/env python3
"""Combine approved v4 data with uploaded PSG-Audio v3 labels for v5 training."""
from __future__ import annotations

import collections
import json
import os
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
TRAINING = ROOT / "training-data"
V4_MANIFEST = TRAINING / "approved" / "manifest-v4.jsonl"
PSG_ROOT = TRAINING / "psg-audio-v3-prepared"
PSG_MANIFEST = PSG_ROOT / "manifest.jsonl"
OUTPUT = TRAINING / "approved" / "manifest-v5-clinical.jsonl"
PSG_URL = "https://huggingface.co/datasets/Samuelsantos777/psg-audio-v3-unofficial-mirror"


def read_jsonl(path: Path) -> list[dict]:
    with path.open(encoding="utf-8") as source:
        return [json.loads(line) for line in source if line.strip()]


def main() -> None:
    for path in (V4_MANIFEST, PSG_MANIFEST):
        if not path.is_file():
            raise SystemExit(f"Missing source manifest: {path}")

    output_dir = OUTPUT.parent.resolve()
    rows: list[dict] = []
    source_counts: collections.Counter[str] = collections.Counter()
    label_counts: collections.Counter[str] = collections.Counter()
    patient_groups: dict[tuple[str, str], set[str]] = collections.defaultdict(set)
    excluded_esc50_fold3 = 0
    for manifest, audio_root, is_psg in (
        (V4_MANIFEST, V4_MANIFEST.parent, False),
        (PSG_MANIFEST, PSG_ROOT, True),
    ):
        for line_number, incoming in enumerate(read_jsonl(manifest), start=1):
            row = dict(incoming)
            if (
                not is_psg
                and row.get("source") == "ESC-50"
                and row.get("subjectId") == "fold-3"
            ):
                excluded_esc50_fold3 += 1
                continue
            audio_value = row.get("audio")
            if not isinstance(audio_value, str) or not audio_value:
                raise ValueError(f"{manifest}:{line_number}: missing audio path")
            audio_path = (audio_root / audio_value).resolve()
            if not audio_path.is_file():
                raise FileNotFoundError(f"{manifest}:{line_number}: {audio_path}")
            row["audio"] = Path(os.path.relpath(audio_path, output_dir)).as_posix()
            if is_psg:
                if row.get("source") != "Samuelsantos777/psg-audio-v3-unofficial-mirror":
                    raise ValueError(f"Unexpected PSG source at {manifest}:{line_number}")
                if row.get("license") != "CC-BY-4.0" or row.get("rightsCleared") is not True:
                    raise ValueError(f"Unconfirmed PSG rights at {manifest}:{line_number}")
                row["sourceUrl"] = PSG_URL
                row["rightsReference"] = PSG_URL
                targets = dict(row.get("auxiliaryTargets") or {})
                respiratory = targets.get("respiratoryAcousticPattern")
                if type(respiratory) is int and respiratory in (0, 1):
                    targets["respiratoryAcousticPattern"] = bool(respiratory)
                elif not isinstance(respiratory, bool):
                    raise ValueError(f"Invalid respiratory target at {manifest}:{line_number}")
                targets["annotationSource"] = "Alice Sleepware RML/XML; PSG-aligned acoustic proxy"
                if isinstance(row.get("rmlEvent"), str):
                    targets["rmlEventLabel"] = row["rmlEvent"]
                row["auxiliaryTargets"] = targets
            required = ("source", "sourceUrl", "license", "rightsReference", "subjectId", "label", "annotation")
            missing = [key for key in required if not isinstance(row.get(key), str) or not row[key].strip()]
            if missing:
                raise ValueError(f"{manifest}:{line_number}: missing required fields {missing}")
            if row.get("rightsCleared") is not True:
                raise ValueError(f"{manifest}:{line_number}: rightsCleared must be true")
            if row["label"] not in {"snore", "other", "uncertain"}:
                raise ValueError(f"{manifest}:{line_number}: unsupported label {row['label']!r}")
            if row["annotation"] not in {"strong", "weak"}:
                raise ValueError(f"{manifest}:{line_number}: unsupported annotation strength")
            key = (row["source"], row["subjectId"])
            patient_groups[key].add("psg" if is_psg else "v4")
            source_counts[row["source"]] += 1
            label_counts[row["label"]] += 1
            rows.append(row)

    if excluded_esc50_fold3 != 400:
        raise ValueError(
            f"Expected to reserve all 400 ESC-50 fold-3 clips; excluded {excluded_esc50_fold3}"
        )
    if not rows:
        raise SystemExit("Combined training manifest is empty")
    OUTPUT.parent.mkdir(parents=True, exist_ok=True)
    temp = OUTPUT.with_suffix(OUTPUT.suffix + ".tmp")
    temp.write_text("".join(json.dumps(row, ensure_ascii=False) + "\n" for row in rows), encoding="utf-8")
    temp.replace(OUTPUT)
    psg_subjects = sorted({row["subjectId"] for row in rows if row["source"] == "Samuelsantos777/psg-audio-v3-unofficial-mirror"})
    print(json.dumps({
        "manifest": str(OUTPUT.relative_to(ROOT)),
        "rows": len(rows),
        "labels": dict(label_counts),
        "sources": dict(source_counts),
        "psgPatients": len(psg_subjects),
        "psgPatientIds": psg_subjects,
        "v4SpeechAndNoiseRowsRetained": source_counts["openslr/librispeech_asr"] + source_counts["google/fleurs"] + source_counts["ESC-50"],
        "esc50Fold3ReservedForIndependentEvaluation": excluded_esc50_fold3,
        "allRightsCleared": all(row.get("rightsCleared") is True for row in rows),
    }, ensure_ascii=False, indent=2))
    print("Patient/recording isolation is subsequently enforced by core.splitForGroup(source, subjectId, seed).")


if __name__ == "__main__":
    main()
