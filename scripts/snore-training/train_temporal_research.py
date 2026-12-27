#!/usr/bin/env python3
"""Explicit, offline experimental temporal head trainer using frozen AST features."""

import argparse
from collections import OrderedDict
import hashlib
import json
from pathlib import Path
import random
import re
import sys

import prepare_temporal_research as prep

SEED = 20261227


def output_path(path, repo=None):
    """Never choose a model/repository path or overwrite an existing artifact."""
    repo = repo or Path(__file__).resolve().parents[2]
    path = path.absolute()
    parent = path.parent
    prep.require(re.fullmatch(r"temporal-head-[A-Za-z0-9_-]{1,64}", path.name) is not None, "output basename")
    prep.require(parent.is_dir() and parent.resolve() == parent and not path.exists() and not path.is_symlink(), "output must be new, parent must be an existing direct directory")
    prep.require(not path.is_relative_to(repo.resolve()) and not any(part.casefold() in ("models", "public") for part in path.parts), "output must be outside application and model directories")
    return path


def labels_for(row, block):
    import numpy as np
    start, _ = row["analyzed"][block]
    return np.array([any(start + i * 5 < end and begin < start + (i + 1) * 5 for begin, end in row["events"]) for i in range(12)], dtype=np.float32)


def fit_physical_normalization(records, directory, physical):
    """Train-only statistics, never calibration or holdout feature access."""
    import numpy as np
    count = np.zeros(4, dtype=np.int64)
    sums = np.zeros(4, dtype=np.float64)
    square = np.zeros(4, dtype=np.float64)
    if physical:
        for row in records.values():
            if row["split"] != "train":
                continue
            matrix = prep.open_features(directory, row["feature"], physical)
            for block in matrix:
                value, mask = block[:, 768:772].astype(np.float64), block[:, 772:776].astype(bool)
                count += mask.sum(axis=0)
                sums += np.where(mask, value, 0).sum(axis=0)
                square += np.where(mask, value * value, 0).sum(axis=0)
            del matrix
    safe_count = np.maximum(count, 1)
    mean = sums / safe_count
    var = np.maximum(square / safe_count - mean * mean, 0)
    scale = np.sqrt(var)
    scale = np.where(scale > 1e-6, scale, 1)
    prep.require(np.isfinite(mean).all() and np.isfinite(scale).all(), "invalid normalization")
    return {"counts": count.tolist(), "mean": mean.tolist(), "scale": scale.tolist()}


def transform_block(block, physical, stats):
    import numpy as np
    result = np.array(block, dtype=np.float32, copy=True)
    if physical:
        mask = result[:, 772:776].copy()
        # A feature never observed in train is unavailable everywhere, including validation.
        mask[:, np.array(stats["counts"]) == 0] = 0
        value = (result[:, 768:772].astype(np.float64) - np.array(stats["mean"])) / np.array(stats["scale"])
        result[:, 768:772] = np.where(mask == 1, np.clip(value, -20, 20), 0).astype(np.float32)
        result[:, 772:776] = mask
    prep.require(np.isfinite(result).all(), "nonfinite transformed input")
    return result


class FrozenBlocks:
    """Only one requested partition, bounded mmap cache, no audio/model loader."""

    def __init__(self, records, directory, physical, stats, split):
        prep.require(split in ("train", "calibration"), "holdout forbidden")
        self.rows = [(rid, row) for rid, row in records.items() if row["split"] == split]
        block_count = sum(len(row["analyzed"]) for _, row in self.rows)
        prep.require(0 < block_count <= 2_000_000, "dataset block count")
        self.index = [(i, block) for i, (_, row) in enumerate(self.rows) for block in range(len(row["analyzed"]))]
        self.directory, self.physical, self.stats = directory, physical, stats
        self.cache = OrderedDict()

    def __len__(self):
        return len(self.index)

    def __getitem__(self, i):
        row_index, block = self.index[i]
        rid, row = self.rows[row_index]
        if rid not in self.cache:
            if len(self.cache) >= 4:
                self.cache.popitem(last=False)
            # Reverify SHA and shape on each newly opened file; cached handles remain read-only.
            self.cache[rid] = prep.open_features(self.directory, row["feature"], self.physical)
        self.cache.move_to_end(rid)
        return transform_block(self.cache[rid][block], self.physical, self.stats), labels_for(row, block), i


