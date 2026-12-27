/** Original, deterministic local compositions; no samples, downloads or copyrighted tunes. */
export const ALARM_MELODY_SAMPLE_RATE = 24_000;
const catalog = [
  {
    id: "soft-chime",
    label: "Рассвет",
    description:
      "Светлый кинематографичный поп: колокольчики, струны и мягкий бит",
    durationSeconds: 20,
  },
  {
    id: "wood-bird",
    label: "Лесные переливы",
    description: "Акустическая фантазия, маримба, гитара и живой ритм",
    durationSeconds: 20,
  },
  {
    id: "warm-bell",
    label: "Тёплый звон",
    description: "Оркестровая миниатюра: колокола, виолончель и литавры",
    durationSeconds: 24,
  },
  {
    id: "ocean",
    label: "Течение",
    description: "Тёплый melodic chill house с басом, ударными и синтезаторами",
    durationSeconds: 18,
  },
  {
    id: "rain",
    label: "Капли света",
    description: "Лёгкий электронный groove, электропиано и щипковые арпеджио",
    durationSeconds: 20,
  },
  {
    id: "piano",
    label: "Утреннее пиано",
    description:
      "Кинематографичное пиано, нарастающие струны, бас и мягкая перкуссия",
    durationSeconds: 24,
  },
  {
    id: "aurora",
    label: "Полярное сияние",
    description:
      "Мелодичный synthwave: аналоговый лид, арпеджио, бас и барабаны",
    durationSeconds: 20,
  },
  {
    id: "starlight",
    label: "Звёздная пыль",
    description: "Сказочная челеста, струнная гармония и сияющая контрмелодия",
    durationSeconds: 24,
  },
] as const;
export type BuiltInAlarmSound = (typeof catalog)[number]["id"];
export const ALARM_MELODIES = Object.freeze(
  catalog.map((x) => Object.freeze(x)),
);
export function isBuiltInAlarmSound(id: unknown): id is BuiltInAlarmSound {
  return typeof id === "string" && ALARM_MELODIES.some((x) => x.id === id);
}
export function alarmGain(volume: number): number {
  return Number.isFinite(volume) ? Math.min(1, Math.max(0, volume)) : 0;
}

type Timbre =
  | "bell"
  | "mallet"
  | "piano"
  | "pad"
  | "pluck"
  | "celesta"
  | "strings"
  | "bass"
  | "analog"
  | "electric"
  | "guitar";
type Note = readonly [
  at: number,
  pitch: number,
  seconds: number,
  velocity: number,
];
type Hook = readonly (readonly [beat: number, pitch: number, length: number])[];
type Bar = { bass: number; chord: readonly number[]; melody: Hook };
type Groove =
  "cinematic" | "house" | "synthwave" | "acoustic" | "orchestral" | "downtempo";
type Score = {
  lead: Timbre;
  harmony: Timbre;
  counter: Timbre;
  groove: Groove;
  bars: readonly Bar[];
};
const bar = (bass: number, chord: readonly number[], melody: Hook): Bar => ({
  bass,
  chord,
  melody,
});

