import assert from "node:assert/strict";
import test from "node:test";
import {
  buildNightReportCsv,
  filterSpeakerEvents,
  speakerLabelText,
} from "../src/lib/reports";
import type { NightJournal, Recording } from "../src/lib/recordings";

const sampleRecording: Recording = {
  id: "night-1",
  startedAt: Date.UTC(2026, 11, 18, 22),
  endedAt: Date.UTC(2026, 11, 19, 6),
  duration: 28_800,
  size: 12_345,
  mimeType: "audio/webm",
  status: "ready",
  samples: [
    { second: 10, rms: 0.2, peak: 0.5 },
    { second: 20, rms: 0.4, peak: 0.7 },
  ],
  note: "Private free-text note must not be included in the report",
};
const sampleJournal: NightJournal = {
  recordingId: sampleRecording.id,
  alcohol: true,
  caffeine: false,
  lateMeal: true,
  congestion: false,
  nicotine: true,
  eveningExercise: false,
  witnessedBreathingPause: true,
  daytimeSleepiness: true,
  morningHeadache: false,
  gaspingOrChoking: false,
  position: "side",
  devicesUsed: ["nasal_aid"],
  rested: 4,
  note: "Another private note that must not be exported",
  updatedAt: sampleRecording.startedAt,
};

test("CSV report exports useful aggregates without audio or free-text notes", () => {
  const csv = buildNightReportCsv([sampleRecording], {
    [sampleRecording.id]: sampleJournal,
  });
  const rows = csv.split("\r\n");

  assert.equal(rows.length, 2);
  assert.match(rows[0], /started_at_iso/);
  assert.match(rows[0], /mean_signal_rms/);
  assert.match(rows[1], /"0\.300000","0\.700000","2"/);
  assert.match(rows[1], /"yes","","yes","","yes","","yes","yes","","side","4"/);
  assert.match(rows[0], /gasping_or_choking_noted/);
  assert.match(rows[0], /anti_snoring_devices_used/);
  assert.equal(rows[1].split(",")[18], '""');
  assert.equal(rows[1].split(",")[19], '"Назальная полоска / расширитель"');
  assert.match(rows[0], /witnessed_breathing_pause_noted/);
  assert.match(rows[0], /rested_rating/);
  assert.doesNotMatch(
    csv,
    /Private free-text|Another private note|audio\/webm/,
  );
});

test("CSV report leaves all diary flags blank when no journal was entered", () => {
  const dataRow = buildNightReportCsv([sampleRecording], {})
    .split("\r\n")[1]
    .slice(1, -1)
    .split('","');

  assert.deepEqual(dataRow.slice(7, 16), ["", "", "", "", "", "", "", "", ""]);
  assert.equal(dataRow[16], "unknown");
  assert.equal(dataRow[17], "");
  assert.equal(dataRow[18], "");
  assert.equal(dataRow[19], "");
});

test("CSV report leaves newer diary fields blank when legacy notes never captured them", () => {
  const legacyJournal: NightJournal = {
    ...sampleJournal,
    nicotine: undefined,
    eveningExercise: undefined,
    witnessedBreathingPause: undefined,
    daytimeSleepiness: undefined,
    morningHeadache: undefined,
    gaspingOrChoking: undefined,
    devicesUsed: undefined,
  };
  const dataRow = buildNightReportCsv([sampleRecording], {
    [sampleRecording.id]: legacyJournal,
  })
    .split("\r\n")[1]
    .slice(1, -1)
    .split('","');

  assert.deepEqual(dataRow.slice(11, 16), ["", "", "", "", ""]);
  assert.equal(dataRow[16], "side");
  assert.equal(dataRow[17], "4");
  assert.equal(dataRow[18], "");
  assert.equal(dataRow[19], "");
});