class EpochBlockSampler:
    """Shuffle recordings and blocks deterministically, keeping mmap reuse bounded."""

    def __init__(self, dataset, seed=SEED):
        self.dataset, self.seed, self.epoch = dataset, seed, 0

    def __len__(self):
        return len(self.dataset)

    def __iter__(self):
        rng = random.Random(self.seed + self.epoch)
        self.epoch += 1
        groups = []
        offset = 0
        for _, row in self.dataset.rows:
            count = len(row["analyzed"])
            group = list(range(offset, offset + count))
            rng.shuffle(group)
            groups.append(group)
            offset += count
        rng.shuffle(groups)
        # Alternate a small group of recording streams, with four cached memmaps.
        for start in range(0, len(groups), 4):
            batch = groups[start:start + 4]
            for i in range(max(map(len, batch))):
                for group in batch:
                    if i < len(group):
                        yield group[i]


def check_device(torch, requested):
    if requested == "cpu":
        return "cpu"
    prep.require(requested == "rocm" and bool(torch.version.hip) and torch.cuda.is_available(), "ROCm device unavailable; explicitly select CPU if desired")
    prep.require(torch.cuda.is_bf16_supported(), "ROCm BF16 unavailable; explicitly select CPU")
    return "cuda:0"  # PyTorch HIP intentionally uses the cuda namespace.


def build_head(torch, width):
    nn = torch.nn

    class TemporalHead(nn.Module):
        def __init__(self):
            super().__init__()
            self.project = nn.Linear(width, 64)
            self.position = nn.Parameter(torch.zeros(1, 12, 64))
            nn.init.normal_(self.position, std=0.02)
            # Explicit eager MHA blocks; no causal restriction for offline 60 s screening.
            self.blocks = nn.ModuleList([nn.TransformerEncoderLayer(d_model=64, nhead=4, dim_feedforward=128, dropout=0.1, batch_first=True, norm_first=True, activation="gelu") for _ in range(2)])
            self.norm = nn.LayerNorm(64)
            self.output = nn.Linear(64, 1)

        def forward(self, x):
            x = self.project(x) + self.position
            for layer in self.blocks:
                x = layer(x)
            return self.output(self.norm(x)).squeeze(-1)

    return TemporalHead()


def sha_file(path):
    with path.open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()


