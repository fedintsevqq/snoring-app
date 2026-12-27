/** Read-only retention planning, never touches storage or performs a removal. */
const DAY_MS = 86_400_000;
const count = (n: unknown): n is number =>
  typeof n === "number" && Number.isSafeInteger(n) && n >= 0;
const digest = (s: unknown): s is string =>
  typeof s === "string" && /^[a-f0-9]{64}$/.test(s);
const identifier = (s: unknown): s is string =>
  typeof s === "string" && /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$/.test(s);

export type PartProof = { index: number; bytes: number; sha256: string };
export type Snapshot = {
  recordingId: string;
  revision: string;
  audioSha256: string;
  metadataSha256: string;
  audioBytes: number;
  parts: readonly PartProof[];
};
export type ArchiveReceipt = {
  version: 1;
  recordingId: string;
  revision: string;
  destination: "external-local";
  sourceVolumeId: string;
  externalVolumeId: string;
  /** Both hashes from independently closed/reopened archive container. */
  writtenContainerSha256: string;
  readbackContainerSha256: string;
  createdAt: number;
  verifiedAt: number;
  verifiedComplete: true;
  restoreProbePassed: true;
  metadataCoverage: "recording-journal-local-links";
  readback: Snapshot;
};
export type RetentionRow = {
  id: string;
  endedAt: number | null;
  status: "ready" | "recording" | "interrupted" | null;
  audioBytes: number | null;
  pinned?: boolean;
  active?: boolean;
  recoveryPending?: boolean;
  recovered?: boolean;
  nativeImportPending?: boolean;
  linkedAcousticProfile?: boolean;
  privateMetadataPresent?: boolean;
  mlDisposition?: "none" | "exported" | "pending" | "unknown";
  snapshot?: Snapshot;
  archive?: ArchiveReceipt;
};
export type Policy = {
  enabled: boolean;
  days: 7 | 30 | 90;
  now: number;
  keepRecent: number;
  desiredBytes: number | null;
  volumeFreeBytes: number | null;
  originUsedBytes: number | null;
  originQuotaBytes: number | null;
};
export type BlockReason =
  | "policy-disabled"
  | "duplicate-or-invalid-id"
  | "unknown-state"
  | "active-or-recovery"
  | "pinned-or-protected"
  | "ml-unexported"
  | "recent"
  | "archive-not-verified"
  | "invalid-byte-count";
export type PlannedReview = {
  id: string;
  action: "review-archive-verified-audio-only";
  potentialAudioBytes: number;
  sourceRevision: string;
};
export type RetentionPlan = {
  proposed: PlannedReview[];
  protected: Array<{ id: string; reason: BlockReason }>;
  knownAudioBytes: number;
  unknownAudioRows: number;
  totalEligibleAudioBytes: number;
  proposedAudioBytes: number;
  unfilledDesiredBytes: number | null;
  measuredVolumeFreeBytes: number | null;
  measuredOriginRemainingBytes: number | null;
  /** An advisory ceiling of content bytes, not a physical-space or quota guarantee. */
  automaticDeletion: false;
};
function validSnapshot(s: Snapshot | undefined): s is Snapshot {
  if (
    !s ||
    !identifier(s.recordingId) ||
    !digest(s.revision) ||
    !digest(s.audioSha256) ||
    !digest(s.metadataSha256) ||
    !count(s.audioBytes) ||
    !s.audioBytes ||
    !Array.isArray(s.parts) ||
    s.parts.length < 1 ||
    s.parts.length > 100000
  )
    return false;
  let total = 0;
  for (let i = 0; i < s.parts.length; i++) {
    const p = s.parts[i];
    if (!p || p.index !== i || !count(p.bytes) || !p.bytes || !digest(p.sha256))
      return false;
    total += p.bytes;
    if (!Number.isSafeInteger(total)) return false;
  }
  return total === s.audioBytes;
}
function equalSnapshot(a: Snapshot, b: Snapshot) {
  return (
    a.recordingId === b.recordingId &&
    a.revision === b.revision &&
    a.audioSha256 === b.audioSha256 &&
    a.metadataSha256 === b.metadataSha256 &&
    a.audioBytes === b.audioBytes &&
    a.parts.length === b.parts.length &&
    a.parts.every(
      (p, i) =>
        p.index === b.parts[i].index &&
        p.bytes === b.parts[i].bytes &&
        p.sha256 === b.parts[i].sha256,
    )
  );
}
/** Only checks supplied independently observed evidence; cannot prove external
 * readback or volume identity without a trusted streaming native verifier. */
