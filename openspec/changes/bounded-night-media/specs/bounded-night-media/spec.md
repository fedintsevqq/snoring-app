## ADDED Requirements

### Requirement: Metadata-only night opening
Opening a historical night SHALL NOT materialize any audio payload, call a whole-night Blob assembler or decode media. Metadata, journal, waveform and event summaries SHALL remain available independently of audio availability.

#### Scenario: An eight-hour or twelve-hour night is opened
- **WHEN** a user opens a night without requesting audio
- **THEN** audio payload bytes read and decode invocations both equal zero
- **AND** the existing timeline, journal and clinical disclaimers remain accessible

#### Scenario: A legacy night lacks media index metadata
- **WHEN** the user opens a night lacking a seek index
- **THEN** no automatic rebuild reads audio; offer explicit local preparation or clearly unavailable playback
- **AND** visible historic summaries are not interpreted as missing clinical symptoms

### Requirement: Bounded local media processing
All playback and export SHALL use bounded, backpressured reads/writes. App-owned live media payload buffers together SHALL remain at or below 16 MiB independent of recording length. Any simultaneous media operations SHALL serialize or share one budget. No whole-night audio fallback is permitted.

#### Scenario: Long PCM playback and export
- **WHEN** an 8h PCM16 mono16k fixture (921,600,044 byte WAV) or 12h fixture (1,382,400,044 byte WAV) is read or exported
- **THEN** instrumentation shows at most 16 MiB app-owned concurrent media payload, no `getAll` of audio values or whole-night Blob/ArrayBuffer, no unbounded decoder or queued reads
- **AND** the export may read every byte sequentially, but never holds the full recording in memory
- **AND** PCM range requests load at most 60s and 2 MiB source payload before decode; bridge writes at most 256 KiB source bytes; release read/next buffers before accumulation and count live encoded, decoded, scratch, copied/IPC and retained payload together

#### Scenario: Unexpected oversized or unsupported part
- **WHEN** a part/decode/container path cannot fit its safe bounded budget
- **THEN** stop before allocation where size is known and report unsupported or unreadable media, without raising the cap silently
- **AND** leave the recording and journal unchanged

### Requirement: Verified recording-absolute range and timeline
The player SHALL represent recording-relative offsets as half-open ranges `[start,end)` enforcing `0 <= start < end <= verified duration`. The absolute playback position SHALL be `range origin + local cursor`. Seek anchors or sample counts MUST derive from validated storage/container metadata, never estimated compressed byte offsets or presumed uniform parts.

#### Scenario: Last peak after midnight or at the end of a chunk
- **WHEN** a user selects a verified event spanning a part boundary or midnight
- **THEN** the selected range contains correct frame/seek anchors, absolute playback cursor and wall-clock date label without requesting unrelated audio; native PCM uses integer sample frames at the validated sample rate
- **AND** offset and bounds stay correct while playing, seeking, pausing and replaying at different supported speeds

#### Scenario: Native imported audio with approximate wall clock
- **WHEN** a reconstructed, paused or interrupted night is displayed
- **THEN** recording offsets remain accurate when supported, but clock labels retain `≈` or explicit unknown time; unverifiable mapping cannot claim precise event playback or clinical synchronization

#### Scenario: Non-seekable legacy recording
- **WHEN** compressed WebM/MP4 parts do not carry a validated random-access index or cannot be decoded within the cap
- **THEN** offer explicit bounded preparation, supported sequential playback, or unavailable range playback; do not concatenate arbitrary fragments as a decodable/accurately timed file

### Requirement: Cancellation and data isolation
All local read/decode/export work SHALL be owned by one selected recording ID and revision, with abort propagation, stale-generation suppression and bounded cleanup. No media work SHALL expose another recording through prefix collisions, orphan parts, stale results or deletion/revision races.

#### Scenario: Rapid seek, modal switch or close
- **WHEN** the user selects another peak/night, closes the modal, aborts, or deletes the selected recording
- **THEN** stale work cannot update playback/status, access another night, or leave audio playing
- **AND** outstanding read/decode/write tasks, temporary media URLs and native export sessions are released or safely cancelled

