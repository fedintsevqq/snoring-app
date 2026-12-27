import assert from "node:assert/strict";
import { test } from "node:test";
import "fake-indexeddb/auto";
import {
  createRecording,
  saveSnoreEvent,
  finishRecording,
  listRecordings,
} from "../src/lib/recordings";
import { execFileSync } from "node:child_process";
import {
  analyzeCardioAcoustics,
  cardioEpisodes,
  isCardioAcoustics,
  summarizeCardioNight,
} from "../src/lib/cardio-acoustics";
import { buildCardioHistory } from "../src/lib/cardio-history";
import type {
  NightJournal,
  Recording,
  SnoreEvent,
} from "../src/lib/recordings";
import {
  AstSnoreHysteresisTracker,
  SecondRms,
} from "../src/lib/snore-detection";

function tone(hz = 200, frequencyDepth = 0, amplitudeDepth = 0) {
  let phase = 0;
  return Float32Array.from({ length: 16000 }, (_, i) => {
    phase += (hz / 16000) * (1 + frequencyDepth * Math.sin(i / 43));
    return (
      (0.5 + amplitudeDepth * Math.sin(i / 55)) * Math.sin(2 * Math.PI * phase)
    );
  });
}

test("Jitter и Shimmer различают модуляцию частоты и амплитуды, HNR падает при нарушении периодичности", () => {
  const clean = analyzeCardioAcoustics(tone());
  const fm = analyzeCardioAcoustics(tone(200, 0.07));
  const am = analyzeCardioAcoustics(tone(200, 0, 0.25));
  assert.ok(clean?.jitterPct != null && clean.jitterPct < 0.1);
  assert.ok(clean.shimmerPct != null && clean.shimmerPct < 0.1);
  assert.ok(fm?.jitterPct != null && fm.jitterPct > 3);
  assert.ok(am?.shimmerPct != null && am.shimmerPct > 20);
  assert.ok(
    clean.hnrDb != null && fm.hnrDb != null && clean.hnrDb > fm.hnrDb + 10,
  );
});

test("Tilt меняет знак между диапазонами, MFCC сохраняют спектр при изменении громкости", () => {
  const low = analyzeCardioAcoustics(tone());
  const high = analyzeCardioAcoustics(tone(1000));
  const quiet = analyzeCardioAcoustics(tone().map((x) => x / 2));
  assert.ok(isCardioAcoustics(low) && isCardioAcoustics(high) && quiet);
  assert.ok(low.tiltDb > 20 && high.tiltDb < -20);
  assert.equal(high.hnrDb, null);
  assert.equal(low.mfcc.length, 13);
  assert.ok(
    low.mfcc.every(
      (v, i) => Number.isFinite(v) && Math.abs(v - quiet.mfcc[i]) < 1e-4,
    ),
  );
  assert.ok(low.mfcc.some((v, i) => Math.abs(v - high.mfcc[i]) > 1));
  assert.equal(isCardioAcoustics({ ...low, mfcc: low.mfcc.slice(1) }), false);
  assert.equal(isCardioAcoustics({ ...low, hnrDb: Infinity }), false);
  for (const invalid of [
    tone().slice(0, 128),
    new Float32Array(16000),
    tone().fill(NaN, 0, 1),
  ])
    assert.equal(analyzeCardioAcoustics(invalid), null);
});