// Eight-bar, hand-written original phrases. Each has a distinct motif, answer,
// contrasting B phrase, and cadence back to A. These are not song transcriptions.
const scores: Record<BuiltInAlarmSound, Score> = {
  piano: {
    lead: "piano",
    harmony: "strings",
    counter: "piano",
    groove: "cinematic",
    bars: [
      bar(
        40,
        [52, 59, 64, 66],
        [
          [0, 76, 0.8],
          [1, 79, 0.55],
          [1.75, 78, 0.85],
          [3, 71, 0.85],
        ],
      ),
      bar(
        36,
        [48, 55, 59, 64],
        [
          [0, 72, 0.65],
          [0.75, 76, 0.8],
          [2, 79, 0.8],
          [3.25, 74, 0.65],
        ],
      ),
      bar(
        43,
        [55, 59, 62, 69],
        [
          [0, 78, 0.75],
          [1.25, 81, 0.55],
          [2, 83, 0.95],
          [3.25, 79, 0.7],
        ],
      ),
      bar(
        38,
        [50, 57, 62, 64],
        [
          [0, 76, 1.15],
          [1.5, 74, 0.65],
          [2.5, 69, 1.25],
        ],
      ),
      bar(
        45,
        [57, 60, 64, 71],
        [
          [0, 81, 0.65],
          [0.75, 84, 0.8],
          [1.75, 83, 0.85],
          [3, 76, 0.9],
        ],
      ),
      bar(
        36,
        [48, 55, 59, 64],
        [
          [0, 79, 0.85],
          [1, 76, 0.5],
          [1.75, 83, 0.85],
          [3, 84, 0.8],
        ],
      ),
      bar(
        47,
        [59, 63, 66, 69],
        [
          [0, 83, 0.8],
          [1.25, 78, 0.55],
          [2, 75, 0.9],
          [3.25, 78, 0.6],
        ],
      ),
      bar(
        40,
        [52, 59, 64, 67],
        [
          [0, 79, 0.75],
          [1.25, 76, 1.15],
          [2.75, 71, 1.05],
        ],
      ),
    ],
  },
  ocean: {
    lead: "electric",
    harmony: "pad",
    counter: "pluck",
    groove: "house",
    bars: [
      bar(
        47,
        [59, 62, 66, 73],
        [
          [0.5, 78, 0.55],
          [1.25, 74, 0.4],
          [2, 81, 0.7],
          [3.25, 78, 0.5],
        ],
      ),
      bar(
        43,
        [55, 59, 66, 69],
        [
          [0, 79, 0.7],
          [1, 76, 0.45],
          [1.75, 74, 0.55],
          [3, 71, 0.8],
        ],
      ),
      bar(
        38,
        [50, 57, 66, 73],
        [
          [0.25, 73, 0.55],
          [1, 78, 0.55],
          [2.25, 81, 0.75],
          [3.5, 76, 0.35],
        ],
      ),
      bar(
        45,
        [57, 61, 64, 71],
        [
          [0, 83, 0.55],
          [0.75, 81, 0.45],
          [1.5, 76, 0.65],
          [2.75, 73, 0.95],
        ],
      ),
      bar(
        40,
        [52, 55, 62, 66],
        [
          [0.25, 79, 0.55],
          [1.0, 83, 0.55],
          [2, 78, 0.65],
          [3.25, 74, 0.55],
        ],
      ),
      bar(
        43,
        [55, 59, 66, 69],
        [
          [0, 76, 0.6],
          [0.75, 79, 0.45],
          [1.5, 81, 0.55],
          [2.75, 83, 0.85],
        ],
      ),
      bar(
        47,
        [59, 62, 66, 73],
        [
          [0.5, 85, 0.5],
          [1.25, 81, 0.55],
          [2, 78, 0.75],
          [3.25, 74, 0.6],
        ],
      ),
      bar(
        45,
        [57, 61, 64, 71],
        [
          [0, 76, 0.65],
          [1, 81, 0.55],
          [2, 73, 1.3],
        ],
      ),
    ],
  },
  aurora: {
    lead: "analog",
    harmony: "pad",
    counter: "electric",
    groove: "synthwave",
    bars: [
      bar(
        45,
        [57, 60, 64, 71],
        [
          [0, 76, 1],
          [1.25, 79, 0.55],
          [2, 81, 0.7],
          [3.25, 72, 0.55],
        ],
      ),
      bar(
        41,
        [53, 60, 64, 67],
        [
          [0, 77, 0.55],
          [0.75, 76, 0.45],
          [1.5, 72, 0.95],
          [3, 79, 0.75],
        ],
      ),
      bar(
        38,
        [50, 57, 60, 64],
        [
          [0, 81, 0.85],
          [1.25, 84, 0.55],
          [2, 76, 0.9],
          [3.5, 77, 0.35],
        ],
      ),
      bar(
        40,
        [52, 59, 62, 67],
        [
          [0, 79, 0.7],
          [1, 83, 0.8],
          [2.25, 76, 1.35],
        ],
      ),
      bar(
        48,
        [60, 64, 67, 71],
        [
          [0, 84, 0.9],
          [1.25, 83, 0.55],
          [2, 79, 0.65],
          [3.25, 76, 0.65],
        ],
      ),
      bar(
        43,
        [55, 62, 67, 69],
        [
          [0, 81, 0.55],
          [0.75, 79, 0.5],
          [1.5, 74, 0.75],
          [2.75, 83, 0.9],
        ],
      ),
      bar(
        41,
        [53, 60, 64, 69],
        [
          [0, 84, 0.55],
          [0.75, 81, 0.55],
          [1.5, 76, 0.65],
          [2.75, 77, 1],
        ],
      ),
      bar(
        40,
        [52, 59, 62, 67],
        [
          [0, 79, 0.55],
          [0.75, 83, 0.65],
          [1.75, 76, 1.6],
        ],
      ),
    ],
  },
  "soft-chime": {
    lead: "bell",
    harmony: "strings",
    counter: "electric",
    groove: "cinematic",
    bars: [
      bar(
        38,
        [50, 57, 66, 73],
        [
          [0, 76, 0.8],
          [1.25, 78, 0.7],
          [2.25, 73, 1.4],
        ],
      ),
      bar(
        47,
        [59, 62, 66, 69],
        [
          [0, 81, 0.9],
          [1.25, 78, 0.55],
          [2.5, 74, 1.2],
        ],
      ),
      bar(
        43,
        [55, 62, 66, 71],
        [
          [0, 76, 0.7],
          [1, 79, 0.75],
          [2.5, 83, 1.1],
        ],
      ),
      bar(
        45,
        [57, 64, 69, 74],
        [
          [0, 81, 0.8],
          [1.25, 76, 0.6],
          [2.5, 74, 1.25],
        ],
      ),
      bar(
        42,
        [54, 57, 61, 64],
        [
          [0, 85, 0.65],
          [1, 81, 0.5],
          [2, 76, 0.85],
          [3.25, 73, 0.6],
        ],
      ),
      bar(
        43,
        [55, 62, 66, 71],
        [
          [0.25, 79, 0.8],
          [1.5, 83, 0.7],
          [2.75, 78, 0.95],
        ],
      ),
      bar(
        40,
        [52, 59, 62, 67],
        [
          [0, 79, 0.6],
          [0.75, 76, 0.65],
          [2, 74, 0.8],
          [3.25, 71, 0.6],
        ],
      ),
      bar(
        45,
        [57, 61, 64, 69],
        [
          [0, 76, 0.7],
          [1.25, 73, 0.65],
          [2.5, 74, 1.1],
        ],
      ),
    ],
  },
  "wood-bird": {
    lead: "mallet",
    harmony: "guitar",
    counter: "pluck",
    groove: "acoustic",
    bars: [
      bar(
        36,
        [48, 55, 64, 67],
        [
          [0, 74, 0.45],
          [0.75, 79, 0.45],
          [1.5, 77, 0.65],
          [3, 72, 0.7],
        ],
      ),
      bar(
        41,
        [53, 60, 64, 69],
        [
          [0, 76, 0.55],
          [1, 81, 0.55],
          [1.75, 79, 0.4],
          [2.75, 77, 0.9],
        ],
      ),
      bar(
        38,
        [50, 57, 65, 69],
        [
          [0.25, 71, 0.55],
          [1.25, 74, 0.55],
          [2.25, 81, 1.05],
        ],
      ),
      bar(
        43,
        [55, 62, 65, 69],
        [
          [0, 76, 0.7],
          [1.25, 74, 0.65],
          [2.75, 71, 0.95],
        ],
      ),
      bar(
        45,
        [57, 60, 64, 67],
        [
          [0, 84, 0.65],
          [0.75, 81, 0.45],
          [1.5, 79, 0.55],
          [3, 76, 0.7],
        ],
      ),
      bar(
        40,
        [52, 55, 59, 62],
        [
          [0.5, 74, 0.55],
          [1.5, 76, 0.6],
          [2.5, 79, 1.1],
        ],
      ),
      bar(
        41,
        [53, 60, 64, 69],
        [
          [0, 81, 0.5],
          [0.75, 77, 0.45],
          [1.5, 72, 0.6],
          [2.75, 76, 0.85],
        ],
      ),
      bar(
        43,
        [55, 62, 65, 69],
        [
          [0, 79, 0.65],
          [1.25, 74, 0.6],
          [2.5, 72, 1.1],
        ],
      ),
    ],
  },
  "warm-bell": {
    lead: "bell",
    harmony: "strings",
    counter: "mallet",
    groove: "orchestral",
    bars: [
      bar(
        40,
        [52, 59, 64, 67],
        [
          [0, 67, 1.3],
          [1.75, 74, 1.6],
        ],
      ),
      bar(
        36,
        [48, 55, 59, 64],
        [
          [0, 77, 1.4],
          [2, 71, 1.5],
        ],
      ),
      bar(
        43,
        [55, 62, 66, 69],
        [
          [0, 74, 0.9],
          [1.5, 76, 1.85],
        ],
      ),
      bar(
        38,
        [50, 57, 65, 69],
        [
          [0, 69, 1.1],
          [1.75, 67, 1.9],
        ],
      ),
      bar(
        45,
        [57, 60, 64, 69],
        [
          [0, 76, 0.9],
          [1.25, 81, 0.55],
          [2.25, 84, 1.3],
        ],
      ),
      bar(
        41,
        [53, 60, 64, 69],
        [
          [0, 81, 1.15],
          [1.75, 77, 1.6],
        ],
      ),
      bar(
        47,
        [59, 63, 66, 69],
        [
          [0, 78, 0.8],
          [1.25, 75, 0.65],
          [2.25, 71, 1.3],
        ],
      ),
      bar(
        40,
        [52, 59, 64, 67],
        [
          [0, 79, 1.1],
          [1.75, 76, 1.85],
        ],
      ),
    ],
  },
  rain: {
    lead: "pluck",
    harmony: "electric",
    counter: "mallet",
    groove: "downtempo",
    bars: [
      bar(
        49,
        [61, 64, 68, 71],
        [
          [0, 81, 0.65],
          [0.75, 76, 0.5],
          [1.75, 78, 0.7],
          [3, 71, 0.6],
        ],
      ),
      bar(
        45,
        [57, 61, 64, 68],
        [
          [0, 73, 0.55],
          [0.75, 80, 0.65],
          [1.75, 76, 0.5],
          [3, 74, 0.65],
        ],
      ),
      bar(
        42,
        [54, 61, 69, 73],
        [
          [0, 83, 0.55],
          [0.75, 78, 0.5],
          [1.75, 81, 0.65],
          [3, 76, 0.75],
        ],
      ),
      bar(
        40,
        [52, 59, 68, 71],
        [
          [0, 73, 0.7],
          [1.25, 76, 0.6],
          [2.5, 71, 1.0],
        ],
      ),
      bar(
        47,
        [59, 62, 66, 69],
        [
          [0.25, 78, 0.55],
          [1, 81, 0.5],
          [2, 74, 0.65],
          [3.25, 78, 0.55],
        ],
      ),
      bar(
        45,
        [57, 61, 64, 68],
        [
          [0, 76, 0.6],
          [1.0, 81, 0.6],
          [2, 85, 0.75],
          [3.25, 80, 0.45],
        ],
      ),
      bar(
        42,
        [54, 61, 69, 73],
        [
          [0, 81, 0.55],
          [0.75, 78, 0.55],
          [1.5, 73, 0.65],
          [2.75, 76, 0.9],
        ],
      ),
      bar(
        44,
        [56, 60, 63, 66],
        [
          [0, 75, 0.7],
          [1.25, 72, 0.6],
          [2.5, 73, 1.0],
        ],
      ),
    ],
  },
  starlight: {
    lead: "celesta",
    harmony: "strings",
    counter: "bell",
    groove: "orchestral",
    bars: [
      bar(
        43,
        [55, 59, 62, 69],
        [
          [0, 79, 0.8],
          [1.25, 74, 0.6],
          [2.25, 81, 1.25],
        ],
      ),
      bar(
        36,
        [48, 55, 64, 67],
        [
          [0, 76, 0.7],
          [1.25, 72, 0.6],
          [2.25, 83, 1.3],
        ],
      ),
      bar(
        38,
        [50, 57, 66, 69],
        [
          [0, 78, 1],
          [1.5, 74, 0.55],
          [2.5, 76, 1.05],
        ],
      ),
      bar(
        47,
        [59, 62, 66, 69],
        [
          [0, 84, 0.7],
          [1.25, 79, 0.7],
          [2.5, 74, 1.2],
        ],
      ),
      bar(
        40,
        [52, 59, 64, 67],
        [
          [0, 83, 0.7],
          [0.9, 79, 0.5],
          [1.75, 76, 0.85],
          [3, 71, 0.65],
        ],
      ),
      bar(
        36,
        [48, 55, 64, 67],
        [
          [0, 84, 0.9],
          [1.25, 81, 0.55],
          [2.5, 76, 1.05],
        ],
      ),
      bar(
        45,
        [57, 60, 64, 71],
        [
          [0, 83, 0.7],
          [0.75, 79, 0.6],
          [1.75, 84, 0.7],
          [3, 81, 0.65],
        ],
      ),
      bar(
        38,
        [50, 57, 62, 69],
        [
          [0, 78, 0.8],
          [1.25, 76, 0.65],
          [2.5, 74, 1.1],
        ],
      ),
    ],
  },
};

