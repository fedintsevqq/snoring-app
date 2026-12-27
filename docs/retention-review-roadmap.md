# Retention review and compression roadmap

The read-only panel and planner are integrated as a local preview only. Nothing here executes deletion, uploads data, changes native codecs, modifies AST or trains a model. Archive writing, verification, actual removal and codec activation require separate implementation and user approval.

## Existing lifecycle and gap

- Existing night-storage-budget.ts independently estimates physical free space,
  origin quota/usage, native pending bytes and durable IDB staging, conservative
  reserves, and 60s roll-forward guard. Its suggestRetentionReview already
  proposes old rows with caller-supplied booleans and audio/metadata hashes.
  No persistent pin/archive state exists in Recording; do not map absence to
  false or assume a contribution was delivered.
- Native capture writes bounded WAV chunks, stages PCM in IDB with per-part
  SHA, verifies byte equality and strict commit+header/row readback before
  discard of the native original. Recovery may salvage a contiguous prefix.
  Never remove native files or staged parts via retention; import, recovery
  and active analysis/download require explicit exclusion/lock.
- exportRecording assembles parts and exports sanitized recording+journal,
  but current export does not issue a complete readback archive receipt.
  getLocalBackupSnapshot is diary metadata (records are {recording,journal}),
  excluding audio/private partner provenance; not a full restore archive.
  removeRecording deletes recording, parts, journal, health import and linked
  acoustic profile, therefore MUST NOT be used for audio-only retention.

## Contract

src/lib/retention-review-plan.ts: planRetentionReview(rows,policy) is pure. Input explicit
enabled, days=7|30|90, now, keepRecent>=2, desiredBytes nullable and independent
volume/origin measurements; conservative known/unknown totals. Inputs are
trusted normalized metadata snapshots (not current Recording direct mapping).
Protection applies to duplicates, invalid IDs/timestamps/bytes, missing flags,
active/recovered/interrupted/native-pending, pinned/linked-profile/private
metadata, unknown or pending ML disposition, 2+ newest records and min age.
ML disposition exported must mean separately consented, verified receipt; no
retention action can solicit or force private-beta contribution.

verifiesExternalArchive(row,now) checks supplied observed evidence: exact
recording ID and snapshot revision (digest of canonical metadata plus ordered
audio part manifest), audio SHA/bytes, metadata SHA, ordered all nonempty parts
(index contiguous normalized zero-based, bytes sum, individual SHA), external
independent volume IDs, archive write/readback container SHA equality,
verified complete, restore probe, dates and complete metadata coverage.
This pure function **does not prove** an actual archive, mounted volume,
encryption, data rights, or caller assertions; a trusted streaming verifier
must create those receipts, not user tickboxes. Legacy receipts do not qualify.
Private health/provenance-linked rows are conservatively protected in this MVP.

Output oldest eligible review-only action, potential audio bytes,
sourceRevision, protected reasons, unknown count, separate unfilled desired
bytes and volume/origin remaining. No delete API. Potential bytes are content
ceiling, not promised free physical/APFS bytes or IDB quota; after any future
authorized action remeasure. Zero desired bytes means no suggestions.

## Practical release sequence

1. Introduce schema migration for explicit opt-in policy/individual protection
   flags and immutable snapshot/receipt revision; missing metadata stays
   protected. Default disabled, no auto eviction, no cloud. Preview shows
   candidates, reason for each protected row, unknowns, estimates. Preserve
   source journal/timeline/ML and model attribution. Add archive-only option
   without local deletion or approval.
2. Native streaming encrypted external archive writer (authorized directory,
   no symlinks/traversal, independent stable mounted volume ID, bounded parts,
   exact complete manifest/chunks/hash). Pin source revision during transaction
   or re-read and retry if changed, close/fsync atomic temp rename, reopen on
   independent volume and independently hash all entries/container; restore
   probe to isolated temp without reading unrelated files. No receipt on
   cancellation, full disk, disconnect, partial read, stale metadata or
   uncertain encryption key. Explicit privacy scope (raw bedroom audio/health
   fields sensitive; never expand default export). Avoid whole-night memory
   materialization. Receipt is immutable but check current availability and
   hashes again at actual action time, not only creation.
