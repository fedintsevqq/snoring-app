#!/usr/bin/env python3
"""Offline frozen AST v6.2 extractor for explicitly authorized local research WAVs."""
import argparse
import hashlib
import json
import math
from pathlib import Path
import re
import sys
import wave

import numpy as np
from prepare_temporal_research import (
    AST_SHA256, PARTITIONS, PHYSICAL, read_json, require, validate_metadata,
    identifier,
)

HEAD_SHA256 = "47aeb0c175efd192342cac9f7997012bd2e8ba3b99b9d0233baaaf0064b68427"
MODEL_BYTES = 348469591
HEAD_BYTES = 43629
RATE = 16000
WINDOW = 80000
FORMAT = "snorvox-ast-temporal-features-v1"
PLAN_FORMAT = "snorvox-ast-extraction-plan-v1"
RESEARCH_ROOT = Path(__file__).resolve().parents[2]


def linked(path):
    return path.is_symlink() or getattr(path, "is_junction", lambda: False)()


def local_regular(path):
    require(not str(path).startswith(("//", "\\\\")) and not linked(path) and path.is_file(), "local regular file required")
    return path


def local_directory(path):
    require(not str(path).startswith(("//", "\\\\")) and not linked(path) and path.is_dir(), "local directory required")
    return path.resolve(strict=True)


def pinned_bytes(path, expected_size, expected_digest):
    with local_regular(path).open("rb") as stream:
        raw = stream.read(expected_size + 1)
    require(len(raw) == expected_size and hashlib.sha256(raw).hexdigest() == expected_digest, "pinned artifact mismatch")
    return raw


class FrozenAst:
    def __init__(self, encoder_path, head_path):
        # The JS exact-v6.2 path reads ONNX logits, NOT the linear JSON weights.
        # Verify both pins; pass verified immutable bytes to ORT (no second path load).
        head = json.loads(pinned_bytes(head_path, HEAD_BYTES, HEAD_SHA256))
        require(head.get("modelVersion") == "v6.2-ast-finetuned" and
                head.get("embeddingDimensions") == 768 and
                head.get("windowSeconds") == 5 and head.get("sampleRate") == RATE and
                head["outputs"]["snore"]["threshold"] == .84, "head metadata")
        raw = pinned_bytes(encoder_path, MODEL_BYTES, AST_SHA256)
        import onnxruntime as ort
        options = ort.SessionOptions()
        options.intra_op_num_threads = 2
        options.inter_op_num_threads = 1
        self.session = ort.InferenceSession(raw, sess_options=options, providers=["CPUExecutionProvider"])
        require(self.session.get_providers() == ["CPUExecutionProvider"], "CPU-only runtime")
        inputs, outputs = self.session.get_inputs(), self.session.get_outputs()
        require(len(inputs) == 1 and inputs[0].name == "waveform" and inputs[0].type == "tensor(float)" and len(inputs[0].shape) == 2, "AST input")
        output = {x.name: x for x in outputs}
        require(set(("embedding", "logits")).issubset(output) and
                all(output[k].type == "tensor(float)" for k in ("embedding", "logits")), "AST outputs")

    def __call__(self, wave_array):
        return self.session.run(["embedding", "logits"], {"waveform": wave_array.reshape(1, WINDOW)})


def manifest_header():
    return {"format": FORMAT, "astSha256": AST_SHA256, "headSha256": HEAD_SHA256,
            "windowSeconds": 5, "windowsPerBlock": 12, "physicalFields": list(PHYSICAL),
            "extractorVersion": 1, "recordings": []}


def metadata_digest(value):
    return hashlib.sha256(json.dumps(value, sort_keys=True, separators=(",", ":"), ensure_ascii=False, allow_nan=False).encode("utf-8")).hexdigest()


def filename(rid):
    return "rec-" + hashlib.sha256(rid.encode("utf-8")).hexdigest()[:32] + ".npy"


