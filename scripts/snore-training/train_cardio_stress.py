"""Исследование временной связи храпа с респираторными событиями PSG-Audio v3.

В Snoring-ROCm с локальными весами и кэшем Transformers:
source ~/venv-rocm/bin/activate
export HSA_ENABLE_DXG_DETECTION=1 LD_LIBRARY_PATH=/opt/rocm/lib:/usr/lib/wsl/lib
export HF_HOME=/mnt/e/DevCache/huggingface HF_HUB_OFFLINE=1 OPENBLAS_NUM_THREADS=1 OMP_NUM_THREADS=4
python -B scripts/snore-training/train_cardio_stress.py --audit
python -B scripts/snore-training/train_cardio_stress.py --batch-size 4 --output training-artifacts/psg-head.onnx

Слабая метка 1 — интервал события пересекает окно храпа ±10 с.
0 — в этом интервале нет такого события в RML. Порог связи экспериментальный.
Выход ONNX — логит связи окна с событием разметки. Тестовую группу не открываем.
Симпатическую активность, риск и давление модель не измеряет. Вход — 768 значений
AST, 13 MFCC по лог-мел AST, Jitter и Shimmer в %, наклон в дБ, тишина в секундах.
Этот вектор рассчитывает extract(), браузерный DSP использует другую оконную функцию.
"""
from __future__ import annotations

import argparse
import importlib.util
import json
import math
import sys
from collections import Counter, defaultdict
from pathlib import Path
from xml.etree import ElementTree

import numpy as np
from scipy.fft import dct
from scipy.signal import find_peaks

SR = 16000
DIM = 768 + 13 + 4
MARGIN = 10.0


def records(path):
    with path.open(encoding="utf-8") as lines:
        for line in lines:
            if line.strip():
                yield json.loads(line)


def annotations(path):
    snores, events = [], []
    for node in ElementTree.parse(path).iter():
        kind = node.get("Type", "").lower()
        if kind == "snore":
            target = snores
        elif node.get("Family") == "Respiratory" and any(
            key in kind for key in ("apnea", "hypopnea", "rera")
        ):
            target = events
        else:
            continue
        start = float(node.attrib["Start"])
        end = start + float(node.attrib["Duration"])
        if not 0 <= start < end < math.inf:
            raise ValueError(f"Некорректный интервал RML в {path.name}")
        target.append((start, end))
    if not snores:
        raise ValueError(f"Нет разметки храпа в {path.name}")
    return snores, events


def examples(root, baseline):
    seen = {r["subjectId"] for r in records(
        baseline / "training-data/approved/manifest-v6.2.jsonl"
    )}
    groups = json.loads((root / "split-v7.json").read_text(encoding="utf-8"))["psg"]
    owners = {}
    for split in ("train", "val", "test"):
        for pid in groups[split]:
            if pid in owners or pid in seen:
                raise ValueError(f"Пересечение участников PSG или AST v6.2: {pid}")
            owners[pid] = split

    rows = defaultdict(list)
    paths = set()
    for row in records(root / "data7-speaker.jsonl"):
        pid = row["subjectId"]
        if owners[pid] != row["split"]:
            raise ValueError("Разбиение расходится с split-v7.json")
        if owners[pid] == "test":
            continue
        if row["source"] != "PSG" or row["label"] != "normal_snore":
            raise ValueError("Ожидались только окна храпа PSG")
        path = (root / row["audio"]).resolve()
        if path in paths or not path.is_file() or not path.is_relative_to(root.resolve()):
            raise ValueError(f"Повтор или неверный путь: {path}")
        paths.add(path)
        rows[pid].append((path, float(row["startSeconds"])))

    for pid, clips in rows.items():
        snores, events = annotations(root / "psg/APNEA_RML_clean" / f"{pid}.rml")
        for path, start in clips:
            if not any(a < start + 5 and b > start for a, b in snores):
                raise ValueError(f"Нет пересечения с храпом RML: {path.name}")
            label = any(a < start + 5 + MARGIN and b > start - MARGIN for a, b in events)
            yield owners[pid], pid, path, int(label)


