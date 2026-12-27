import assert from "node:assert/strict";
import { test } from "node:test";
import {
  evaluateClinicalCandidate,
  validateClinicalManifest,
} from "../../scripts/snore-training/clinical-reference-eval";

const hash = (n: number) => n.toString(16).padStart(64, "0");
const span = (start: number, end: number) => ({ start, end });
const event = (start: number, end: number, kind = "apnea") => ({
  start,
  end,
  kind,
});
function gold(id: number, split: string) {
  return {
    kind: "reference",
    participantId: "person-" + id,
    householdId: "home-" + id,
    recordingId: "night-" + id,
    audioSha256: hash(id),
    durationSeconds: 120,
    split,
    consent: {
      authorizationId: "permit-" + id,
      status: "active",
      rightsCleared: true,
      clinicalResearchAuthorized: true,
    },
    reference: {
      modality: "PSG",
      annotationSha256: hash(id + 100),
      scoringProtocol: "documented-adult-reference-protocol",
      expertReviewed: true,
      physiologicSignalsVerified: true,
      annotationsComplete: true,
      alignment: {
        method: "measured-sync",
        offsetSeconds: 0,
        maxResidualSeconds: 0.2,
        completeRecordingVerified: true,
      },
      scorable: [span(0, 120)],
      events: [event(10, 25), event(45, 60, "hypopnea")],
      measuredSleep: {
        method: "physiologic-reference",
        complete: true,
        intervals: [span(0, 120)],
      },
    },
  };
}

function fixture() {
  return {
    format: "snorvox-clinical-reference-v1",
    splitLockedBeforeWindowing: true,
    recordings: [gold(1, "train"), gold(2, "calibration"), gold(3, "holdout")],
  };
}

function predictions() {
  return {
    format: "snorvox-clinical-candidate-v1",
    candidateSha256: hash(999),
    calibrationFrozenBeforeHoldout: true,
    threshold: 0.7,
    recordings: [
      {
        recordingId: "night-3",
        analyzed: [span(0, 120)],
        events: [event(11, 25), event(12, 26), event(90, 105)],
      },
    ],
  };
}

const protocol = { toleranceSeconds: 3, negativeWindowSeconds: 15 };

test("valid manifest locks partitions before windowing", () => {
  assert.equal(validateClinicalManifest(fixture()).recordings.length, 3);
  assert.throws(() =>
    validateClinicalManifest({
      ...fixture(),
      splitLockedBeforeWindowing: false,
    }),
  );
});

test("same participant or household cannot cross partitions", () => {
  for (const key of ["participantId", "householdId"] as const) {
    const m = fixture();
    m.recordings[2][key] = m.recordings[0][key];
    assert.throws(() => validateClinicalManifest(m), /partition/i);
  }
});

test("duplicate recording, audio hash and reference annotation hash are rejected across partitions", () => {
  const cases = [
    (m: ReturnType<typeof fixture>) =>
      (m.recordings[2].recordingId = m.recordings[0].recordingId),
    (m: ReturnType<typeof fixture>) =>
      (m.recordings[2].audioSha256 = m.recordings[0].audioSha256),
    (m: ReturnType<typeof fixture>) =>
      (m.recordings[2].reference.annotationSha256 =
        m.recordings[0].reference.annotationSha256),
  ];
  for (const mutate of cases) {
    const m = fixture();
    mutate(m);
    assert.throws(() => validateClinicalManifest(m), /duplicate|partition/i);
  }
});

test("gold requires active rights, expert annotation, physiology, and clock verification", () => {
  const cases = [
    (m: ReturnType<typeof fixture>) =>
      (m.recordings[2].consent.status = "revoked"),
    (m: ReturnType<typeof fixture>) =>
      (m.recordings[2].consent.rightsCleared = false),
    (m: ReturnType<typeof fixture>) =>
      (m.recordings[2].consent.clinicalResearchAuthorized = false),
    (m: ReturnType<typeof fixture>) =>
      (m.recordings[2].reference.expertReviewed = false),
    (m: ReturnType<typeof fixture>) =>
      (m.recordings[2].reference.physiologicSignalsVerified = false),
    (m: ReturnType<typeof fixture>) =>
      (m.recordings[2].reference.annotationsComplete = false),
    (m: ReturnType<typeof fixture>) =>
      (m.recordings[2].reference.alignment.maxResidualSeconds = 3),
    (m: ReturnType<typeof fixture>) =>
      (m.recordings[2].reference.alignment.completeRecordingVerified = false),
  ];
  for (const mutate of cases) {
    const m = fixture();
    mutate(m);
    assert.throws(() => validateClinicalManifest(m));
  }
});

