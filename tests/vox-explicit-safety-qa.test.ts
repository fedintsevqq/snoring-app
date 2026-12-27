import assert from "node:assert/strict";
import { test } from "node:test";
import {
  createQaSafetyState,
  createQaSafetyStore,
  qaSafetyTransition,
  validateQaEducationProposal,
} from "../src/lib/vox-explicit-safety-qa";
import {
  VOX_KNOWLEDGE_VERSION,
  VOX_KNOWLEDGE_TOPICS,
} from "../src/lib/vox-knowledge";

test("stale, synthetic, mismatched and repeat confirmation never affirm", () => {
  const initial = createQaSafetyState();
  const choice = qaSafetyTransition(
    initial,
    { type: "choose", revision: 0, signId: "severe-breathing" },
    true,
  );
  assert.ok(choice.pending);
  const a = {
    type: "confirm",
    revision: choice.revision,
    signId: "severe-breathing",
    token: choice.pending!.token,
  } as const;
  assert.equal(qaSafetyTransition(choice, a, false), choice);
  const newer = qaSafetyTransition(
    choice,
    { type: "choose", revision: choice.revision, signId: "chest-pressure" },
    true,
  );
  assert.equal(qaSafetyTransition(newer, a, true), newer);
  const good = qaSafetyTransition(
    newer,
    {
      type: "confirm",
      revision: newer.revision,
      signId: "chest-pressure",
      token: newer.pending!.token,
    },
    true,
  );
  assert.equal(good.confirmed, "chest-pressure");
  assert.equal(
    qaSafetyTransition(
      good,
      {
        type: "confirm",
        revision: good.revision,
        signId: "chest-pressure",
        token: newer.pending!.token,
      },
      true,
    ),
    good,
  );
  assert.equal(
    qaSafetyTransition(
      good,
      { type: "education", revision: good.revision },
      true,
    ),
    good,
  );
  assert.equal(
    qaSafetyTransition(
      good,
      { type: "reassess", revision: good.revision },
      false,
    ),
    good,
  );
  assert.equal(
    qaSafetyTransition(
      good,
      { type: "reassess", revision: good.revision },
      true,
    ).confirmed,
    null,
  );
});
test("model data cannot confirm, mutate registry or include text or action", () => {
  const topic = VOX_KNOWLEDGE_TOPICS[0];
  const base = {
    registryVersion: VOX_KNOWLEDGE_VERSION,
    kind: "proposal",
    requestToken: "request-1",
    topicId: topic.id,
    sourceIds: topic.sourceIds,
  };
  assert.equal(
    validateQaEducationProposal(JSON.stringify(base), "request-1"),
    topic,
  );
  for (const bad of [
    { ...base, registryVersion: "stale" },
    { ...base, requestToken: "stale" },
    { ...base, sourceIds: ["unknown"] },
    { ...base, action: "confirm" },
    { ...base, text: "invented" },
    { ...base, topicId: "unknown" },
    { ...base, kind: "urgent" },
  ])
    assert.equal(
      validateQaEducationProposal(JSON.stringify(bad), "request-1"),
      null,
    );
  assert.equal(
    validateQaEducationProposal("x".repeat(2049), "request-1"),
    null,
  );
});

test("latest store is atomic across unsubscribe/remount and stale captures", () => {
  const store = createQaSafetyStore();
  let renders = 0;
  let unsubscribe = store.subscribe(() => renders++);
  store.dispatch(
    { type: "choose", revision: 0, signId: "chest-pressure" },
    true,
  );
  const pending = store.snapshot();
  store.dispatch(
    {
      type: "confirm",
      revision: pending.revision,
      signId: "chest-pressure",
      token: pending.pending!.token,
    },
    true,
  );
  assert.equal(renders, 2);
  unsubscribe();
  unsubscribe = store.subscribe(() => renders++);
  assert.equal(store.snapshot().confirmed, "chest-pressure");
  store.dispatch(
    { type: "unknown", revision: store.snapshot().revision },
    true,
  );
  store.dispatch({ type: "reassess", revision: pending.revision }, true);
  assert.equal(store.snapshot().confirmed, "chest-pressure");
  assert.equal(renders, 2);
  unsubscribe();
});

test("runtime-invalid actions are inert, including getters and unknown types", () => {
  const state = createQaSafetyState();
  const invalid: unknown[] = [
    null,
    undefined,
    {},
    [],
    true,
    { type: "unknown-route", revision: 0 },
    { type: "reassess", revision: 0, extra: true },
    { type: "choose", revision: 0, signId: "unknown" },
    Object.defineProperty({ type: "reassess" }, "revision", {
      get() {
        throw Error("untrusted getter");
      },
    }),
  ];
  for (const action of invalid)
    assert.equal(qaSafetyTransition(state, action as never, true), state);
  assert.equal(
    qaSafetyTransition(state, { type: "reassess", revision: 0 }, 1 as never),
    state,
  );
});
