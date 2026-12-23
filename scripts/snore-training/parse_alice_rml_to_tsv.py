#!/usr/bin/env python3
"""Convert common Alice Sleepware/RML scored-event XML into extractor TSV rows.

This standard-library parser is intentionally conservative: it maps explicit
scored event names only. Respiratory intervals are PSG-aligned weak acoustic
labels, not labels proving that the microphone contains an event.
"""
from __future__ import annotations

import argparse
import csv
from datetime import datetime
import math
from pathlib import Path
import re
import sys
import xml.etree.ElementTree as ET

HEADER = [
    "edf", "participant_id", "channel_label", "start_seconds", "duration_seconds",
    "snore_label", "respiratory_pattern", "rml_event",
]
EVENT_TAGS = {"scoredevent", "event", "annotation", "scoredannotation", "scored_event"}
START_KEYS = {"start", "starttime", "start_time", "startseconds", "startsecondsfromlightsout", "eventstart", "position", "onset"}
DURATION_KEYS = {"duration", "durationseconds", "duration_seconds", "eventduration", "length"}
NAME_KEYS = {"eventconcept", "concept", "eventtype", "name", "type", "label", "description", "scored_event_type"}
STAGE_KEYS = {"stage", "sleepstage", "sleep_stage", "sleepstaging"}


def local_name(tag: str) -> str:
    return tag.rsplit("}", 1)[-1].split(":")[-1].lower().replace("-", "_")


def descendants(element: ET.Element):
    for child in element.iter():
        yield local_name(child.tag), (child.text or "").strip()


def field_values(element: ET.Element, keys: set[str]) -> list[str]:
    values = []
    for key, value in descendants(element):
        if key in keys and value:
            values.append(value)
    return values


def parse_time(
    value: str,
    *,
    is_duration: bool = False,
    recording_start_epoch: float | None = None,
) -> float | None:
    text = value.strip()
    try:
        number = float(text)
        return number if math.isfinite(number) and number >= 0 else None
    except ValueError:
        pass
    # ISO-8601 durations used by some RML writers, e.g. PT1M20.5S.
    iso_duration = re.fullmatch(r"P(?:T(?:(\d+(?:\.\d+)?)H)?(?:(\d+(?:\.\d+)?)M)?(?:(\d+(?:\.\d+)?)S)?)", text, re.I)
    if iso_duration:
        hours, minutes, seconds = (float(part or 0) for part in iso_duration.groups())
        return hours * 3600 + minutes * 60 + seconds
    # Clock strings may include a day prefix (D+HH:MM:SS) and milliseconds.
    clock = re.fullmatch(r"(?:(\d+)\+)?(\d{1,2}):(\d{2}):(\d{2}(?:\.\d+)?)", text)
    if clock:
        days, hours, minutes, seconds = clock.groups()
        return int(days or 0) * 86400 + int(hours) * 3600 + int(minutes) * 60 + float(seconds)
    if not is_duration:
        try:
            parsed = datetime.fromisoformat(text.replace("Z", "+00:00"))
            if recording_start_epoch is None or parsed.tzinfo is None:
                return None
            return parsed.timestamp() - recording_start_epoch
        except ValueError:
            return None
    return None


def classify_event(name: str, stage: str = "") -> tuple[str, str] | None:
    text = f"{name} {stage}".lower().replace("_", " ")
    if "hypopnea" in text or "hypopnoea" in text:
        return "hypopnea", "other"
    if "apnea" in text or "apnoea" in text:
        return "apnea", "other"
    if "snoring" in text or re.search(r"\bsnore\b", text):
        return "snore", "snore"
    stage_match = re.search(r"\b(rem|n[1-3]|stage\s*[1-4]|wake|awake|w)\b", text)
    if stage_match or "sleep stage" in text or "sleepstage" in text:
        token = stage_match.group(1).replace(" ", "") if stage_match else ""
        is_wake = token in {"wake", "awake", "w"}
        return ("wake" if is_wake else "sleep_stage"), "other"
    return None


