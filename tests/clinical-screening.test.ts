import assert from "node:assert/strict";
import { test } from "node:test";
import {
  buildClinicalSummary,
  type ClinicalScreeningAnswers,
} from "../src/lib/clinical-screening";
import type { NightJournal, Recording } from "../src/lib/recordings";

const startedAt = 1720000000000;
const night = (patch: Partial<Recording> = {}): Recording => ({
  id: "private-fixture-id",
  startedAt,
  endedAt: startedAt + 120000,
  duration: 120,
  size: 0,
  mimeType: "audio/webm",
  status: "ready",
  samples: [],
  note: "PRIVATE FIXTURE NOTE",
  ...patch,
});
const journal = (patch: Partial<NightJournal> = {}): NightJournal => ({
  recordingId: "private-fixture-id",
  alcohol: false,
  caffeine: false,
  lateMeal: false,
  congestion: false,
  position: "unknown",
  rested: 3,
  note: "PRIVATE JOURNAL NOTE",
  updatedAt: startedAt,
  remedies: "PRIVATE REMEDY",
  ...patch,
});
const rowText = (
  result: ReturnType<typeof buildClinicalSummary>,
  section: "somnologist" | "cardiologist",
) => result[section].rows.map((row) => `${row.label}: ${row.value}`).join("\n");
const explicit: ClinicalScreeningAnswers = {
  adultConfirmed: true,
  excessiveDaytimeSleepiness: true,
  habitualLoudSnoring: true,
  physicianDiagnosedHypertension: true,
};

test("AASM adult criteria require explicit affirmative adult and excessive sleepiness plus two distinct symptom groups", () => {
  const result = buildClinicalSummary({ answers: explicit });
  assert.equal(result.aasmAdultCriteriaMet, true);
  assert.equal(result.status, "referral-guidance");
  assert.match(result.guidance, /сомнолог/);
  assert.match(result.guidance, /исследован/);
  assert.match(result.limitations.join(" "), /не исключает/);
  for (const answers of [
    { ...explicit, adultConfirmed: undefined },
    { ...explicit, adultConfirmed: false },
    { ...explicit, excessiveDaytimeSleepiness: undefined },
    { ...explicit, excessiveDaytimeSleepiness: false },
    {
      adultConfirmed: true,
      excessiveDaytimeSleepiness: true,
      witnessedBreathingPause: true,
      gaspingOrChoking: true,
    },
  ]) {
    const result = buildClinicalSummary({ answers });
    assert.equal(result.aasmAdultCriteriaMet, false);
    assert.notEqual(result.status, "referral-guidance");
  }
  for (const answers of [
    {
      adultConfirmed: true,
      excessiveDaytimeSleepiness: true,
      habitualLoudSnoring: true,
      witnessedBreathingPause: true,
    },
    {
      adultConfirmed: true,
      excessiveDaytimeSleepiness: true,
      gaspingOrChoking: true,
      physicianDiagnosedHypertension: true,
    },
  ])
    assert.equal(buildClinicalSummary({ answers }).aasmAdultCriteriaMet, true);
});

test("no data and negative explicit answers never exclude apnea", () => {
  for (const answers of [
    undefined,
    {
      adultConfirmed: true,
      excessiveDaytimeSleepiness: false,
      habitualLoudSnoring: false,
      witnessedBreathingPause: false,
      gaspingOrChoking: false,
      physicianDiagnosedHypertension: false,
    },
  ]) {
    const result = buildClinicalSummary({
      answers,
      recording: night({
        snoreAnalysisStatus: "ready",
        snoreEvents: [],
        rhythmModelAvailable: true,
        respiratoryAcousticEvents: [],
      }),
    });
    assert.equal(result.aasmAdultCriteriaMet, false);
    assert.equal(result.status, "insufficient-data");
    assert.match(result.guidance, /не исключа(?:ет|ют)/);
  }
});

