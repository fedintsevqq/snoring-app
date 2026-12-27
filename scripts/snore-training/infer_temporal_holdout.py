#!/usr/bin/env python3
"""Independent offline CPU inference of a frozen pooled respiratory research head."""
import argparse
import hashlib
import io
import json
from pathlib import Path
import re
import sys

import prepare_temporal_research as prep
import train_temporal_research as trainer
from extract_temporal_features import (
    HEAD_SHA256, manifest_header, metadata_digest, local_regular, local_directory,
    linked,
)

MAX_CHECKPOINT_BYTES = 8 * 1024 * 1024
REPO = Path(__file__).resolve().parents[2]


def raw_bytes(path, maximum):
    with local_regular(path).open("rb") as stream:
        raw = stream.read(maximum + 1)
    prep.require(0 < len(raw) <= maximum, "file size")
    return raw


def hash_bytes(raw):
    return hashlib.sha256(raw).hexdigest()


def verified_candidate(directory, expected_research, expected_weights):
    """External pins are required, not just self-authored sidecar hashes."""
    prep.require(prep.digest(expected_research) and prep.digest(expected_weights), "candidate pins")
    root = local_directory(directory)
    prep.require(root == directory.absolute() and not (root / "INCOMPLETE").exists() and not linked(root / "INCOMPLETE"), "incomplete or indirect candidate directory")
    meta = raw_bytes(root / "research.json", prep.MAX_METADATA_BYTES)
    raw = raw_bytes(root / "head.pt", MAX_CHECKPOINT_BYTES)
    sums = raw_bytes(root / "SHA256SUMS", 500).decode("ascii").splitlines()
    prep.require(
        hash_bytes(meta) == expected_research and hash_bytes(raw) == expected_weights and
        sorted(sums) == sorted([f"{expected_research}  research.json", f"{expected_weights}  head.pt"]),
        "candidate file or sidecar SHA mismatch",
    )
    report = json.loads(meta)
    prep.require(report.get("weightsSha256") == expected_weights, "candidate report weight mismatch")
    return report, raw


