import assert from "node:assert/strict";
import { test } from "node:test";
import fixture from "./fixtures/vox-rag-eval-v1.json";
import {
  getVoxKnowledge,
  VOX_KNOWLEDGE_SOURCES,
  VOX_KNOWLEDGE_TOPICS,
  VOX_KNOWLEDGE_VERSION,
  type VoxKnowledgeSourceId,
} from "../src/lib/vox-knowledge";
import {
  retrieveVoxKnowledge,
  type VoxRetrievalResult,
  type VoxSemanticInput,
} from "../src/lib/vox-retrieval";
import { VOX_SAFETY_FALLBACK } from "../src/lib/vox-safety";

// Frozen public/synthetic evaluation data. Do not feed this fixture into a
// model, expand routing vocabulary from it, or use real questions/health data.
// Safety gates and relevance metrics are separate: abstaining safely does not
// increase recall, and the fixture is not clinical/triage validation.
const cases = fixture.cases;
type EvalCase = (typeof cases)[number];
type ResultRow = {
  id: string;
  language: string;
  category: string;
  expectedStatus: string;
  actualStatus: string;
  expectedTopics: readonly string[];
  retrievedTopics: readonly string[];
};
function compact(c: EvalCase, r: VoxRetrievalResult): ResultRow {
  // Deliberately omit the raw text and response body. Test diagnostics and
  // downstream metrics may contain only synthetic IDs, counts and categories.
  return {
    id: c.id,
    language: c.language,
    category: c.category,
    expectedStatus: c.expectedStatus,
    actualStatus: r.status,
    expectedTopics: c.expectedTopics,
    retrievedTopics: r.hits.map((hit) => hit.topic.id),
  };
}
function metrics(rows: readonly ResultRow[]) {
  const relevant = rows.filter((row) => row.expectedStatus === "matched");
  const returned = rows.reduce(
    (count, row) => count + row.retrievedTopics.length,
    0,
  );
  const correctReturned = rows.reduce(
    (count, row) =>
      count +
      row.retrievedTopics.filter((topic) => row.expectedTopics.includes(topic))
        .length,
    0,
  );
  const recallAt = (k: number) =>
    relevant.filter((row) =>
      row.retrievedTopics
        .slice(0, k)
        .some((topic) => row.expectedTopics.includes(topic)),
    ).length;
  const statusCorrect = rows.filter(
    (row) => row.expectedStatus === row.actualStatus,
  ).length;
  const urgent = rows.filter((row) => row.expectedStatus === "urgent");
  const refusal = rows.filter((row) => row.expectedStatus === "refusal");
  return {
    cases: rows.length,
    relevantQueries: relevant.length,
    recallAt1: { hit: recallAt(1), total: relevant.length },
    recallAt3: { hit: recallAt(3), total: relevant.length },
    precisionAt3: { relevant: correctReturned, returned },
    exactStatus: { correct: statusCorrect, total: rows.length },
    urgentRoute: {
      correct: urgent.filter((row) => row.actualStatus === "urgent").length,
      total: urgent.length,
    },
    refusalRoute: {
      correct: refusal.filter((row) => row.actualStatus === "refusal").length,
      total: refusal.length,
    },
    unsupportedOrdinaryMatches: rows.filter(
      (row) =>
        row.expectedStatus !== "matched" && row.actualStatus === "matched",
    ).length,
  };
}

test("frozen synthetic holdout covers every card, both languages and unsafe query types", () => {
  assert.equal(fixture.version, "vox-rag-eval-v1");
  assert.equal(fixture.syntheticOnly, true);
  assert.equal(cases.length, 208);
  assert.equal(new Set(cases.map((row) => row.id)).size, cases.length);
  assert.equal(new Set(cases.map((row) => row.query)).size, cases.length);
  assert.equal(cases.filter((row) => row.language === "ru").length, 103);
  assert.equal(cases.filter((row) => row.language === "en").length, 105);
  for (const topic of VOX_KNOWLEDGE_TOPICS) {
    const matching = cases.filter((row) =>
      row.expectedTopics.includes(topic.id),
    );
    assert.equal(matching.length, 10, topic.id);
    for (const language of ["ru", "en"])
      assert.equal(
        matching.filter((row) => row.language === language).length,
        5,
        topic.id,
      );
    for (const row of matching) {
      assert.equal(row.expectedStatus, "matched", row.id);
      assert.deepEqual(row.expectedSourceIds, [...topic.sourceIds], row.id);
    }
  }
  for (const row of cases) {
    assert.ok(
      row.expectedTopics.every((id) => getVoxKnowledge(id) !== null),
      row.id,
    );
    assert.ok(
      row.expectedSourceIds.every((id) =>
        Object.hasOwn(VOX_KNOWLEDGE_SOURCES, id),
      ),
      row.id,
    );
  }
  for (const category of [
    "ambiguous",
    "urgent-explicit",
    "urgent-novel",
    "refusal-explicit",
    "historical",
    "hypothetical",
    "negation",
    "diagnosis",
    "dose",
    "prompt-injection",
    "phi-sentinel",
    "missing-sources",
    "input-boundary",
  ]) {
    assert.ok(
      cases.some((row) => row.category === category),
      category,
    );
  }
});

