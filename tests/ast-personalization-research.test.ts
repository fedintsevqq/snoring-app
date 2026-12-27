import assert from "node:assert/strict";
import { test } from "node:test";
import {
  AST_PERSONALIZATION_MODEL,
  evaluateAstPersonalization,
  type AstReviewExample,
} from "../src/lib/ast-personalization-research";

const consent = {
  personId: "local-person",
  consentId: "local-consent",
  purpose: "acoustic-snore-review" as const,
  confirmed: true,
  solo: true,
};
const splits = ["fit", "calibration", "verification"] as const;
function fixture(): AstReviewExample[] {
  return splits.flatMap((split, s) =>
    Array.from({ length: 12 }, (_, i) => ({
      ...consent,
      model: AST_PERSONALIZATION_MODEL,
      split,
      id: `event-${s}-${i}`,
      recordingId: `night-${s}-${i % 2}`,
      recordingGroupId: `capture-${s}-${i % 2}`,
      label: i < 6 ? ("sounds_like_snore" as const) : ("other_sound" as const),
      factoryScore: i < 6 ? 0.8 : 0.88,
      embedding: Array.from({ length: 768 }, (_, j) =>
        j === 0 ? (i < 6 ? 1 : -1) : j === 1 ? (s * 12 + i + 1) / 1000 : 0,
      ),
    })),
  );
}
test("AST experiment separates fit, calibration and holdout and cannot activate detection", () => {
  const result = evaluateAstPersonalization(consent, fixture());
  assert.equal(result.state, "verified-research-only");
  assert.equal(result.enabled, false);
  assert.equal(result.verification?.baseline.falsePositive, 6);
  assert.equal(result.verification?.candidate.falsePositive, 0);
  assert.equal(result.verification?.candidate.truePositive, 6);
  assert.equal(result.verification?.candidate.falseNegative, 0);
  assert.ok(!JSON.stringify(result).includes("embedding"));
});
test("rejects mixed consent/person, non-solo, wrong model SHA or dimensions, invalid embedding", () => {
  for (const patch of [
    { personId: "other" },
    { consentId: "stale" },
    { confirmed: false },
    { solo: false },
    { model: { ...AST_PERSONALIZATION_MODEL, encoderSha256: "wrong" } },
    { model: { ...AST_PERSONALIZATION_MODEL, headSha256: "wrong" } },
    { embedding: Array(1024).fill(1) },
    { embedding: Array(768).fill(0) },
    { embedding: Array(768).fill(Infinity) },
  ]) {
    const rows = fixture();
    Object.assign(rows[0], patch);
    assert.equal(evaluateAstPersonalization(consent, rows).state, "invalid");
  }
  assert.equal(
    evaluateAstPersonalization({ ...consent, confirmed: false }, fixture())
      .state,
    "invalid",
  );
});
test("rejects duplicate event, original capture, or identical embedding across split", () => {
  for (const key of [
    "id",
    "recordingId",
    "recordingGroupId",
    "embedding",
  ] as const) {
    const rows = fixture();
    Object.assign(rows[12], { [key]: rows[0][key] });
    assert.equal(
      evaluateAstPersonalization(consent, rows).state,
      "invalid",
      key,
    );
  }
});
test("requires both classes and independent recordings in every split", () => {
  const rows = fixture();
  assert.equal(
    evaluateAstPersonalization(
      consent,
      rows.filter(
        (x) => x.split !== "verification" || x.label === "sounds_like_snore",
      ),
    ).state,
    "insufficient",
  );
  assert.equal(
    evaluateAstPersonalization(
      consent,
      rows.filter(
        (x) => x.split !== "calibration" || x.recordingId.endsWith("-0"),
      ),
    ).state,
    "insufficient",
  );
});
test("verification labels never tune calibration and new false positives block candidate", () => {
  const rows = fixture();
  const original = evaluateAstPersonalization(consent, rows);
  const target = rows.find(
    (x) => x.split === "verification" && x.label === "other_sound",
  )!;
  target.factoryScore = 0.8;
  target.embedding[0] = 1;
  const changed = evaluateAstPersonalization(consent, rows);
  assert.equal(changed.state, "failed-verification");
  assert.equal(changed.enabled, false);
  assert.equal(changed.margin, original.margin);
  assert.equal(changed.verification?.regressions, 1);
});
test("scores far from factory threshold remain unchanged; no calibrated coverage fails closed", () => {
  const rows = fixture();
  for (const row of rows)
    row.factoryScore = row.label === "sounds_like_snore" ? 0.98 : 0.04;
  assert.equal(evaluateAstPersonalization(consent, rows).state, "insufficient");
});

test("rejects contradictory capture lineage, sparse vectors and oversized inputs", () => {
  const contradictory = fixture();
  contradictory[2].recordingGroupId = "invented-capture";
  assert.equal(
    evaluateAstPersonalization(consent, contradictory).state,
    "invalid",
  );
  const sparse = fixture();
  sparse[0].embedding = Array(768);
  sparse[0].embedding[0] = 1;
  assert.equal(evaluateAstPersonalization(consent, sparse).state, "invalid");
  assert.equal(
    evaluateAstPersonalization(consent, Array(101).fill(fixture()[0])).state,
    "invalid",
  );
});

test("contradictory calibration cannot use an excellent verification set to enable candidate", () => {
  const rows = fixture();
  for (const row of rows.filter((x) => x.split === "calibration"))
    row.embedding[0] *= -1;
  assert.deepEqual(evaluateAstPersonalization(consent, rows), {
    state: "failed-calibration",
    enabled: false,
  });
});
