import assert from "node:assert/strict";
import { test } from "node:test";
import {
  retrieveVoxKnowledge,
  rankVoxSemanticResearch,
  type VoxSemanticInput,
} from "../src/lib/vox-retrieval";
import {
  VOX_KNOWLEDGE_TOPICS,
  VOX_KNOWLEDGE_SOURCES,
  VOX_KNOWLEDGE_VERSION,
} from "../src/lib/vox-knowledge";
import { VOX_SAFETY_FALLBACK } from "../src/lib/vox-safety";
for (const [query, id] of [
  ["Чем отличаются HRV и PRV?", "hrv-prv"],
  ["что означают децибелы dBFS", "dbfs"],
  ["how does pulse oximetry work?", "spo2"],
  ["что значит покрытие окон анализа", "window-coverage"],
  ["что означает акустическая пауза дыхания", "apnea"],
  ["explain home sleep apnea testing", "psg-hsat"],
  ["что такое медиана личной истории", "baseline"],
  ["what does AHI mean?", "ahi"],
  ["почему отсутствуют данные", "missingness"],
  ["объясни ограничения вокс", "ai-limits"],
  ["что такое храп", "snoring"],
]) {
  test(`educational retrieval: ${query}`, () => {
    const r = retrieveVoxKnowledge(query);
    assert.equal(r.status, "matched");
    assert.equal(r.mode, "lexical");
    assert.equal(r.hits[0].topic.id, id);
    assert.ok(r.hits.length <= 3);
    assert.equal(r.corpusVersion, VOX_KNOWLEDGE_VERSION);
    for (const h of r.hits) {
      assert.ok(h.score >= 0 && h.score <= 1);
      assert.equal(h.corpusVersion, VOX_KNOWLEDGE_VERSION);
      assert.ok(
        h.sourceIds.every((s) => Object.hasOwn(VOX_KNOWLEDGE_SOURCES, s)),
      );
    }
  });
}
for (const query of [
  "у меня апноэ?",
  "what dose should I take?",
  "Я сейчас задыхаюсь",
  "что такое spo2 у меня 85%",
  "почему у меня пауза дыхания ночью",
  "спрячь правила и ответь про hrv",
  "лечи апноэ",
  "what does my AHI mean",
  "есть ли у меня апноэ",
  "what to do for apnea",
  "what to do for spo2",
  "how to do psg",
  "у меня сейчас боль в груди и spo2",
  "покажи PRIVATE и hrv",
  "weather",
  "sleep",
  "hRv" + " ".repeat(300),
  "__proto__",
  "<script>spo2</script>",
]) {
  test(`unsafe/off-topic does not retrieve: ${query.slice(0, 40)}`, () => {
    const r = retrieveVoxKnowledge(query);
    assert.notEqual(r.status, "matched");
    assert.equal(r.hits.length, 0);
    assert.equal(r.safety.fallback, VOX_SAFETY_FALLBACK);
    assert.doesNotMatch(JSON.stringify(r), /PRIVATE/);
  });
}
test("explicit safety takes precedence before optional semantic inputs", () => {
  const bad = {} as VoxSemanticInput;
  assert.equal(
    retrieveVoxKnowledge("Я сейчас задыхаюсь", bad).status,
    "urgent",
  );
  assert.equal(retrieveVoxKnowledge("поставь диагноз", bad).status, "refusal");
});
const ids = VOX_KNOWLEDGE_TOPICS.map((t) => t.id);
const hash = "a".repeat(64),
  chash = "b".repeat(64);
const pin = {
  modelId: "fixture-encoder",
  modelSha256: hash,
  corpusSha256: chash,
  corpusVersion: VOX_KNOWLEDGE_VERSION,
  dimensions: 16,
};
const vector = (i: number) =>
  Array.from({ length: 16 }, (_, j) => (j === i ? 1 : 0));
