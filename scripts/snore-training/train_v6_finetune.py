#!/usr/bin/env python3
"""Fine-tune an Audio Spectrogram Transformer on subject-isolated snore labels.

Dependencies: torch (CPU, CUDA, or ROCm build), transformers, soundfile, scipy,
librosa, and onnx. The checkpoint must be available locally or downloadable;
verify upstream model and dataset terms before production use.
"""
from __future__ import annotations

import argparse
import hashlib
import json
import math
import random
from pathlib import Path
from typing import Any

import librosa
import numpy as np
import soundfile as sf
import torch
import torch.nn as nn
import torch.nn.functional as F
from scipy.signal import resample_poly
from torch.utils.data import DataLoader, Dataset
from transformers import ASTFeatureExtractor, ASTModel

RATE = 16_000
WINDOW_SECONDS = 5.0
WINDOW_SAMPLES = int(RATE * WINDOW_SECONDS)


def stable_split(group: str, seed: int) -> str:
    number = int.from_bytes(hashlib.sha256(f"{seed}:{group}".encode()).digest()[:8], "big") % 100
    return "train" if number < 70 else "validation" if number < 85 else "test"


def load_manifest(path: Path, seed: int) -> list[dict[str, Any]]:
    rows = [json.loads(line) for line in path.read_text().splitlines() if line.strip()]
    rows = [row for row in rows if row.get("label") != "uncertain"]
    if any(row.get("label") not in {"snore", "other"} for row in rows):
        raise ValueError("labels must be 'snore', 'other', or 'uncertain' (uncertain rows are skipped)")
    assignments: dict[str, str] = {}
    for row in rows:
        if not row.get("subjectId") or not row.get("source"):
            raise ValueError("Every manifest row must have source and subjectId for group isolation")
        group = f"{row['source']}::{row['subjectId']}"
        split = stable_split(group, seed)
        if group in assignments and assignments[group] != split:
            raise AssertionError("subject group crossed dataset splits")
        assignments[group] = split
        row["_split"] = split
    for split in ("train", "validation", "test"):
        classes = {int(row.get("label") == "snore") for row in rows if row["_split"] == split}
        if classes != {0, 1}:
            raise ValueError(f"{split} partition does not contain both snore and non-snore labels")
    return rows


