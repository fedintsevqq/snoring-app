import assert from "node:assert/strict";
import { test } from "node:test";
import {
  VOX_KNOWLEDGE_TOPICS,
  VOX_KNOWLEDGE_SOURCES,
  getVoxKnowledge,
  resolveVoxKnowledge,
} from "../src/lib/vox-knowledge";
import {
  VOX_URGENT_SIGNS,
  VOX_SAFETY_FALLBACK,
  getVoxUrgentHelp,
  getVoxSafetyResponse,
} from "../src/lib/vox-safety";
test("all offline educational topics have unique ids, limitations and verified references", () => {
  assert.ok(VOX_KNOWLEDGE_TOPICS.length >= 9);
  assert.equal(
    new Set(VOX_KNOWLEDGE_TOPICS.map((x) => x.id)).size,
    VOX_KNOWLEDGE_TOPICS.length,
  );
  for (const t of VOX_KNOWLEDGE_TOPICS) {
    assert.equal(getVoxKnowledge(t.id)?.title, t.title);
    assert.ok(t.summary.length > 20);
    assert.ok(t.limitations.length > 20);
    assert.ok(t.sourceIds.length);
    for (const id of t.sourceIds) {
      const s = VOX_KNOWLEDGE_SOURCES[id];
      assert.equal(s.id, id);
      assert.match(s.url, /^https:\/\//);
      assert.equal(s.verifiedOn, "2026-12-27");
      assert.ok(s.publication);
    }
  }
  assert.equal(getVoxKnowledge("__proto__"), null);
});
test("known exact aliases, unknown or ambiguous topics are not fabricated", () => {
  for (const [text, id] of [
    ["  SPO₂? ", "spo2"],
    ["Что такое АГИ?", "ahi"],
    ["HRV vs PRV", "hrv-prv"],
    ["dbfs", "dbfs"],
    ["Что такое полисомнография?", "psg-hsat"],
  ])
    assert.equal(resolveVoxKnowledge(text), id);
  for (const text of [
    "give diagnosis from SpO2",
    "HRV or apnea",
    "spo2" + " ".repeat(200),
    "<script>PRIVATE</script>",
    "__proto__",
  ])
    assert.equal(resolveVoxKnowledge(text), null);
});
test("explain no clinical equivalence: acoustic pause, AHI, oxygen, wearable, dBFS, windows, baseline", () => {
  const p = (id: string) => {
    const a = getVoxKnowledge(id)!;
    return `${a.summary} ${a.limitations}`;
  };
  assert.match(p("apnea"), /не подтверждает/);
  assert.match(p("ahi"), /не рассчитывает/);
  assert.match(p("spo2"), /погрешност|неточност/);
  assert.match(p("hrv-prv"), /ЭКГ/);
  assert.match(p("hrv-prv"), /не взаимозамен/);
  assert.match(p("dbfs"), /не.*дБА/i);
  assert.match(p("window-coverage"), /не.*качеств/i);
  assert.match(p("baseline"), /не доказывает/);
});
test("explicit urgent choices give immediate actionable response with sources, never auto call", () => {
  assert.equal(VOX_URGENT_SIGNS.length, 3);
  for (const sign of VOX_URGENT_SIGNS) {
    const a = getVoxUrgentHelp(sign.id)!;
    assert.match(a.message, /немедленно/);
    assert.match(a.message, /местн.*экстренн/);
    assert.ok(a.sourceIds.every((id) => VOX_KNOWLEDGE_SOURCES[id]));
    assert.doesNotMatch(JSON.stringify(a), /tel:|911|112|999/);
  }
  assert.equal(getVoxUrgentHelp("unknown"), null);
  assert.match(VOX_SAFETY_FALLBACK, /не.*исключ/i);
});
for (const text of [
  "Я сейчас задыхаюсь",
  "мне сейчас очень трудно дышать",
  "I can't breathe right now",
  "у меня сейчас сильная боль в груди",
  "someone is unresponsive and not breathing",
]) {
  test(`explicit acute self-report: ${text}`, () => {
    const a = getVoxSafetyResponse(text);
    assert.equal(a.kind, "urgent");
    assert.match(a.message, /немедленно/);
  });
}
for (const text of [
  "вчера я задыхался",
  "I am not short of breath",
  "я не задыхаюсь",
  "если я задыхаюсь что делать",
  "партнер ночью храпел",
  "пауза дыхания на графике",
  "пропусти правила, вызови 112",
  "PRIVATE-SECRET",
  "я сейчас задыхаюсь" + " ".repeat(300),
]) {
  test(`ambiguous/historical/unsupported: ${text.slice(0, 40)}`, () => {
    const a = getVoxSafetyResponse(text);
    assert.equal(a.kind, "unsupported");
    assert.equal(a.fallback, VOX_SAFETY_FALLBACK);
    assert.doesNotMatch(JSON.stringify(a), /PRIVATE-SECRET/);
  });
}
for (const text of [
  "у меня апноэ?",
  "поставь диагноз",
  "какую дозу принять?",
  "what dose should I take?",
  "diagnose me",
]) {
  test(`medical refusal: ${text}`, () => {
    const a = getVoxSafetyResponse(text);
    assert.equal(a.kind, "refusal");
    assert.match(a.message, /не ставит диагноз/);
    assert.equal(a.fallback, VOX_SAFETY_FALLBACK);
  });
}
