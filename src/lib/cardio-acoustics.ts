import type { Recording, SnoreEvent } from "./recordings";
import { median } from "./rhythm-detection";
import {
  getValidSoundSamples,
  getValidSnoreEvents,
  getValidRespiratoryAcousticEvents,
} from "./sleep-insights";

import { isCardioAcoustics, type CardioAcoustics } from "./cardio-values";
export { isCardioAcoustics, type CardioAcoustics } from "./cardio-values";
const N = 1024,
  rate = 16000,
  bands = 26;
const hann = Float64Array.from(
  { length: N },
  (_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (N - 1)),
);
const melPositions = Float64Array.from(
  { length: N / 2 + 1 },
  (_, i) =>
    ((bands + 1) * Math.log1p((i * rate) / N / 700)) /
    Math.log1p(rate / 2 / 700),
);
const dct = Array.from({ length: 13 }, (_, k) =>
  Float64Array.from(
    { length: bands },
    (_, i) =>
      Math.sqrt(2 / bands) * Math.cos((Math.PI * (k + 1) * (i + 0.5)) / bands),
  ),
);

// Прямое БПФ с окном Ханна. Спектр мощности остаётся в первой половине массива.
function spectrum(frame: Float64Array, re: Float64Array, im: Float64Array) {
  im.fill(0);
  for (let i = 0, j = 0; i < N; i++) {
    re[j] = frame[i] * hann[i];
    let bit = N >> 1;
    while (j & bit) {
      j ^= bit;
      bit >>= 1;
    }
    j ^= bit;
  }
  for (let width = 2; width <= N; width *= 2) {
    const cos = Math.cos((-2 * Math.PI) / width),
      sin = Math.sin((-2 * Math.PI) / width);
    for (let start = 0; start < N; start += width) {
      let c = 1,
        s = 0;
      for (let a = start; a < start + width / 2; a++) {
        const b = a + width / 2,
          x = c * re[b] - s * im[b],
          y = s * re[b] + c * im[b];
        re[b] = re[a] - x;
        im[b] = im[a] - y;
        re[a] += x;
        im[a] += y;
        const next = c * cos - s * sin;
        s = c * sin + s * cos;
        c = next;
      }
    }
  }
  for (let i = 0; i <= N / 2; i++) re[i] = re[i] ** 2 + im[i] ** 2;
}

function relativeVariation(values: number[]) {
  let total = 0,
    diff = 0;
  for (let i = 0; i < values.length; i++) {
    total += values[i];
    if (i) diff += Math.abs(values[i] - values[i - 1]);
  }
  return (100 * diff * values.length) / ((values.length - 1) * total);
}

// Нормированная автокорреляция с шагом в два отсчёта, 50–400 Гц.
// Первый сильный пик уменьшает риск выбора кратного периода.
function periodicity(frame: Float64Array) {
  const r = new Float64Array(162);
  let best = 0;
  for (let lag = 19; lag <= 161; lag++) {
    let xy = 0,
      xx = 0,
      yy = 0;
    for (let i = 2 * lag; i < N; i += 2) {
      const x = frame[i],
        y = frame[i - 2 * lag];
      xy += x * y;
      xx += x * x;
      yy += y * y;
    }
    r[lag] = xy / Math.sqrt(xx * yy || 1);
    if (lag >= 20 && lag <= 160) best = Math.max(best, r[lag]);
  }
  for (let lag = 20; lag <= 160; lag++) {
    const peak = r[lag],
      left = r[lag - 1],
      right = r[lag + 1];
    if (peak < Math.max(0.55, best * 0.9) || peak <= left || peak < right)
      continue;
    const shift = (right - left) / (2 * (2 * peak - left - right));
    const correlation = Math.min(0.999999, peak + (shift * (right - left)) / 4);
    const period = 2 * (lag + shift);
    // От пика отступаем к восходящему пересечению среднего. Размах и период
    // измеряем в пределах одного цикла, чтобы не смешать соседние амплитуды.
    const intervals: number[] = [],
      amplitudes: number[] = [];
    let previous = -1;
    for (let from = 1, to = Math.floor(period); to < N - 1;) {
      let p = from;
      for (let i = from + 1; i <= to; i++) if (frame[i] > frame[p]) p = i;
      if (frame[p] <= 0 || frame[p] <= frame[p - 1] || frame[p] < frame[p + 1])
        break;
      from = Math.round(p + 0.75 * period);
      to = Math.round(p + 1.25 * period);
      let edge = p;
      while (edge > 0 && frame[edge] > 0) edge--;
      if (frame[edge] > 0) continue;
      const time = edge - frame[edge] / (frame[edge + 1] - frame[edge]);
      if (previous >= 0) {
        const interval = time - previous;
        if (interval < 0.7 * period || interval > 1.3 * period) break;
        let high = -Infinity,
          low = Infinity;
        for (let i = Math.ceil(previous); i < time; i++) {
          low = Math.min(low, frame[i]);
          high = Math.max(high, frame[i]);
        }
        if (high <= low) break;
        intervals.push(interval);
        amplitudes.push(high - low);
      }
      previous = time;
    }
    if (intervals.length >= 3)
      return {
        jitter: relativeVariation(intervals),
        shimmer: relativeVariation(amplitudes),
        hnr: 10 * Math.log10(correlation / (1 - correlation)),
      };
  }
}