test("weak audio is quarantined from gold apnea and cannot impersonate a clinical reference", () => {
  const weak = {
    kind: "audio-only",
    participantId: "person-4",
    householdId: "home-4",
    recordingId: "night-4",
    audioSha256: hash(4),
    durationSeconds: 120,
    split: "train",
    consent: {
      authorizationId: "permit-4",
      status: "active",
      rightsCleared: true,
      snoreResearchAuthorized: true,
    },
    annotationUse: "snore-only-weak",
  };
  const m = { ...fixture(), recordings: [...fixture().recordings, weak] };
  assert.equal(validateClinicalManifest(m).recordings.length, 4);
  const extra = {
    ...m,
    recordings: [
      ...fixture().recordings,
      { ...weak, reference: gold(4, "train").reference },
    ],
  };
  assert.throws(() => validateClinicalManifest(extra));
  assert.equal(
    evaluateClinicalCandidate(m, predictions(), protocol).recordings.length,
    1,
  );
});

test("gold reference intervals must be finite, ordered, nonoverlapping and fully scorable", () => {
  for (const bad of [
    [span(1, 0)],
    [span(0, 60), span(59, 120)],
    [span(-1, 120)],
    [span(0, Infinity)],
  ]) {
    const m = fixture();
    m.recordings[2].reference.scorable = bad;
    assert.throws(() => validateClinicalManifest(m));
  }
  const m = fixture();
  m.recordings[2].reference.scorable = [span(0, 30), span(65, 120)];
  assert.throws(() => validateClinicalManifest(m), /scorable/i);
});

test("one-to-one typed event matching reports precision, sensitivity, false positives/hour and explicit negative-window FPR", () => {
  const result = evaluateClinicalCandidate(fixture(), predictions(), protocol);
  const a = result.aggregate;
  assert.equal(a.tp, 1);
  assert.equal(a.fp, 2);
  assert.equal(a.fn, 1);
  assert.equal(a.sensitivity, 0.5);
  assert.equal(a.precision, 1 / 3);
  assert.equal(a.falsePositiveEventsPerScorableHour, 60);
  assert.ok(a.negativeWindows > 0);
  assert.ok(a.falsePositiveNegativeWindows > 0);
  assert.equal(
    a.negativeWindowFpr,
    a.falsePositiveNegativeWindows / a.negativeWindows,
  );
  assert.equal(result.recordings[0].referenceAhi, 60);
  assert.match(result.limitations, /not.*diagnos/i);
  assert.equal(result.perParticipant.length, 1);
});

test("ambiguous time matches use maximum-cardinality one-to-one assignment, not greedy", () => {
  const m = fixture();
  m.recordings[2].reference.events = [event(10, 20), event(20, 30)];
  const p = predictions();
  p.recordings[0].events = [event(18, 22), event(9, 20)];
  const result = evaluateClinicalCandidate(m, p, {
    toleranceSeconds: 10,
    negativeWindowSeconds: 15,
  });
  assert.equal(result.aggregate.tp, 2);
  assert.equal(result.aggregate.fp, 0);
  assert.equal(result.aggregate.fn, 0);
});

test("AHI is reference-only and unavailable without full measured sleep or its coverage", () => {
  const m = fixture();
  const r = m.recordings[2].reference;
  const noSleep = { ...r, modality: "HSAT", measuredSleep: null };
  const withHsat = {
    ...m,
    recordings: [
      ...m.recordings.slice(0, 2),
      { ...m.recordings[2], reference: noSleep },
    ],
  };
  assert.equal(
    evaluateClinicalCandidate(withHsat, predictions(), protocol).recordings[0]
      .referenceAhi,
    null,
  );
  r.scorable = [span(0, 80), span(85, 120)];
  assert.equal(
    evaluateClinicalCandidate(m, predictions(), protocol).recordings[0]
      .referenceAhi,
    null,
  );
});

test("missing holdout, uncertain coverage, foreign recording and unfrozen calibration cannot silently become absence of events", () => {
  const m = fixture();
  assert.throws(
    () =>
      evaluateClinicalCandidate(
        m,
        { ...predictions(), recordings: [] },
        protocol,
      ),
    /holdout|missing/i,
  );
  const p = predictions();
  p.recordings[0].analyzed = [span(0, 90)];
  assert.throws(() => evaluateClinicalCandidate(m, p, protocol), /coverage/i);
  p.recordings[0].analyzed = [span(0, 120)];
  p.recordings[0].recordingId = "night-1";
  assert.throws(() => evaluateClinicalCandidate(m, p, protocol), /holdout/i);
  assert.throws(() =>
    evaluateClinicalCandidate(
      m,
      { ...predictions(), calibrationFrozenBeforeHoldout: false },
      protocol,
    ),
  );
});

test("masked intervals are excluded explicitly and never mislabeled true negatives", () => {
  const m = fixture();
  m.recordings[2].reference.scorable = [span(0, 80), span(105, 120)];
  const result = evaluateClinicalCandidate(m, predictions(), protocol);
  assert.equal(result.recordings[0].excludedPredictions, 1);
  assert.equal(result.aggregate.fp, 1);
  assert.equal(result.aggregate.scorableSeconds, 95);
});