def read_rml(
    path: Path,
    offset_seconds: float,
    recording_start_epoch: float | None = None,
) -> tuple[list[tuple[float, float, str, str]], list[tuple[float, float]]]:
    try:
        root = ET.parse(path).getroot()
    except (ET.ParseError, OSError) as error:
        raise SystemExit(f"Cannot read RML XML {path}: {error}") from error
    events: list[tuple[float, float, str, str]] = []
    sleep_spans: list[tuple[float, float]] = []
    seen: set[tuple[float, float, str]] = set()
    for element in root.iter():
        if local_name(element.tag) not in EVENT_TAGS:
            continue
        starts = field_values(element, START_KEYS)
        durations = field_values(element, DURATION_KEYS)
        names = field_values(element, NAME_KEYS)
        stages = field_values(element, STAGE_KEYS)
        # Some Alice exports encode EventConcept and Start/Duration attributes.
        for key, value in element.attrib.items():
            normalized = local_name(key)
            if normalized in START_KEYS and value: starts.insert(0, value)
            if normalized in DURATION_KEYS and value: durations.insert(0, value)
            if normalized in NAME_KEYS and value: names.insert(0, value)
            if normalized in STAGE_KEYS and value: stages.insert(0, value)
        start = next(
            (
                parse_time(value, recording_start_epoch=recording_start_epoch)
                for value in starts
                if parse_time(value, recording_start_epoch=recording_start_epoch) is not None
            ),
            None,
        )
        duration = next((parse_time(value, is_duration=True) for value in durations if parse_time(value, is_duration=True) is not None), None)
        if start is None or duration is None or duration <= 0:
            continue
        event_name = " ".join(names + stages) or ""
        kind = classify_event(event_name, " ".join(stages))
        if not kind:
            continue
        label, snore_label = kind
        start += offset_seconds
        if start < 0:
            continue
        end = start + duration
        identity = (round(start, 3), round(end, 3), label)
        if identity in seen:
            continue
        seen.add(identity)
        if label == "sleep_stage":
            sleep_spans.append((start, end))
        elif label != "wake":
            events.append((start, end, label, snore_label))
    return sorted(events), sorted(sleep_spans)


def merge_intervals(intervals: list[tuple[float, float]]) -> list[tuple[float, float]]:
    merged: list[list[float]] = []
    for start, end in sorted(intervals):
        if not merged or start > merged[-1][1]:
            merged.append([start, end])
        else:
            merged[-1][1] = max(merged[-1][1], end)
    return [(start, end) for start, end in merged]