test("night journal positives and model observations never substitute for adult screening answers", () => {
  const result = buildClinicalSummary({
    recording: night({
      snoreAnalysisStatus: "ready",
      snoreAnalysisCoverage: 0.9,
      snoreEvents: [
        {
          id: "private-snore-id",
          startSecond: 1,
          endSecond: 5,
          score: 0.999,
          model: "fixture",
          partnerEmbedding: [99999999],
        },
      ],
      respiratoryAcousticEvents: [
        {
          id: "private-cycle-id",
          kind: "rhythm-cycle",
          startSecond: 40,
          endSecond: 100,
          score: 0.999,
          model: "fixture",
        },
      ],
      biometrics: [{ timestamp: startedAt, spo2: 75, heartRate: 140 }],
    }),
    journal: journal({
      witnessedBreathingPause: true,
      gaspingOrChoking: true,
      daytimeSleepiness: true,
      morningVitals: { sys: 190, dia: 110 },
    }),
    answers: { adultConfirmed: true, habitualLoudSnoring: true },
  });
  assert.equal(result.aasmAdultCriteriaMet, false);
  assert.equal(result.status, "observed-signs");
  assert.match(rowText(result, "somnologist"), /экспериментальн/i);
  assert.match(rowText(result, "cardiologist"), /190\/110/);
  assert.doesNotMatch(
    JSON.stringify(result),
    /PRIVATE|private-fixture-id|private-snore-id|private-cycle-id|99999999|0\.999/,
  );
});

test("partner rhythm marks identify a room observation, not apnea or a person's event", () => {
  const result = buildClinicalSummary({
    recording: night({
      bedroomMode: "partner",
      rhythmModelAvailable: true,
      respiratoryAcousticEvents: [
        {
          id: "r",
          kind: "rhythm-cycle",
          startSecond: 1,
          endSecond: 61,
          score: 0.99,
          model: "fixture",
        },
      ],
    }),
  });
  assert.equal(result.status, "observed-signs");
  assert.equal(result.aasmAdultCriteriaMet, false);
  assert.match(rowText(result, "somnologist"), /общие.*комнат|комнат.*общие/i);
  assert.match(rowText(result, "somnologist"), /не измеренная длительность/i);
});

test("wearable summary discloses provenance, actual independent seconds, uncertainty and no fabricated alignment", () => {
  const recording = night({
    biometrics: [
      { timestamp: startedAt + 1000, heartRate: 60, spo2: 98 },
      { timestamp: startedAt + 1500, heartRate: 62 },
      { timestamp: startedAt + 2100, spo2: 96 },
      { timestamp: startedAt + 120000, heartRate: 250 },
      { timestamp: startedAt + 3000, spo2: NaN },
    ],
  });
  let result = buildClinicalSummary({ recording });
  assert.match(rowText(result, "cardiologist"), /источник.*не подтверждён/i);
  assert.match(rowText(result, "cardiologist"), /1 из 120/);
  assert.match(rowText(result, "cardiologist"), /2 из 120/);
  assert.match(rowText(result, "cardiologist"), /62/);
  assert.doesNotMatch(rowText(result, "cardiologist"), /250|NaN|Infinity/);
  assert.equal(result.status, "insufficient-data");
  result = buildClinicalSummary({
    recording: { ...recording, audioClockDiscontinuous: true },
  });
  assert.match(rowText(result, "cardiologist"), /сопоставление.*недоступно/i);
  assert.doesNotMatch(rowText(result, "cardiologist"), /1 из 120|2 из 120/);
});

test("partial and malformed BP/ABPM data do not establish hypertension or fill in missing values", () => {
  const invalidAbpm = {
    sleepStart: startedAt,
    sleepEnd: startedAt + 120000,
    readings: [{ timestamp: startedAt + 1000, sys: 70, dia: 90 }],
  };
  const result = buildClinicalSummary({
    recording: night({ abpm: invalidAbpm }),
    journal: journal({ morningVitals: { sys: 120 } }),
  });
  assert.equal(result.status, "insufficient-data");
  assert.equal(result.aasmAdultCriteriaMet, false);
  assert.match(
    rowText(result, "cardiologist"),
    /СМАД.*нет данных|СМАД.*невалид/i,
  );
  assert.doesNotMatch(rowText(result, "cardiologist"), /70\/90|120\/0/);
  assert.match(
    rowText(result, "cardiologist"),
    /Диагностированная врачом гипертензия: Нет данных/,
  );
});