def preflight(clinical, plan, phase, receipt=None):
    require(phase in ("fit", "independent-holdout"), "explicit extraction phase")
    require(plan.get("format") == PLAN_FORMAT and plan.get("recordings") and
            isinstance(plan["recordings"], list) and len(plan["recordings"]) <= 100000, "plan format")
    rows = {r["recordingId"]: r for r in clinical["recordings"]}
    selected, names, metadata = {}, set(), manifest_header()
    metadata["clinicalMetadataSha256"] = metadata_digest(clinical)
    metadata["planMetadataSha256"] = metadata_digest(plan)
    for entry in plan["recordings"]:
        require(isinstance(entry, dict) and set(entry) == {"recordingId", "audioFile", "blockStartsSeconds"}, "plan row schema")
        rid, name = entry["recordingId"], entry["audioFile"]
        require(identifier(rid) and rid in rows and rid not in selected and isinstance(name, str) and
                re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9_.-]{0,120}\.wav", name, re.I) and name.casefold() not in names,
                "unsafe or duplicate plan path/identity")
        names.add(name.casefold())
        selected[rid] = entry
        metadata["recordings"].append({"recordingId": rid, "file": filename(rid),
            # Placeholder only for metadata validation, never written to receipt.
            "sha256": hashlib.sha256(("preflight:" + rid).encode()).hexdigest(),
            "blockStartsSeconds": entry["blockStartsSeconds"]})
    _, validated = validate_metadata(clinical, metadata)
    holdout = {rid for rid, row in validated.items() if row["split"] == "holdout"}
    if phase == "fit":
        require(isinstance(receipt, dict), "separate custodian holdout receipt required")
        expected = manifest_header()
        require(all(receipt.get(k) == v for k, v in expected.items() if k != "recordings") and
                receipt.get("phase") == "independent-holdout" and
                receipt.get("clinicalMetadataSha256") == metadata["clinicalMetadataSha256"] and
                receipt.get("planMetadataSha256") == metadata["planMetadataSha256"], "holdout receipt provenance")
        received = receipt.get("recordings")
        require(isinstance(received, list) and len(received) == len(holdout), "holdout receipt coverage")
        by_id = {}
        for row in received:
            require(isinstance(row, dict) and row.get("recordingId") in holdout and row["recordingId"] not in by_id, "holdout receipt identity")
            rid = row["recordingId"]
            require(row.get("file") == filename(rid) and row.get("blockStartsSeconds") == selected[rid]["blockStartsSeconds"], "holdout receipt selection mismatch")
            by_id[rid] = row
        metadata["recordings"] = [by_id.get(r["recordingId"], r) for r in metadata["recordings"]]
        validate_metadata(clinical, metadata)
    else:
        require(receipt is None, "holdout phase must not consume fit receipt")
    active = [(rows[rid], selected[rid]) for rid in selected if
              (validated[rid]["split"] == "holdout") == (phase == "independent-holdout")]
    return active, metadata


def feature_block(reader, infer):
    matrix = np.zeros((12, 776), dtype="<f4")
    past = []
    previous_rms = None
    hann = np.hanning(WINDOW)
    for t in range(12):
        data = reader.readframes(WINDOW)
        require(len(data) == WINDOW * 2, "truncated PCM window")
        # Same normalization as native recorder import; no gain, resampling or padding.
        samples = np.frombuffer(data, dtype="<i2").astype(np.float32) / np.float32(32768)
        embedding, logit = infer(samples)
        require(isinstance(embedding, np.ndarray) and embedding.dtype == np.float32 and embedding.shape == (1, 768) and np.isfinite(embedding).all() and
                isinstance(logit, np.ndarray) and logit.dtype == np.float32 and logit.shape == (1,) and np.isfinite(logit).all(), "exact AST tensor contract")
        matrix[t, :768] = embedding[0]
        probability = 1 / (1 + math.exp(-max(-30., min(30., float(logit[0])))))
        x = samples.astype(np.float64)
        rms = float(np.sqrt(np.mean(x*x)))
        envelope = np.sqrt(np.mean(x.reshape(100, 800)**2, axis=1))
        spectrum = np.abs(np.fft.rfft(x * hann))**2
        ratio = min(1000., max(0., float(spectrum[5000:20000].sum()) / max(float(spectrum[400:2500].sum()), 1e-8)))
        # Match live rhythm's causal 50ms envelope and block-local prior context.
        if previous_rms is not None:
            cutoff = max(1e-4, .1 * float(np.percentile(past, 90)))
            trailing = 0
            for sample in reversed(past):
                if sample > cutoff:
                    break
                trailing += 1
            matrix[t, 768:770] = (trailing * .05, max(-60., min(60., 20*math.log10(max(rms, 1e-8) / max(previous_rms, 1e-8)))))
            matrix[t, 772:774] = 1
        matrix[t, 770:772] = (ratio, probability)
        matrix[t, 774:776] = 1
        previous_rms = rms
        past.extend(envelope.tolist())
    require(np.isfinite(matrix).all(), "non-finite features")
    return matrix


