#!/usr/bin/env python3
"""Selectively/resumably download PSG-Audio v3 mirror files from Hugging Face.

HF_TOKEN is read only from the environment. The optional sample mode lists the
small repository file inventory, groups equal EDF/RML filename stems, prints
selected IDs/paths, and downloads only those files (never snapshots the repo).
"""
from __future__ import annotations

import argparse
import os
from pathlib import Path, PurePosixPath
import re
import sys

REPO_ID = "Samuelsantos777/psg-audio-v3-unofficial-mirror"
ANNOTATION_SUFFIXES = (".rml", ".rml.gz", ".xml", ".xml.gz")


def safe_repo_path(value: str) -> str:
    path = PurePosixPath(value.strip())
    if not value.strip() or path.is_absolute() or ".." in path.parts or "\\" in value:
        raise ValueError(f"unsafe repository path: {value!r}")
    return path.as_posix()


def is_supported_data_file(repo_path: str) -> bool:
    lower = repo_path.lower()
    return lower.endswith((".edf", ".edf.gz", *ANNOTATION_SUFFIXES))


def stem_key(repo_path: str) -> str:
    name = PurePosixPath(repo_path).name.lower()
    for suffix in (".edf.gz", ".edf", *ANNOTATION_SUFFIXES):
        if name.endswith(suffix):
            name = name[: -len(suffix)]
            break
    name = re.sub(r"(?:[_ .-](?:rml|annotation|annotations|clean|scoring))+$", "", name)
    return re.sub(r"[^a-z0-9]+", "", name)


def discover_pairs(repo_files: list[str]) -> list[tuple[str, list[str]]]:
    grouped: dict[str, list[str]] = {}
    for item in repo_files:
        path = safe_repo_path(item)
        lower = path.lower()
        if not (lower.endswith(".edf") or lower.endswith(".edf.gz") or lower.endswith(ANNOTATION_SUFFIXES)):
            continue
        grouped.setdefault(stem_key(path), []).append(path)
    pairs = []
    for key, paths in sorted(grouped.items()):
        edfs = [path for path in paths if path.lower().endswith((".edf", ".edf.gz"))]
        annotations = [path for path in paths if path.lower().endswith(ANNOTATION_SUFFIXES)]
        if edfs and annotations:
            pairs.append((key, sorted(set(edfs + annotations))))
    return pairs