#### Scenario: Source changes while streaming
- **WHEN** metadata, part ownership, revision or availability changes during export/playback
- **THEN** fail closed or require an explicit new request, never mark stale/other-night bytes complete

### Requirement: Honest integrity and partial recovery
Range/read/export SHALL distinguish empty, missing, unreadable, known corrupt, inconsistent metadata/parts, valid selected range, and complete byte/part verification. Canonical recording ownership, part order, lengths, format/header and available per-part SHA-256 MUST be checked. Legacy unknown checksum SHALL remain unknown; matching byte count MUST NOT imply decoder validity or full-file cryptographic integrity.

#### Scenario: Missing middle part, corrupt same-length native block or legacy index omission
- **WHEN** the selected source has a gap, checksum mismatch or incomplete index
- **THEN** the reader validates canonical owned keys without exposing unrelated audio, marks gap/corruption or recovers only validated bytes, and never hides the problem as silence or a valid exact range

#### Scenario: Explicit partial export
- **WHEN** the user explicitly accepts the available-fragments option after a clear warning
- **THEN** the export uses an honest partial label and valid supported container or explicitly unavailable output; no claim of completeness or precise timeline
- **AND** the original recording remains unchanged

### Requirement: Transactional bounded export
Export SHALL require an explicit user-selected destination and scope, and use backpressured write, verified byte counts, complete-format checks and known-digest verification. Success SHALL require durable close/commit and destination verification supported by the platform. No auto-delete, uploads, analytics or cloud fallback.

#### Scenario: Native or desktop writer fails after a prefix
- **WHEN** a writer accepts fewer bytes than requested or finalization/verification fails, or the operation is cancelled, disconnected, ENOSPC or crashes
- **THEN** cancel staged data or disclose/mark any partial destination that cannot be rolled back atomically, no success state appears, and explicit retry starts from verified source
- **AND** the original is preserved; if durable verification is unsupported, distinguish request accepted/download initiated from verified save

#### Scenario: Browser lacking bounded streaming save
- **WHEN** a browser cannot provide a supported bounded local stream destination for a full-night export
- **THEN** disable/bound that path with an explanation and supported alternatives; never construct a full Blob to emulate success

### Requirement: Backward compatibility and privacy
The implementation SHALL preserve existing IDB/night records, native PCM headers and SHA metadata, journal, model provenance, audio review and report behavior. An optional seek index SHALL be versioned, independently reconstructible, local, and absent by default for legacy records. QA artifacts and telemetry SHALL NOT expose real raw audio, timings, user IDs, health data or notes.

#### Scenario: Older Blob, ArrayBuffer and native PCM stores
- **WHEN** old valid records are opened and a user requests supported playback/export
- **THEN** the appropriate bounded adapter honors original format and existing ownership/recovery invariants, or transparently reports unsupported
- **AND** no automatic data loss or rewrite occurs; build optional index only on separate explicit bounded action, interrupted migration retains originals and incomplete indexes do not authorize playback
- **AND** QA uses synthetic fixtures or consented separate physical-device QA under documented local controls

### Requirement: Cross-platform launch evidence
A public readiness claim SHALL require passing synthetic automated checks plus separately recorded physical Android and iPhone 8h/12h playback/export tests. macOS, Windows, Linux and Web SHALL each have a reproducible browser/native matrix. Simulators and mocked tests SHALL be labeled as such. Missing physical measurement or platform support MUST remain blocked.

#### Scenario: Physical and desktop/Web evidence collected
- **WHEN** candidate verification is performed
- **THEN** exercise WebKit/Android WebView cold/warm, seek, background/foreground, cancellation, low storage and interruption on physical 8h/12h Android and iPhone fixtures; record platform capabilities and limitations
- **AND** peak process-group RSS/PSS delta over settled history baseline stays <=128 MiB at both lengths and 12h delta <=8h delta +16 MiB under the same device/profile; report absolute, delta, sampling methodology, cache/decoder overhead and failures

#### Scenario: A device cannot meet the memory gate
- **WHEN** physical testing fails, is unavailable or shows unsupported codecs/destinations
- **THEN** the platform/path remains not release-qualified with measured or missing evidence; no blanket claim or silent relaxation
