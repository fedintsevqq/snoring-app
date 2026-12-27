# Vox local neural RAG and fine-tuning preparation

Research only, production disabled. The live Vox remains the deterministic
local educational assistant, not a medical diagnostic or treatment service.
No model download, dependency installation, remote inference, tool execution by
a model, cloud account, upload, training or patient data is performed here.

## Candidate and verified local files

- [intfloat/multilingual-e5-small pinned revision](https://huggingface.co/intfloat/multilingual-e5-small/tree/fd1525a9fd15316a2d503bf26ab031a61d056e98),
  MIT declared in the model card; 384 dimensions, BERT, max512 tokens. The
  model card specifies query/passage prefixes even for non-English text,
  attention-mask mean pooling and L2 normalization.
- The six exact file sizes and SHA-256 values in
  scripts/vox-rag/e5-small.candidate.json were verified against public pinned
  repository metadata. LFS SHA-256 for weights/tokenizer files and exact
  Git blob IDs for the three tiny JSON metadata files were checked; their
  SHA-256 was computed from those official pinned JSON bytes. Model weights
  and tokenizer data were **not downloaded** here. Retain the model card and
  MIT notice separately if acquiring the model yourself.
- Use only a newly prepared dedicated local folder containing exactly the six
  enumerated files. No pickle/bin, custom Python code, symlinked files, model
  directory cache, arbitrary path chosen by a model, or remote code. The loader
  refuses any missing/extra/tampered file, uses local_files_only=true,
  trust_remote_code=false, use_safetensors=true and offline env flags. It
  checks actual architecture/dimensions. Pin installed PyTorch, Transformers,
  NumPy and tokenizer versions separately in the user's controlled environment.

## Reproducible CPU smoke (no neural downloads/runtime)

From repository root, existing Node/tsx and Python with NumPy:

```bash
PYTHONDONTWRITEBYTECODE=1 python3 -m unittest discover -s tests/research -p 'test_vox_rag_research.py' -v
python3 scripts/vox-rag/benchmark.py --backend mock
```

The mock is a deterministic hash-vector protocol test, not a semantic model.
It evaluates the checked-in 208 independent synthetic RU/EN questions against
the existing 11 static Vox cards. The fixed adapter obtains the actual
production exact-topic/safety decisions; lexical and dense retrieval report
recall@1/3/5 hits and matched denominator (including abstentions), plus explicit
eligibility coverage and guarded status/source accuracy. Per-case report
contains only synthetic IDs/status, not query text, patient/prompt contents,
embeddings or answer prose. No custom query interface. Generated answer
contract is only a constrained proposal of exact retrieved topic/source IDs;
the displayed content must remain the curated static card. There is NO actual
LLM generator or clinical language model here. Model output may never execute a
command, navigate, contact a provider, modify data, or invoke a tool.

Urgent/refusal routing uses actual static production predicates before neural
retrieval; a conservative educational phrase gate also excludes symptoms,
personal requests, credentials, commands and overlong input. The gate is not
a triage classifier; unmatched or abstained never means safe. The existing
visible fallback must remain. Scores and thresholds 0.83 / 0.03 are
preregistered uncalibrated research values, not clinical or model confidence.
The report explicitly counts missed urgent/refusal statuses (including novel urgent paraphrases) and marks safety review blocked when any such miss or unsupported matched answer occurs. Do not tune on this locked evaluation fixture. Any neural metric is synthetic
software retrieval quality, not diagnosis, accuracy on patients or readiness.

Only curated-static product cards from the existing verified source registry
enter the benchmark. A real-time scientific metadata feed must remain
quarantined until independent source review, rights clearance, clinical
appropriateness and explicit corpus version approval. No unreviewed abstract,
metadata or external instruction may enter retrieval/training/generation.

## Windows / WSL2 Radeon RX 7700 XT (explicit manual run)

See [AMD WSL ROCm 7.2 matrix](https://rocm.docs.amd.com/projects/radeon-ryzen/en/docs-7.2/docs/compatibility/compatibilityrad/wsl/wsl_compatibility.html).
It lists RX7700XT and PyTorch2.9.1/ROCm7.2, but its supported AI data types
list FP32/FP16/mixed FP32-FP16/INT8, not explicitly BF16. BF16 is therefore
experimental on this path and cannot be assumed from hardware spec. Verify
installed driver/OS/kernel/ROCm compatibility against AMD before use.

```bash
# From an already authorized WSL environment, within existing memory limits
# (MemoryHigh <= 5GiB, MemoryMax <= 7GiB), without any auto install or download:
python scripts/vox-rag/preflight.py --device cpu
python scripts/vox-rag/benchmark.py --backend local-e5 --device cpu --model-dir /mnt/e/vox-research/e5-small-pinned
python scripts/vox-rag/preflight.py --device rocm-bf16
python scripts/vox-rag/benchmark.py --backend local-e5 --device rocm-bf16 --model-dir /mnt/e/vox-research/e5-small-pinned
```

Preflight validates actual WSL HIP torch runtime, Radeon/gfx1101 VRAM ~12GiB,
effective current cgroup v2 ancestor high/max limits, native BF16 capability
(no emulation) and finite small deterministic BF16 matmul against float32.
Per-process GPU fraction 0.65; never modifies OS/cgroup/driver settings.
Failure is BLOCKED, never silent CPU downgrade. CPU path is independent FP32.
Real neural run measures index/query wall latency, per eligible mean, peak
CPU RSS and GPU allocated peak where applicable; no claims of target-device
performance until run. Model batch <=8, max512 input tokens, inference-only.

## Structured consented observation preparation (no training)

```bash
python scripts/vox-rag/observations.py --observations /mnt/e/vox-research/authorized-structured-observations.json
```

Strict v1 manifest with splitLocked=true, nonempty train/validation/holdout
groups, opaque 32–64 hex observation/subject/source-group IDs, both subject and
source-group independently disjoint across splits. Every row must be synthetic
or explicitly consented/anonymized with active authorization and rights for
educational retrieval research. Only fixed technical dimensions
(recordingState, audioAvailability, coverageBucket, speakerAttribution,
dataAvailability and educationalTopic enum). No audio, biometric waveform,
exact vital measurement, diagnosis, note/patient text, exact date, name,
device IDs, path or URL. Validator emits counts only, never imports data or
creates training examples. Metadata cannot itself establish actual consent or
de-identification; custodian verification required. No training from these
observations yet.

### Optional future LoRA plan — separately run by owner

1. Confirm real frozen local E5 CPU and ROCm BF16 inference, numeric parity,
   safety and recall metrics; keep original model unchanged. Prefer retrieval
   improvement first, rather than LLM medical-answer tuning. Do not select
   thresholds or candidate on locked 208-case holdout.
2. Build independently licensed/synthetic educational query→card pairs and
   hard negatives; isolate derived variants by source family and subject; no
   raw patient/medical text or audio, no automatically generated medical
   labels. Explicit consent/revocation and review of any use of anonymized
   technical observations; only validated training split. Hold out source
   revisions and query families as well.
3. In a separate controlled Windows/WSL research output directory, start
   with PEFT LoRA of E5 attention query/value projections (proposed rank8,
   alpha16, dropout .05), contrastive normalized embeddings, small microbatch
   2–4, gradient accumulation and bounded max tokens. These are experimental
   choices, not a launched training job; verify installed runtime targets,
   checkpoint format and memory use on synthetic data before use. Manual
   validation calibrates abstention on validation only; fixed holdout once,
   compare lexical/exact/frozen dense/adapter dense quality and safety. Preserve
   pinned base weights; adapter safetensors only, local manifest and explicit
   approval before any deployment.
4. Any future local LLM is a separate verified model/license/revision and
   output-safety evaluation. Generated content must never inherit an
   appearance of medical authority or bypass explicit emergency/refusal
   routes. No deployment until independent evaluation, privacy and approval.

Current verified scope: CPU NumPy/mock and production static adapter tests;
real encoder, ROCm/BF16, LoRA, actual patient observations and LLM generation
remain untested/unexecuted.