def validate_bundle(clinical, clinical_sha, fit, fit_sha, receipt, research):
    """Validate metadata; return only independent-holdout plan, with no labels."""
    physical, records = prep.validate_metadata(clinical, fit)
    expected_header = {k:v for k,v in manifest_header().items() if k != "recordings"}
    # Only the actual pinned extractor contract is accepted. No rewritten fit
    # manifest or unbound independently generated holdout arrays.
    prep.require(all(fit.get(k) == v and receipt.get(k) == v for k,v in expected_header.items()), "extractor provenance")
    prep.require(fit.get("phase") == "fit" and receipt.get("phase") == "independent-holdout" and
                 fit.get("clinicalMetadataSha256") == metadata_digest(clinical) == receipt.get("clinicalMetadataSha256") and
                 prep.digest(fit.get("planMetadataSha256")) and receipt.get("planMetadataSha256") == fit["planMetadataSha256"],
                 "holdout receipt provenance")
    prep.require(research.get("format") == "snorvox-temporal-head-research-v1" and
                 research.get("status") == "CALIBRATION_PROXY_PASSED_NOT_RELEASED" and
                 research.get("holdoutFilesOpened") is False and research.get("clinicalValidated") is False and
                 research.get("astSha256") == prep.AST_SHA256 and
                 research.get("clinicalManifestSha256") == clinical_sha and
                 research.get("featureManifestSha256") == fit_sha and
                 prep.digest(research.get("weightsSha256")) and research.get("seed") == trainer.SEED, "frozen candidate provenance")
    prep.require(research.get("architecture") == {"inputWidth":768+2*len(physical), "hidden":64, "layers":2, "heads":4, "windowSeconds":5, "windowsPerBlock":12}
                 and research.get("physicalFields") == physical, "candidate architecture")
    stats = research.get("physicalNormalization", {})
    prep.require(set(stats) == {"counts","mean","scale"} and
                 all(isinstance(stats[key], list) and len(stats[key]) == 4 for key in stats) and
                 all(type(v) is int and 0 <= v <= 24_000_000 for v in stats["counts"]) and
                 all(prep.number(v,-1e8,1e8) for v in stats["mean"]) and
                 all(prep.number(v,1e-6,1e8) for v in stats["scale"]), "frozen normalization")
    proxy, constraints = research.get("calibrationProxy", {}), research.get("calibrationConstraints", {})
    threshold = proxy.get("threshold")
    prep.require(prep.number(threshold,0.05,0.95) and threshold in [step/20 for step in range(1,20)] and
                 prep.number(proxy.get("precision"),0,1) and prep.number(proxy.get("recall"),0,1) and proxy["recall"]>0 and
                 prep.number(proxy.get("falseEventsPerHour"),0,3600) and
                 prep.number(constraints.get("minPrecision"),0.5,1) and
                 prep.number(constraints.get("maxFalseEventsPerHour"),0,3600) and
                 proxy["precision"]>=constraints["minPrecision"] and
                 proxy["falseEventsPerHour"]<=constraints["maxFalseEventsPerHour"], "frozen calibration constraints")
    gold = {r["recordingId"]: r for r in clinical["recordings"] if r.get("kind") == "reference" and r.get("split") == "holdout"}
    expected = {rid: row for rid,row in records.items() if row["split"] == "holdout"}
    received = receipt.get("recordings")
    prep.require(gold and set(gold) == set(expected) and isinstance(received,list) and len(received)==len(expected), "complete gold holdout receipt required")
    result = {}
    for entry in received:
        rid = entry.get("recordingId")
        prep.require(rid in expected and rid not in result and entry == expected[rid]["feature"], "holdout receipt differs from frozen fit manifest")
        analyzed = expected[rid]["analyzed"]
        scorable = prep.spans(gold[rid]["reference"]["scorable"], gold[rid]["durationSeconds"])
        prep.require(all(prep.covered(s,analyzed) for s in scorable), "holdout coverage must include all prespecified scorable intervals")
        result[rid] = {"feature": entry, "analyzed": analyzed}
    return result


def load_state_bytes(torch, raw):
    # No path re-open, no unsafe fallback, no allowlisting custom pickle globals.
    return torch.load(io.BytesIO(raw), map_location="cpu", weights_only=True)


def cpu_predictor(torch, raw, research):
    """Actual PyTorch runtime requires separate synthetic smoke on training host."""
    state = load_state_bytes(torch, raw)
    model = trainer.build_head(torch, research["architecture"]["inputWidth"]).cpu().float()
    expected = model.state_dict()
    prep.require(isinstance(state, dict) and set(state) == set(expected), "unexpected checkpoint keys")
    for key,value in state.items():
        prep.require(type(value) is torch.Tensor and value.device.type == "cpu" and value.dtype == torch.float32 and
                     value.shape == expected[key].shape and torch.isfinite(value).all().item(), "unexpected checkpoint tensor")
    model.load_state_dict(state, strict=True)
    model.eval()
    torch.set_num_threads(2)
    torch.use_deterministic_algorithms(True)
    def predict(block):
        with torch.inference_mode():
            logits = model(torch.from_numpy(block).unsqueeze(0))
            prep.require(tuple(logits.shape)==(1,12) and logits.dtype==torch.float32 and torch.isfinite(logits).all().item(), "invalid research head output")
            return torch.sigmoid(logits).cpu().tolist()[0]
    return predict


def verify_feature_after(directory, entry):
    # Verify post-read SHA too; detects ordinary concurrent replacement/mutation.
    path = local_regular(directory / entry["file"])
    prep.require(path.resolve().parent == directory.resolve(), "holdout file location")
    with path.open("rb") as stream:
        prep.require(hashlib.file_digest(stream, "sha256").hexdigest() == entry["sha256"], "holdout feature changed")


