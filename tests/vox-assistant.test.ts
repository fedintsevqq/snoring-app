import assert from "node:assert/strict";
import { test } from "node:test";
import { buildVoxBrief } from "../src/lib/vox-assistant";
import type { NightJournal, Recording } from "../src/lib/recordings";
const base: Recording = {
  id: "night",
  startedAt: 1700000000000,
  endedAt: 1700003600000,
  duration: 3600,
  size: 32000,
  mimeType: "audio/wav",
  status: "ready",
  samples: [{ second: 10, peak: 0.1, rms: 0.02 }],
};
const diary: NightJournal = {
  recordingId: base.id,
  alcohol: false,
  caffeine: false,
  lateMeal: false,
  congestion: false,
  position: "unknown",
  rested: 3,
  note: "PRIVATE-TEST-NOTE",
  updatedAt: 1,
};
const event = {
  id: "e",
  startSecond: 10,
  endSecond: 12,
  score: 0.9,
  model: "synthetic",
};
test("Vox does not invent an assessment before the first recording", () => {
  const result = buildVoxBrief([], {});
  assert.equal(result.status, "empty");
  assert.equal(result.nightId, null);
  assert.equal(result.facts.length, 0);
  assert.equal(result.wellnessOnly, true);
});
test("Vox ignores active recording and uses the latest saved night", () => {
  const result = buildVoxBrief(
    [
      {
        ...base,
        id: "active",
        status: "recording",
        startedAt: base.startedAt + 1,
      },
      base,
    ],
    {},
  );
  assert.equal(result.nightId, base.id);
});
test("Vox distinguishes unavailable analysis from zero snore markers", () => {
  const result = buildVoxBrief(
    [{ ...base, snoreAnalysisStatus: "unavailable" }],
    {},
  );
  assert.equal(result.status, "pending");
  assert.ok(!result.facts.some((f) => f.key === "markers"));
});
test("Vox describes model marks as model marks, not a diagnosis", () => {
  const result = buildVoxBrief(
    [{ ...base, snoreAnalysisStatus: "ready", snoreEvents: [event] }],
    {},
  );
  assert.equal(result.status, "ready");
  assert.equal(result.facts.find((f) => f.key === "markers")?.value, "1");
  assert.match(result.disclaimer, /не диагноз/);
});
test("Vox does not interpret zero marks as absence of snoring", () => {
  const result = buildVoxBrief(
    [{ ...base, snoreAnalysisStatus: "ready", snoreEvents: [] }],
    {},
  );
  assert.equal(result.facts.find((f) => f.key === "markers")?.value, "0");
  assert.match(JSON.stringify(result), /не исключает/);
});
test("Vox labels interrupted recordings and incomplete analysis", () => {
  const result = buildVoxBrief(
    [
      {
        ...base,
        status: "interrupted",
        snoreAnalysisStatus: "incomplete",
        snoreEvents: [event],
      },
    ],
    {},
  );
  assert.equal(result.status, "partial");
  assert.match(JSON.stringify(result), /прервана|неполный/);
});
test("Vox does not attribute room-wide marks to a single sleeper", () => {
  const result = buildVoxBrief(
    [
      {
        ...base,
        bedroomMode: "partner",
        snoreAnalysisStatus: "ready",
        snoreEvents: [event],
      },
    ],
    {},
  );
  assert.match(JSON.stringify(result), /общей записи|комнаты/);
});
test("Vox omits free-text personal notes from its generated brief", () => {
  const result = buildVoxBrief([base], { [base.id]: diary });
  assert.doesNotMatch(JSON.stringify(result), /PRIVATE-TEST-NOTE/);
});
test("Vox notes user-reported observations for discussion with a somnologist", () => {
  const result = buildVoxBrief([base], {
    [base.id]: { ...diary, witnessedBreathingPause: true },
  });
  assert.match(result.suggestions.join(" "), /врач|сомнолог/);
  assert.doesNotMatch(
    result.suggestions.join(" "),
    /назначить|принимайте лекарство/,
  );
});
test("Vox never claims exact clinical alignment for reconstructed audio", () => {
  const result = buildVoxBrief(
    [{ ...base, audioClockDiscontinuous: true }],
    {},
  );
  assert.match(JSON.stringify(result), /приблизительн/);
});

test("Vox respects explicit unknown/negative over historical symptom and habit flags", () => {
  const result = buildVoxBrief([base], {
    [base.id]: {
      ...diary,
      witnessedBreathingPause: true,
      caffeine: true,
      observationsV1: {
        version: 1,
        recordingId: base.id,
        updatedAt: 2,
        answers: { witnessedBreathingPause: null, caffeine: false },
      },
    },
  });
  assert.doesNotMatch(
    result.suggestions.join(" "),
    /Вы отметили наблюдения о сне|Сравнивайте отмеченные факторы/,
  );
  assert.equal(result.facts.find((f) => f.key === "diary")?.value, "Сохранён");
  const explicit = buildVoxBrief([base], {
    [base.id]: {
      ...diary,
      observationsV1: {
        version: 1,
        recordingId: base.id,
        updatedAt: 2,
        answers: { gaspingOrChoking: true },
      },
    },
  });
  assert.match(
    explicit.suggestions.join(" "),
    /Обсудите их с врачом-сомнологом/,
  );
});

test("Vox excludes newest recovery-pending records and restores them after recovery", () => {
  const pending: Recording = {
    ...base,
    id: "recovering",
    startedAt: base.startedAt + 7200000,
    endedAt: base.endedAt! + 7200000,
    status: "interrupted",
    recoveryPending: true,
    snoreAnalysisStatus: "ready",
    snoreEvents: [event],
  };
  assert.equal(buildVoxBrief([pending, base], {}).nightId, base.id);
  const empty = buildVoxBrief([pending], {});
  assert.equal(empty.status, "empty");
  assert.equal(empty.nightId, null);
  assert.deepEqual(empty.facts, []);
  assert.equal(
    buildVoxBrief([{ ...pending, recoveryPending: false }, base], {}).nightId,
    pending.id,
  );
});