def run_training(args, torch):
    import numpy as np
    output = output_path(args.output)
    prep.require(1 <= args.epochs <= 100 and 1 <= args.batch_size <= 64 and prep.number(args.lr, 1e-6, 0.1), "training bounds")
    prep.require(prep.number(args.min_precision, 0.5, 1) and prep.number(args.max_false_events_per_hour, 0, 3600), "predeclared calibration constraints")
    clinical, clinical_sha = prep.read_json(args.clinical)
    feature_manifest, feature_sha = prep.read_json(args.features)
    totals = prep.prepare(clinical, feature_manifest, args.feature_dir)
    physical, records = prep.validate_metadata(clinical, feature_manifest)
    device = check_device(torch, args.device)
    random.seed(SEED)
    np.random.seed(SEED)
    torch.manual_seed(SEED)
    torch.use_deterministic_algorithms(True)
    if args.device == "rocm":
        torch.cuda.manual_seed_all(SEED)
        torch.backends.cudnn.benchmark = False
    stats = fit_physical_normalization(records, args.feature_dir, physical)
    training = FrozenBlocks(records, args.feature_dir, physical, stats, "train")
    calibration = FrozenBlocks(records, args.feature_dir, physical, stats, "calibration")
    loader = torch.utils.data.DataLoader(training, batch_size=args.batch_size, sampler=EpochBlockSampler(training), num_workers=0, generator=torch.Generator().manual_seed(SEED))
    validation = torch.utils.data.DataLoader(calibration, batch_size=args.batch_size, shuffle=False, num_workers=0)
    head = build_head(torch, 768 + 2 * len(physical)).to(device)
    optimizer = torch.optim.AdamW(head.parameters(), lr=args.lr, weight_decay=0.01)
    positive = totals["train"]["positiveWindows"]
    negative = totals["train"]["blocks"] * 12 - positive
    # Imbalance derived exclusively from train, bounded against runaway gradients.
    positive_weight = max(0.1, min(20.0, negative / positive))
    criterion = torch.nn.BCEWithLogitsLoss(pos_weight=torch.tensor(positive_weight, device=device))
    use_bf16 = args.device == "rocm"
    train_loss = []
    for _ in range(args.epochs):
        head.train()
        total, count = 0., 0
        for x, y, _indices in loader:
            x, y = x.to(device), y.to(device)
            optimizer.zero_grad(set_to_none=True)
            with torch.autocast(device_type="cuda" if use_bf16 else "cpu", dtype=torch.bfloat16, enabled=use_bf16):
                logits = head(x)
            loss = criterion(logits.float(), y)
            if not torch.isfinite(loss).item():
                raise ValueError("nonfinite loss")
            loss.backward()
            torch.nn.utils.clip_grad_norm_(head.parameters(), max_norm=1.0, error_if_nonfinite=True)
            optimizer.step()
            total += loss.item() * len(x)
            count += len(x)
        train_loss.append(total / count)
    head.eval()
    scores = [{"split": "calibration", "analyzed": row["analyzed"], "events": row["events"], "probabilities": [None] * len(row["analyzed"])} for _, row in calibration.rows]
    with torch.inference_mode():
        for x, _y, indices in validation:
            # Calibration uses FP32, matching a future CPU export.
            probs = torch.sigmoid(head(x.to(device)).float()).cpu().tolist()
            for i, values in zip(indices.tolist(), probs):
                ri, bi = calibration.index[i]
                scores[ri]["probabilities"][bi] = values
    threshold = prep.select_calibration_threshold(scores, args.min_precision, args.max_false_events_per_hour)
    if threshold is None:
        print(json.dumps({"status": "REJECTED_CALIBRATION", "candidateWritten": False, "holdoutFilesOpened": False}))
        return 2
    # New directory only after candidate passes the predeclared calibration proxy.
    output.mkdir(exist_ok=False)
    incomplete = output / "INCOMPLETE"
    incomplete.write_text("Not a complete research artifact.\n", encoding="utf-8")
    weights = output / "head.pt"
    torch.save({name: value.detach().cpu().contiguous() for name, value in head.state_dict().items()}, weights)
    report = {"format": "snorvox-temporal-head-research-v1", "status": "CALIBRATION_PROXY_PASSED_NOT_RELEASED", "astSha256": prep.AST_SHA256, "clinicalManifestSha256": clinical_sha, "featureManifestSha256": feature_sha, "weightsSha256": sha_file(weights), "seed": SEED, "device": args.device, "trainingDtype": "bf16-autocast" if use_bf16 else "float32", "torchVersion": str(torch.__version__), "hipVersion": torch.version.hip, "deviceName": torch.cuda.get_device_name(0) if use_bf16 else "CPU", "architecture": {"inputWidth": 768 + 2 * len(physical), "hidden": 64, "layers": 2, "heads": 4, "windowSeconds": 5, "windowsPerBlock": 12}, "physicalFields": physical, "physicalNormalization": stats, "training": {"epochs": args.epochs, "batchSize": args.batch_size, "learningRate": args.lr, "positiveWeight": positive_weight, "loss": train_loss}, "calibrationConstraints": {"minPrecision": args.min_precision, "maxFalseEventsPerHour": args.max_false_events_per_hour}, "calibrationProxy": threshold, "partitionCounts": totals, "holdoutFilesOpened": False, "clinicalValidated": False}
    metadata = output / "research.json"
    metadata.write_text(json.dumps(report, indent=2, allow_nan=False) + "\n", encoding="utf-8")
    (output / "SHA256SUMS").write_text(f"{sha_file(weights)}  head.pt\n{sha_file(metadata)}  research.json\n", encoding="ascii")
    incomplete.unlink()  # only our own marker in newly created output directory
    print(json.dumps({"status": report["status"], "calibrationProxy": threshold, "holdoutFilesOpened": False}))
    return 0


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--train-research", action="store_true", required=True)
    for name in ("clinical", "features", "feature-dir", "output"):
        parser.add_argument("--" + name, type=Path, required=True)
    parser.add_argument("--device", choices=("rocm", "cpu"), required=True)
    parser.add_argument("--min-precision", type=float, required=True)
    parser.add_argument("--max-false-events-per-hour", type=float, required=True)
    parser.add_argument("--epochs", type=int, default=15)
    parser.add_argument("--batch-size", type=int, default=16)
    parser.add_argument("--lr", type=float, default=3e-4)
    args = parser.parse_args(argv)
    try:
        import torch
    except ImportError:
        print("PyTorch runtime not available; no training or output.", file=sys.stderr)
        return 1
    try:
        return run_training(args, torch)
    except (OSError, ValueError, TypeError, KeyError, AttributeError, RuntimeError, OverflowError, ImportError):
        # Avoid disclosing identifiers, dataset paths or clinical input in logs.
        print("Research training stopped: precondition, device, deterministic operation or output failed. No release artifact authorized.", file=sys.stderr)
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
