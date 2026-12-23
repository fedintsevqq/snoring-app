#!/usr/bin/env python3
"""Build the ignored v3 training manifest from the approved v2 data and sources."""
from __future__ import annotations

import csv
import hashlib
import io
import json
import shutil
import tarfile
import urllib.request
import wave
from collections import Counter
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
APPROVED = ROOT / "training-data/approved"
EXTERNAL = ROOT / "training-data/external-test"
ESC_REPO = EXTERNAL / "esc50-repo"
SPEECH_ARCHIVES = EXTERNAL / "speech-commands"
SPEECH_COMMIT = "a63daa32beb2294ed8bfe9bb30b0b3e41c77860d"
SPEECH_SOURCE = f"Google Speech Commands v0.02 mirror@{SPEECH_COMMIT}"
ESC_COMMIT = "33c8ce9eb2cf0b1c2f8bcf322eb349b6be34dbb6"
SEED = 3
SPEECH_PER_COMMAND = 900


def github_contents_download(repository: str, revision: str, relative_path: str, destination: Path) -> None:
    url = f"https://api.github.com/repos/{repository}/contents/{relative_path}?ref={revision}"
    request = urllib.request.Request(url, headers={"Accept": "application/vnd.github.raw"})
    destination.parent.mkdir(parents=True, exist_ok=True)
    with urllib.request.urlopen(request, timeout=300) as response:
        destination.write_bytes(response.read())


def download_sources() -> None:
    """Fetch only the needed source assets; all outputs stay under ignored training-data/."""
    with (APPROVED / "esc50-meta.csv").open(newline="", encoding="utf-8") as source:
        esc_rows = list(csv.DictReader(source))
    esc_audio = ESC_REPO / "audio"
    for row in esc_rows:
        if row["category"] != "snoring":
            continue
        destination = esc_audio / row["filename"]
        if not destination.is_file():
            github_contents_download(
                "karolpiczak/ESC-50",
                ESC_COMMIT,
                f"audio/{row['filename']}",
                destination,
            )
    for command in ("yes", "no"):
        destination = SPEECH_ARCHIVES / f"{command}.tar.gz"
        if not destination.is_file():
            github_contents_download(
                "synesthesiam/google-speech-commands",
                SPEECH_COMMIT,
                f"{command}.tar.gz",
                destination,
            )


def group_split(source: str, speaker_id: str) -> str:
    value = hashlib.sha256(f"{SEED}:{source.strip()}:{speaker_id.strip()}".encode()).digest()
    fraction = int.from_bytes(value[:4], "big") / 2**32
    if fraction < 0.7:
        return "train"
    if fraction < 0.85:
        return "validation"
    return "test"


def sha_order(label: str, filename: str) -> bytes:
    return hashlib.sha256(f"v3-subset:{label}:{filename}".encode()).digest()


def prepare_esc50() -> list[dict[str, object]]:
    metadata_path = APPROVED / "esc50-meta.csv"
    audio_root = ESC_REPO / "audio"
    metadata_out = ESC_REPO / "meta/esc50.csv"
    metadata_out.parent.mkdir(parents=True, exist_ok=True)
    shutil.copyfile(metadata_path, metadata_out)
    rows: list[dict[str, object]] = []
    with metadata_path.open(newline="", encoding="utf-8") as source:
        for item in csv.DictReader(source):
            filename = item["filename"]
            category = item["category"]
            original = audio_root / filename
            approved = APPROVED / "clips/esc50" / category / filename
            if category == "snoring":
                original.parent.mkdir(parents=True, exist_ok=True)
                if not original.is_file():
                    raise FileNotFoundError(f"Missing downloaded ESC-50 snore: {original}")
                approved.parent.mkdir(parents=True, exist_ok=True)
                if not approved.exists():
                    shutil.copyfile(original, approved)
                rows.append(
                    {
                        "audio": f"clips/esc50/snoring/{filename}",
                        "startSeconds": 0,
                        "label": "snore",
                        "subjectId": f"fold-{item['fold']}",
                        "source": "ESC-50",
                        "sourceUrl": "https://github.com/karolpiczak/ESC-50",
                        "license": "CC BY-NC stated by ESC-50 repository; Freesound source terms vary",
                        "rightsReference": f"https://github.com/karolpiczak/ESC-50/blob/{ESC_COMMIT}/README.md",
                        "rightsCleared": True,
                        "annotation": "strong",
                    }
                )
            else:
                # The 1,960 negative WAVs are already in the approved v2 corpus.
                if not approved.is_file():
                    raise FileNotFoundError(f"Missing approved ESC-50 negative: {approved}")
                original.parent.mkdir(parents=True, exist_ok=True)
                if not original.exists():
                    original.symlink_to(approved.resolve())
    if len(rows) != 40:
        raise RuntimeError(f"Expected 40 ESC-50 snoring clips, found {len(rows)}")
    return rows