const TAU = 2 * Math.PI;
type Voice = {
  attack: number;
  release: number;
  decay: number;
  partials: readonly (readonly [
    ratio: number,
    amplitude: number,
    decay: number,
  ])[];
};
const voices: Record<Timbre, Voice> = {
  bell: {
    attack: 0.035,
    release: 0.42,
    decay: 1.55,
    partials: [
      [1, 0.76, 1.65],
      [2, 0.19, 0.64],
      [2.76, 0.08, 0.42],
      [4.07, 0.025, 0.28],
    ],
  },
  mallet: {
    attack: 0.025,
    release: 0.2,
    decay: 0.53,
    partials: [
      [1, 0.82, 0.67],
      [2.01, 0.17, 0.22],
      [3.92, 0.045, 0.12],
    ],
  },
  piano: {
    attack: 0.025,
    release: 0.3,
    decay: 0.95,
    partials: [
      [1, 0.61, 1.62],
      [0.998, 0.1, 1.15],
      [1.002, 0.09, 1.15],
      [2.002, 0.22, 0.85],
      [3.008, 0.12, 0.43],
      [4.02, 0.045, 0.24],
      [5.04, 0.018, 0.14],
    ],
  },
  pad: {
    attack: 0.38,
    release: 0.6,
    decay: 8,
    partials: [
      [1, 0.67, 8],
      [0.997, 0.15, 8],
      [1.004, 0.15, 8],
      [2, 0.08, 4],
      [3, 0.025, 3],
    ],
  },
  pluck: {
    attack: 0.026,
    release: 0.24,
    decay: 0.5,
    partials: [
      [1, 0.72, 0.75],
      [2, 0.2, 0.3],
      [3, 0.09, 0.16],
      [4, 0.035, 0.11],
    ],
  },
  celesta: {
    attack: 0.033,
    release: 0.32,
    decay: 0.92,
    partials: [
      [1, 0.78, 1.2],
      [2, 0.15, 0.45],
      [3, 0.07, 0.29],
      [4.22, 0.025, 0.19],
    ],
  },
  strings: {
    attack: 0.22,
    release: 0.42,
    decay: 9,
    partials: [
      [1, 0.56, 9],
      [0.996, 0.16, 9],
      [1.004, 0.16, 9],
      [2, 0.19, 7],
      [3, 0.11, 6],
      [4, 0.055, 4],
      [5, 0.025, 3],
    ],
  },
  bass: {
    attack: 0.027,
    release: 0.09,
    decay: 2.5,
    partials: [
      [1, 0.82, 4],
      [2, 0.34, 2.4],
      [3, 0.15, 1.2],
      [4, 0.065, 0.7],
    ],
  },
  analog: {
    attack: 0.045,
    release: 0.19,
    decay: 3.3,
    partials: [
      [1, 0.69, 4],
      [0.995, 0.19, 3],
      [1.006, 0.17, 3],
      [2, 0.26, 2],
      [3, 0.16, 1.4],
      [4, 0.085, 0.9],
      [5, 0.045, 0.6],
      [6, 0.024, 0.5],
    ],
  },
  electric: {
    attack: 0.018,
    release: 0.22,
    decay: 1.55,
    partials: [
      [1, 0.78, 2.2],
      [2, 0.23, 0.95],
      [3, 0.12, 0.43],
      [4.01, 0.07, 0.29],
      [5.01, 0.04, 0.16],
    ],
  },
  guitar: {
    attack: 0.012,
    release: 0.18,
    decay: 1.1,
    partials: [
      [1, 0.55, 1.4],
      [2, 0.29, 0.8],
      [3, 0.18, 0.55],
      [4, 0.1, 0.4],
      [5, 0.055, 0.25],
      [6, 0.025, 0.18],
    ],
  },
};
const ease = (x: number) =>
  0.5 - 0.5 * Math.cos(Math.PI * Math.min(1, Math.max(0, x)));
