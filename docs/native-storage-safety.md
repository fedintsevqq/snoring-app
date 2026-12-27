# Native recording storage safety

**QA foundation, 27 December 2026.** The current Android/iOS capture protocol remains PCM16 mono 16 kHz, chunks of at most 60 seconds. No codec change, automatic retention, deletion or migration of existing recordings is introduced by this guard.

## Physical capacity admission

Before a new native session and each new chunk, require immediate free physical space for:

- 128 MiB operating reserve;
- one prospective full raw WAV chunk (1 920 044 bytes);
- an additional estimated 110% of the entire native prefix plus the next chunk, for strict IndexedDB import and allocation overhead.

Already written native bytes are counted as physical usage, not charged twice in the free-space calculation; their **import copy** has not yet been allocated. The prefix uses an upper bound of a full chunk for each prior index. Android queries `File.usableSpace`; iOS queries `volumeAvailableCapacity`, not speculative purgeable storage. Unavailable or inadequate capacity refuses new capture. This is separate from WebView origin quota; the cross-platform policy in `night-storage-budget.ts` estimates both, but native capture cannot directly know the future origin quota.

If another application consumes space during an admitted chunk, the recorder rechecks the reserve at commit. Already captured audio must not be discarded merely because the operating reserve was crossed: Android finalizes the existing `.part` header and rename; iOS attempts the already-buffered atomic WAV write. If successful, the recorder stops as interrupted with `insufficient_storage` and the prefix remains recoverable. If actual writing fails, the existing failure/recovery path preserves the previously committed valid prefix. This best-effort behavior cannot guarantee safety against sudden OS-level ENOSPC, hardware errors or an arbitrarily large competing write. A subsequent native-to-IndexedDB import still uses strict verification before discarding the native copy; user may need to free more storage before recovery.

## Verification

Host-only synthetic tests inject unknown capacity, exact boundaries, and a capacity drop after chunk admission. Both platforms preserve a full committed 60-second synthetic prefix, reject admission of a next chunk, and mark the session interrupted. Swift/JVM storage tests and TypeScript budget/recovery tests run without touching device capacity or personal audio. Real physical-device low-storage, background capture, disk exhaustion, origin quota, crash recovery and 8/12-hour endurance must still be exercised before public release.