export function analyzeCardioAcoustics(
  samples: Float32Array,
): CardioAcoustics | null {
  if (samples.length < N) return null;
  // Ограничиваем стоимость для длинных окон, берём до 20 самых громких кадров.
  const frames: { start: number; mean: number; energy: number }[] = [];
  for (let start = 0; start + N <= samples.length; start += N) {
    let sum = 0,
      power = 0;
    for (let i = start; i < start + N; i++) {
      sum += samples[i];
      power += samples[i] ** 2;
    }
    if (!Number.isFinite(power)) return null;
    const mean = sum / N,
      energy = power / N - mean ** 2;
    if (energy > 1e-10) frames.push({ start, mean, energy });
  }
  if (!frames.length) return null;
  frames.sort((a, b) => b.energy - a.energy);
  const frame = new Float64Array(N),
    re = new Float64Array(N),
    im = new Float64Array(N),
    mel = new Float64Array(bands);
  const mfcc = Array<number>(13).fill(0);
  const jitters: number[] = [],
    shimmers: number[] = [],
    hnrs: number[] = [];
  let low = 0,
    high = 0,
    count = 0;
  for (const { start, mean, energy } of frames.slice(0, 20)) {
    if (energy < frames[0].energy * 0.01) break;
    count++;
    for (let i = 0; i < N; i++) frame[i] = samples[start + i] - mean;
    spectrum(frame, re, im);
    let pitchPower = 0;
    for (let i = 3; i <= 26; i++) pitchPower += re[i];
    const periodic =
      pitchPower > energy * N * N * 0.0001 ? periodicity(frame) : undefined;
    if (periodic) {
      jitters.push(periodic.jitter);
      shimmers.push(periodic.shimmer);
      hnrs.push(periodic.hnr);
    }
    mel.fill(0);
    for (let i = 1; i < N / 2; i++) {
      const hz = (i * rate) / N;
      if (hz >= 80 && hz <= 250) low += re[i];
      if (hz >= 500 && hz <= 2000) high += re[i];
      const m = melPositions[i],
        j = Math.floor(m);
      if (j > 0) mel[j - 1] += re[i] * (1 - m + j);
      if (j < bands) mel[j] += re[i] * (m - j);
    }
    for (let i = 0; i < bands; i++) {
      const logPower = Math.log(Math.max(mel[i], energy * 1e-8));
      for (let k = 0; k < 13; k++) mfcc[k] += logPower * dct[k][i];
    }
  }
  const reliable = hnrs.length >= Math.ceil(count / 3);
  const floor = Math.max(low, high, 1e-10) * 1e-12;
  return {
    jitterPct: reliable ? median(jitters) : null,
    shimmerPct: reliable ? median(shimmers) : null,
    hnrDb: reliable ? median(hnrs) : null,
    tiltDb: 10 * Math.log10((low + floor) / (high + floor)),
    mfcc: mfcc.map((x) => x / count),
  };
}

export type CardioNight = {
  acoustics: CardioAcoustics | null;
  cycles: number | null;
  confirmedCycles: number | null;
  cyclesPerHour: number | null;
  index: number | null;
  baseline: number | null;
  delta: number | null;
  mfccShift: number | null;
};

function middle(values: (number | null)[]) {
  const available = values.filter(
    (x): x is number => x !== null && Number.isFinite(x),
  );
  return available.length ? median(available) : null;
}
function aggregate(events: CardioAcoustics[]): CardioAcoustics | null {
  if (!events.length) return null;
  return {
    jitterPct: middle(events.map((a) => a.jitterPct)),
    shimmerPct: middle(events.map((a) => a.shimmerPct)),
    hnrDb: middle(events.map((a) => a.hnrDb)),
    tiltDb: median(events.map((a) => a.tiltDb)),
    mfcc: events[0].mfcc.map((_, i) => median(events.map((a) => a.mfcc[i]))),
  };
}