def normal_windows(sleep_spans: list[tuple[float, float]], event_spans: list[tuple[float, float]],
                   duration: float | None, window: float, hop: float, assume_sleep: bool) -> list[tuple[float, float]]:
    if not sleep_spans:
        if duration is None or not assume_sleep:
            return []
        sleep_spans = [(0.0, duration)]
    sleep_spans = merge_intervals(sleep_spans)
    events = merge_intervals(event_spans)
    result = []
    for sleep_start, sleep_end in sleep_spans:
        cursor = sleep_start
        blockers = [(max(sleep_start, a), min(sleep_end, b)) for a, b in events if b > sleep_start and a < sleep_end]
        for start, end in blockers:
            while cursor + window <= start:
                result.append((cursor, cursor + window))
                cursor += hop
            cursor = max(cursor, end)
        while cursor + window <= sleep_end:
            result.append((cursor, cursor + window))
            cursor += hop
    return result


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--rml", required=True, help="local Alice Sleepware .RML/.XML file")
    parser.add_argument("--edf", required=True, help="relative EDF path for the downstream segment exporter")
    parser.add_argument("--participant-id", required=True, help="stable pseudonymous subject/group ID")
    parser.add_argument("--channel-label", required=True, help="exact EDF microphone label, e.g. the verified mic-channel name")
    parser.add_argument("--output", required=True, help="annotation TSV; rows append when --append is passed")
    parser.add_argument("--append", action="store_true")
    parser.add_argument("--recording-start", help="ISO-8601 EDF start timestamp with timezone; enables absolute ISO event timestamps in RML")
    parser.add_argument("--offset-seconds", type=float, default=0, help="manual RML-to-EDF relative time correction (may be negative)")
    parser.add_argument("--duration-seconds", type=float, help="EDF duration for normal-complement generation if no sleep-stage spans are present")
    parser.add_argument("--assume-sleep-throughout", action="store_true", help="explicitly treat the full supplied EDF duration as sleep for negative sampling")
    parser.add_argument("--normal-window-seconds", type=float, default=5.0)
    parser.add_argument("--normal-hop-seconds", type=float, default=60.0, help="stride between unlabeled normal-sleep windows; defaults to sparse sampling")
    args = parser.parse_args()
    if Path(args.edf).is_absolute() or ".." in Path(args.edf).parts:
        parser.error("--edf must be relative to the extractor's --data-root")
    if not args.participant_id.strip() or re.search(r"[^A-Za-z0-9._-]", args.participant_id):
        parser.error("--participant-id must be a pseudonymous token using letters, digits, dot, underscore or dash")
    if not math.isfinite(args.offset_seconds):
        parser.error("--offset-seconds must be finite")
    recording_start_epoch = None
    if args.recording_start:
        try:
            recording_start = datetime.fromisoformat(args.recording_start.replace("Z", "+00:00"))
            if recording_start.tzinfo is None:
                raise ValueError("timezone offset is required")
            recording_start_epoch = recording_start.timestamp()
        except ValueError as error:
            parser.error(f"--recording-start must be ISO-8601 with timezone: {error}")
    if args.duration_seconds is not None and (not math.isfinite(args.duration_seconds) or args.duration_seconds <= 0):
        parser.error("--duration-seconds must be positive")
    if args.normal_window_seconds < 0.975 or args.normal_hop_seconds <= 0:
        parser.error("normal window must be >=0.975s and hop must be positive")

    events, sleep_spans = read_rml(Path(args.rml), args.offset_seconds, recording_start_epoch)
    normals = normal_windows(
        sleep_spans,
        [(start, end) for start, end, _, _ in events],
        args.duration_seconds,
        args.normal_window_seconds,
        args.normal_hop_seconds,
        args.assume_sleep_throughout,
    )
    rows = []
    for start, end, label, snore_label in events:
        rows.append({
            "edf": args.edf,
            "participant_id": args.participant_id,
            "channel_label": args.channel_label,
            "start_seconds": f"{start:.3f}",
            "duration_seconds": f"{end - start:.3f}",
            "snore_label": snore_label,
            "respiratory_pattern": "1",
            "rml_event": label,
        })
    for start, end in normals:
        rows.append({
            "edf": args.edf,
            "participant_id": args.participant_id,
            "channel_label": args.channel_label,
            "start_seconds": f"{start:.3f}",
            "duration_seconds": f"{end - start:.3f}",
            "snore_label": "other",
            "respiratory_pattern": "0",
            "rml_event": "normal_sleep_sampled",
        })
    rows.sort(key=lambda row: float(row["start_seconds"]))
    output_path = Path(args.output)
    output_path.parent.mkdir(parents=True, exist_ok=True)
    write_header = not args.append or not output_path.exists() or output_path.stat().st_size == 0
    with output_path.open("a" if args.append else "w", newline="", encoding="utf-8") as destination:
        writer = csv.DictWriter(destination, fieldnames=HEADER, delimiter="\t", lineterminator="\n")
        if write_header:
            writer.writeheader()
        writer.writerows(rows)
    counts = {name: sum(1 for row in rows if row["rml_event"] == name) for name in sorted({row["rml_event"] for row in rows})}
    print(f"Parsed {len(events)} scored respiratory/snore events; wrote {len(normals)} sparse normal-sleep windows.")
    if not sleep_spans and not args.assume_sleep_throughout:
        print("No scored sleep-stage spans found: normal windows were not synthesized. Pass --duration-seconds and --assume-sleep-throughout only if verified.")
    print("Row counts: " + ", ".join(f"{key}={value}" for key, value in counts.items()))
    print(f"TSV: {output_path}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
