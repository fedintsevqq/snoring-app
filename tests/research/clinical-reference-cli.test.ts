import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { spawnSync } from "node:child_process";
import { test } from "node:test";

const cli = resolve("scripts/snore-training/clinical-reference-cli.ts");
const hash = (n: number) => n.toString(16).padStart(64, "0");
const fixtureRecord = (n: number, split: string) => ({
  kind: "reference",
  participantId: "person-" + n,
  householdId: "home-" + n,
  recordingId: "recording-" + n,
  audioSha256: hash(n),
  durationSeconds: 30,
  split,
  consent: {
    authorizationId: "authorization-" + n,
    status: "active",
    rightsCleared: true,
    clinicalResearchAuthorized: true,
  },
  reference: {
    modality: "PSG",
    annotationSha256: hash(n + 50),
    scoringProtocol: "synthetic-only",
    expertReviewed: true,
    physiologicSignalsVerified: true,
    annotationsComplete: true,
    alignment: {
      method: "shared-clock",
      offsetSeconds: 0,
      maxResidualSeconds: 0,
      completeRecordingVerified: true,
    },
    scorable: [{ start: 0, end: 30 }],
    measuredSleep: null,
    events: [],
  },
});
const manifest = {
  format: "snorvox-clinical-reference-v1",
  splitLockedBeforeWindowing: true,
  recordings: [
    fixtureRecord(1, "train"),
    fixtureRecord(2, "calibration"),
    fixtureRecord(3, "holdout"),
  ],
};
const candidate = {
  format: "snorvox-clinical-candidate-v1",
  candidateSha256: hash(500),
  calibrationFrozenBeforeHoldout: true,
  threshold: 0.9,
  recordings: [
    {
      recordingId: "recording-3",
      analyzed: [{ start: 0, end: 30 }],
      events: [],
    },
  ],
};
const protocol = { toleranceSeconds: 2, negativeWindowSeconds: 15 };
function run(...args: string[]) {
  return spawnSync(process.execPath, ["--import", "tsx", cli, ...args], {
    encoding: "utf8",
    timeout: 5000,
  });
}

test("CLI validates and evaluates synthetic files, binding reports to supplied JSON byte hashes", () => {
  const dir = mkdtempSync(join(tmpdir(), "snorvox-clinical-cli-"));
  try {
    const files = ["manifest.json", "candidate.json", "protocol.json"].map(
      (x) => join(dir, x),
    );
    const json = [manifest, candidate, protocol].map((x) => JSON.stringify(x));
    const digests = json.map((x) =>
      createHash("sha256").update(x).digest("hex"),
    );
    json.forEach((value, i) => writeFileSync(files[i], value, { flag: "wx" }));
    const audit = run("validate", files[0]);
    assert.equal(audit.status, 0, audit.stderr);
    const validated = JSON.parse(audit.stdout);
    assert.equal(validated.valid, true);
    assert.equal(validated.inputSha256.manifest, digests[0]);
    assert.equal(validated.goldByPartition.holdout, 1);
    assert.equal(audit.stdout.includes("person-1"), false);
    const evaluation = run("evaluate", ...files);
    assert.equal(evaluation.status, 0, evaluation.stderr);
    const report = JSON.parse(evaluation.stdout);
    assert.deepEqual(report.inputSha256, {
      manifest: digests[0],
      candidate: digests[1],
      protocol: digests[2],
    });
    assert.equal(report.aggregate.negativeWindowFpr, 0);
    assert.equal(report.aggregate.precision, null);
    assert.equal(report.recordings[0].referenceAhi, null);
    assert.equal(evaluation.stdout.includes(dir), false);
  } finally {
    rmSync(dir, { force: true, recursive: true });
  }
});
test("CLI fails closed on malformed JSON without echoing private path or contents", () => {
  const dir = mkdtempSync(join(tmpdir(), "snorvox-clinical-cli-"));
  try {
    const filename = join(dir, "bad.json");
    writeFileSync(filename, "not-valid-secret-content", { flag: "wx" });
    const output = run("validate", filename);
    assert.notEqual(output.status, 0);
    assert.equal(output.stdout, "");
    assert.match(output.stderr, /invalid|cannot/i);
    assert.equal(output.stderr.includes(dir), false);
    assert.equal(output.stderr.includes("not-valid-secret-content"), false);
  } finally {
    rmSync(dir, { force: true, recursive: true });
  }
});