test("AST добавляет акустические признаки к подтверждённому эпизоду", () => {
  const events: SnoreEvent[] = [];
  const tracker = new AstSnoreHysteresisTracker(
    (event) => events.push(event),
    0.84,
    5,
    () => "ast-" + events.length,
  );
  for (const second of [0, 5])
    tracker.add(0.94, second, undefined, undefined, tone());
  assert.equal(events.length, 1);
  const original = structuredClone(events[0]);
  const high = analyzeCardioAcoustics(tone(1000));
  assert.ok(original.acoustics && high);
  tracker.add(0.8, 10, undefined, undefined, tone(1000));
  tracker.add(0.1, 15);
  for (const second of [20, 25])
    tracker.add(0.94, second, undefined, undefined, tone(1000));
  tracker.flush();
  assert.equal(events.length, 3);
  assert.deepEqual(events[0], original);
  assert.equal(events[1].id, original.id);
  const extended = events[1].acoustics;
  assert.ok(extended);
  assert.ok(
    Math.abs(
      extended.tiltDb - (2 * original.acoustics.tiltDb + high.tiltDb) / 3,
    ) < 1e-6,
  );
  assert.equal(extended.jitterPct, original.acoustics.jitterPct);
  assert.notEqual(events[2].id, original.id);
  assert.deepEqual(events[2].acoustics, high);
});

function episode(startSecond: number, endSecond: number): SnoreEvent {
  return {
    id: String(startSecond),
    startSecond,
    endSecond,
    score: 0.9,
    model: "test",
  };
}
function recording(gap = 10): Recording {
  const end = 10 + gap;
  return {
    id: "test",
    startedAt: 1,
    duration: 60,
    status: "ready",
    mimeType: "audio/webm",
    size: 1,
    samples: Array.from({ length: 60 }, (_, second) => ({
      second,
      rms: second >= 10 && second < end ? 0.01 : 0.12,
      peak: 0.2,
    })),
    snoreEvents: [episode(0, 4), episode(5, 10), episode(end, end + 4)],
    respiratoryAcousticEvents: [
      { ...episode(6, end + 1), kind: "rhythm-cycle" },
    ],
  };
}

test("Тишина 10–45 секунд включает обе границы, подтверждение требует совпадения с rhythm-cycle", () => {
  for (const gap of [9, 10, 45, 46]) {
    const night = summarizeCardioNight(recording(gap));
    const expected = gap === 10 || gap === 45 ? 1 : 0;
    assert.equal(night.cycles, expected);
    assert.equal(night.confirmedCycles, expected);
    assert.equal(night.cyclesPerHour, 60 * expected);
  }
  const night = recording();
  night.respiratoryAcousticEvents = [
    { ...episode(0, 5), kind: "rhythm-cycle" },
    { ...episode(6, 21), kind: "pause-like-transition" },
  ];
  assert.equal(summarizeCardioNight(night).cycles, 1);
  assert.equal(summarizeCardioNight(night).confirmedCycles, 0);
});

test("Пропуск, шум и слабый звук после паузы исключают цикл", () => {
  const missing = recording(),
    noisy = recording(),
    weak = recording();
  missing.samples.splice(15, 1);
  noisy.samples[15].rms = 0.1;
  weak.samples[20].rms = weak.samples[21].rms = 0.02;
  assert.equal(summarizeCardioNight(missing).cycles, null);
  for (const night of [noisy, weak])
    assert.equal(summarizeCardioNight(night).cycles, 0);
  assert.equal(
    summarizeCardioNight({ ...missing, samples: [] }).cyclesPerHour,
    null,
  );
});

test("При совместном сне учитывается только храп пользователя", () => {
  const night = recording();
  night.bedroomMode = "partner";
  night.snoreEvents = [
    { ...episode(0, 4), speakerLabel: "user" },
    { ...episode(5, 10), speakerLabel: "likely_user" },
    { ...episode(20, 24), speakerLabel: "partner" },
    { ...episode(25, 27), speakerLabel: "unknown" },
    episode(30, 34),
    { ...episode(40, 44), speakerLabel: "user", userReview: "other_sound" },
  ];
  assert.deepEqual(
    cardioEpisodes(night).map((e) => e.id),
    ["0"],
  );
  assert.equal(summarizeCardioNight(night).cycles, null);
});

