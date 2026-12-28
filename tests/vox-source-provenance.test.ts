import { test } from "node:test";
import assert from "node:assert/strict";
import {
  getVoxKnowledge,
  hasVoxKnowledgeProvenance,
  resolveVoxKnowledge,
  VOX_KNOWLEDGE_SOURCES,
  VOX_KNOWLEDGE_TOPICS,
  VOX_KNOWLEDGE_MENU,
  VOX_KNOWLEDGE_VERSION,
} from "../src/lib/vox-knowledge";
import { retrieveVoxKnowledge } from "../src/lib/vox-retrieval";
import {
  getVoxSafetyResponse,
  VOX_SAFETY_FALLBACK,
} from "../src/lib/vox-safety";

test("missing source invalidates exact topic getter and retrieval, then restores", () => {
  const sources = VOX_KNOWLEDGE_SOURCES;
  const source = sources["fda-oximetry"];
  assert.equal(getVoxKnowledge("spo2")?.id, "spo2");
  try {
    assert.equal(Reflect.deleteProperty(sources, "fda-oximetry"), true);
    assert.equal(resolveVoxKnowledge("spo2"), "spo2");
    assert.equal(retrieveVoxKnowledge("spo2").status, "abstained");
    assert.equal(getVoxKnowledge("spo2"), null);
  } finally {
    Reflect.set(sources, "fda-oximetry", source);
  }
  assert.equal(getVoxKnowledge("spo2")?.id, "spo2");
});
test("altered source metadata invalidates topic and exact retrieval, unrelated topic stays available", () => {
  const sources = VOX_KNOWLEDGE_SOURCES;
  const source = sources["fda-oximetry"];
  try {
    Reflect.set(sources, "fda-oximetry", {
      ...source,
      url: "https://example.invalid/",
    });
    assert.equal(retrieveVoxKnowledge("spo2").status, "abstained");
    assert.equal(getVoxKnowledge("spo2"), null);
    assert.equal(getVoxKnowledge("dbfs")?.id, "dbfs");
  } finally {
    Reflect.set(sources, "fda-oximetry", source);
  }
});
test("altered card content or source-list cannot pass topic getter", () => {
  const card = VOX_KNOWLEDGE_TOPICS.find((x) => x.id === "spo2")!;
  const original = card.summary;
  try {
    Reflect.set(card, "summary", "Synthetic unreviewed content");
    assert.equal(getVoxKnowledge("spo2"), null);
    assert.equal(retrieveVoxKnowledge("spo2").status, "abstained");
  } finally {
    Reflect.set(card, "summary", original);
  }
  assert.equal(getVoxKnowledge("spo2")?.summary, original);
});
test("missing educational and emergency citation cannot suppress emergency policy", () => {
  const sources = VOX_KNOWLEDGE_SOURCES;
  const value = sources["nhs-breathing"];
  try {
    Reflect.deleteProperty(sources, "nhs-breathing");
    const result = getVoxSafetyResponse("я сейчас задыхаюсь");
    assert.equal(result.kind, "urgent");
    assert.equal(result.fallback, VOX_SAFETY_FALLBACK);
    assert.ok(VOX_KNOWLEDGE_VERSION.length);
  } finally {
    Reflect.set(sources, "nhs-breathing", value);
  }
});

test("stale corpus version and removed card cannot authorize a stored choice", () => {
  const prior = getVoxKnowledge("spo2")!;
  assert.equal(hasVoxKnowledgeProvenance(prior, VOX_KNOWLEDGE_VERSION), true);
  assert.equal(hasVoxKnowledgeProvenance(prior, "obsolete-version"), false);
  const position = VOX_KNOWLEDGE_TOPICS.findIndex((x) => x.id === "spo2");
  try {
    Reflect.set(VOX_KNOWLEDGE_TOPICS, position, {
      ...prior,
      summary: "Synthetic replacement",
    });
    assert.equal(hasVoxKnowledgeProvenance(prior), false);
    assert.equal(getVoxKnowledge("spo2"), null);
  } finally {
    Reflect.set(VOX_KNOWLEDGE_TOPICS, position, prior);
  }
  assert.equal(hasVoxKnowledgeProvenance(prior), true);
});

