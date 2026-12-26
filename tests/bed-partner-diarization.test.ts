import test from "node:test";
import assert from "node:assert/strict";
import {
  diarizeBedPartner,
  normalizePartnerEmbedding,
} from "../src/lib/bed-partner-diarization";
import type { SnoreEvent } from "../src/lib/recordings";
const vector = (dim: number) =>
  Array.from({ length: 768 }, (_, i) => (i === dim ? 3 : 0));
const samples: SnoreEvent[] = Array.from({ length: 8 }, (_, i) => ({
  id: "e" + i,
  startSecond: i * 5,
  endSecond: i * 5 + 5,
  model: "v6.2",
  score: 0.9,
  partnerEmbedding: vector(i % 2),
  medianDbfs: i % 2 ? -36 : -20,
}));
test("cosine agglomeration separates clear clusters but loudness is only a provisional cue", () => {
  const result = diarizeBedPartner(samples, "partner");
  assert.equal(result.status, "separated");
  assert.deepEqual(
    result.clusters.map((c) => [c.eventCount, c.speakerLabel]),
    [
      [4, "likely_user"],
      [4, "partner"],
    ],
  );
  assert.ok(result.events.every((e) => e.speakerClusterId !== undefined));
});
test("confirmed centroid resolves clear matches, not ambiguous matches", () => {
  const profile = { embedding: vector(1), createdAt: 1 };
  const result = diarizeBedPartner(samples, "partner", profile);
  assert.deepEqual(
    result.clusters.map((c) => c.speakerLabel),
    ["partner", "user"],
  );
  const unrelated = diarizeBedPartner(samples, "partner", {
    embedding: vector(2),
    createdAt: 1,
  });
  assert.deepEqual(
    unrelated.clusters.map((c) => c.speakerLabel),
    ["unknown", "unknown"],
  );
  const mixed = vector(0);
  mixed[1] = 3;
  const tie = diarizeBedPartner(samples, "partner", {
    embedding: mixed,
    createdAt: 1,
  });
  assert.ok(tie.events.every((e) => e.speakerLabel === "unknown"));
});
test("insufficient, invalid or near-identical vectors reject; solo strips embeddings", () => {
  assert.equal(
    diarizeBedPartner(samples.slice(0, 5), "partner").status,
    "insufficient",
  );
  assert.equal(
    diarizeBedPartner(
      samples.map((e) => ({ ...e, partnerEmbedding: vector(0) })),
      "partner",
    ).status,
    "ambiguous",
  );
  assert.equal(normalizePartnerEmbedding([1, 2]), undefined);
  assert.ok(
    diarizeBedPartner(samples, "solo").events.every(
      (e) => e.speakerLabel === "user" && e.partnerEmbedding === undefined,
    ),
  );
});
