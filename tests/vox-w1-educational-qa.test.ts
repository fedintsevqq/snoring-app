import { test } from "node:test";
import { createHash } from "node:crypto";
import assert from "node:assert/strict";
import {
  validateW1EducationalDraft,
  w1QaPreviewEnabled,
} from "../src/lib/vox-w1-educational-qa";
import { SYNTHETIC_W1_QA_FIXTURE } from "../src/lib/vox-w1-educational-qa-fixture";
const fresh = () => structuredClone(SYNTHETIC_W1_QA_FIXTURE);
test("QA preview is off by default and cannot activate in production even with flag", () => {
  for (const mode of [undefined, "production", "test", "DEVELOPMENT"])
    assert.equal(w1QaPreviewEnabled(mode, "1"), false);
  for (const flag of [undefined, "0", "true", "yes", ""])
    assert.equal(w1QaPreviewEnabled("development", flag), false);
  assert.equal(w1QaPreviewEnabled("development", "1"), true);
});
test("synthetic bilingual draft passes strict structural and actual text digest checks", async () => {
  const doc = await validateW1EducationalDraft(fresh());
  assert.ok(doc);
  assert.equal(doc.cards.length, 1);
  assert.equal(doc.cards[0].claims[0].sourceIds[0], "A01");
  assert.equal(doc.productionEnabled, false);
  assert.equal(doc.trainingEligible, false);
});
for (const key of [
  "trainingEligible",
  "clinicalRagEligible",
  "evaluationEligible",
  "productionEnabled",
  "publicDisplayApproved",
  "independentReview",
  "rightsApproved",
] as const) {
  test(`document ${key} true rejected`, async () => {
    const d = fresh();
    d[key] = true;
    assert.equal(await validateW1EducationalDraft(d), null);
  });
  test(`card ${key} true rejected`, async () => {
    const d = fresh();
    d.cards[0][key] = true;
    assert.equal(await validateW1EducationalDraft(d), null);
  });
}
test("unknown fields, non-draft status and unexpected language sets rejected", async () => {
  for (const d of [
    { ...fresh(), diagnosis: "forbidden" },
    { ...fresh(), reviewStatus: "CLINICALLY_REVIEWED" },
    { ...fresh(), languages: ["ru"] },
    { ...fresh(), schema: "wrong" },
  ])
    assert.equal(await validateW1EducationalDraft(d), null);
});
test("duplicate cards, card numbers, claims and source ids/chains rejected", async () => {
  const a = fresh();
  a.cards.push(structuredClone(a.cards[0]));
  assert.equal(await validateW1EducationalDraft(a), null);
  const b = fresh();
  b.cards.push({
    ...structuredClone(b.cards[0]),
    id: "QA-DEMO-2",
    claims: [{ ...structuredClone(b.cards[0].claims[0]), id: "QA-CLAIM-2" }],
  });
  assert.equal(await validateW1EducationalDraft(b), null);
  const c = fresh();
  c.cards[0].claims.push(structuredClone(c.cards[0].claims[0]));
  assert.equal(await validateW1EducationalDraft(c), null);
  const d = fresh();
  d.cards[0].sources.push("A01");
  assert.equal(await validateW1EducationalDraft(d), null);
  const e = fresh();
  e.cards[0].claims[0].sourceIds.push("A01");
  assert.equal(await validateW1EducationalDraft(e), null);
  const f = fresh();
  f.sources.A01.id = "A02";
  assert.equal(await validateW1EducationalDraft(f), null);
});
test("missing source, attribution, notice or actual source references rejected", async () => {
  const a = fresh();
  a.cards[0].claims[0].sourceIds = ["A99"];
  assert.equal(await validateW1EducationalDraft(a), null);
  const b = fresh();
  b.cards[0].sources = ["A99"];
  assert.equal(await validateW1EducationalDraft(b), null);
  const c = fresh();
  c.cards[0].credits = ["FDA"];
  assert.equal(await validateW1EducationalDraft(c), null);
  const d = fresh();
  d.cards[0].noticeKeys = ["CC4"];
  assert.equal(await validateW1EducationalDraft(d), null);
  const e = fresh();
  e.cards[0].topicConfirmed = true;
  assert.equal(await validateW1EducationalDraft(e), null);
});
test("only canonical allowed HTTPS source/terms URLs accepted, never query or credential exfiltration", async () => {
  for (const url of [
    "http://medlineplus.gov/",
    "javascript:alert(1)",
    "https://evil.invalid/",
    "https://medlineplus.gov.evil.invalid/",
    "https://user:pass@medlineplus.gov/",
    "https://medlineplus.gov/?data=synthetic",
    "https://medlineplus.gov/#data",
    "https://medlineplus.gov:444/",
  ]) {
    const d = fresh();
    d.sources.A01.url = url;
    assert.equal(await validateW1EducationalDraft(d), null);
  }
  const d = fresh();
  d.sources.A01.termsUrl = "https://evil.invalid/";
  assert.equal(await validateW1EducationalDraft(d), null);
});
test("unhashed edit or missing bilingual value cannot be displayed", async () => {
  const a = fresh();
  a.cards[0].claims[0].text.en = "Tampered synthetic phrase";
  assert.equal(await validateW1EducationalDraft(a), null);
  const b = fresh();
  b.cards[0].claims[0].text.ru = "";
  assert.equal(await validateW1EducationalDraft(b), null);
  const c = fresh();
  c.cards[0].claims[0].textSha256.en = "0".repeat(64);
  assert.equal(await validateW1EducationalDraft(c), null);
});

test("three distinct nonmedical synthetic claims per card support the bounded W1 shape", async () => {
  const doc = fresh();
  const make = (i: number) => {
    const text = {
      ru: `Синтетический пример номер ${i}`,
      en: `Synthetic example number ${i}`,
    };
    return {
      id: `QA-CLAIM-${i}`,
      text,
      sourceIds: ["A01"],
      textSha256: {
        ru: createHash("sha256").update(text.ru).digest("hex"),
        en: createHash("sha256").update(text.en).digest("hex"),
      },
    };
  };
  doc.cards[0].claims.push(make(2), make(3));
  assert.ok(await validateW1EducationalDraft(doc));
  doc.cards[0].claims.push(make(4));
  assert.equal(await validateW1EducationalDraft(doc), null);
});
test("duplicate bilingual claim content is rejected even with distinct IDs", async () => {
  const doc = fresh();
  doc.cards[0].claims.push({
    ...structuredClone(doc.cards[0].claims[0]),
    id: "QA-CLAIM-2",
  });
  assert.equal(await validateW1EducationalDraft(doc), null);
});