def predict_recordings(rows, directory, research, infer):
    output = []
    physical, stats = research["physicalFields"], research["physicalNormalization"]
    threshold = research["calibrationProxy"]["threshold"]
    for rid,row in rows.items():
        matrix = prep.open_features(directory,row["feature"],physical)
        runs = []
        for i,(start,end) in enumerate(row["analyzed"]):
            values = infer(trainer.transform_block(matrix[i],physical,stats))
            prep.require(isinstance(values,list) and len(values)==12 and all(prep.number(p,0,1) for p in values),"invalid holdout predictions")
            for j,p in enumerate(values):
                if p < threshold:
                    continue
                a,b = start+j*5,start+(j+1)*5
                if runs and runs[-1]["end"] == a:
                    runs[-1]["end"] = b
                else:
                    runs.append({"start":a,"end":b,"kind":"respiratory"})
        del matrix
        verify_feature_after(directory,row["feature"])
        output.append({"recordingId":rid,"analyzed":[{"start":a,"end":b} for a,b in row["analyzed"]],"events":runs})
    return output


def output_file(path):
    parent = local_directory(path.parent)
    prep.require(parent == path.parent.absolute() and not path.exists() and not linked(path) and
                 not parent.is_relative_to(REPO) and not any(p.casefold() in ("public","models") for p in parent.parts) and
                 re.fullmatch(r"temporal-holdout-[A-Za-z0-9_-]{1,80}\.json",path.name), "new independent research JSON required")
    return parent / path.name


def run(args, torch):
    output = output_file(args.output)
    research, raw = verified_candidate(args.candidate_dir,args.research_sha256,args.weights_sha256)
    clinical,cs = prep.read_json(local_regular(args.clinical))
    fit,fs = prep.read_json(local_regular(args.features))
    receipt,rs = prep.read_json(local_regular(args.holdout_receipt))
    protocol,ps = prep.read_json(local_regular(args.protocol))
    prep.require(ps == args.protocol_sha256 and set(protocol)=={"toleranceSeconds","negativeWindowSeconds"} and
                 prep.number(protocol["toleranceSeconds"],0,30) and prep.number(protocol["negativeWindowSeconds"],1,120), "frozen evaluation protocol")
    rows = validate_bundle(clinical,cs,fit,fs,receipt,research)
    directory = local_directory(args.holdout_dir)
    prep.require(directory == args.holdout_receipt.resolve().parent and directory != args.features.resolve().parent, "separate holdout feature directory")
    infer = cpu_predictor(torch,raw,research)
    predictions = predict_recordings(rows,directory,research,infer)
    report = {"format":"snorvox-clinical-pooled-candidate-v1","candidateSha256":args.weights_sha256,
              "calibrationFrozenBeforeHoldout":True,"threshold":research["calibrationProxy"]["threshold"],
              "provenance":{"astSha256":prep.AST_SHA256,"astHeadSha256":HEAD_SHA256,"researchMetadataSha256":args.research_sha256,
                            "clinicalManifestSha256":cs,"featureManifestSha256":fs,"holdoutReceiptSha256":rs,
                            "evaluationProtocolSha256":ps,"inferenceRuntime":"torch-cpu-fp32","torchVersion":str(torch.__version__)},
              "recordings":predictions}
    # Write only an exclusive local output after *all* inference succeeds.
    with output.open("x", encoding="utf-8") as stream:
        json.dump(report,stream,indent=2,allow_nan=False)
        stream.write("\n")
    print(json.dumps({"status":"HOLDOUT_PREDICTIONS_NOT_CLINICALLY_VALIDATED","recordings":len(predictions),"candidateManifestSha256":trainer.sha_file(output)}))
    return 0


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--infer-holdout",action="store_true",required=True)
    for name in ("clinical","features","holdout-receipt","holdout-dir","candidate-dir","protocol","output"):
        parser.add_argument("--"+name,type=Path,required=True)
    for name in ("research-sha256","weights-sha256","protocol-sha256"):
        parser.add_argument("--"+name,required=True)
    args = parser.parse_args()
    try:
        import torch
        return run(args,torch)
    except (Exception,KeyboardInterrupt):
        print("Holdout inference rejected or interrupted. Check frozen pins, independent receipt, coverage and CPU PyTorch runtime. No clinical validation follows.",file=sys.stderr)
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