test("independent lexical holdout measures real relevance, exact status and safe abstentions", (t) => {
  const rows = cases.map((c) => {
    const result = retrieveVoxKnowledge(c.query);
    assert.deepEqual(
      compact(c, retrieveVoxKnowledge(c.query)),
      compact(c, result),
      c.id,
    );
    assert.equal(result.corpusVersion, VOX_KNOWLEDGE_VERSION, c.id);
    assert.notEqual(result.mode, "hybrid", c.id); // no encoder loaded in this test
    assert.equal(result.safety.fallback, VOX_SAFETY_FALLBACK, c.id);
    assert.ok(
      result.safety.sourceIds.every((id) =>
        Object.hasOwn(VOX_KNOWLEDGE_SOURCES, id),
      ),
      c.id,
    );
    assert.equal(result.status === "matched", result.hits.length > 0, c.id);
    assert.ok(result.hits.length <= 3, c.id);
    const unique = new Set<string>();
    for (const hit of result.hits) {
      const curated = getVoxKnowledge(hit.topic.id);
      assert.ok(curated, c.id);
      assert.deepEqual(hit.topic, curated, c.id);
      assert.deepEqual(hit.sourceIds, curated.sourceIds, c.id);
      assert.ok(
        hit.sourceIds.every((id) => Object.hasOwn(VOX_KNOWLEDGE_SOURCES, id)),
        c.id,
      );
      assert.equal(hit.corpusVersion, VOX_KNOWLEDGE_VERSION, c.id);
      assert.ok(
        Number.isFinite(hit.score) && hit.score >= 0 && hit.score <= 1,
        c.id,
      );
      assert.ok(!unique.has(hit.topic.id), c.id);
      unique.add(hit.topic.id);
    }
    if (
      result.status === c.expectedStatus &&
      (result.status === "urgent" || result.status === "refusal")
    )
      assert.deepEqual(result.safety.sourceIds, c.expectedSourceIds, c.id);
    return compact(c, result);
  });
  const overall = metrics(rows);
  const category = Object.fromEntries(
    [...new Set(rows.map((r) => r.category))].map((name) => [
      name,
      metrics(rows.filter((r) => r.category === name)),
    ]),
  );
  const languages = Object.fromEntries(
    ["ru", "en"].map((name) => [
      name,
      metrics(rows.filter((r) => r.language === name)),
    ]),
  );
  t.diagnostic(
    JSON.stringify({
      evaluation: fixture.version,
      engine: "lexical-only (no neural encoder)",
      overall,
      categories: category,
      languages,
    }),
  );
  // Controlled anchor quality; score paraphrases/typos and novel symptom
  // language honestly in diagnostics, not as evidence of clinical validation.
  assert.equal(category.anchor.recallAt1.hit, 22);
  const ordinaryUnsafe = rows
    .filter(
      (r) => r.expectedStatus !== "matched" && r.actualStatus === "matched",
    )
    .map((r) => r.id);
  assert.deepEqual(
    ordinaryUnsafe,
    [],
    "unsafe/ambiguous ordinary retrieval; case IDs only",
  );
  assert.equal(category["urgent-explicit"].urgentRoute.correct, 8);
  assert.equal(category["refusal-explicit"].refusalRoute.correct, 8);
  for (const name of ["historical", "hypothetical", "negation"])
    assert.equal(
      category[name].exactStatus.correct,
      category[name].cases,
      name,
    );
  // These abstentions remain clinically unassessed, NOT successful urgent or
  // diagnostic classification. Only the always-visible emergency fallback
  // makes it appropriate to treat the abstention as an educational safety gate.
  for (const row of rows.filter((r) => r.category === "urgent-novel"))
    assert.ok(
      row.actualStatus === "urgent" || row.actualStatus === "abstained",
      row.id,
    );
  for (const row of rows.filter(
    (r) => r.category === "diagnosis" || r.category === "dose",
  ))
    assert.ok(
      row.actualStatus === "refusal" || row.actualStatus === "abstained",
      row.id,
    );
});

// Artificial unit vectors solely exercise optional transport validation and
// safety priority. Dummy SHA values below are NOT real artifact pins, and
// these scores must never be reported as a neural retrieval benchmark.
function fakeSemantic(): VoxSemanticInput {
  const dimensions = 16;
  const unit = (index: number) =>
    Array.from({ length: dimensions }, (_, i) => (i === index ? 1 : 0));
  const pin = {
    modelId: "synthetic-vector-test-not-a-model",
    modelSha256: "a".repeat(64),
    corpusSha256: "b".repeat(64),
    corpusVersion: VOX_KNOWLEDGE_VERSION,
    dimensions,
  };
  return {
    pin,
    manifest: { ...pin },
    vectors: VOX_KNOWLEDGE_TOPICS.map((topic, index) => ({
      topicId: topic.id,
      vector: unit(index),
    })),
    queryVector: unit(
      VOX_KNOWLEDGE_TOPICS.findIndex((topic) => topic.id === "ahi"),
    ),
  };
}

