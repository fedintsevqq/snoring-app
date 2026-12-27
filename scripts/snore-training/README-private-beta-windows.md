# Local five-second review adapter (quarantine only)

Windows, from the checkout with existing dependencies:

```powershell
node --import tsx scripts/snore-training/private-beta-windows.ts "E:\private-inbox" "E:\private-review\review.json" "E:\private-review\new-candidates"
```

The inbox must contain the local receiver's UUID package directories with `receipt.json`, `manifest.json`, `candidate-manifest.jsonl`, and canonical WAV files. Choose a **new**, private output folder on a local disk; do not use a synced share or Git repository. The CLI does not train, upload, publish, or overwrite. A receipt is an integrity marker from a trusted local receiver, not an authenticated signature or proof of consent. The review owner must confirm all speakers' consent, rights, actual clips, and withdrawals independently. No names or other medical metadata in review files. Retain the review securely, outside Git, for provenance and withdrawal.

Example `review.json` (synthetic placeholders only; replace UUIDs and hashes with exact local receiver values; specify integer milliseconds, 5000 ms per row):

```json
{
  "version": 1,
  "splitPlanFrozen": true,
  "withdrawalLedgerReviewed": true,
  "priorRegistryComplete": true,
  "groups": [
    {
      "participantId": "11111111-1111-4111-8111-111111111111",
      "householdId": "household-A",
      "split": "train"
    }
  ],
  "withdrawnPackageIds": [],
  "priorRegistry": [],
  "windows": [
    {
      "packageId": "22222222-2222-4222-8222-222222222222",
      "clipId": "33333333-3333-4333-8333-333333333333",
      "participantId": "11111111-1111-4111-8111-111111111111",
      "originalLineageId": "original-recording-A",
      "clipSha256": "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
      "startMs": 1000,
      "endMs": 6000,
      "label": "other",
      "humanReviewed": true,
      "rightsCleared": true,
      "consentStillValid": true
    }
  ]
}
```

Choose one split (`train`, `calibration`, `holdout`) per household/participant before extraction and before comparing labels or scores. Keep the same original lineage ID across overlapping/re-exported clips from the same night; report old/new pseudonyms after device reset and group aliases together. `priorRegistry` must include lineage and hashes for earlier processed batches, including withdrawn lineage for isolation: `{participantId, householdId, split, packageId, originalLineageId, clipSha256, windowSha256}` per row. The three boolean attestations are human declarations, not automatic evidence. An empty prior registry is valid only for a first batch. Keep it updated from candidate rows (`sha256` becomes `windowSha256`). If another source or re-export shares the same person's/household's audio, preserve that linkage in the external corpus split registry too; this adapter cannot detect near-duplicates or infer hidden identity.

Listen to every exact five-second window; label `snore`, `other`, or `uncertain`. Whole-clip labels are NOT inherited; uncertain windows are excluded from supervised candidates. The output contains exact 80,000-sample WAVs, `candidate-five-second.jsonl` with explicit split, consent and source lineage/hash, and a final `receipt.json`. Outputs without final receipt are not usable. Do not feed this manifest into a trainer that ignores the explicit split or independently re-splits by subject. Recheck withdrawal ledger before any future training, and exclude/remove any previously generated files from revoked packages through the separate withdrawal process. The adapter does not erase previous exports automatically. This is development research, not a medical model or clinical validation.

Synthetic tests: `node --import tsx --test tests/research/private-beta-windows.test.ts`.