test("Личная норма использует медиану минимум трёх ночей, сдвиг MFCC считается относительно неё", () => {
  const reference = summarizeCardioNight({
    ...recording(),
    snoreEvents: [
      {
        ...episode(0, 4),
        acoustics: {
          jitterPct: 0,
          shimmerPct: 0,
          hnrDb: 30,
          tiltDb: 3,
          mfcc: Array(13).fill(1),
        },
      },
    ],
  });
  const history = [0, 5, 95].map((index) => ({ ...reference, index }));
  const current = {
    ...recording(),
    snoreEvents: [
      {
        ...episode(0, 4),
        acoustics: {
          jitterPct: 10,
          shimmerPct: 30,
          hnrDb: 0,
          tiltDb: 6,
          mfcc: Array(13).fill(4),
        },
      },
    ],
  };
  const early = summarizeCardioNight(current, history.slice(0, 2));
  assert.equal(early.baseline, null);
  assert.equal(early.mfccShift, null);
  const result = summarizeCardioNight(current, history);
  assert.equal(result.baseline, 5);
  assert.equal(result.mfccShift, 3);
  assert.ok(result.index != null && result.index > 5 && result.index <= 100);
  assert.equal(result.delta, result.index - 5);
});

test("Синтаксис train_cardio_stress.py проверяется без запуска обучения", () => {
  execFileSync(process.platform === "win32" ? "python" : "python3", [
    "-B",
    "-c",
    "import ast, pathlib, sys; p=pathlib.Path(sys.argv[1]); ast.parse(p.read_bytes(), filename=str(p))",
    "scripts/snore-training/train_cardio_stress.py",
  ]);
});

test("История учитывает только предыдущие спокойные ночи, по одной записи за дату", () => {
  const journals: Record<string, NightJournal> = {};
  const nights = [1, 2, 2, 3, 4, 5].map((day, i): Recording => {
    const id = String(i);
    journals[id] = {
      recordingId: id,
      alcohol: false,
      caffeine: false,
      lateMeal: false,
      congestion: false,
      position: "unknown",
      rested: day === 3 ? 2 : 5,
      observationsV1: {
        version: 1,
        recordingId: id,
        updatedAt: 1,
        answers: {
          rested: day === 3 ? 2 : 5,
          gaspingOrChoking: false,
          witnessedBreathingPause: false,
        },
      },
      note: "",
      updatedAt: 0,
      ...(i === 1 ? { morningVitals: { sys: 120, dia: 78 } } : {}),
    };
    const value = [1, 2, 90, 90, 3, 12][i];
    const startedAt = new Date(2026, 1, day, 10 + i).getTime();
    return {
      ...recording(),
      id,
      startedAt,
      endedAt: startedAt + 60_000,
      bedroomMode: "solo",
      snoreAnalysisStatus: "ready",
      snoreAnalysisCoverage: 1,
      snoreAnalysisModelVersion: "v6.2",
      biometrics: [
        { timestamp: startedAt, heartRate: 60, spo2: 96 },
        { timestamp: startedAt + 1000, heartRate: 66, spo2: 98 },
        { timestamp: startedAt + 61000, heartRate: 100, spo2: 80 },
      ],
      snoreEvents: [
        {
          ...episode(0, 4),
          model: "v6.2",
          acoustics: {
            mfcc: Array(13).fill(value),
            jitterPct: value,
            tiltDb: -value,
            hnrDb: 25,
            shimmerPct: 1,
          },
        },
        { ...episode(5, 9), model: "v6.2" },
      ],
      respiratoryAcousticEvents: [],
    };
  });
  const history = buildCardioHistory(nights.reverse(), journals);
  const latest = history.rows.find((row) => row.recording.id === "5");
  assert.ok(latest);
  assert.equal(latest.hr, 63);
  assert.equal(latest.spo2, 97);
  assert.equal(latest.jitterBaseline, 2);
  assert.equal(latest.tiltBaseline, -2);
  assert.equal(latest.night.mfccShift, 10);
  const legacy = Object.fromEntries(
    Object.entries(journals).map(([id, j]) => [
      id,
      { ...j, observationsV1: undefined },
    ]),
  );
  const legacyLatest = buildCardioHistory(nights, legacy).rows.find(
    (row) => row.recording.id === "5",
  );
  assert.equal(
    legacyLatest?.jitterBaseline,
    null,
    "unknown legacy symptoms cannot qualify a calm baseline",
  );
  assert.equal(
    history.rows.find((row) => row.recording.id === "4")?.night.baseline,
    null,
  );
  // The same signatures without proven coverage, comparable model, or a
  // measurable pause rate are not calm references. Do not equate null to zero.
  for (const patch of [
    { snoreAnalysisCoverage: undefined },
    { snoreAnalysisCoverage: 0.9499 },
    { snoreAnalysisCoverage: 1.01 },
    { snoreAnalysisModelVersion: undefined },
    { snoreAnalysisModelVersion: "approved-snore-head-v4" },
    { samples: [] },
    { bedroomMode: "partner" as const },
  ]) {
    const changed = nights.map((n) => (n.id === "4" ? { ...n, ...patch } : n));
    const result = buildCardioHistory(changed, journals).rows.find(
      (row) => row.recording.id === "5",
    );
    assert.equal(result?.jitterBaseline, null, JSON.stringify(patch));
    assert.equal(result?.night.baseline, null, JSON.stringify(patch));
  }
  const unknownTarget = buildCardioHistory(
    nights.map((n) =>
      n.id === "5" ? { ...n, snoreAnalysisCoverage: undefined } : n,
    ),
    journals,
  ).rows.find((row) => row.recording.id === "5");
  assert.equal(unknownTarget?.night.baseline, null);
  assert.equal(unknownTarget?.pausesPerHour, null);
});