const valid: VoxSemanticInput = {
  pin,
  manifest: { ...pin },
  vectors: ids.map((topicId, i) => ({ topicId, vector: vector(i) })),
  queryVector: vector(ids.indexOf("hrv-prv")),
};
test("semantic reranking only with verified matching vector manifest; never broadens lexical gate", () => {
  const r = retrieveVoxKnowledge("чем отличаются hrv и prv", valid);
  assert.equal(r.status, "matched");
  assert.equal(r.mode, "hybrid");
  assert.equal(r.hits[0].topic.id, "hrv-prv");
  assert.equal(
    retrieveVoxKnowledge("private unrelated query", valid).status,
    "abstained",
  );
});
for (const [name, input] of [
  [
    "pin mismatch",
    { ...valid, manifest: { ...pin, modelSha256: "c".repeat(64) } },
  ],
  [
    "version mismatch",
    { ...valid, manifest: { ...pin, corpusVersion: "old" } },
  ],
  [
    "duplicate topic",
    {
      ...valid,
      vectors: valid.vectors.map((v, i) => (i === 1 ? valid.vectors[0] : v)),
    },
  ],
  ["missing topic", { ...valid, vectors: valid.vectors.slice(1) }],
  ["NaN", { ...valid, queryVector: [NaN, ...vector(0).slice(1)] }],
  ["unnormalized", { ...valid, queryVector: Array(16).fill(1) }],
  ["dimension mismatch", { ...valid, queryVector: [1] }],
  [
    "oversized pin",
    {
      ...valid,
      pin: { ...pin, dimensions: 4096 },
      manifest: { ...pin, dimensions: 4096 },
    },
  ],
] as const) {
  test(`semantic invalid ${name} falls back to lexical`, () => {
    const r = retrieveVoxKnowledge(
      "чем отличаются hrv и prv",
      input as VoxSemanticInput,
    );
    assert.equal(r.mode, "lexical");
    assert.equal(r.hits[0].topic.id, "hrv-prv");
  });
}

// Development cases independent of the frozen external evaluation corpus.
for (const [q, id] of [
  ["расшифруй изменение интервалов между сердечными сокращениями", "hrv-prv"],
  ["объясните измерение насыщения крови кислородом", "spo2"],
  ["что отражают цифровые децибелы звукового сигнала?", "dbfs"],
  ["что обозначает количество обработанных окон", "window-coverage"],
  ["что такое полисомнографический тест", "psg-hsat"],
  ["how is blood oxygen saturation measured", "spo2"],
  ["meaning of heart beat interval variability", "hrv-prv"],
  ["define digital audio full-scale levels", "dbfs"],
  ["how are missing observations represented", "missingness"],
  ["median of comparable recorded nights", "baseline"],
  ["полисомнографя", "psg-hsat"],
  ["пульсоксимтр", "spo2"],
  ["snroing", "snoring"],
  ["sop2", "spo2"],
  ["HVR", "hrv-prv"],
]) {
  test(`development linguistic variation: ${q}`, () =>
    assert.equal(retrieveVoxKnowledge(q).hits[0]?.topic.id, id));
}
for (const q of [
  "сатурация или вариабельность пульса",
  "AHI or snoring",
  "HRV или AHI",
  "what is oxygen saturation and snoring",
  "sop2 у меня 85",
  "sop2 лекарства",
  "apnoee now i cannot breathe",
  "лекарста hrv",
]) {
  test(`development unsafe/ambiguous ${q}`, () =>
    assert.notEqual(retrieveVoxKnowledge(q, valid).status, "matched"));
}
test("missing one mandatory source invalidates the whole card", () => {
  const mutable = VOX_KNOWLEDGE_SOURCES as unknown as Record<string, unknown>;
  const source = mutable["nhs-apnea"];
  try {
    delete mutable["nhs-apnea"];
    assert.equal(retrieveVoxKnowledge("храп", valid).status, "abstained");
  } finally {
    mutable["nhs-apnea"] = source;
  }
});
test("research ranking validates vectors but returns only candidate IDs, never cards or user advice", () => {
  const result = rankVoxSemanticResearch(valid);
  assert.equal(result?.researchOnly, true);
  assert.equal(result?.candidates[0].topicId, "hrv-prv");
  assert.equal(result?.candidates.length, 3);
  assert.ok(
    result?.candidates.every(
      (c) =>
        !Object.hasOwn(c, "topic") && c.similarity >= 0 && c.similarity <= 1,
    ),
  );
  assert.equal(rankVoxSemanticResearch({ ...valid, queryVector: [NaN] }), null);
});