def read_speech_archive(label: str) -> list[tuple[str, bytes]]:
    archive = SPEECH_ARCHIVES / f"{label}.tar.gz"
    if not archive.is_file():
        raise FileNotFoundError(f"Missing speech archive: {archive}")
    with tarfile.open(archive, "r:gz") as source:
        entries = [member for member in source.getmembers() if member.isfile() and member.name.endswith(".wav")]
        if any("/" in member.name or "\\" in member.name for member in entries):
            raise RuntimeError(f"Unexpected path in {archive}")
        if len(entries) < SPEECH_PER_COMMAND:
            raise RuntimeError(f"Not enough speech clips in {archive}: {len(entries)}")
        eligible: list[tuple[tarfile.TarInfo, bytes]] = []
        for member in entries:
            extracted = source.extractfile(member)
            if extracted is None:
                raise RuntimeError(f"Could not read {member.name} from {archive}")
            audio = extracted.read()
            with wave.open(io.BytesIO(audio), "rb") as wav:
                if wav.getframerate() == 16_000 and wav.getnframes() >= 15_600:
                    eligible.append((member, audio))
        if len(eligible) < SPEECH_PER_COMMAND:
            raise RuntimeError(f"Not enough complete one-second WAVs in {archive}: {len(eligible)}")
        selected = sorted(eligible, key=lambda item: sha_order(label, item[0].name))[:SPEECH_PER_COMMAND]
        result: list[tuple[str, bytes]] = []
        for member, audio in selected:
            name = Path(member.name).name
            if "_nohash_" not in name:
                raise RuntimeError(f"Speech filename lacks the dataset speaker hash: {name}")
            speaker_id, suffix = name.split("_nohash_", 1)
            if len(speaker_id) != 8 or not speaker_id.isalnum() or not suffix.endswith(".wav"):
                raise RuntimeError(f"Unexpected Speech Commands filename: {name}")
            result.append((name, audio))
        return result


def prepare_speech() -> list[dict[str, object]]:
    rows: list[dict[str, object]] = []
    audio_root = APPROVED / "clips/speech-commands"
    for label in ("yes", "no"):
        for filename, audio in read_speech_archive(label):
            destination = audio_root / label / filename
            destination.parent.mkdir(parents=True, exist_ok=True)
            destination.write_bytes(audio)
            # The hashed prefix is the corpus's pseudonymous speaker identifier.
            speaker_id = filename.split("_nohash_", 1)[0]
            rows.append(
                {
                    "audio": f"clips/speech-commands/{label}/{filename}",
                    "startSeconds": 0,
                    "label": "other",
                    "subjectId": f"gsc-speaker-{speaker_id}",
                    "source": SPEECH_SOURCE,
                    "sourceUrl": "https://github.com/synesthesiam/google-speech-commands",
                    "license": "CC BY 4.0 (mirror repository license)",
                    "rightsReference": f"https://github.com/synesthesiam/google-speech-commands/blob/{SPEECH_COMMIT}/LICENSE",
                    "rightsCleared": True,
                    "annotation": "strong",
                }
            )
    return rows


def main() -> None:
    download_sources()
    v2_path = APPROVED / "manifest-v2.jsonl"
    v3_path = APPROVED / "manifest-v3.jsonl"
    v2_rows = [json.loads(line) for line in v2_path.read_text(encoding="utf-8").splitlines() if line]
    esc_rows = prepare_esc50()
    speech_rows = prepare_speech()
    rows = v2_rows + esc_rows + speech_rows

    # Keep the ESC-50 source folds fixed, with the whole fold as the grouping unit.
    expected_esc = {
        "fold-1": "train",
        "fold-2": "validation",
        "fold-3": "test",
        "fold-4": "train",
        "fold-5": "train",
    }
    for fold, expected in expected_esc.items():
        if group_split("ESC-50", fold) != expected:
            raise RuntimeError(f"ESC-50 fold assignment changed for seed {SEED}: {fold}")

    assignments: dict[tuple[str, str], str] = {}
    speech_split_counts: Counter[tuple[str, str]] = Counter()
    speech_splits: Counter[str] = Counter()
    for row in speech_rows:
        key = (str(row["source"]), str(row["subjectId"]))
        split = group_split(*key)
        prior = assignments.setdefault(key, split)
        if prior != split:
            raise RuntimeError(f"Speech speaker crossed splits: {key[1]}")
        speech_split_counts[(split, str(row["audio"]).split("/")[2])] += 1
        speech_splits[split] += 1
    if any(not speech_split_counts[(split, command)] for split in ("train", "validation", "test") for command in ("yes", "no")):
        raise RuntimeError("Speech proxy must include both commands in all three splits")
    if len(speech_rows) != 2 * SPEECH_PER_COMMAND:
        raise RuntimeError(f"Expected {2 * SPEECH_PER_COMMAND} speech rows, found {len(speech_rows)}")

    v3_path.write_text("".join(json.dumps(row, ensure_ascii=False) + "\n" for row in rows), encoding="utf-8")
    print(f"Wrote {v3_path}: {len(v2_rows)} unchanged v2 rows + {len(esc_rows)} ESC-50 snoring + {len(speech_rows)} speech proxy rows")
    print("ESC-50 fold assignments:", json.dumps(expected_esc, sort_keys=True))
    print(
        "Speech examples by split:",
        json.dumps({f"{split}/{command}": count for (split, command), count in sorted(speech_split_counts.items())}),
    )
    print("Speech speaker groups by split:", json.dumps(dict(Counter(group_split(*key) for key in assignments))))


if __name__ == "__main__":
    main()
