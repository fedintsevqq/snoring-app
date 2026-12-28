import assert from "node:assert/strict";
import { test } from "node:test";
import {
  answerVoxQuestion,
  resolveVoxQuestion,
  VOX_QUESTIONS,
} from "../src/lib/vox-conversation";
import type { Recording, NightJournal } from "../src/lib/recordings";
const start = Date.UTC(2026, 11, 25, 22);
const night: Recording = {
  id: "synthetic-night",
  startedAt: start,
  endedAt: start + 8 * 3600000,
  duration: 28800,
  size: 32000,
  mimeType: "audio/webm",
  status: "ready",
  samples: [],
  bedroomMode: "solo",
  snoreAnalysisStatus: "ready",
  snoreAnalysisCoverage: 1,
  snoreAnalysisModelVersion: "v6.2",
  snoreEvents: [],
};
const diary: NightJournal = {
  recordingId: night.id,
  alcohol: false,
  caffeine: false,
  lateMeal: false,
  congestion: false,
  position: "unknown",
  rested: 3,
  note: "PRIVATE NOTE",
  updatedAt: start + 8 * 3600000,
};
const context = {
  recordings: [night],
  journals: { [night.id]: diary },
  asOf: start + 9 * 3600000,
  timeZone: "UTC",
};
test("six distinct local questions and actionable evidence", () => {
  assert.equal(new Set(VOX_QUESTIONS.map((q) => q.id)).size, 6);
  for (const q of VOX_QUESTIONS) {
    const a = answerVoxQuestion(context, q.id);
    assert.equal(a.nightId, night.id);
    assert.ok(a.paragraphs.length);
    assert.match(a.disclaimer, /не диагноз/);
    assert.ok(a.actions.length);
    assert.doesNotMatch(JSON.stringify(a), /PRIVATE NOTE/);
    assert.ok(a.evidence.every((e) => e.nightId === night.id));
  }
});
test("empty and explicit unavailable selection never fabricate a night", () => {
  for (const c of [
    { ...context, recordings: [] },
    { ...context, nightId: "missing" },
    {
      ...context,
      nightId: "active",
      recordings: [
        night,
        { ...night, id: "active", status: "recording" as const },
      ],
    },
  ]) {
    const a = answerVoxQuestion(c, "night");
    assert.equal(a.status, "empty");
    assert.equal(a.nightId, null);
    assert.equal(a.evidence.length, 0);
  }
});
test("unsupported text stays local and is not echoed", () => {
  const a = answerVoxQuestion(context, "PRIVATE arbitrary personal query");
  assert.equal(a.status, "unsupported");
  assert.doesNotMatch(JSON.stringify(a), /PRIVATE/);
  assert.equal(a.evidence.length, 0);
});
test("partial short partner capture not attributed to user or whole sleep", () => {
  const a = answerVoxQuestion(
    {
      ...context,
      recordings: [
        {
          ...night,
          status: "interrupted",
          duration: 30,
          bedroomMode: "partner",
          snoreAnalysisStatus: "incomplete",
          snoreAnalysisCoverage: 0.2,
        },
      ],
    },
    "night",
  );
  assert.equal(a.status, "limited");
  assert.match(a.paragraphs.join(" "), /комнат/);
  assert.match(a.paragraphs.join(" "), /не описывает всю ночь|непол/);
  assert.match(a.paragraphs.join(" "), /коротк/i);
});
test("unknown markers are not zero, zero explicit marks are not absence", () => {
  const unknown = answerVoxQuestion(
    { ...context, recordings: [{ ...night, snoreEvents: undefined }] },
    "night",
  );
  assert.ok(!unknown.evidence.some((e) => /отметки модели/i.test(e.label)));
  const zero = answerVoxQuestion(context, "night");
  assert.ok(
    zero.evidence.some(
      (e) => /отметки модели/i.test(e.label) && e.value === "0",
    ),
  );
  assert.match(zero.paragraphs.join(" "), /не исключает/);
});
test("quality reports real version and coverage and cannot claim SNR", () => {
  const a = answerVoxQuestion(context, "quality");
  assert.ok(a.evidence.some((e) => e.value.includes("v6.2")));
  assert.ok(a.evidence.some((e) => e.value.includes("100%")));
  assert.match(a.paragraphs.join(" "), /не подтвержд/);
});
test("doctor respects explicit unknown overriding old true, relays only explicit observation", () => {
  const a = answerVoxQuestion(
    {
      ...context,
      journals: {
        [night.id]: {
          ...diary,
          witnessedBreathingPause: true,
          observationsV1: {
            version: 1,
            recordingId: night.id,
            updatedAt: diary.updatedAt,
            answers: { witnessedBreathingPause: null, gaspingOrChoking: true },
          },
        },
      },
    },
    "doctor",
  );
  assert.ok(a.evidence.some((e) => /удуш/i.test(e.label)));
  assert.ok(!a.evidence.some((e) => /пауз.*дых/i.test(e.label)));
  assert.ok(a.actions.some((x) => x.id === "doctor" && x.nightId === night.id));
});
test("changes use seven prior comparable nights, source citations, no causal claim", () => {
  const short = answerVoxQuestion(context, "changes");
  assert.equal(short.status, "limited");
  assert.match(short.paragraphs.join(" "), /7/);
  const prior = Array.from({ length: 7 }, (_, i) => ({
    ...night,
    id: `prior-${i}`,
    startedAt: start - (i + 1) * 86400000,
    endedAt: night.endedAt! - (i + 1) * 86400000,
  }));
  const a = answerVoxQuestion(
    { ...context, recordings: [night, ...prior] },
    "changes",
  );
  assert.equal(a.status, "ready");
  assert.ok(prior.every((p) => a.evidence.some((e) => e.nightId === p.id)));
  assert.match(a.paragraphs.join(" "), /медиан/);
});

test("question resolver is bounded exact semantic aliases, not an unrestricted chat", () => {
  assert.equal(resolveVoxQuestion("  ЧТО   БЫЛО ЭТОЙ НОЧЬЮ?! "), "night");
  assert.equal(resolveVoxQuestion("what changed?"), "changes");
  assert.equal(resolveVoxQuestion(" Что обсудить с врачом? "), "doctor");
  assert.equal(resolveVoxQuestion("почему храп, назначь лекарство"), null);
  assert.equal(resolveVoxQuestion("night doctor"), null);
  assert.equal(resolveVoxQuestion("night" + " ".repeat(300)), null);
  assert.equal(answerVoxQuestion(context, "What changed?").intent, "changes");
});

test("Vox never selects or reports a night until recovery completes", () => {
  const pending: Recording = {
    ...night,
    id: "recovering",
    startedAt: start + 3600000,
    endedAt: start + 9 * 3600000,
    status: "interrupted",
    recoveryPending: true,
  };
  const ctx = { ...context, recordings: [pending, night] };
  assert.equal(answerVoxQuestion(ctx, "night").nightId, night.id);
  for (const q of VOX_QUESTIONS) {
    const a = answerVoxQuestion({ ...ctx, nightId: pending.id }, q.id);
    assert.equal(a.status, "empty");
    assert.equal(a.nightId, null);
    assert.deepEqual(a.evidence, []);
    assert.ok(a.actions.every((action) => !action.nightId));
  }
  const done = { ...pending, recoveryPending: false };
  assert.equal(
    answerVoxQuestion({ ...ctx, recordings: [done, night] }, "night").nightId,
    pending.id,
  );
});
