#!/usr/bin/env python3
"""Read-only preparation for temporal research; not a diagnostic trainer or release gate."""

import argparse
import hashlib
import json
import math
from pathlib import Path
import re
import sys

AST_SHA256 = "5ac2c04d5d3fecbaf4a38da9556f54ed7fa3d7df13d31a4d2946e0ea53d1e77c"
PARTITIONS = ("train", "calibration", "holdout")
PHYSICAL = ("silence_before_s", "delta_dbfs", "high_low_ratio", "snore_probability")
MAX_METADATA_BYTES = 32 * 1024 * 1024
MAX_NPY_BYTES = 60 * 1024 * 1024


def require(condition, reason):
    if not condition:
        raise ValueError(reason)


def digest(value):
    return isinstance(value, str) and re.fullmatch(r"[a-f0-9]{64}", value) is not None


def identifier(value):
    return isinstance(value, str) and re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9_.-]{0,127}", value) is not None


def number(value, lo, hi):
    return type(value) in (int, float) and math.isfinite(value) and lo <= value <= hi


def read_json(path):
    with path.open("rb") as stream:
        raw = stream.read(MAX_METADATA_BYTES + 1)
    require(0 < len(raw) <= MAX_METADATA_BYTES, "metadata size")
    return json.loads(raw), hashlib.sha256(raw).hexdigest()


def spans(values, duration, events=False):
    require(isinstance(values, list) and len(values) <= 10000, "interval count")
    parsed = []
    for value in values:
        require(isinstance(value, dict) and set(value) == ({"start", "end", "kind"} if events else {"start", "end"}), "interval schema")
        start, end = value["start"], value["end"]
        require(number(start, 0, duration) and number(end, 0, duration) and start < end, "interval bounds")
        if events:
            require(value["kind"] in ("apnea", "hypopnea"), "expert event type")
        parsed.append((start, end))
    parsed.sort()
    require(all(a[1] <= b[0] for a, b in zip(parsed, parsed[1:])), "overlapping intervals")
    return parsed


def covered(interval, ranges):
    cursor = interval[0]
    for start, end in ranges:
        if end <= cursor:
            continue
        if start > cursor:
            return False
        cursor = end
        if cursor >= interval[1]:
            return True
    return False


