import assert from "node:assert/strict";
import { test } from "node:test";
import { createHash } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { spawnSync } from "node:child_process";
import { evaluateClinicalCandidate } from "../../scripts/snore-training/clinical-reference-eval";
const hash = (n: number) => n.toString(16).padStart(64, "0");
const span = (start: number, end: number) => ({ start, end });
const provenance = {
  astSha256: "5ac2c04d5d3fecbaf4a38da9556f54ed7fa3d7df13d31a4d2946e0ea53d1e77c",
  astHeadSha256:
    "47aeb0c175efd192342cac9f7997012bd2e8ba3b99b9d0233baaaf0064b68427",
  researchMetadataSha256: hash(10),
  clinicalManifestSha256: hash(11),
  featureManifestSha256: hash(12),
  holdoutReceiptSha256: hash(13),
  evaluationProtocolSha256: hash(14),
  inferenceRuntime: "torch-cpu-fp32",
  torchVersion: "synthetic",
};
const gold = (i: number, split: string) => ({
  kind: "reference",
  participantId: "person-" + i,
  householdId: "home-" + i,
  recordingId: "night-" + i,
  audioSha256: hash(i),
  durationSeconds: 60,
  split,
  consent: {
    authorizationId: "permission-" + i,
    status: "active",
    rightsCleared: true,
    clinicalResearchAuthorized: true,
  },
  reference: {
    modality: "PSG",
    annotationSha256: hash(i + 100),
    scoringProtocol: "synthetic",
    expertReviewed: true,
    physiologicSignalsVerified: true,
    annotationsComplete: true,
    alignment: {
      method: "shared-clock",
      offsetSeconds: 0,
      maxResidualSeconds: 0,
      completeRecordingVerified: true,
    },
    scorable: [span(0, 60)],
    events: [
      { ...span(0, 10), kind: "apnea" },
      { ...span(30, 40), kind: "hypopnea" },
    ],
    measuredSleep: null,
  },
});
const manifest = {
  format: "snorvox-clinical-reference-v1",
  splitLockedBeforeWindowing: true,
  recordings: [gold(1, "train"), gold(2, "calibration"), gold(3, "holdout")],
};
const candidate = {
  format: "snorvox-clinical-pooled-candidate-v1",
  candidateSha256: hash(1000),
  calibrationFrozenBeforeHoldout: true,
  threshold: 0.9,
  provenance,
  recordings: [
    {
      recordingId: "night-3",
      analyzed: [span(0, 60)],
      events: [
        { ...span(0, 10), kind: "respiratory" },
        { ...span(30, 40), kind: "respiratory" },
        { ...span(50, 55), kind: "respiratory" },
      ],
    },
  ],
};
const protocol = { toleranceSeconds: 0, negativeWindowSeconds: 5 };
test("explicit pooled class scores both reference types with original matching and counts", () => {
  const report = evaluateClinicalCandidate(manifest, candidate, protocol);
  assert.equal(report.eventMode, "pooled-respiratory");
  assert.deepEqual(report.provenance, provenance);
  assert.equal(report.aggregate.tp, 2);
  assert.equal(report.aggregate.fp, 1);
  assert.equal(report.aggregate.fn, 0);
  assert.equal(report.aggregate.precision, 2 / 3);
  assert.equal(report.aggregate.sensitivity, 1);
  assert.equal(report.recordings[0].referenceAhi, null);
});
test("pooled schema rejects invented subtype and missing or wrong model provenance", () => {
  assert.throws(() =>
    evaluateClinicalCandidate(
      manifest,
      {
        ...candidate,
        recordings: [
          {
            ...candidate.recordings[0],
            events: [{ ...span(0, 10), kind: "apnea" }],
          },
        ],
      },
      protocol,
    ),
  );
  assert.throws(() =>
    evaluateClinicalCandidate(
      manifest,
      {
        ...candidate,
        provenance: undefined,
      },
      protocol,
    ),
  );
  assert.throws(() =>
    evaluateClinicalCandidate(
      manifest,
      {
        ...candidate,
        provenance: { ...provenance, astSha256: hash(3000) },
      },
      protocol,
    ),
  );
});
test("pooled evaluation still rejects partial holdout coverage and duplicate predictions cannot inflate recall", () => {
  const row = candidate.recordings[0];
  assert.throws(
    () =>
      evaluateClinicalCandidate(
        manifest,
        {
          ...candidate,
          recordings: [{ ...row, analyzed: [span(0, 30)], events: [] }],
        },
        protocol,
      ),
    /coverage/,
  );
  const duplicate = evaluateClinicalCandidate(
    manifest,
    {
      ...candidate,
      recordings: [{ ...row, events: [...row.events, row.events[0]] }],
    },
    protocol,
  );
  assert.equal(duplicate.aggregate.tp, 2);
  assert.equal(duplicate.aggregate.fp, 2);
});

test("pooled CLI binds reference and scoring protocol bytes before emitting a report", () => {
  const dir = mkdtempSync(join(tmpdir(), "snorvox-pooled-synthetic-"));
  try {
    const paths = ["reference.json", "candidate.json", "protocol.json"].map(
      (f) => join(dir, f),
    );
    const input = JSON.stringify(manifest),
      p = JSON.stringify(protocol);
    const sha = (text: string) =>
      createHash("sha256").update(text).digest("hex");
    const c = {
      ...candidate,
      provenance: {
        ...provenance,
        clinicalManifestSha256: sha(input),
        evaluationProtocolSha256: sha(p),
      },
    };
    [input, JSON.stringify(c), p].forEach((value, i) =>
      writeFileSync(paths[i], value),
    );
    const args = [
      "--import",
      "tsx",
      resolve("scripts/snore-training/clinical-reference-cli.ts"),
      "evaluate",
      ...paths,
    ];
    const valid = spawnSync(process.execPath, args, {
      encoding: "utf8",
      timeout: 5000,
    });
    assert.equal(valid.status, 0, valid.stderr);
    assert.equal(JSON.parse(valid.stdout).aggregate.tp, 2);
    // Same semantics, different bytes: a changed protocol is not authorized by the prediction manifest.
    writeFileSync(paths[2], p + "\n");
    const invalid = spawnSync(process.execPath, args, {
      encoding: "utf8",
      timeout: 5000,
    });
    assert.notEqual(invalid.status, 0);
    assert.equal(invalid.stdout, "");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