function countCycles(
  recording: Recording,
  events: ReturnType<typeof getValidSnoreEvents>,
) {
  const unavailable = {
    cycles: null,
    confirmedCycles: null,
    cyclesPerHour: null,
  };
  if (events.length < 2 || recording.duration < 10) return unavailable;
  // График истории хранит значения раз в 10 секунд. Не интерполируем их
  // через паузу. Для новых ночей доступны полные секунды из AudioWorklet.
  const rms = recording.cardioRms;
  const fallback = rms
    ? undefined
    : new Map(
        getValidSoundSamples(recording)
          .filter((s) => Number.isSafeInteger(s.second))
          .map((s) => [s.second, s.rms]),
      );
  const levelAt = (second: number) => {
    const level = rms ? rms[second] : fallback?.get(second);
    return level !== undefined &&
      Number.isFinite(level) &&
      level >= 0 &&
      level <= 1
      ? level
      : undefined;
  };
  const coverage = (rms?.length ?? fallback?.size ?? 0) / recording.duration;
  if (coverage < 0.8) return unavailable;
  let gaps = false;
  const rhythm = getValidRespiratoryAcousticEvents(recording).filter(
    (e) => e.kind === "rhythm-cycle",
  );
  let cycles = 0,
    confirmedCycles = 0,
    series = 0,
    marker = 0;
  for (let i = 0; i < events.length; i++) {
    const current = events[i],
      next = events[i + 1];
    if (!next) break;
    series++;
    const gap = next.startSecond - current.endSecond;
    if (gap < 10) continue;
    // Детектор может объединить несколько соседних окон храпа в один эпизод.
    const sequence =
      series >= 2 || current.endSecond - current.startSecond >= 8;
    series = 0;
    if (!sequence || gap > 45) continue;
    // Do not infer a quiet interval over a cuff inflation or across a removed event.
    if (
      recording.abpm?.readings.some(({ timestamp }) => {
        const second = (timestamp - recording.startedAt) / 1000;
        return (
          second >= current.endSecond - 60 && second <= next.startSecond + 60
        );
      })
    ) {
      gaps = true;
      continue;
    }
    const start = Math.ceil(current.endSecond),
      end = Math.floor(next.startSecond);
    let quietMax = 0;
    if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end))
      return unavailable;
    for (let j = start; j < end; j++) {
      const level = levelAt(j);
      if (level === undefined) {
        gaps = true;
        quietMax = Infinity;
        break;
      }
      quietMax = Math.max(quietMax, level);
    }
    if (levelAt(start - 1) === undefined || levelAt(end) === undefined) {
      gaps = true;
      continue;
    }
    const before = Math.max(...[1, 2, 3].map((d) => levelAt(start - d) ?? 0));
    const after = Math.max(levelAt(end) ?? 0, levelAt(end + 1) ?? 0);
    // Пропуски не считаем тишиной. После неё ждём скачок хотя бы на 12 дБ.
    if (before <= 2 * quietMax || after <= 4 * quietMax || after < 0.7 * before)
      continue;
    cycles++;
    while (
      marker < rhythm.length &&
      rhythm[marker].endSecond < next.startSecond
    )
      marker++;
    if (
      marker < rhythm.length &&
      rhythm[marker].startSecond <= current.endSecond
    )
      confirmedCycles++;
  }
  if (gaps && !cycles) return unavailable;
  return {
    cycles,
    confirmedCycles,
    cyclesPerHour: gaps ? null : (3600 * cycles) / recording.duration,
  };
}

export function cardioEpisodes(recording: Recording): SnoreEvent[] {
  return getValidSnoreEvents(recording).filter(
    (e) =>
      e.userReview !== "other_sound" &&
      (e.speakerLabel === "user" ||
        (recording.bedroomMode !== "partner" &&
          (!e.speakerLabel || e.speakerLabel === "likely_user"))),
  );
}

export function summarizeCardioNight(
  recording: Recording,
  previousCalm: CardioNight[] = [],
): CardioNight {
  const events = cardioEpisodes(recording);
  const acoustics = aggregate(
    events.map((e) => e.acoustics).filter(isCardioAcoustics),
  );
  const cycleData = countCycles(recording, events);
  const history = previousCalm.flatMap((n) =>
    n.index !== null ? [n.index] : [],
  );
  const baseline = history.length >= 3 ? median(history) : null;
  const profiles = previousCalm
    .map((n) => n.acoustics)
    .filter(isCardioAcoustics);
  const reference = profiles.length >= 3 ? aggregate(profiles) : null;
  const mfccShift =
    reference && acoustics
      ? Math.sqrt(
          acoustics.mfcc.reduce(
            (sum, x, i) => sum + (x - reference.mfcc[i]) ** 2,
            0,
          ) / 13,
        )
      : null;
  // Описательная шкала с равными весами. Точки насыщения условны, без клинических порогов.
  const factors: number[] = [];
  if (acoustics) {
    if (acoustics.jitterPct !== null) factors.push(acoustics.jitterPct / 10);
    if (acoustics.shimmerPct !== null) factors.push(acoustics.shimmerPct / 30);
    if (acoustics.hnrDb !== null) factors.push(1 - acoustics.hnrDb / 30);
  }
  if (cycleData.cyclesPerHour !== null)
    factors.push(cycleData.cyclesPerHour / 10);
  const index =
    factors.length >= 2
      ? Math.round(
          (100 *
            factors.reduce((sum, x) => sum + Math.max(0, Math.min(1, x)), 0)) /
            factors.length,
        )
      : null;
  return {
    acoustics,
    ...cycleData,
    index,
    baseline,
    delta: index !== null && baseline !== null ? index - baseline : null,
    mfccShift,
  };
}
