import type { CardioNight } from "./cardio-acoustics";
import type { NightJournal } from "./recordings";
import { observedCheckIn, type CheckInKey } from "./morning-check-in";

export type Vitals = {
  sys?: number;
  dia?: number;
  time?: string;
  sys2?: number;
  dia2?: number;
  time2?: string;
  hr?: number;
  medication?: boolean;
};
const within = (x: unknown, min: number, max: number): x is number =>
  typeof x === "number" && Number.isInteger(x) && x >= min && x <= max;

function minutes(time: unknown) {
  if (typeof time !== "string" || !/^([01]\d|2[0-3]):[0-5]\d$/.test(time))
    return;
  return Number(time.slice(0, 2)) * 60 + Number(time.slice(3));
}

function validPair(sys?: number, dia?: number) {
  return within(sys, 60, 260) && within(dia, 30, 160) && sys > dia;
}

export function isValidVitals(value: unknown): value is Vitals {
  if (
    !value ||
    typeof value !== "object" ||
    Array.isArray(value) ||
    Object.keys(value).some(
      (k) =>
        ![
          "sys",
          "dia",
          "time",
          "sys2",
          "dia2",
          "time2",
          "hr",
          "medication",
        ].includes(k),
    )
  )
    return false;
  const { sys, dia, time, sys2, dia2, time2, hr, medication } = value as Vitals;
  if (
    (hr !== undefined && !within(hr, 30, 220)) ||
    (medication !== undefined && typeof medication !== "boolean")
  )
    return false;
  const single =
    sys2 === undefined && dia2 === undefined && time2 === undefined;
  if (sys === undefined && dia === undefined)
    return single && time === undefined;
  if (!validPair(sys, dia)) return false;
  const first = minutes(time);
  if (single) return time === undefined || first !== undefined;
  return (
    validPair(sys2, dia2) &&
    first !== undefined &&
    minutes(time2) === (first + 1) % 1440
  );
}

export function meanPressure(v?: Vitals): { sys: number; dia: number } | null {
  if (!isValidVitals(v) || v.sys === undefined || v.dia === undefined)
    return null;
  return {
    sys: v.sys2 === undefined ? v.sys : (v.sys + v.sys2) / 2,
    dia: v.dia2 === undefined ? v.dia : (v.dia + v.dia2) / 2,
  };
}

export type BPObservation = {
  date: string;
  recordingId?: string;
  duration?: number;
  night: CardioNight;
  morning?: Vitals;
  evening?: Vitals;
  hr?: number;
  spo2?: number;
  pausesPerHour?: number | null;
  journal?: NightJournal;
};
export type BPAssociation = {
  mode: "rise" | "morning" | "insufficient";
  count: number;
  insights: string[];
};

const explicitHabit = (row: BPObservation, key: CheckInKey) => {
  if (!row.recordingId || row.journal?.recordingId !== row.recordingId)
    return undefined;
  const observation = observedCheckIn(
    row.recordingId,
    key,
    row.journal,
    row.journal.observationsV1,
  );
  return observation.source === "explicit-check-in" &&
    typeof observation.value === "boolean"
    ? Number(observation.value)
    : undefined;
};
type Factor = [
  label: string,
  read: (row: BPObservation) => number | null | undefined,
  requiresExplicitDiary?: true,
];
const factors: Factor[] = [
  ["Jitter", (r) => r.night.acoustics?.jitterPct],
  ["Shimmer", (r) => r.night.acoustics?.shimmerPct],
  ["Спектральный наклон", (r) => r.night.acoustics?.tiltDb],
  ["Сдвиг спектра (MFCC)", (r) => r.night.mfccShift],
  [
    "Частота звуков, похожих на паузу",
    (r) =>
      r.pausesPerHour === undefined ? r.night.cyclesPerHour : r.pausesPerHour,
  ],
  ["Ночной пульс", (r) => r.hr],
  ["Ночная SpO₂", (r) => r.spo2],
  [
    "Вечерний пульс",
    (r) => (isValidVitals(r.evening) ? r.evening.hr : undefined),
  ],
  ["Алкоголь", (r) => explicitHabit(r, "alcohol"), true],
  ["Кофеин", (r) => explicitHabit(r, "caffeine"), true],
  ["Никотин", (r) => explicitHabit(r, "nicotine"), true],
  ["Поздний ужин", (r) => explicitHabit(r, "lateMeal"), true],
  ["Вечерняя тренировка", (r) => explicitHabit(r, "eveningExercise"), true],
];
const mean = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;
const dot = (x: number[], y: number[]) =>
  x.reduce((sum, v, i) => sum + v * y[i], 0);