3. Separate audio-only removal transaction, not removeRecording, after per-night
   explicit approval showing precise list/bytes and verified archive location,
   no auto-retention. Revalidate pin/active/import/revision/receipt + actual
   archive availability immediately before mutation with concurrency lock.
   Mark audio archived/unavailable, retain metadata/journal/annotations/model
   attribution; playback prompts restore. Write durable audited status. Reload
   test, recover transaction interruption, verify no dangling native IDs or
   hidden loss. Reclaim measurement after action, not estimate as fact.
4. Restore must be tested before initial release: select verified archive,
   validate bounded manifest/parts, duplicate ID and revision conflicts,
   atomic staging/readback, cancel safe; never overwrite active/newer night.
   Real on-device tests: low disk, ENOSPC, external unplug, process death,
   partial/truncated archive, stale/duplicated receipt, symlink, concurrent
   pin or analysis, 24h big file, degraded WebKit Blob and Android/iOS
   private volume. No actual user deletion before full validation.

## Synthetic codec experiment (Mac FFmpeg 9.0.2)

The isolated synthetic codec experiment generated fake non-music PCM16 mono16k (180s/3×60s),
artificial low-level harmonic bursts, noise, silence and discontinuities, no
clinical labels. Temporary WAV and compressed files are destroyed automatically;
only retention-codec-results.json aggregates are distributed. No actual music/audio recording or
dataset. Snapshot results:

| codec           | total bytes | ratio (WAV/codec) | exact frames on 3 segments? | active RMS error p95 | zero-lag SNR |
| --------------- | ----------: | ----------------: | --------------------------- | -------------------: | -----------: |
| WAV PCM16       |   5,760,132 |                 1 | source                      |                    0 |          n/a |
| FLAC            |   3,533,077 |             1.63× | yes, byte-exact PCM         |                 0 dB |        exact |
| Opus 16kbps VBR |     275,484 |            20.91× | yes                         |              2.82 dB |      3.90 dB |
| Opus 24kbps VBR |     429,411 |            13.41× | yes                         |              2.95 dB |      7.14 dB |
| AAC 24kbps      |     531,418 |            10.84× | yes                         |              0.65 dB |      7.60 dB |

Lossy codecs introduced silence leakage (~-71 to -73 dBFS vs PCM floor -160),
spectral ratio and peak differences; exact count does NOT guarantee temporal
alignment or preservation of acoustic events. CPU wall encode/decode times in
results are Mac offline experiment, not mobile CPU/battery or overnight
guarantee. VBR is signal-dependent. Simulations/metrics are not medical
measurements, nor classifier parity. Retention/verified external archive yields
safe savings first; FLAC is a promising optional archival representation only
after decoder portability and exact-restoration tests. Do not select Opus/AAC
as native source; never replace PCM analysis path with lossy.

### Before any codec activation (separate GO)

- On each target device, interrupted final partial chunks / resume /
  microphone route and clock discontinuities, native platform encoders,
  app and model decoders, sample count and timestamp alignment including
  priming/padding, true lossless SHA across all chunks, peak/quota accounting,
  decode error, recovery and battery/thermal/storage study.
- Keep PCM reference and test paired decode, blinded authorized held-out
  audio across devices, non-snore noise and difficult/rare respiratory
  classes. Frozen exact AST v6.2 raw PCM float32 normalization, 5-second
  windows, model/head SHA and score thresholds; verify embedding cosine and
  max abs diff, model-score distribution/threshold crossings, full-night
  event decisions/FPR/recall, amplitude/quiet/spectral rhythm features,
  speaker embeddings and uncertainty; separate calibration from locked
  holdout. Predefine non-inferiority limits and rollback. Never tune using
  final holdout, never claim medical signal preservation.
- Preserve full-resolution acoustic analysis path, original timestamps,
  codec/container provenance. If optional listening copies differ, clearly
  label and keep original analysis input/retained source as appropriate;
  independent clinical reference required for medical use.

Tests: node node_modules/tsx/dist/cli.mjs --test tests/retention-review-plan.test.ts tests/retention-review-panel.test.tsx
No actual recording, original audio, compressed fixture, model or weights were changed or distributed.