def perturbations(x):
    # Приближение по соседним пикам в квазипериодических отрезках по 100 мс.
    # На непериодическом звуке обе оценки недоступны, используем нулевой маркер.
    changes = []
    for frame in x.reshape(-1, 1600):
        centered = frame - frame.mean()
        energy = centered @ centered
        if energy < 1e-10:
            continue
        corr = np.correlate(centered, centered, "full")[1599:] / energy
        lag = int(np.argmax(corr[40:201])) + 40
        if corr[lag] < .45:
            continue
        peaks, _ = find_peaks(centered, distance=.75 * lag, height=.4 * centered.std())
        periods = np.diff(peaks)
        amplitudes = centered[peaks[:-1]] - np.array([
            centered[i:j].min() for i, j in zip(peaks, peaks[1:])
        ])
        valid = np.abs(periods - lag) < .25 * lag
        pairs = valid[:-1] & valid[1:]
        if pairs.sum() >= 3:
            changes.append([np.abs(np.diff(v))[pairs].mean() / max(v[valid].mean(), 1e-10)
                            for v in (periods, amplitudes)])
    return 100 * np.mean(changes, axis=0) if changes else (0., 0.)


def acoustics(x, mfcc):
    power = np.abs(np.fft.rfft(x * np.hanning(x.size))) ** 2
    hz = np.fft.rfftfreq(x.size, 1 / SR)
    def band(lo, hi):
        return power[(hz >= lo) & (hz < hi)].sum() + 1e-16

    tilt = 10 * np.log10(band(80, 250) / band(500, 2000))
    rms = np.sqrt(np.mean(x.reshape(-1, 320) ** 2, axis=1))
    # Самая длинная тихая серия в секундах, без сведений о границах событий.
    active = np.flatnonzero(rms >= .1 * rms.max())
    silence = (np.diff(np.r_[-1, active, len(rms)]).max() - 1) * .02
    return np.r_[mfcc, perturbations(x), tilt, silence]


def load_encoder(base):
    import torch
    from transformers import ASTConfig

    if not (torch.version.hip and torch.cuda.is_available() and torch.cuda.is_bf16_supported()):
        raise RuntimeError("Нужен PyTorch ROCm с BF16")
    # В рабочей копии есть одноимённый модуль с другим преобразованием звука.
    spec = importlib.util.spec_from_file_location(
        "baseline_v62", base / "scripts/snore-training/train_v6_finetune.py"
    )
    v6 = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(v6)
    artifacts = base / "training-artifacts"
    ref = json.loads((artifacts / "snore-v6.2-report.json").read_text(encoding="utf-8"))["checkpoint"]
    config = ASTConfig.from_pretrained(ref, local_files_only=True)
    config._attn_implementation = "sdpa"
    model = v6.ASTWaveformEncoder(v6.ASTModel(config), v6.ASTFeatureExtractor())
    checkpoint = torch.load(artifacts / "snore-v6.2-best.pt", map_location="cpu", weights_only=True)
    model.load_state_dict(checkpoint["state_dict"], strict=True)
    return model.eval().requires_grad_(False).cuda()


def extract(rows, model, batch_size):
    import torch

    features = []
    with torch.inference_mode():
        for offset in range(0, len(rows), batch_size):
            waves = np.stack([np.load(r[2], allow_pickle=False) for r in rows[offset:offset+batch_size]])
            if (waves.shape[1:] != (80000,) or not np.isfinite(waves).all()
                    or np.any(waves.std(axis=1) < 1e-8)):
                raise ValueError(f"Неверный звук в пакете {offset}")
            mel = model.waveform_to_features(torch.from_numpy(waves).float().cuda())
            with torch.autocast("cuda", dtype=torch.bfloat16):
                cls = model.encoder(input_values=mel, return_dict=True).last_hidden_state[:, 0]
            # Восстанавливаем лог-мел без дополнения и отбрасываем C0.
            logmel = mel[:, :498] * (2 * model.feature_std) + model.feature_mean
            mfcc = dct(logmel.mean(1).cpu().numpy(), norm="ortho", axis=1)[:, 1:14]
            extra = np.stack([acoustics(w, m) for w, m in zip(waves, mfcc)])
            features.append(np.column_stack((cls.float().cpu().numpy(), extra)))
    matrix = np.vstack(features).astype(np.float32)
    if matrix.shape != (len(rows), DIM) or not np.isfinite(matrix).all():
        raise ValueError("Ошибка в признаках")
    return torch.from_numpy(matrix)