function addNote(out: Float32Array, note: Note, timbre: Timbre) {
  const [at, pitch, seconds, velocity] = note;
  const rate = ALARM_MELODY_SAMPLE_RATE;
  const start = Math.round(at * rate);
  const length = Math.min(Math.round(seconds * rate), out.length - start);
  const voice = voices[timbre];
  const frequency = 440 * Math.pow(2, (pitch - 69) / 12);
  const attack = Math.min(voice.attack, seconds * 0.3),
    release = Math.min(voice.release, seconds * 0.4);
  // Damped complex oscillator recurrence: constant memory and only one
  // sin/cos/exp setup per partial, avoiding expensive trig per sample.
  const partials = voice.partials
    .filter(([ratio]) => frequency * ratio < rate * 0.45)
    .map(([ratio, amplitude, damping]) => {
      const angle = (TAU * frequency * ratio) / rate;
      const attenuation = Math.exp(-(1 / voice.decay + 1 / damping) / rate);
      return {
        re: amplitude,
        im: 0,
        c: Math.cos(angle) * attenuation,
        s: Math.sin(angle) * attenuation,
      };
    });
  const attackFrames = attack * rate,
    releaseFrames = release * rate;
  for (let i = 0; i < length; i++) {
    const tail = length - 1 - i;
    const edge =
      (i < attackFrames ? ease(i / attackFrames) : 1) *
      (tail < releaseFrames ? ease(tail / releaseFrames) : 1);
    let sound = 0;
    for (const partial of partials) {
      sound += partial.im;
      const re = partial.re * partial.c - partial.im * partial.s;
      partial.im = partial.im * partial.c + partial.re * partial.s;
      partial.re = re;
    }
    out[start + i] += sound * edge * velocity;
  }
}
type Drum = "kick" | "snare" | "hat" | "shaker" | "tom";
function addDrum(
  out: Float32Array,
  at: number,
  kind: Drum,
  velocity: number,
  seed: number,
) {
  const rate = ALARM_MELODY_SAMPLE_RATE,
    start = Math.round(at * rate);
  const span = { kick: 0.31, snare: 0.19, hat: 0.085, shaker: 0.14, tom: 0.34 }[
    kind
  ];
  const n = Math.min(Math.round(span * rate), out.length - start);
  let state = seed | 0 || 1,
    lp = 0,
    body = 0,
    phase = 0;
  for (let i = 0; i < n; i++) {
    const t = i / rate;
    state ^= state << 13;
    state ^= state >>> 17;
    state ^= state << 5;
    const noise = (state >>> 0) / 2147483648 - 1;
    lp += 0.15 * (noise - lp);
    body += 0.055 * (noise - body);
    let sound = 0;
    if (kind === "kick" || kind === "tom") {
      const base = kind === "kick" ? 52 : 93;
      phase += (TAU * (base + 105 * Math.exp(-t * 48))) / rate;
      sound =
        Math.sin(phase) * Math.exp(-t * (kind === "kick" ? 16 : 12)) +
        0.03 * (noise - lp) * Math.exp(-t * 85);
    } else if (kind === "snare") {
      const clap =
        Math.exp(-t * 28) + 0.32 * Math.exp(-Math.abs(t - 0.022) * 110);
      sound =
        0.55 * (lp - body) * clap +
        0.31 * Math.sin(TAU * 178 * t) * Math.exp(-t * 32);
    } else {
      const env = Math.exp(-t * (kind === "hat" ? 45 : 22));
      sound = (noise - lp) * env * (kind === "hat" ? 0.5 : 0.34);
    }
    const edge = ease(t / 0.006) * ease((n - 1 - i) / rate / 0.025);
    out[start + i] += sound * edge * velocity;
  }
}
function renderArrangement(
  tonal: Float32Array,
  drum: Float32Array,
  score: Score,
  beat: number,
) {
  let serial = 0;
  // Deterministic microtiming/velocity variations are intentional musical
  // phrasing, never random per alarm. Lead accents stay clear of the drums.
  const human = () => {
    serial++;
    return (((serial * 73 + 19) % 31) - 15) / 15;
  };
  const play = (
    base: number,
    offset: number,
    pitch: number,
    len: number,
    velocity: number,
    timbre: Timbre,
    loosen = 0.014,
  ) => {
    const jitter = human() * loosen;
    addNote(
      tonal,
      [
        Math.max(0.055, base + offset * beat + jitter),
        pitch,
        len * beat,
        velocity * (1 + jitter * 3),
      ],
      timbre,
    );
  };
  const percuss = (
    base: number,
    offset: number,
    kind: Drum,
    velocity: number,
  ) => {
    const jitter = human() * 0.011;
    addDrum(
      drum,
      Math.max(0.06, base + offset * beat + jitter),
      kind,
      velocity * (1 + jitter * 4),
      serial * 7883 + 2731,
    );
  };
  const electronic =
    score.groove === "house" ||
    score.groove === "synthwave" ||
    score.groove === "downtempo";
  for (let i = 0; i < score.bars.length; i++) {
    const { bass, chord, melody } = score.bars[i];
    const start = i * 4 * beat,
      lift = i >= 4 ? 1.13 : 1;
    for (const [offset, pitch, length] of melody)
      play(start, offset, pitch, length, 0.62 * lift, score.lead);
    // Sustained, carefully voiced harmony and a second answering register.
    const padGain = score.groove === "orchestral" ? 0.4 : 0.29;
    chord.forEach((pitch, j) =>
      play(
        start,
        0.05 + j * 0.025,
        pitch,
        3.8,
        (padGain * lift) / Math.sqrt(chord.length),
        score.harmony,
        0.004,
      ),
    );
    if (electronic) {
      // Off-beat arps and syncopated chord stabs make actual groove.
      const arp = [0, 2, 1, 3, 1, 2, 0, 3];
      for (let j = 0; j < 8; j++) {
        const stagger = j % 2 ? 0.13 : 0;
        play(
          start,
          j * 0.5 + stagger,
          chord[arp[j] % chord.length] + 12,
          0.35,
          (j % 2 ? 0.17 : 0.11) * lift,
          score.counter,
        );
      }
      for (const offset of [1.5, 3.5])
        for (const pitch of chord.slice(1))
          play(start, offset, pitch, 0.32, 0.115 * lift, "electric", 0.006);
      const offsets =
        score.groove === "house"
          ? [0.5, 1.5, 2.5, 3.5]
          : score.groove === "synthwave"
            ? [0, 0.75, 1.5, 2, 2.75, 3.5]
            : [0, 1.5, 2.25, 3.25];
      offsets.forEach((offset, j) =>
        play(
          start,
          offset,
          bass + (j === offsets.length - 1 && i % 2 === 0 ? 7 : 0),
          0.43,
          0.44 * lift,
          "bass",
          0.006,
        ),
      );
      if (score.groove === "house") {
        for (let j = 0; j < 4; j++) percuss(start, j, "kick", 0.56);
        for (const offset of [1, 3])
          percuss(start, offset + 0.015, "snare", 0.43);
      } else {
        for (const offset of [0, 1.75, 2.5])
          percuss(start, offset, "kick", 0.46);
        for (const offset of [1, 3])
          percuss(start, offset + 0.018, "snare", 0.43);
      }
      for (let j = 0; j < 8; j++)
        percuss(start, j * 0.5 + 0.035, "hat", (j % 2 ? 0.26 : 0.15) * lift);
      if (i >= 4)
        for (const offset of [1.25, 2.75, 3.75])
          percuss(start, offset, "shaker", 0.16);
    } else {
      // Broken-chord lower register with lived-in accents and bass motion.
      const arp = [0, 2, 1, 3, 2, 1, 3, 1];
      for (let j = 0; j < 8; j++) {
        const pitch = chord[arp[j] % chord.length];
        play(
          start,
          j * 0.5,
          pitch,
          0.57,
          (j % 2 ? 0.13 : 0.22) * lift,
          score.groove === "acoustic" ? "guitar" : "piano",
        );
      }
      for (const [j, offset] of [0, 1.5, 2.75].entries())
        play(
          start,
          offset,
          bass + (j === 2 && i % 2 === 0 ? 7 : 0),
          j === 0 ? 1.45 : 0.95,
          0.4 * lift,
          score.groove === "orchestral" ? "strings" : "bass",
        );
      // Countermelody responds during gaps, more expressive in B section.
      play(start, 1.35, chord[1] + 12, 0.7, 0.2 * lift, score.counter);
      play(
        start,
        2.65,
        chord[(i + 2) % chord.length] + 12,
        1.0,
        0.22 * lift,
        score.counter,
      );
      if (i >= 4) play(start, 0.55, chord[2] + 12, 0.62, 0.17, score.counter);
      if (score.groove === "orchestral") {
        percuss(start, 0, "tom", 0.27 * lift);
        if (i >= 4) percuss(start, 2.75, "tom", 0.22);
      } else {
        percuss(start, 0, "kick", 0.3);
        percuss(start, 2.5, "kick", 0.24 * lift);
        for (const offset of [1, 3])
          percuss(start, offset, "snare", 0.19 * lift);
      }
      for (const offset of [0.5, 1.5, 2.5, 3.5])
        percuss(start, offset, "shaker", 0.16 * lift);
      if (score.groove === "acoustic")
        for (const offset of [1, 3]) percuss(start, offset, "tom", 0.2);
    }
    // Final bar preserves cadence and introduces a short syncopated fill.
    if (i === 7 && electronic)
      for (const offset of [3.25, 3.5, 3.75])
        percuss(start, offset, "hat", 0.16);
  }
}
function select(id: string): BuiltInAlarmSound {
  return isBuiltInAlarmSound(id) ? id : "soft-chime";
}
/** Generate one bounded loop as a fresh mono array; no audio device access. */
export function renderAlarmMelody(id: string): Float32Array {
  const resolved = select(id);
  const melody = ALARM_MELODIES.find((x) => x.id === resolved)!;
  const out = new Float32Array(
    melody.durationSeconds * ALARM_MELODY_SAMPLE_RATE,
  );
  const score = scores[resolved];
  const beat = melody.durationSeconds / 32;
  const tonal = new Float32Array(out.length);
  const drum = new Float32Array(out.length);
  renderArrangement(tonal, drum, score, beat);
  // A small local room: restrained early reflections, not an exaggerated echo.
  const taps =
    score.groove === "house" || score.groove === "synthwave"
      ? [
          [0.067, 0.1],
          [0.143, 0.075],
          [0.221, 0.04],
        ]
      : [
          [0.041, 0.13],
          [0.101, 0.095],
          [0.179, 0.065],
          [0.263, 0.03],
        ];
  const delays = taps.map(([seconds, gain]) => [
    Math.round(seconds * ALARM_MELODY_SAMPLE_RATE),
    gain,
  ]);
  for (let i = 0; i < out.length; i++) {
    let sample = tonal[i] + drum[i];
    for (const [delay, gain] of delays)
      if (i >= delay) sample += tonal[i - delay] * gain;
    // Gentle bus saturation controls accumulated attacks without hard clipping.
    out[i] = Math.tanh(sample * 0.82) / 0.82;
  }
  let peak = 0,
    energy = 0;
  const edgeFrames = Math.round(0.12 * ALARM_MELODY_SAMPLE_RATE);
  for (let i = 0; i < out.length; i++) {
    const tail = out.length - 1 - i;
    const edge =
      (i < edgeFrames ? ease(i / edgeFrames) : 1) *
      (tail < edgeFrames ? ease(tail / edgeFrames) : 1);
    out[i] *= edge;
    peak = Math.max(peak, Math.abs(out[i]));
    energy += out[i] * out[i];
  }
  const rms = Math.sqrt(energy / out.length);
  const gain = peak > 0 && rms > 0 ? Math.min(0.72 / peak, 0.145 / rms) : 0;
  for (let i = 0; i < out.length; i++) out[i] *= gain;
  // Canonical silence at both loop edges.
  out[0] = 0;
  out[out.length - 1] = 0;
  return out;
}
/** Single AudioBuffer; caller owns source/loop/master gain and cleanup. */
export function createAlarmMelodyBuffer(
  context: Pick<BaseAudioContext, "createBuffer">,
  id: string,
): AudioBuffer {
  const samples = renderAlarmMelody(id);
  const buffer = context.createBuffer(
    1,
    samples.length,
    ALARM_MELODY_SAMPLE_RATE,
  );
  buffer.getChannelData(0).set(samples);
  return buffer;
}