test("CSV report neutralizes spreadsheet formulas in untrusted string values", () => {
  const maliciousRecording: Recording = {
    ...sampleRecording,
    status:
      ' =HYPERLINK("https://example.invalid","open")' as Recording["status"],
  };
  const csv = buildNightReportCsv([maliciousRecording], {});

  assert.match(csv, /"' =HYPERLINK\(""https:\/\/example\.invalid""/);
});

test("CSV report excludes out-of-range microphone samples instead of inflating aggregates", () => {
  const csv = buildNightReportCsv(
    [
      {
        ...sampleRecording,
        samples: [
          ...sampleRecording.samples,
          { second: 30, rms: 1.1, peak: 1.2 },
        ],
      },
    ],
    {},
  );
  assert.match(csv.split("\r\n")[1], /"0\.300000","0\.700000","2"/);
});

test("CSV report does not double-count duplicate signal sample seconds", () => {
  const csv = buildNightReportCsv(
    [
      {
        ...sampleRecording,
        samples: [
          { second: 10, rms: 0.1, peak: 0.2 },
          { second: 10, rms: 0.5, peak: 0.8 },
        ],
      },
    ],
    {},
  );

  assert.match(csv.split("\r\n")[1], /"0\.500000","0\.800000","1"/);
});

test("CSV report excludes samples outside a recording's duration", () => {
  const csv = buildNightReportCsv(
    [
      {
        ...sampleRecording,
        samples: [
          ...sampleRecording.samples,
          { second: sampleRecording.duration, rms: 1, peak: 1 },
        ],
      },
    ],
    {},
  );
  assert.match(csv.split("\r\n")[1], /"0\.300000","0\.700000","2"/);
});

test("CSV report tolerates invalid signal samples and omits invalid dates", () => {
  const corruptedRecording: Recording = {
    ...sampleRecording,
    startedAt: Number.NaN,
    duration: Number.NaN,
    size: Number.POSITIVE_INFINITY,
    samples: [
      { second: 1, rms: Number.NaN, peak: Number.POSITIVE_INFINITY },
      { second: 2, rms: 0.2, peak: 0.5 },
    ],
  };
  const csv = buildNightReportCsv([corruptedRecording], {});
  const row = csv.split("\r\n")[1];

  assert.match(row, /^"","ready"/);
  assert.match(row, /"0","0","0\.000000","0\.000000","0"/);

  const outOfRangeDateCsv = buildNightReportCsv(
    [{ ...sampleRecording, startedAt: Number.MAX_VALUE }],
    {},
  );
  assert.match(outOfRangeDateCsv.split("\r\n")[1], /^"","ready"/);
});

test("partner CSV distinguishes confirmed, likely, partner and unknown without exporting embeddings", () => {
  const events = (["user", "likely_user", "partner", "unknown"] as const).map(
    (speakerLabel, i) => ({
      id: String(i),
      startSecond: 10 + 10 * i,
      endSecond: 12 + 10 * i,
      score: 0.9,
      model: "v6.2",
      speakerLabel,
      partnerEmbedding: [12345],
    }),
  );
  assert.equal(filterSpeakerEvents(events, "mine").length, 2);
  assert.equal(filterSpeakerEvents(events, "partner").length, 1);
  assert.equal(
    filterSpeakerEvents(
      [...events, { ...events[0], speakerLabel: undefined }],
      "unknown",
    ).length,
    2,
  );
  assert.match(speakerLabelText("likely_user"), /Вероятно/);
  const csv = buildNightReportCsv(
    [
      {
        ...sampleRecording,
        bedroomMode: "partner",
        bedroomDiarizationStatus: "separated",
        snoreEvents: events,
        rhythmModelAvailable: true,
        respiratoryAcousticEvents: [
          {
            id: "r",
            kind: "rhythm-cycle",
            startSecond: 120,
            endSecond: 180,
            score: 0.9,
            model: "v7.2-rhythm",
          },
        ],
      },
    ],
    {},
  );
  assert.match(csv, /user_profile_or_confirmed_snore_events/);
  assert.match(csv, /"partner","separated","1","1","1","1","yes","1"/);
  assert.match(csv, /not apnea diagnosis/);
  assert.doesNotMatch(csv, /12345\]/);
  const old = buildNightReportCsv([sampleRecording], {});
  assert.match(old, /"unknown","unknown","","","","","",""/);
});

function csvValues(journal: NightJournal) {
  const [header, row] = buildNightReportCsv([sampleRecording], {
    [sampleRecording.id]: journal,
  })
    .split("\r\n")
    .map((line) => line.slice(1, -1).split('","'));
  return Object.fromEntries(header.map((key, index) => [key, row[index]]));
}

test("CSV does not turn a BP-only journal into negative symptoms or a neutral rating", () => {
  const values = csvValues({
    ...sampleJournal,
    alcohol: false,
    caffeine: false,
    lateMeal: false,
    congestion: false,
    nicotine: false,
    eveningExercise: false,
    witnessedBreathingPause: false,
    daytimeSleepiness: false,
    morningHeadache: false,
    gaspingOrChoking: false,
    morningVitals: { sys: 120, dia: 80 },
    devicesUsed: [],
    rested: 3,
  });
  for (const key of [
    "alcohol_noted",
    "gasping_or_choking_noted",
    "rested_rating",
    "witnessed_breathing_pause_noted",
    "anti_snoring_devices_used",
  ]) {
    assert.equal(values[key], "", key);
    assert.equal(values[key + "_source"], "unknown", key);
  }
});

test("CSV distinguishes explicit no, unknown, and legacy positive observations", () => {
  const values = csvValues({
    ...sampleJournal,
    observationsV1: {
      version: 1,
      recordingId: sampleRecording.id,
      updatedAt: 1,
      answers: { alcohol: null, caffeine: false, rested: null },
    },
  });
  assert.equal(values.alcohol_noted, "");
  assert.equal(values.alcohol_noted_source, "explicit-check-in");
  assert.equal(values.caffeine_noted, "no");
  assert.equal(values.caffeine_noted_source, "explicit-check-in");
  assert.equal(values.rested_rating, "");
  assert.equal(values.rested_rating_source, "explicit-check-in");
  assert.equal(values.witnessed_breathing_pause_noted, "yes");
  assert.equal(
    values.witnessed_breathing_pause_noted_source,
    "legacy-nondefault",
  );
  assert.equal(values.gasping_or_choking_noted, "");
  assert.equal(values.gasping_or_choking_noted_source, "unknown");
  assert.equal(values.anti_snoring_devices_used_source, "recorded-selection");
});

test("CSV does not attribute another night's diary to this recording", () => {
  const values = csvValues({ ...sampleJournal, recordingId: "another-night" });
  assert.equal(values.witnessed_breathing_pause_noted, "");
  assert.equal(values.rested_rating, "");
  assert.equal(values.anti_snoring_devices_used, "");
  assert.equal(values.sleeping_position, "unknown");
});