test("malformed source metadata fails closed without throwing", () => {
  const sources = VOX_KNOWLEDGE_SOURCES;
  const source = sources["fda-oximetry"];
  const cyclic: { self?: unknown } = {};
  cyclic.self = cyclic;
  try {
    Reflect.set(sources, "fda-oximetry", cyclic);
    assert.equal(getVoxKnowledge("spo2"), null);
    assert.equal(retrieveVoxKnowledge("spo2").status, "abstained");
  } finally {
    Reflect.set(sources, "fda-oximetry", source);
  }
});

for (const malformed of ["null", "undefined", "hole"] as const) {
  test(`malformed registry ${malformed} slot fails closed without suppressing unrelated or urgent responses`, () => {
    const prior = getVoxKnowledge("spo2")!;
    const position = VOX_KNOWLEDGE_TOPICS.findIndex((x) => x.id === "spo2");
    try {
      if (malformed === "hole")
        Reflect.deleteProperty(VOX_KNOWLEDGE_TOPICS, position);
      else
        Reflect.set(
          VOX_KNOWLEDGE_TOPICS,
          position,
          malformed === "null" ? null : undefined,
        );
      assert.equal(getVoxKnowledge("spo2"), null);
      assert.equal(hasVoxKnowledgeProvenance(prior), false);
      assert.equal(retrieveVoxKnowledge("spo2").status, "abstained");
      assert.equal(retrieveVoxKnowledge("dbfs").status, "matched");
      assert.equal(
        retrieveVoxKnowledge("что означают децибелы dBFS").status,
        "matched",
      );
      assert.equal(retrieveVoxKnowledge("dbsf").status, "matched");
      assert.equal(retrieveVoxKnowledge("sp02").status, "abstained");
      assert.equal(
        retrieveVoxKnowledge("что значит сатурация").status,
        "abstained",
      );
      assert.equal(
        VOX_KNOWLEDGE_MENU.find((x) => x.id === "spo2")?.title,
        prior.title,
      );
      assert.equal(retrieveVoxKnowledge("я сейчас задыхаюсь").status, "urgent");
    } finally {
      Reflect.set(VOX_KNOWLEDGE_TOPICS, position, prior);
    }
  });
}
test("changed topic title never becomes an exact alias", () => {
  const prior = getVoxKnowledge("spo2")!;
  const title = prior.title;
  const altered = "Синтетическое неподтвержденное утверждение";
  try {
    Reflect.set(prior, "title", altered);
    assert.equal(resolveVoxKnowledge(altered), null);
    assert.equal(VOX_KNOWLEDGE_MENU.find((x) => x.id === "spo2")?.title, title);
    assert.equal(getVoxKnowledge("spo2"), null);
    assert.equal(retrieveVoxKnowledge("spo2").status, "abstained");
  } finally {
    Reflect.set(prior, "title", title);
  }
  assert.equal(getVoxKnowledge("spo2")?.title, title);
});

test("wrong card shapes and invalid sources cannot crash lookup or release a claim", () => {
  const prior = getVoxKnowledge("spo2")!;
  const position = VOX_KNOWLEDGE_TOPICS.findIndex((x) => x.id === "spo2");
  const invalid = [
    { ...prior, id: null },
    { ...prior, id: "unknown-topic" },
    { ...prior, title: 123 },
    { ...prior, sourceIds: null },
    { ...prior, sourceIds: [null] },
    { ...prior, sourceIds: ["unknown-source"] },
    { ...prior, sourceIds: Array(1) },
  ];
  try {
    for (const entry of invalid) {
      Reflect.set(VOX_KNOWLEDGE_TOPICS, position, entry);
      assert.equal(hasVoxKnowledgeProvenance(entry), false);
      assert.equal(hasVoxKnowledgeProvenance(prior), false);
      assert.equal(getVoxKnowledge("spo2"), null);
      assert.equal(retrieveVoxKnowledge("spo2").status, "abstained");
      assert.equal(retrieveVoxKnowledge("dbfs").status, "matched");
      assert.equal(retrieveVoxKnowledge("я сейчас задыхаюсь").status, "urgent");
    }
  } finally {
    Reflect.set(VOX_KNOWLEDGE_TOPICS, position, prior);
  }
  assert.equal(hasVoxKnowledgeProvenance(null), false);
  assert.equal(hasVoxKnowledgeProvenance(undefined), false);
  assert.ok(Object.isFrozen(VOX_KNOWLEDGE_MENU));
  assert.ok(VOX_KNOWLEDGE_MENU.every(Object.isFrozen));
});
