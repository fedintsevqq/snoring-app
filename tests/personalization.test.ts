import assert from "node:assert/strict";
import { IDBKeyRange, indexedDB } from "fake-indexeddb";
import { test } from "node:test";

Object.defineProperty(globalThis, "indexedDB", {
  configurable: true,
  value: indexedDB,
});
Object.defineProperty(globalThis, "IDBKeyRange", {
  configurable: true,
  value: IDBKeyRange,
});
import {
  applyPersonalLayer,
  getPersonalExamples,
  getPersonalLayer,
  PERSONAL_EMBEDDING_DIMENSIONS,
  resetPersonalExamples,
  savePersonalExample,
  supportsPersonalizationEmbeddingDimensions,
  trainPersonalLayer,
  type PersonalExample,
} from "../src/lib/personalization";

const vector = (value: number) =>
  Array.from({ length: PERSONAL_EMBEDDING_DIMENSIONS }, (_, index) =>
    index === 0 ? value : 0,
  );
const example = (
  id: string,
  label: PersonalExample["label"],
  value: number,
  score = 0.62,
): PersonalExample => ({
  id,
  recordingId: "night",
  createdAt: Number(id.replace(/\D/g, "")) || 1,
  label,
  score,
  embedding: vector(value),
});

test("personal review candidates are emitted only for supported 1024-d embeddings", () => {
  assert.equal(
    supportsPersonalizationEmbeddingDimensions(PERSONAL_EMBEDDING_DIMENSIONS),
    true,
  );
  assert.equal(supportsPersonalizationEmbeddingDimensions(768), false);
});

test("personal layer requires multiple explicit examples of both labels", () => {
  assert.equal(
    trainPersonalLayer([example("p1", "sounds_like_snore", 1)]),
    null,
  );
  assert.equal(
    trainPersonalLayer([
      example("p1", "sounds_like_snore", 1),
      example("p2", "sounds_like_snore", 2),
      example("n1", "other_sound", -1),
      example("n2", "other_sound", -2),
    ])?.examples,
    4,
  );
});

test("personal threshold calibration waits for multiple nights and selects an individual operating point", () => {
  const rows = [
    { ...example("p1", "sounds_like_snore", 1), recordingId: "night-1" },
    { ...example("p2", "sounds_like_snore", 2), recordingId: "night-2" },
    { ...example("n1", "other_sound", -1), recordingId: "night-1" },
    { ...example("n2", "other_sound", -2), recordingId: "night-2" },
  ];
  const layer = trainPersonalLayer(rows);
  assert.equal(layer?.recordingCount, 2);
  assert.ok((layer?.threshold ?? 0) >= 0.45 && (layer?.threshold ?? 1) <= 0.8);
  const oneNight = trainPersonalLayer(
    rows.map((row) => ({ ...row, recordingId: "night-1" })),
  );
  assert.equal(oneNight?.threshold, undefined);
});

test("personal layer stays additive and preserves factory score when disabled", () => {
  const layer = trainPersonalLayer(
    [
      example("p1", "sounds_like_snore", 1),
      example("p2", "sounds_like_snore", 2),
      example("n1", "other_sound", -1),
      example("n2", "other_sound", -2),
    ],
    { epochs: 80 },
  );
  assert.ok(layer);
  assert.equal(applyPersonalLayer(0.6, vector(0), null), 0.6);
  const adjusted = applyPersonalLayer(0.6, vector(1), layer);
  assert.ok(adjusted >= 0 && adjusted <= 1);
  assert.ok(
    Math.sqrt(layer.weights.reduce((sum, value) => sum + value * value, 0)) <=
      0.250001,
  );
});

test("personal example writes and resets complete after IndexedDB commits", async () => {
  await resetPersonalExamples();
  const rows = [
    {
      ...example("positive-1", "sounds_like_snore", 1),
      recordingId: "night-1",
    },
    {
      ...example("positive-2", "sounds_like_snore", 2),
      recordingId: "night-2",
    },
    { ...example("negative-1", "other_sound", -1), recordingId: "night-1" },
    { ...example("negative-2", "other_sound", -2), recordingId: "night-2" },
  ];
  let trained: ReturnType<typeof trainPersonalLayer> = null;
  for (const row of rows) trained = await savePersonalExample(row);

  assert.equal((await getPersonalExamples()).length, 4);
  assert.ok(trained);
  assert.deepEqual(await getPersonalLayer(), trained);
  await resetPersonalExamples();
  assert.deepEqual(await getPersonalExamples(), []);
  assert.equal(await getPersonalLayer(), null);
});

test("personal training excludes examples outside borderline score range", () => {
  const rows = [
    example("p1", "sounds_like_snore", 1, 0.8),
    example("p2", "sounds_like_snore", 2, 0.5),
    example("n1", "other_sound", -1, 0.2),
    example("n2", "other_sound", -2, 0.6),
    example("n3", "other_sound", -3, 0.7),
  ];
  assert.equal(trainPersonalLayer(rows)?.examples, 4);
});