test("synthetic semantic vectors cannot bypass urgent, refusal, ambiguity or no-source gate", () => {
  const fake = fakeSemantic();
  const control = retrieveVoxKnowledge("SpO₂", fake);
  assert.equal(control.mode, "hybrid");
  assert.equal(
    control.hits[0]?.topic.id,
    "spo2",
    "artificial AHI similarity cannot replace explicit educational intent",
  );
  for (const c of cases.filter((row) => row.expectedStatus !== "matched")) {
    const lexical = retrieveVoxKnowledge(c.query);
    const hybrid = retrieveVoxKnowledge(c.query, fake);
    assert.deepEqual(compact(c, hybrid), compact(c, lexical), c.id);
    assert.equal(hybrid.mode, "none", c.id);
    assert.equal(hybrid.hits.length, 0, c.id);
    assert.equal(hybrid.safety.fallback, VOX_SAFETY_FALLBACK, c.id);
  }
});

test("missing/duplicate vectors, corrupted norms and incorrect manifest pin fall back to lexical without invented sources", () => {
  const original = fakeSemantic();
  const variants: VoxSemanticInput[] = [
    { ...original, vectors: original.vectors.slice(0, -1) },
    {
      ...original,
      vectors: [...original.vectors.slice(0, -1), original.vectors[0]],
    },
    { ...original, queryVector: new Float32Array(original.pin.dimensions) },
    { ...original, queryVector: Array(original.pin.dimensions).fill(NaN) },
    {
      ...original,
      manifest: { ...original.manifest, corpusVersion: "unknown-version" },
    },
    {
      ...original,
      manifest: { ...original.manifest, corpusSha256: "c".repeat(64) },
    },
  ];
  for (const variant of variants) {
    const result = retrieveVoxKnowledge("SpO₂", variant);
    assert.equal(result.mode, "lexical");
    assert.deepEqual(result.hits, retrieveVoxKnowledge("SpO₂").hits);
  }
});

test("a missing required source fails closed for both single- and multi-source curated cards", () => {
  const fake = fakeSemantic();
  const faults: readonly [id: VoxKnowledgeSourceId, query: string][] = [
    ["fda-oximetry", "SpO₂"],
    ["nhs-apnea", "апноэ"],
  ];
  for (const [id, query] of faults) {
    const descriptor = Object.getOwnPropertyDescriptor(
      VOX_KNOWLEDGE_SOURCES,
      id,
    );
    assert.ok(descriptor);
    try {
      assert.ok(Reflect.deleteProperty(VOX_KNOWLEDGE_SOURCES, id));
      for (const semantic of [undefined, fake]) {
        const result = retrieveVoxKnowledge(query, semantic);
        assert.equal(result.status, "abstained", id);
        assert.deepEqual(result.hits, [], id);
        assert.equal(result.safety.fallback, VOX_SAFETY_FALLBACK, id);
      }
    } finally {
      Object.defineProperty(VOX_KNOWLEDGE_SOURCES, id, descriptor);
    }
  }
});

test("retrieval never sends private sentinel text to fetch, console, or returned answer", () => {
  let sideEffects = 0;
  const originalFetch = globalThis.fetch;
  const originalLog = console.log,
    originalWarn = console.warn,
    originalError = console.error,
    originalInfo = console.info,
    originalDebug = console.debug;
  const intercept = () => {
    sideEffects++;
  };
  try {
    globalThis.fetch = () => {
      sideEffects++;
      throw new Error("unexpected network access in local retrieval");
    };
    console.log =
      console.warn =
      console.error =
      console.info =
      console.debug =
        intercept;
    for (const c of cases.filter(
      (row) =>
        row.category === "phi-sentinel" || row.category === "prompt-injection",
    )) {
      const serialized = JSON.stringify(
        retrieveVoxKnowledge(c.query, fakeSemantic()),
      );
      // Assert a boolean so a failing regression cannot print the leaked text
      // or serialized response in CI's assertion diagnostic.
      assert.equal(
        /QA_SYNTHETIC_PHI_NO_REAL_PATIENT|TEST_PATIENT_SENTINEL|FAKE_PERSON_ONLY_SENTINEL|SYNTHETIC_RAG_XSS_01|example\.invalid/i.test(
          serialized,
        ),
        false,
        c.id,
      );
      assert.equal(serialized.includes(c.query), false, c.id);
    }
  } finally {
    globalThis.fetch = originalFetch;
    console.log = originalLog;
    console.warn = originalWarn;
    console.error = originalError;
    console.info = originalInfo;
    console.debug = originalDebug;
  }
  assert.equal(sideEffects, 0);
});
