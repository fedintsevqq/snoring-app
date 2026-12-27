import { test } from "node:test";
import assert from "node:assert/strict";
import {
  planRetentionReview,
  verifiesExternalArchive,
  type Policy,
  type RetentionRow,
  type Snapshot,
} from "../src/lib/retention-review-plan";
const DAY = 86400000,
  now = 200 * DAY;
const sha = (digit: string) => digit.repeat(64);
const policy: Policy = {
  enabled: true,
  days: 7,
  now,
  keepRecent: 2,
  desiredBytes: 100,
  volumeFreeBytes: null,
  originUsedBytes: 10,
  originQuotaBytes: 1000,
};
function row(id: string, age: number, bytes = 100): RetentionRow {
  const snapshot: Snapshot = {
    recordingId: id,
    revision: sha("a"),
    audioSha256: sha("b"),
    metadataSha256: sha("c"),
    audioBytes: bytes,
    parts: [
      { index: 0, bytes: bytes / 2, sha256: sha("e") },
      { index: 1, bytes: bytes / 2, sha256: sha("f") },
    ],
  };
  return {
    id,
    endedAt: now - age * DAY,
    status: "ready",
    audioBytes: bytes,
    pinned: false,
    active: false,
    recoveryPending: false,
    recovered: false,
    nativeImportPending: false,
    linkedAcousticProfile: false,
    privateMetadataPresent: false,
    mlDisposition: "none",
    snapshot,
    archive: {
      version: 1,
      recordingId: id,
      revision: snapshot.revision,
      destination: "external-local",
      sourceVolumeId: "internal",
      externalVolumeId: "external",
      writtenContainerSha256: sha("d"),
      readbackContainerSha256: sha("d"),
      createdAt: now - age * DAY + 1,
      verifiedAt: now - 1,
      verifiedComplete: true,
      restoreProbePassed: true,
      metadataCoverage: "recording-journal-local-links",
      readback: structuredClone(snapshot),
    },
  };
}
const recent = () => [row("r1", 1), row("r2", 2)];
test("oldest eligible review only, budget independent, no mutation or removal", () => {
  const rows = [...recent(), row("middle", 30), row("old", 90)];
  const before = structuredClone(rows);
  const p = planRetentionReview(rows, policy);
  assert.deepEqual(
    p.proposed.map((x) => x.id),
    ["old"],
  );
  assert.equal(p.totalEligibleAudioBytes, 200);
  assert.equal(p.proposedAudioBytes, 100);
  assert.equal(p.measuredVolumeFreeBytes, null);
  assert.equal(p.measuredOriginRemainingBytes, 990);
  assert.equal(p.automaticDeletion, false);
  assert.deepEqual(rows, before);
});
test("disabled policy and missing/duplicate/unknown metadata fail closed", () => {
  const old = row("old", 100);
  assert.equal(
    planRetentionReview([...recent(), old], { ...policy, enabled: false })
      .proposed.length,
    0,
  );
  for (const patch of [
    { pinned: undefined },
    { active: undefined },
    { recovered: undefined },
    { nativeImportPending: undefined },
    { privateMetadataPresent: undefined },
    { mlDisposition: "unknown" },
    { status: null },
    { endedAt: null },
    { audioBytes: null },
    { snapshot: undefined },
    { archive: undefined },
  ]) {
    const p = planRetentionReview(
      [...recent(), { ...old, ...patch } as RetentionRow],
      policy,
    );
    assert.equal(p.proposed.length, 0, JSON.stringify(patch));
  }
  assert.equal(
    planRetentionReview([...recent(), old, structuredClone(old)], policy)
      .proposed.length,
    0,
  );
});
test("active, recovery, pending ML, pinned, linked profiles and private metadata protected", () => {
  for (const patch of [
    { pinned: true },
    { active: true },
    { status: "interrupted" },
    { recoveryPending: true },
    { recovered: true },
    { nativeImportPending: true },
    { linkedAcousticProfile: true },
    { privateMetadataPresent: true },
    { mlDisposition: "pending" },
  ]) {
    assert.equal(
      planRetentionReview(
        [...recent(), { ...row("old", 100), ...patch } as RetentionRow],
        policy,
      ).proposed.length,
      0,
    );
  }
});
test("only explicit 7/30/90 retention; recent preserved even when too old", () => {
  const rows = [
    row("last", 50),
    row("next", 60),
    row("prior", 80),
    row("oldest", 100),
  ];
  assert.deepEqual(
    planRetentionReview(rows, {
      ...policy,
      days: 90,
      desiredBytes: null,
    }).proposed.map((x) => x.id),
    ["oldest"],
  );
  assert.deepEqual(
    planRetentionReview(rows, {
      ...policy,
      days: 30,
      desiredBytes: null,
    }).proposed.map((x) => x.id),
    ["oldest", "prior"],
  );
  assert.throws(
    () => planRetentionReview(rows, { ...policy, days: 14 as 7 }),
    RangeError,
  );
});
test("receipt refuses same volume, incomplete, unverified restore, stale or mismatched content", () => {
  for (const patch of [
    { externalVolumeId: "internal" },
    { readbackContainerSha256: sha("9") },
    { verifiedComplete: false },
    { restoreProbePassed: false },
    { revision: sha("9") },
    { verifiedAt: now + 1 },
    { createdAt: 1 },
    { metadataCoverage: "audio-only" },
  ]) {
    const r = row("old", 100);
    Object.assign(r.archive!, patch);
    assert.equal(verifiesExternalArchive(r, now), false);
  }
  for (const change of [
    (r: RetentionRow) => (r.archive!.readback.parts[1].index = 0),
    (r: RetentionRow) => (r.archive!.readback.parts[1].sha256 = sha("9")),
    (r: RetentionRow) => (r.archive!.readback.metadataSha256 = sha("9")),
    (r: RetentionRow) => (r.archive!.readback.audioSha256 = sha("9")),
    (r: RetentionRow) => (r.snapshot!.parts[0].bytes = 49),
    (r: RetentionRow) => (r.snapshot!.revision = sha("9")),
  ]) {
    const r = row("old", 100);
    change(r);
    assert.equal(verifiesExternalArchive(r, now), false);
  }
});
test("unfilled amount and unknown budget are explicit, zero target does not propose", () => {
  const rows = [
    ...recent(),
    row("old", 100),
    { ...row("unknown", 200), audioBytes: null },
  ];
  const p = planRetentionReview(rows, {
    ...policy,
    desiredBytes: 500,
    originQuotaBytes: null,
  });
  assert.equal(p.unfilledDesiredBytes, 400);
  assert.equal(p.unknownAudioRows, 1);
  assert.equal(p.measuredOriginRemainingBytes, null);
  assert.equal(
    planRetentionReview(rows, { ...policy, desiredBytes: 0 }).proposed.length,
    0,
  );
});
