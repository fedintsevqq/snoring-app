# Vox: isolated local LoRA routing pilot (not clinical, not production)

The opt-in CLI trains a tiny response-format and educational routing adapter,
**not a medical knowledge model**. It teaches an allowlisted JSON topic or
abstention response to structured, reviewed task codes. It does not discover
clinical knowledge, replace reviewed retrieval, learn from user chats or
audio, or improve diagnosis. The 12 synthetic cases test plumbing only;
they must not be used to claim useful fine-tuning. The 208-case frozen RAG
benchmark is not used by this trainer.

## Model / dependency pins

- [Official Qwen3-1.7B revision](https://huggingface.co/Qwen/Qwen3-1.7B/tree/70d244cc86ccca08cf5af4e1e306ecf908b1ad5e) (Apache-2.0; LICENSE included in exact local tree); official HF model API metadata fixes all allowed file byte sizes, Git blob digests for non-LFS metadata and SHA256 for LFS tokenizer and weight shards. Only approximately 4.06 GB weight shards; no weights were downloaded or inspected.
- [Official Qwen3-4B revision](https://huggingface.co/Qwen/Qwen3-4B/tree/1cfa9a7208912126459214e8b04321603b3df60c) (Apache-2.0) is deferred; ~8.04 GB weights alone leave insufficient activation/optimizer headroom under the conservative GPU process cap. No 4-bit substitution, CPU offloading, or automatic fallback.
- Optional research dependency targets: transformers==4.51.3, peft==0.15.2, accelerate==1.6.0, safetensors==0.5.3. These are explicit experimental compatibility pins, not an installed or validated Windows environment. PyTorch must be the compatible AMD WSL HIP build; the existing preflight checks actual native BF16, RX7700XT/gfx1101, process GPU cap and effective WSL cgroup memory limits. No package installation is performed by CLI.

## Manual WSL commands after separate authorized provisioning

Run from the checkout under the existing bounded WSL unit. No model or training data is downloaded by the scripts. Use a real local directory containing **exactly** the ten listed candidate files (not HF cache symlinks), obtained separately by the operator. Do not copy model files or resulting adapters into the application's repository.

```bash
python scripts/vox-rag/preflight.py --device rocm-bf16
DATA=scripts/vox-rag/synthetic-lora-routing.v1.json
LOCK=$(sha256sum "$DATA" | cut -d' ' -f1)
python scripts/vox-rag/train-vox-lora.py --dataset "$DATA" --dataset-sha256 "$LOCK"
# Explicitly authorized experimental training; only run after successful preflight:
python scripts/vox-rag/train-vox-lora.py --train --dataset "$DATA" \
  --dataset-sha256 "$LOCK" --model-dir /path/to/verified-qwen3-1.7b \
  --output /path/to/new-local-vox-routing-adapter
```

The first CLI is validation only. For a real reviewed set, freeze the
dataset SHA256 before training, keep at least 8 distinct training and
2 calibration tasks, plus independent sealed holdout. The strict v1 schema
uses opaque source/subject IDs, reviewed allowlisted topic/task/language,
explicit active consent specifically for educational routing fine-tuning
or synthetic declaration, no player/device IDs, measurements, recordings,
patient text, free-form target, imported research feed, or external URLs.
Source and subject cannot cross partitions; even structurally duplicate
tasks are rejected. The trainer validates holdout metadata to enforce
leakage checks but never constructs their prompts or evaluates them.
The synthetic set is deliberately small; a distinct independently reviewed
benchmark and expanded schema with safe variation are necessary before
using a real adapter.

The actual loop uses BF16 frozen model on GPU, rank 8, alpha 16, q/v
projections, batch 1, gradient accumulation 8, 1–2 epochs, maximum 512
tokens, target-only labels, gradient checkpointing, finite loss/gradient
checks and safetensors adapter output. Calibration loss is not a safety
metric. No automatic uploads, network retrieval, training callbacks,
generator integration or telemetry. Errors are blocked; a partial output
directory is not approval. Only a final research receipt marks that a
training loop completed, not validation. Actual Windows dependency,
memory, driver, numerical training, and held-out evaluation remain
unverified.