def get_repo_file_list(repo_id: str, revision: str, token: str | None) -> list[str]:
    try:
        from huggingface_hub import HfApi
    except ImportError as error:
        raise RuntimeError("Install the helper first: python -m pip install huggingface_hub") from error
    return HfApi().list_repo_files(repo_id=repo_id, repo_type="dataset", revision=revision, token=token)


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    selection = parser.add_mutually_exclusive_group(required=True)
    selection.add_argument("--files-list", help="text file: one exact repository-relative EDF/RML path per line")
    selection.add_argument("--sample-patients", type=int, help="auto-select N groups with matching EDF and RML/XML filename stems")
    selection.add_argument("--catalog-only", metavar="PATH", help="write available EDF/RML path and inferred stem inventory; do not download")
    parser.add_argument("--output", default="training-data/psg-audio-v3", help="local destination (ignored by Git)")
    parser.add_argument("--repo-id", default=REPO_ID)
    parser.add_argument("--revision", default="main")
    parser.add_argument("--max-files-per-patient", type=int, default=1, help="max EDF and max annotation files per inferred group in sample mode")
    parser.add_argument("--patient-ids", help="optional text file of exact/prefix IDs to select in sample mode")
    parser.add_argument("--write-selection", help="write the selected exact repository paths to a local file")
    parser.add_argument("--dry-run", action="store_true", help="print selection only; never download")
    args = parser.parse_args()
    if args.sample_patients is not None and not 1 <= args.sample_patients <= 100:
        parser.error("--sample-patients must be between 1 and 100")
    if args.max_files_per_patient < 1:
        parser.error("--max-files-per-patient must be positive")

    token = os.environ.get("HF_TOKEN") or None
    try:
        if args.files_list:
            with open(args.files_list, "r", encoding="utf-8") as source:
                files = [safe_repo_path(line) for line in source if line.strip() and not line.lstrip().startswith("#")]
            invalid = [item for item in files if not is_supported_data_file(item)]
            if invalid:
                raise ValueError("only EDF/RML/XML paths are allowed: " + ", ".join(invalid))
        else:
            repo_files = get_repo_file_list(args.repo_id, args.revision, token)
            if args.catalog_only:
                catalog = Path(args.catalog_only)
                catalog.parent.mkdir(parents=True, exist_ok=True)
                with catalog.open("w", encoding="utf-8") as destination:
                    for item in sorted(repo_files):
                        lower = item.lower()
                        if lower.endswith((".edf", ".edf.gz", *ANNOTATION_SUFFIXES)):
                            destination.write(f"{stem_key(item)}\t{item}\n")
                print(f"Wrote filename catalogue only: {catalog} (no audio downloaded)")
                return 0
            pairs = discover_pairs(repo_files)
            if args.patient_ids:
                with open(args.patient_ids, "r", encoding="utf-8") as source:
                    requested = [line.strip().lower() for line in source if line.strip() and not line.lstrip().startswith("#")]
                pairs = [pair for pair in pairs if any(pair[0] == wanted or pair[0].startswith(wanted) for wanted in requested)]
                missing = [wanted for wanted in requested if not any(key == wanted or key.startswith(wanted) for key, _ in pairs)]
                if missing:
                    raise RuntimeError("No EDF/RML filename-stem pair found for requested ID(s): " + ", ".join(missing))
                pairs = pairs[: args.sample_patients or len(pairs)]
            elif args.sample_patients:
                pairs = pairs[: args.sample_patients]
            if args.sample_patients and len(pairs) < args.sample_patients:
                raise RuntimeError(f"Only {len(pairs)} EDF/RML stem pairs found; requested {args.sample_patients}. Use --catalog-only and an explicit --files-list rather than guessing IDs.")
            files = []
            selected = pairs if args.sample_patients is not None or args.patient_ids else []
            for key, paths in selected:
                edfs = [path for path in paths if path.lower().endswith((".edf", ".edf.gz"))][: args.max_files_per_patient]
                annotations = [path for path in paths if path.lower().endswith(ANNOTATION_SUFFIXES)][: args.max_files_per_patient]
                files.extend(edfs + annotations)
            if not selected:
                raise RuntimeError("Select --sample-patients or --patient-ids with --sample-patients; no broad download mode is available.")
            print(f"Selected {len(selected)} inferred subject groups and {len(files)} files (pairing by normalized filename stem):")
            for key, paths in selected:
                print(f"  {key}: " + ", ".join(paths))
    except (OSError, ValueError, RuntimeError) as error:
        print(f"Selection failed: {error}", file=sys.stderr)
        return 2

    files = list(dict.fromkeys(files))
    if not files:
        parser.error("The selection is empty; inspect --catalog-only or select exact paths.")
    if args.write_selection:
        selection_path = Path(args.write_selection)
        selection_path.parent.mkdir(parents=True, exist_ok=True)
        selection_path.write_text("".join(f"{item}\n" for item in files), encoding="utf-8")
        print(f"Wrote exact selected paths: {selection_path}")
    if args.dry_run:
        print(f"Dry run complete: {len(files)} file(s) selected; nothing downloaded.")
        return 0
    try:
        from huggingface_hub import hf_hub_download
    except ImportError:
        parser.error("Install the lightweight download helper first: python -m pip install huggingface_hub")
    print(f"Fetching {len(files)} explicitly selected file(s) from {args.repo_id} at {args.revision}.")
    print("Transfers use Hugging Face's cache/resume behavior; HF_TOKEN is never printed.")
    for index, filename in enumerate(files, start=1):
        try:
            local_path = hf_hub_download(
                repo_id=args.repo_id,
                filename=filename,
                repo_type="dataset",
                revision=args.revision,
                token=token,
                local_dir=args.output,
            )
        except Exception as error:
            message = str(error)
            if token:
                message = message.replace(token, "[redacted]")
            print(f"[{index}/{len(files)}] failed for {filename}: {type(error).__name__}: {message}", file=sys.stderr)
            return 1
        print(f"[{index}/{len(files)}] saved {filename} -> {local_path}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