def train(rows, x, output):
    import onnx
    import onnxruntime as ort
    import torch
    from torch import nn

    mask = torch.tensor([r[0] == "train" for r in rows])
    y = torch.tensor([r[3] for r in rows], dtype=torch.float32)[:, None]
    # Голова мала, обучаем в FP32 на CPU. Нормализацию включаем в ONNX.
    torch.manual_seed(42)
    norm = nn.BatchNorm1d(DIM, affine=False).eval()
    norm.running_mean.copy_(x[mask].mean(0))
    norm.running_var.copy_(x[mask].var(0, unbiased=False))
    head = nn.Sequential(norm, nn.Linear(DIM, 1))
    optimizer = torch.optim.AdamW(head.parameters(), lr=.002)
    positives = y[mask].sum()
    loss = nn.BCEWithLogitsLoss(pos_weight=(mask.sum() - positives) / positives)
    for _ in range(30):
        optimizer.zero_grad()
        error = loss(head(x[mask]), y[mask])
        error.backward()
        optimizer.step()
    head.eval()
    with torch.no_grad():
        scores = head(x[~mask])
        if not torch.isfinite(scores).all():
            raise ValueError("Нечисловые оценки")
        print("Валидация, строки — метки, столбцы — прогноз при логите ≥ 0")
        print(torch.bincount((2*y[~mask] + (scores >= 0)).long().flatten(), minlength=4).reshape(2, 2))
    import io
    buf = io.BytesIO()
    torch.onnx.export(head, x[:1], buf, input_names=["features"], output_names=["event_logit"],
                      opset_version=17, dynamo=False)
    data = buf.getvalue()
    onnx.checker.check_model(data, full_check=True)
    if len(data) >= 1_000_000:
        raise ValueError("Голова превышает лимит размера")
    session = ort.InferenceSession(data, providers=["CPUExecutionProvider"])
    actual = np.vstack([
        session.run(["event_logit"], {"features": row[None]})[0]
        for row in x[~mask].numpy()
    ])
    np.testing.assert_allclose(actual, scores.numpy(), atol=1e-5, rtol=1e-5)
    print("Максимальное расхождение ONNX и PyTorch:", np.max(np.abs(actual - scores.numpy())))
    output.parent.mkdir(exist_ok=True, parents=True)
    output.write_bytes(data)
    print(output, len(data), "байт")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    drive = Path("E:/") if sys.platform == "win32" else Path("/mnt/e")
    parser.add_argument("--root", type=Path, default=drive / "snore-v7")
    parser.add_argument("--baseline", type=Path, default=drive / "snoring-train")
    parser.add_argument("--output", type=Path, default=Path("training-artifacts/psg-head.onnx"))
    parser.add_argument("--batch-size", type=int, default=4)
    parser.add_argument("--audit", action="store_true", help="Проверить группы и метки без GPU")
    args = parser.parse_args()
    if args.batch_size < 1 or args.output.suffix.lower() != ".onnx":
        parser.error("Нужны положительный размер пакета и путь .onnx")
    if any(args.output.resolve().is_relative_to(p.resolve())
           for p in (args.root, drive / "snore-v7", args.baseline)):
        parser.error("Каталоги PSG и исходной модели доступны только для чтения")
    rows = list(examples(args.root, args.baseline))
    for split in ("train", "val"):
        subset = [r for r in rows if r[0] == split]
        counts = Counter(r[3] for r in subset)
        print(split, "участников", len({r[1] for r in subset}), "окон по классам", dict(counts))
        if len(counts) != 2:
            parser.error("В каждой группе нужны оба класса")
    if not args.audit:
        train(rows, extract(rows, load_encoder(args.baseline), args.batch_size), args.output)


if __name__ == "__main__":
    sys.dont_write_bytecode = True
    main()