function standardize(raw: (number | undefined | null)[], minimum: number) {
  const values = raw.filter(
    (v): v is number => typeof v === "number" && Number.isFinite(v),
  );
  if (values.length < minimum) return;
  const center = mean(values),
    sd = Math.sqrt(mean(values.map((x) => (x - center) ** 2)));
  if (sd < 1e-6) return;
  // Пропуски получают среднее по наблюдаемым ночам (ноль после стандартизации).
  return {
    x: raw.map((v) =>
      typeof v === "number" && Number.isFinite(v) ? (v - center) / sd : 0,
    ),
    count: values.length,
  };
}

// Ridge с центрированными откликами. Два правых столбца для верхнего и нижнего давления.
// Добавка λ = n к диагонали делает матрицу положительно определённой.
function ridge(columns: number[][], targets: number[][]) {
  const centered = targets.map((ys) => {
    const m = mean(ys);
    return ys.map((y) => y - m);
  });
  const matrix = columns.map((x, i) => [
    ...columns.map((z, j) => dot(x, z) + (i === j ? x.length : 0)),
    ...centered.map((y) => dot(x, y)),
  ]);
  for (let i = 0; i < columns.length; i++) {
    const pivot = matrix[i][i];
    for (let k = i; k < matrix[i].length; k++) matrix[i][k] /= pivot;
    for (let j = 0; j < columns.length; j++) {
      if (i === j) continue;
      const scale = matrix[j][i];
      for (let k = i; k < matrix[i].length; k++)
        matrix[j][k] -= scale * matrix[i][k];
    }
  }
  return matrix.map((row) => row.slice(-2));
}

type Reading = BPObservation & {
  am: { sys: number; dia: number };
  pm: ReturnType<typeof meanPressure>;
  amTime?: number;
  pmTime?: number;
};

function closeTime(a?: number, b?: number) {
  if (a === undefined || b === undefined) return a === b;
  const delta = Math.abs(a - b);
  return Math.min(delta, 1440 - delta) <= 60;
}

// Пропуски сравниваем отдельно. Не приравниваем отсутствие отметки о препаратах к «нет».
function sameConditions(a: Reading, b: Reading, rise: boolean) {
  return (
    a.morning?.medication === b.morning?.medication &&
    a.evening?.medication === b.evening?.medication &&
    closeTime(a.amTime, b.amTime) &&
    (!rise || closeTime(a.pmTime, b.pmTime)) &&
    (a.duration === undefined || b.duration === undefined
      ? a.duration === b.duration
      : Math.abs(a.duration - b.duration) <= 3600)
  );
}

function comparable(rows: Reading[], rise: boolean) {
  // A central anchor alone can bridge nights two hours apart. Every retained
  // pair must satisfy the same tolerances. Deterministic greedy cohorts are
  // conservative; never widen the tolerances to increase the sample.
  const sorted = [...rows].sort((a, b) => a.date.localeCompare(b.date));
  let largest: Reading[] = [];
  for (const anchor of sorted) {
    const group = [anchor];
    for (const row of sorted) {
      if (row === anchor) continue;
      if (group.every((other) => sameConditions(row, other, rise)))
        group.push(row);
    }
    if (group.length > largest.length) largest = group;
    if (largest.length === rows.length) break;
  }
  return largest;
}

