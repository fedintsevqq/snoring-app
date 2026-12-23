# v4 data import and evaluation status

Archive `training-data/v4-data.zip` was received (413,383,721 bytes), checked as a valid ZIP, verified to contain no unsafe paths/symlinks, and extracted to the ignored `training-data/` tree. Git ignore was checked for the archive, audio, and generated manifests.

The generated manifest is `training-data/approved/manifest-v4.jsonl` (ignored). It starts from v3, removes 1,800 Google Speech Commands keyword rows, adds 1,500 unique EN clips, 1,164 unique RU clips, and 279 eligible unique DreamCatcher somniloquy clips. RU rows have the user-confirmed local training rights marked cleared. Speech clips are already 5 seconds long, so the manifest offsets were corrected to zero. Duplicate RU clip paths were deduplicated; DreamCatcher duplicate rows and clips shorter than one 0.975-second model window were excluded.

The uploaded Kaggle 1,000 positive WAVs SHA-256-match all 1,000 existing external-test WAVs. At the user's choice, Kaggle is excluded from v4 training and remains an independent positive-only external recall set. Therefore v4 does not reach the planned 2,000–3,000 distinct positive windows. The v4 training used 575 original positive training windows plus 575 train-only augmented copies (gain −6 to +6 dB and deterministic synthetic low-level ambient noise; no measured room-tone recording was supplied). Training negatives were downsampled to 3:1, producing a positive class weight of 2.0.

RU `speaker_id` equals `sourceRecordingId` on all supplied FLEURS rows; the user chose to proceed with these as clip-ID proxies. RU results are not a verified participant-disjoint measurement. EN LibriSpeech speaker IDs are grouped. The DreamCatcher manifest has 15 participant IDs, with only 279 unique eligible clips after validation.

The trained v4 candidate is `training-artifacts/approved-snore-head-v4.json` (ignored), with report `training-artifacts/approved-snore-report-v4.json`. The consolidated v3/v4 comparison is `training-artifacts/approved-snore-v3-v4-comparison.json` (ignored). v4 is not promoted or deployed.