test("IndexedDB сохраняет признаки при завершении записи и отбрасывает повреждённый MFCC без потери эпизода", async () => {
  const night = { ...recording(), snoreEvents: undefined };
  const acoustics = analyzeCardioAcoustics(tone());
  assert.ok(acoustics);
  await createRecording({ ...night, status: "recording" });
  await saveSnoreEvent(night.id, { ...episode(0, 4), acoustics });
  await saveSnoreEvent(night.id, {
    ...episode(5, 9),
    acoustics: { ...acoustics, mfcc: [NaN] },
  });
  await saveSnoreEvent(night.id, episode(0, 5));
  await finishRecording({ ...night, snoreEvents: [episode(0, 5)] });
  const [saved] = await listRecordings();
  assert.equal(saved.status, "ready");
  assert.deepEqual(
    saved.snoreEvents?.map((e) => e.id),
    ["0", "5"],
  );
  assert.deepEqual(saved.snoreEvents?.[0].acoustics, acoustics);
  assert.equal(saved.snoreEvents?.[1].acoustics, undefined);
});

test("SecondRms накапливает целые секунды на границах буферов и усредняет мощность", () => {
  const rms = new SecondRms();
  rms.add(new Float32Array(4000).fill(-0.5));
  assert.equal(rms.values.length, 0);
  rms.add(new Float32Array(16000));
  assert.deepEqual(rms.values, [0.25]);
  rms.add(new Float32Array(12000).fill(0.5));
  assert.equal(rms.values.length, 2);
  assert.ok(Math.abs(rms.values[1] - Math.sqrt(3 / 16)) < 1e-6);
});

test("Для записи с шагом 10 секунд пауза измеряется только при наличии посекундной громкости", () => {
  const night = recording(15);
  const sparse = {
    ...night,
    samples: night.samples.filter((s) => s.second % 10 === 0),
  };
  assert.equal(summarizeCardioNight(sparse).cycles, null);
  const measured = summarizeCardioNight({
    ...sparse,
    cardioRms: night.samples.map((s) => s.rms),
  });
  assert.equal(measured.cycles, 1);
  assert.equal(measured.confirmedCycles, 1);
  assert.equal(measured.cyclesPerHour, 60);
});