function completeContext(row: Reading, rise: boolean) {
  return (
    row.amTime !== undefined &&
    row.duration !== undefined &&
    row.morning?.medication !== undefined &&
    row.evening?.medication !== undefined &&
    (!rise || row.pmTime !== undefined)
  );
}
function fit(
  sample: Reading[],
  rise: boolean,
  candidates: typeof factors,
  minimum: number,
) {
  const features = candidates.flatMap(
    ([label, read, requiresExplicitDiary]) => {
      const raw = sample.map(read);
      // No mean-imputation of categorical diary responses. A mixed cohort can
      // still support measured continuous features, but not a habit comparison
      // unless every night in it has the explicit response.
      if (
        requiresExplicitDiary &&
        raw.some((value) => value !== 0 && value !== 1)
      )
        return [];
      const column = standardize(raw, minimum);
      return column ? [{ label, read, requiresExplicitDiary, ...column }] : [];
    },
  );
  const targets = (["sys", "dia"] as const).map((key) =>
    sample.map((row) => row.am[key] - (rise && row.pm ? row.pm[key] : 0)),
  );
  const weights = ridge(
    features.map((f) => f.x),
    targets,
  );
  return features.map((feature, i) => ({ ...feature, weights: weights[i] }));
}

export function correlateBP(rows: BPObservation[]): BPAssociation {
  const dates = new Map<string, Reading>();
  for (const row of rows) {
    const am = meanPressure(row.morning);
    if (
      !row.date ||
      !am ||
      (row.duration !== undefined &&
        (!Number.isFinite(row.duration) || row.duration <= 0))
    )
      continue;
    const pm = meanPressure(row.evening);
    if (!dates.has(row.date) || pm)
      dates.set(row.date, {
        ...row,
        am,
        pm,
        amTime: minutes(row.morning?.time),
        pmTime: minutes(row.evening?.time),
      });
  }
  const mornings = [...dates.values()];
  const pairs = comparable(
    mornings.filter((row) => row.pm),
    true,
  );
  const rise = pairs.length >= 5;
  const sample = rise ? pairs : comparable(mornings, false);
  if (sample.length < 5)
    return { mode: "insufficient", count: sample.length, insights: [] };

  const features = fit(sample, rise, factors, 5);
  const candidates: typeof factors = features.map(
    ({ label, read, requiresExplicitDiary }) => [
      label,
      read,
      requiresExplicitDiary,
    ],
  );
  const stable = features
    .map(({ label, count, weights }) => {
      const target = Math.abs(weights[0]) >= Math.abs(weights[1]) ? 0 : 1;
      return { label, count, target, coefficient: weights[target] };
    })
    .filter(({ coefficient }) => Math.abs(coefficient) >= 0.1);

  // Из пяти исходных измерений в контрольном расчёте могут остаться четыре.
  // Заново оцениваем средние и разброс без исключённой ночи.
  for (let i = 0; i < sample.length && stable.length; i++) {
    const reduced = fit(
      sample.filter((_, index) => index !== i),
      rise,
      candidates,
      4,
    );
    for (let j = stable.length - 1; j >= 0; j--) {
      const { label, target, coefficient } = stable[j];
      const check = reduced.find((f) => f.label === label)?.weights[target];
      if (
        check === undefined ||
        check * Math.sign(coefficient) <
          Math.max(0.1, Math.abs(coefficient) * 0.5) ||
        Math.abs(check) > Math.abs(coefficient) * 2
      )
        stable.splice(j, 1);
    }
  }
  const incomplete = sample.some((row) => !completeContext(row, rise));
  const insights = stable
    .map(({ label, count, target, coefficient }) => {
      const upper = target === 0;
      const direction = coefficient > 0 ? "положительная" : "отрицательная";
      const outcome = upper ? "верхнего" : "нижнего";
      const metric = rise
        ? "с изменением " + outcome + " давления за ночь"
        : "с уровнем " + outcome + " давления утром";
      return {
        strength: Math.abs(coefficient),
        text:
          label +
          " — " +
          direction +
          " связь " +
          metric +
          ". Ночей с данными — " +
          count +
          "." +
          (incomplete
            ? " Часть условий замеров не указана; сопоставимость не подтверждена."
            : ""),
      };
    })
    .sort((a, b) => b.strength - a.strength)
    .slice(0, 3)
    .map((item) => item.text);
  if (!insights.length)
    insights.push(
      "Пока не удалось выделить связь. Показываем только те связи, которые сохраняются при исключении любой одной ночи.",
    );
  return { mode: rise ? "rise" : "morning", count: sample.length, insights };
}