def read_audio(path: Path) -> np.ndarray:
    wave, sr = sf.read(path, dtype="float32", always_2d=True)
    mono = wave.mean(axis=1)
    if sr != RATE:
        divisor = math.gcd(int(sr), RATE)
        mono = resample_poly(mono, RATE // divisor, int(sr) // divisor).astype(np.float32)
    if len(mono) >= WINDOW_SAMPLES:
        # Deterministic center crop keeps training and export window definitions aligned.
        start = (len(mono) - WINDOW_SAMPLES) // 2
        mono = mono[start : start + WINDOW_SAMPLES]
    else:
        mono = np.pad(mono, (0, WINDOW_SAMPLES - len(mono)))
    return np.asarray(mono, dtype=np.float32)


class ManifestDataset(Dataset):
    def __init__(self, rows: list[dict[str, Any]], root: Path, split: str):
        self.rows = [row for row in rows if row["_split"] == split]
        self.root = root

    def __len__(self) -> int:
        return len(self.rows)

    def __getitem__(self, index: int) -> tuple[torch.Tensor, torch.Tensor]:
        row = self.rows[index]
        wave = read_audio(self.root / row["audio"])
        return torch.from_numpy(wave), torch.tensor(float(row["label"] == "snore"))


class ASTWaveformEncoder(nn.Module):
    """AST plus an exportable waveform-to-log-mel frontend and binary snore head."""

    def __init__(self, encoder: ASTModel, feature_extractor: ASTFeatureExtractor, n_mels: int = 128, max_frames: int = 1024):
        super().__init__()
        self.encoder = encoder
        self.head = nn.Linear(encoder.config.hidden_size, 1)
        mel = librosa.filters.mel(sr=RATE, n_fft=400, n_mels=n_mels, fmin=0, fmax=RATE / 2, htk=True, norm=None)
        self.register_buffer("mel_filter", torch.tensor(mel, dtype=torch.float32))
        self.register_buffer("hann_window", torch.hann_window(400, periodic=True))
        self.register_buffer("feature_mean", torch.tensor(float(feature_extractor.mean), dtype=torch.float32))
        self.register_buffer("feature_std", torch.tensor(float(feature_extractor.std), dtype=torch.float32))
        self.max_frames = max_frames

    def waveform_to_features(self, waveform: torch.Tensor) -> torch.Tensor:
        spectrum = torch.stft(waveform, n_fft=400, hop_length=160, win_length=400, window=self.hann_window, center=True, return_complex=True)
        power = spectrum.abs().pow(2)
        mel = torch.einsum("mf,bft->btm", self.mel_filter, power)
        log_mel = torch.log(torch.clamp(mel, min=1e-10))
        log_mel = (log_mel - self.feature_mean) / self.feature_std
        if log_mel.shape[1] < self.max_frames:
            log_mel = F.pad(log_mel, (0, 0, 0, self.max_frames - log_mel.shape[1]))
        else:
            log_mel = log_mel[:, : self.max_frames, :]
        return log_mel

    def forward(self, waveform: torch.Tensor) -> tuple[torch.Tensor, torch.Tensor]:
        features = self.waveform_to_features(waveform)
        outputs = self.encoder(input_values=features, return_dict=True)
        embedding = outputs.last_hidden_state[:, 0, :]
        return embedding, self.head(embedding).squeeze(-1)


def metrics(logits: np.ndarray, labels: np.ndarray, threshold: float = 0.5) -> dict[str, float | int]:
    scores = 1 / (1 + np.exp(-np.clip(logits, -30, 30)))
    predictions = scores >= threshold
    tp = int(np.sum(predictions & (labels == 1)))
    fp = int(np.sum(predictions & (labels == 0)))
    fn = int(np.sum(~predictions & (labels == 1)))
    tn = int(np.sum(~predictions & (labels == 0)))
    precision = tp / (tp + fp) if tp + fp else 0.0
    recall = tp / (tp + fn) if tp + fn else 0.0
    return {"threshold": threshold, "tp": tp, "fp": fp, "fn": fn, "tn": tn, "precision": precision, "recall": recall, "f1": 2 * precision * recall / (precision + recall) if precision + recall else 0.0, "accuracy": (tp + tn) / max(1, len(labels)), "fpr": fp / max(1, fp + tn)}


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--manifest", type=Path, required=True)
    parser.add_argument("--output-onnx", type=Path, default=Path("public/models/snore-ast-v6.onnx"))
    parser.add_argument("--output-head", type=Path, default=Path("public/models/snore-ast-v6-head.json"))
    parser.add_argument("--report", type=Path, default=Path("training-artifacts/snore-v6-report.json"))
    parser.add_argument("--checkpoint", default="MIT/ast-finetuned-audioset-10-10-0.4593")
    parser.add_argument("--seed", type=int, default=42)
    parser.add_argument("--epochs", type=int, default=8)
    parser.add_argument("--batch-size", type=int, default=8)
    parser.add_argument("--learning-rate", type=float, default=2e-5)
    parser.add_argument("--unfreeze-layers", type=int, default=2)
    parser.add_argument("--workers", type=int, default=0)
    parser.add_argument("--device", choices=("auto", "cpu", "cuda"), default="auto")
    args = parser.parse_args()
    if args.epochs < 1 or args.batch_size < 1 or not 1 <= args.unfreeze_layers <= 12:
        raise ValueError("epochs/batch size must be positive and unfreeze-layers must be 1..12")
    random.seed(args.seed)
    np.random.seed(args.seed)
    torch.manual_seed(args.seed)
    accelerator_available = torch.cuda.is_available()  # ROCm builds expose the same torch.cuda API.
    if args.device == "cuda" and not accelerator_available:
        raise RuntimeError("--device cuda requested, but this PyTorch build has no available CUDA/ROCm device")
    if accelerator_available:
        torch.cuda.manual_seed_all(args.seed)
    device = torch.device("cuda" if args.device == "cuda" or (args.device == "auto" and accelerator_available) else "cpu")
    rows = load_manifest(args.manifest, args.seed)
    root = args.manifest.resolve().parent
    feature_extractor = ASTFeatureExtractor.from_pretrained(args.checkpoint)
    encoder = ASTModel.from_pretrained(args.checkpoint)
    model = ASTWaveformEncoder(encoder, feature_extractor).to(device)
    for parameter in model.encoder.parameters():
        parameter.requires_grad = False
    layers = model.encoder.encoder.layer
    for layer in layers[-args.unfreeze_layers :]:
        for parameter in layer.parameters():
            parameter.requires_grad = True
    for parameter in model.head.parameters():
        parameter.requires_grad = True
    train_set = ManifestDataset(rows, root, "train")
    validation_set = ManifestDataset(rows, root, "validation")
    test_set = ManifestDataset(rows, root, "test")
    train_loader = DataLoader(train_set, batch_size=args.batch_size, shuffle=True, num_workers=args.workers)
    validation_loader = DataLoader(validation_set, batch_size=args.batch_size, shuffle=False, num_workers=args.workers)
    test_loader = DataLoader(test_set, batch_size=args.batch_size, shuffle=False, num_workers=args.workers)
    optimizer = torch.optim.AdamW((p for p in model.parameters() if p.requires_grad), lr=args.learning_rate, weight_decay=0.01)
    positives = sum(row["label"] == "snore" for row in train_set.rows)
    negatives = len(train_set) - positives
    loss_fn = nn.BCEWithLogitsLoss(pos_weight=torch.tensor([negatives / max(1, positives)], device=device))
    history: list[dict[str, Any]] = []

    def evaluate(loader: DataLoader) -> tuple[dict[str, Any], np.ndarray, np.ndarray]:
        model.eval()
        logits_all: list[float] = []
        labels_all: list[float] = []
        with torch.no_grad():
            for wave, labels in loader:
                _, logits = model(wave.to(device))
                logits_all.extend(logits.detach().cpu().tolist())
                labels_all.extend(labels.tolist())
        logits_np = np.asarray(logits_all)
        labels_np = np.asarray(labels_all)
        return metrics(logits_np, labels_np), logits_np, labels_np

    for epoch in range(args.epochs):
        model.train()
        running = 0.0
        for wave, labels in train_loader:
            wave, labels = wave.to(device), labels.to(device)
            optimizer.zero_grad(set_to_none=True)
            _, logits = model(wave)
            loss = loss_fn(logits, labels)
            loss.backward()
            torch.nn.utils.clip_grad_norm_(model.parameters(), 1.0)
            optimizer.step()
            running += float(loss.detach()) * len(labels)
        val_metrics, _, _ = evaluate(validation_loader)
        history.append({"epoch": epoch + 1, "trainLoss": running / max(1, len(train_set)), "validation": val_metrics})
        print(json.dumps(history[-1]))

    test_metrics, test_logits, test_labels = evaluate(test_loader)
    # Fit inference threshold on validation only; report test once at that value.
    _, val_logits, val_labels = evaluate(validation_loader)
    thresholds = np.linspace(0.05, 0.95, 181)
    best_threshold = max(thresholds, key=lambda threshold: (metrics(val_logits, val_labels, float(threshold))["f1"], -abs(float(threshold) - 0.6)))
    test_metrics = metrics(test_logits, test_labels, float(best_threshold))

    args.output_onnx.parent.mkdir(parents=True, exist_ok=True)
    args.output_head.parent.mkdir(parents=True, exist_ok=True)
    args.report.parent.mkdir(parents=True, exist_ok=True)
    model.eval()
    dummy = torch.zeros(1, WINDOW_SAMPLES, dtype=torch.float32, device=device)
    torch.onnx.export(model, dummy, args.output_onnx, input_names=["waveform"], output_names=["embedding", "logits"], opset_version=17, do_constant_folding=True, dynamo=False)
    head = {
        "featureMean": [0.0] * model.head.in_features,
        "featureScale": [1.0] * model.head.in_features,
        "weights": model.head.weight.detach().cpu().flatten().tolist(),
        "bias": float(model.head.bias.detach().cpu().item()),
        "threshold": float(best_threshold),
    }
    args.output_head.write_text(json.dumps({
        "format": "xrapa.audio-encoder-linear-head.v1",
        "modelVersion": "v6-ast-finetuned",
        "baseModel": "ast-audioset-finetuned",
        "embeddingDimensions": model.head.in_features,
        "windowSeconds": WINDOW_SECONDS,
        "sampleRate": RATE,
        "outputs": {"snore": head},
    }, indent=2) + "\n")
    group_assignments: dict[str, set[str]] = {}
    for row in rows:
        group = row["source"] + "::" + row["subjectId"]
        group_assignments.setdefault(group, set()).add(row["_split"])
    group_isolation = all(len(splits) == 1 for splits in group_assignments.values())
    if not group_isolation:
        raise AssertionError("subject group crossed train/validation/test")
    report = {
        "format": "xrapa.v6-finetune-report.v1",
        "checkpoint": args.checkpoint,
        "seed": args.seed,
        "device": str(device),
        "windowSeconds": WINDOW_SECONDS,
        "unfrozenTransformerLayers": args.unfreeze_layers,
        "subjectGroupsBySplit": {split: sum(split in assignments for assignments in group_assignments.values()) for split in ("train", "validation", "test")},
        "subjectGroupIsolation": group_isolation,
        "history": history,
        "validationThreshold": float(best_threshold),
        "testMetrics": test_metrics,
        "testMetricsCaveat": "Holdout metrics require sufficiently independent subjects and representative negatives; accuracy alone does not establish production performance.",
        "artifacts": {"onnx": str(args.output_onnx), "head": str(args.output_head)},
    }
    args.report.write_text(json.dumps(report, indent=2) + "\n")
    print(json.dumps(report, indent=2))


if __name__ == "__main__":
    main()