def validate_metadata(clinical, feature_manifest):
    require(clinical.get("format") == "snorvox-clinical-reference-v1" and clinical.get("splitLockedBeforeWindowing") is True, "clinical manifest format or isolation")
    require(feature_manifest.get("format") == "snorvox-ast-temporal-features-v1" and feature_manifest.get("astSha256") == AST_SHA256, "pinned AST mismatch")
    require(feature_manifest.get("windowSeconds") == 5 and feature_manifest.get("windowsPerBlock") == 12, "temporal shape")
    physical = feature_manifest.get("physicalFields")
    require(physical == [] or physical == list(PHYSICAL), "physical field contract")
    people, homes, audio, records = {}, {}, {}, {}
    entries = clinical.get("recordings")
    require(isinstance(entries, list) and 0 < len(entries) <= 100000, "clinical recording count")
    for row in entries:
        rid, split = row.get("recordingId"), row.get("split")
        require(identifier(rid) and rid not in records and split in PARTITIONS, "recording identity or partition")
        for key, mapping, check in (("participantId", people, identifier), ("householdId", homes, identifier), ("audioSha256", audio, digest)):
            val = row.get(key)
            require(check(val) and mapping.setdefault(val, split) == split, "partition leakage")
        records[rid] = row
    entries = feature_manifest.get("recordings")
    require(isinstance(entries, list) and 0 < len(entries) <= len(records), "feature recording count")
    result, filenames, hashes = {}, set(), {}
    for feature in entries:
        require(set(feature) == {"recordingId", "file", "sha256", "blockStartsSeconds"}, "feature manifest record schema")
        rid = feature["recordingId"]
        require(identifier(rid) and rid not in result and rid in records, "feature recording identity")
        row = records[rid]
        consent, ref = row.get("consent", {}), row.get("reference", {})
        require(row.get("kind") == "reference" and consent.get("status") == "active" and consent.get("rightsCleared") is True and consent.get("clinicalResearchAuthorized") is True and identifier(consent.get("authorizationId")), "expert research authorization required")
        require(ref.get("modality") in ("PSG", "HSAT") and ref.get("expertReviewed") is True and ref.get("physiologicSignalsVerified") is True and ref.get("annotationsComplete") is True and digest(ref.get("annotationSha256")) and isinstance(ref.get("scoringProtocol"), str) and 0 < len(ref["scoringProtocol"].strip()) <= 200, "expert reference required")
        alignment = ref.get("alignment", {})
        require(alignment.get("method") in ("shared-clock", "measured-sync") and alignment.get("completeRecordingVerified") is True and number(alignment.get("maxResidualSeconds"), 0, 1) and number(alignment.get("offsetSeconds"), -86400, 86400), "verified temporal alignment required")
        duration = row.get("durationSeconds")
        require(number(duration, 60, 86400), "recording duration")
        scorable = spans(ref.get("scorable"), duration)
        events = spans(ref.get("events"), duration, True)
        require(scorable and all(covered(event, scorable) for event in events), "reference event outside scoring coverage")
        starts = feature["blockStartsSeconds"]
        require(isinstance(starts, list) and 0 < len(starts) <= 1440 and all(type(start) == int and number(start, 0, duration - 60) and start % 5 == 0 for start in starts), "block bounds")
        require(all(a + 60 <= b for a, b in zip(starts, starts[1:])), "overlapping or unordered blocks")
        analyzed = [(start, start + 60) for start in starts]
        require(all(covered(interval, scorable) for interval in analyzed), "unscorable training block")
        selected = [event for event in events if any(event[0] < end and start < event[1] for start, end in analyzed)]
        require(all(covered(event, analyzed) for event in selected), "partial reference event at block boundary")
        filename, checksum = feature["file"], feature["sha256"]
        require(isinstance(filename, str) and re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9_-]{0,120}\.npy", filename) and filename.casefold() not in filenames and digest(checksum), "unsafe feature path or checksum")
        filenames.add(filename.casefold())
        require(hashes.setdefault(checksum, row["split"]) == row["split"], "identical features cross partitions")
        result[rid] = {"split": row["split"], "feature": feature, "events": selected, "analyzed": analyzed}
    require(all(any(row["split"] == split for row in result.values()) for split in PARTITIONS), "all partitions required")
    return physical, result


def open_features(directory, feature, physical):
    import numpy as np
    path = directory / feature["file"]
    require(path.is_file() and not path.is_symlink() and path.resolve().parent == directory.resolve(), "feature file location")
    size = path.stat().st_size
    require(0 < size <= MAX_NPY_BYTES, "feature file size")
    with path.open("rb") as stream:
        require(hashlib.file_digest(stream, "sha256").hexdigest() == feature["sha256"], "feature checksum")
    matrix = np.load(path, mmap_mode="r", allow_pickle=False)
    require(isinstance(matrix, np.memmap) and matrix.dtype == np.dtype("<f4") and matrix.shape == (len(feature["blockStartsSeconds"]), 12, 768 + 2 * len(physical)) and matrix.offset + matrix.nbytes == size, "exact float32 feature shape")
    # Bound temporary allocations to one block, never an entire night or corpus.
    for block in matrix:
        require(np.isfinite(block).all(), "non-finite embedding or physical feature")
        if physical:
            values, masks = block[:, 768:772], block[:, 772:776]
            require(((masks == 0) | (masks == 1)).all() and (values[masks == 0] == 0).all(), "invalid missing masks")
            require(((values[:, 0] >= 0) & (values[:, 0] <= 86400)).all() and (abs(values[:, 1]) <= 200).all() and (values[:, 2] >= 0).all() and ((values[:, 3] >= 0) & (values[:, 3] <= 1)).all(), "invalid physical bounds")
    return matrix