export function verifiesExternalArchive(
  row: RetentionRow,
  now: number,
): boolean {
  const s = row.snapshot,
    a = row.archive;
  return (
    !!a &&
    validSnapshot(s) &&
    validSnapshot(a.readback) &&
    s.recordingId === row.id &&
    s.audioBytes === row.audioBytes &&
    a.version === 1 &&
    a.recordingId === row.id &&
    a.revision === s.revision &&
    a.destination === "external-local" &&
    identifier(a.sourceVolumeId) &&
    identifier(a.externalVolumeId) &&
    a.sourceVolumeId.toLowerCase() !== a.externalVolumeId.toLowerCase() &&
    digest(a.writtenContainerSha256) &&
    a.writtenContainerSha256 === a.readbackContainerSha256 &&
    count(a.createdAt) &&
    count(a.verifiedAt) &&
    count(row.endedAt) &&
    a.createdAt >= row.endedAt &&
    a.verifiedAt >= a.createdAt &&
    a.verifiedAt <= now &&
    a.verifiedComplete === true &&
    a.restoreProbePassed === true &&
    a.metadataCoverage === "recording-journal-local-links" &&
    equalSnapshot(s, a.readback)
  );
}
const measured = (n: unknown) => (count(n) ? n : null);
const safeAdd = (a: number, b: number) => {
  const total = a + b;
  if (!Number.isSafeInteger(total))
    throw new RangeError("Storage count overflow");
  return total;
};
export function planRetentionReview(
  rows: readonly RetentionRow[],
  policy: Policy,
): RetentionPlan {
  if (
    ![7, 30, 90].includes(policy.days) ||
    !count(policy.now) ||
    !count(policy.keepRecent) ||
    policy.keepRecent < 2 ||
    (policy.desiredBytes !== null && !count(policy.desiredBytes))
  )
    throw new RangeError("Invalid retention policy");
  const free = measured(policy.volumeFreeBytes),
    used = measured(policy.originUsedBytes),
    quota = measured(policy.originQuotaBytes);
  const result: RetentionPlan = {
    proposed: [],
    protected: [],
    knownAudioBytes: 0,
    unknownAudioRows: 0,
    totalEligibleAudioBytes: 0,
    proposedAudioBytes: 0,
    unfilledDesiredBytes: policy.desiredBytes,
    measuredVolumeFreeBytes: free,
    measuredOriginRemainingBytes:
      used === null || quota === null ? null : Math.max(0, quota - used),
    automaticDeletion: false,
  };
  const counts = new Map<string, number>();
  for (const row of rows) counts.set(row.id, (counts.get(row.id) ?? 0) + 1);
  const ordered = [...rows].sort(
    (a, b) =>
      (count(b.endedAt) ? b.endedAt : Infinity) -
        (count(a.endedAt) ? a.endedAt : Infinity) ||
      String(a.id).localeCompare(String(b.id)),
  );
  // Unknown timestamps are protected separately and never displace known recent nights.
  const recentIds = new Set(
    ordered
      .filter(
        (r) => count(r.endedAt) && r.endedAt <= policy.now && identifier(r.id),
      )
      .map((r) => r.id),
  );
  const keep = new Set([...recentIds].slice(0, policy.keepRecent));
  const eligible: PlannedReview[] = [];
  for (const row of ordered.reverse()) {
    const validId = identifier(row.id) && counts.get(row.id) === 1;
    if (validId && count(row.audioBytes))
      result.knownAudioBytes = safeAdd(result.knownAudioBytes, row.audioBytes);
    else result.unknownAudioRows++;
    let reason: BlockReason | undefined;
    if (policy.enabled !== true) reason = "policy-disabled";
    else if (!validId) reason = "duplicate-or-invalid-id";
    else if (!count(row.audioBytes) || row.audioBytes === 0)
      reason = "invalid-byte-count";
    else if (
      !count(row.endedAt) ||
      row.endedAt > policy.now ||
      !["ready", "recording", "interrupted"].includes(row.status ?? "")
    )
      reason = "unknown-state";
    else if (
      row.status !== "ready" ||
      row.active === true ||
      row.recoveryPending === true ||
      row.recovered === true ||
      row.nativeImportPending === true
    )
      reason = "active-or-recovery";
    else if (
      row.pinned === true ||
      row.linkedAcousticProfile === true ||
      row.privateMetadataPresent === true
    )
      reason = "pinned-or-protected";
    else if (
      keep.has(row.id) ||
      policy.now - row.endedAt < policy.days * DAY_MS
    )
      reason = "recent";
    else if (
      [
        row.active,
        row.recoveryPending,
        row.recovered,
        row.nativeImportPending,
        row.pinned,
        row.linkedAcousticProfile,
        row.privateMetadataPresent,
      ].some((v) => v !== false)
    )
      reason = "unknown-state";
    else if (row.mlDisposition !== "none" && row.mlDisposition !== "exported")
      reason = "ml-unexported";
    else if (!verifiesExternalArchive(row, policy.now))
      reason = "archive-not-verified";
    if (reason) {
      result.protected.push({ id: validId ? row.id : "unknown", reason });
      continue;
    }
    const action: PlannedReview = {
      id: row.id,
      action: "review-archive-verified-audio-only",
      potentialAudioBytes: row.audioBytes!,
      sourceRevision: row.snapshot!.revision,
    };
    result.totalEligibleAudioBytes = safeAdd(
      result.totalEligibleAudioBytes,
      action.potentialAudioBytes,
    );
    eligible.push(action);
  }
  for (const action of eligible) {
    if (
      policy.desiredBytes !== null &&
      result.proposedAudioBytes >= policy.desiredBytes
    )
      break;
    result.proposed.push(action);
    result.proposedAudioBytes = safeAdd(
      result.proposedAudioBytes,
      action.potentialAudioBytes,
    );
  }
  result.unfilledDesiredBytes =
    policy.desiredBytes === null
      ? null
      : Math.max(0, policy.desiredBytes - result.proposedAudioBytes);
  return result;
}