def extract_recording(row, entry, audio_root, output, infer):
    path = local_regular(audio_root / entry["audioFile"])
    require(path.resolve().parent == audio_root, "WAV escaped audio root")
    require(0 < path.stat().st_size <= 2 * RATE * 86400 + 1024 * 1024, "WAV size")
    with path.open("rb") as stream:
        require(hashlib.file_digest(stream, "sha256").hexdigest() == row["audioSha256"], "audio checksum mismatch")
        stream.seek(0)
        with wave.open(stream, "rb") as wav:
            require(wav.getnchannels() == 1 and wav.getsampwidth() == 2 and wav.getframerate() == RATE and wav.getcomptype() == "NONE", "exact PCM16 mono16k WAV required")
            frames = wav.getnframes()
            require(abs(frames / RATE - row["durationSeconds"]) <= .5 / RATE and frames >= 60 * RATE, "WAV duration mismatch")
            # Verify full declared data exists, including final sample even outside selected windows.
            wav.setpos(frames - 1)
            require(len(wav.readframes(1)) == 2, "truncated WAV")
            starts = entry["blockStartsSeconds"]
            array = np.lib.format.open_memmap(output, mode="w+", dtype="<f4", shape=(len(starts), 12, 776))
            try:
                for index, start in enumerate(starts):
                    wav.setpos(start * RATE)
                    array[index] = feature_block(wav, infer)
                array.flush()
            finally:
                del array
        stream.seek(0)
        require(hashlib.file_digest(stream, "sha256").hexdigest() == row["audioSha256"], "audio changed during extraction")
    with output.open("rb") as stream:
        digest = hashlib.file_digest(stream, "sha256").hexdigest()
    return {"recordingId": row["recordingId"], "file": output.name,
            "sha256": digest, "blockStartsSeconds": entry["blockStartsSeconds"]}


def extract(clinical, plan, phase, receipt, audio_dir, output_dir, infer_factory):
    active, metadata = preflight(clinical, plan, phase, receipt)
    audio_root = local_directory(audio_dir)
    parent = local_directory(output_dir.parent)
    require(re.fullmatch(r"ast-temporal-[A-Za-z0-9_-]{1,80}", output_dir.name) is not None and
            parent != RESEARCH_ROOT and RESEARCH_ROOT not in parent.parents and
            not any(part.casefold() in ("public", "models") for part in parent.parts) and
            not output_dir.exists() and not linked(output_dir), "new independent research output required")
    require(parent != audio_root and audio_root not in parent.parents, "output must be separate from audio root")
    output_dir = parent / output_dir.name
    infer = infer_factory()  # pin and runtime checks before output creation
    output_dir.mkdir(exist_ok=False, mode=0o700)
    artifacts = []
    try:
        completed = {}
        for row, entry in active:
            output = output_dir / filename(row["recordingId"])
            artifacts.append(output)
            completed[row["recordingId"]] = extract_recording(row, entry, audio_root, output, infer)
        if phase == "fit":
            metadata["recordings"] = [completed.get(row["recordingId"], row) for row in metadata["recordings"]]
            validate_metadata(clinical, metadata)
        else:
            metadata["recordings"] = list(completed.values())
        metadata["phase"] = phase
        manifest = output_dir / ("ast-temporal-features.json" if phase == "fit" else "holdout-receipt.json")
        artifacts.append(manifest)
        with manifest.open("x", encoding="utf-8") as stream:
            json.dump(metadata, stream, indent=2)
            stream.write("\n")
        return {"status": "EXTRACTED_NOT_TRAINED", "phase": phase, "recordings": len(active),
                "blocks": sum(len(e["blockStartsSeconds"]) for _, e in active), "holdoutFilesOpened": phase == "independent-holdout"}
    except BaseException:
        # Remove only artifacts created by this invocation in its exclusive directory.
        for artifact in artifacts:
            artifact.unlink(missing_ok=True)
        output_dir.rmdir()
        raise


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--clinical", type=Path, required=True)
    parser.add_argument("--plan", type=Path, required=True)
    parser.add_argument("--audio-dir", type=Path, required=True)
    parser.add_argument("--encoder", type=Path, required=True)
    parser.add_argument("--head", type=Path, required=True)
    parser.add_argument("--output", type=Path, required=True)
    parser.add_argument("--phase", choices=("fit", "independent-holdout"), default="fit")
    parser.add_argument("--holdout-receipt", type=Path)
    args = parser.parse_args()
    try:
        require((args.phase == "fit") == (args.holdout_receipt is not None), "phase/receipt mismatch")
        clinical, clinical_sha = read_json(local_regular(args.clinical))
        plan, plan_sha = read_json(local_regular(args.plan))
        receipt = read_json(local_regular(args.holdout_receipt))[0] if args.holdout_receipt else None
        report = extract(clinical, plan, args.phase, receipt, args.audio_dir, args.output, lambda: FrozenAst(args.encoder, args.head))
        print(json.dumps({**report, "clinicalManifestSha256": clinical_sha, "extractionPlanSha256": plan_sha}, indent=2))
        return 0
    except (Exception, KeyboardInterrupt):
        print("Extraction rejected or interrupted. Check authorized inputs, exact pins, local runtime, WAV format and split metadata.", file=sys.stderr)
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