def prepare(clinical, features, directory):
    physical, records = validate_metadata(clinical, features)
    totals = {split: {"recordings": 0, "blocks": 0, "positiveWindows": 0} for split in PARTITIONS}
    for row in records.values():
        total = totals[row["split"]]
        total["recordings"] += 1
        total["blocks"] += len(row["analyzed"])
        # Never open holdout feature or derive holdout label statistics in preparation.
        if row["split"] == "holdout":
            total.pop("positiveWindows", None)
            continue
        matrix = open_features(directory, row["feature"], physical)
        del matrix
        for start, _ in row["analyzed"]:
            for i in range(12):
                a = start + i * 5
                total["positiveWindows"] += any(a < end and begin < a + 5 for begin, end in row["events"])
    for split in ("train", "calibration"):
        require(0 < totals[split]["positiveWindows"] < totals[split]["blocks"] * 12, "both label classes required")
    return totals


def select_calibration_threshold(rows, min_precision, max_false_events_per_hour):
    """Fixed-grid, calibration-only event-run proxy; no holdout or clinical deployment.

    Each row supplies selected expert events, complete analyzed 60s blocks, and
    one probability per 5s window. A run cannot bridge a gap. Each reference
    interval may match once. This overlap proxy is not the independent gate.
    """
    require(number(min_precision, 0, 1) and number(max_false_events_per_hour, 0, 3600), "invalid constraints")
    require(rows and all(row.get("split") == "calibration" for row in rows), "calibration partition required")
    hours = sum(len(row["analyzed"]) / 60 for row in rows)
    gold = sum(len(row["events"]) for row in rows)
    require(hours > 0 and gold > 0, "calibration coverage")
    best = None
    for step in range(1, 20):
        threshold = step / 20
        tp = fp = 0
        for row in rows:
            require(len(row["probabilities"]) == len(row["analyzed"]), "prediction block count")
            runs = []
            for (start, end), probabilities in zip(row["analyzed"], row["probabilities"]):
                require(end - start == 60 and len(probabilities) == 12 and all(number(p, 0, 1) for p in probabilities), "invalid calibration probabilities")
                for i, probability in enumerate(probabilities):
                    if probability < threshold:
                        continue
                    a, b = start + i * 5, start + (i + 1) * 5
                    if runs and runs[-1][1] == a:
                        runs[-1] = (runs[-1][0], b)
                    else:
                        runs.append((a, b))
            remaining = list(row["events"])
            for run in runs:
                # Require temporal IoU >= 0.30 so an all-night positive run
                # cannot be rewarded for merely touching a short event.
                match = next((event for event in remaining if max(0, min(run[1], event[1]) - max(run[0], event[0])) / (max(run[1], event[1]) - min(run[0], event[0])) >= 0.30), None)
                if match is None:
                    fp += 1
                else:
                    tp += 1
                    remaining.remove(match)
        precision = tp / (tp + fp) if tp + fp else 0
        false_hour = fp / hours
        if tp and precision >= min_precision and false_hour <= max_false_events_per_hour:
            candidate = {"threshold": threshold, "precision": precision, "recall": tp / gold, "falseEventsPerHour": false_hour}
            if best is None or (candidate["recall"], candidate["precision"], candidate["threshold"]) > (best["recall"], best["precision"], best["threshold"]):
                best = candidate
    return best


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--clinical", type=Path, required=True)
    parser.add_argument("--features", type=Path, required=True)
    parser.add_argument("--feature-dir", type=Path, required=True)
    parser.add_argument("--train-research", action="store_true", help="Reserved for a separately verified trainer; never implicit")
    args = parser.parse_args(argv)
    if args.train_research:
        parser.error("Trainer/runtime not validated; use read-only preparation and the research plan. No model will be written.")
    try:
        clinical, clinical_sha = read_json(args.clinical)
        features, features_sha = read_json(args.features)
        report = prepare(clinical, features, args.feature_dir)
        print(json.dumps({"status": "PREPARED_NOT_TRAINED", "astSha256": AST_SHA256, "clinicalManifestSha256": clinical_sha, "featureManifestSha256": features_sha, "partitions": report, "holdoutFilesOpened": False}, indent=2))
        return 0
    except (OSError, ValueError, TypeError, KeyError, AttributeError, ImportError):
        print("Research preparation rejected input. Check consent, isolation, metadata and feature files. No output model was written.", file=sys.stderr)
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