test("records ABPM presence and sample count without interpreting a single reading", () => {
  const result = buildClinicalSummary({
    recording: night({
      abpm: {
        sleepStart: startedAt,
        sleepEnd: startedAt + 120000,
        readings: [{ timestamp: startedAt + 30000, sys: 138, dia: 84 }],
      },
    }),
  });
  assert.match(rowText(result, "cardiologist"), /СМАД.*1 замер/i);
  assert.match(rowText(result, "cardiologist"), /Недостаточно данных/);
  assert.equal(result.aasmAdultCriteriaMet, false);
  assert.equal(result.status, "insufficient-data");
});

test("journal from another recording and unknown model name cannot leak into clinical report", () => {
  const result = buildClinicalSummary({
    recording: night({
      snoreAnalysisModelVersion: "PRIVATE FREE TEXT",
      snoreAnalysisStatus: "ready",
    }),
    journal: journal({
      recordingId: "another",
      witnessedBreathingPause: true,
      morningVitals: { sys: 150, dia: 92 },
    }),
  });
  assert.equal(result.status, "insufficient-data");
  assert.doesNotMatch(JSON.stringify(result), /PRIVATE|150\/92|another/);
});

test("non-adult self-report does not use adult criteria and points to separate clinical evaluation", () => {
  const result = buildClinicalSummary({
    answers: { ...explicit, adultConfirmed: false },
  });
  assert.equal(result.aasmAdultCriteriaMet, false);
  assert.equal(result.status, "observed-signs");
  assert.match(
    result.guidance,
    /детей и подростков требуется отдельная оценка/i,
  );
});

test("directly measured ChronoSense response is described with coverage, not used in referral", () => {
  const result = buildClinicalSummary({
    recording: night({
      duration: 192,
      endedAt: startedAt + 192000,
      cardioRms: Array<number>(192).fill(0.001),
      snoreEvents: [
        {
          id: "fixture",
          startSecond: 40,
          endSecond: 42,
          score: 0.9,
          model: "fixture",
        },
      ],
      biometrics: Array.from({ length: 192 }, (_, i) => ({
        timestamp: startedAt + i * 1000,
        heartRate: i >= 42 && i < 102 ? 66 : 60,
        spo2: i >= 52 && i < 72 ? 95 : 98,
        motion: 0,
      })),
    }),
  });
  const rows = rowText(result, "cardiologist");
  assert.match(
    rows,
    /ChronoSense: среднее описательное изменение пульса: 6 уд\/мин/,
  );
  assert.match(
    rows,
    /ChronoSense: среднее описательное изменение SpO₂: -1 п. п./,
  );
  assert.match(rows, /прямые измерения до\/после: 100% \/ 100%/);
  assert.equal(result.aasmAdultCriteriaMet, false);
});

test("explicit unknown check-in overrides an older positive and untouched false does not imply a negative", () => {
  const result = buildClinicalSummary({
    recording: night(),
    journal: journal({
      witnessedBreathingPause: true,
      gaspingOrChoking: false,
      morningHeadache: false,
      observationsV1: {
        version: 1,
        recordingId: "private-fixture-id",
        updatedAt: startedAt,
        answers: { witnessedBreathingPause: null, morningHeadache: false },
      },
    }),
  });
  assert.equal(result.status, "insufficient-data");
  const text = rowText(result, "somnologist");
  assert.match(text, /Дневник: замеченные паузы дыхания: Нет данных/);
  assert.match(text, /Дневник: пробуждение с удушьем: Нет данных/);
  assert.match(text, /Дневник: утренняя головная боль: Нет/);
});
