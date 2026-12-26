import { cardioEpisodes } from "./cardio-acoustics";
import { hasContinuousAudioClock, type Recording } from "./recordings";
import {
  getValidRespiratoryAcousticEvents,
  getValidSnoreEvents,
  getValidSoundSamples,
} from "./sleep-insights";

const before = 30,
  after = 60,
  maxGap = 5;
type Series = Map<number, number>;
type ResponseWindow = {
  hr: number[];
  oxygen: number[];
  hrBase: number;
  oxygenBase: number;
  area: number;
  seconds: number;
  hrObservedBefore: number;
  hrObservedAfter: number;
  oxygenObservedBefore: number;
  oxygenObservedAfter: number;
  motionObserved: number | null;
};
const mean = (values: number[]) =>
  values.reduce((sum, value) => sum + value, 0) / values.length;

function readSeries(recording: Recording) {
  const hr: Series = new Map(),
    oxygen: Series = new Map(),
    motion: Series = new Map();
  const hrTimes = new Map<number, number>(),
    oxygenTimes = new Map<number, number>();
  for (const sample of recording.biometrics ?? []) {
    const second = Math.floor((sample.timestamp - recording.startedAt) / 1000);
    if (
      !Number.isSafeInteger(second) ||
      second < 0 ||
      second >= recording.duration
    )
      continue;
    const { heartRate, spo2, motion: movement } = sample;
    if (
      typeof heartRate === "number" &&
      heartRate >= 20 &&
      heartRate <= 250 &&
      sample.timestamp >= (hrTimes.get(second) ?? -Infinity)
    ) {
      hr.set(second, heartRate);
      hrTimes.set(second, sample.timestamp);
    }
    if (
      typeof spo2 === "number" &&
      spo2 >= 50 &&
      spo2 <= 100 &&
      sample.timestamp >= (oxygenTimes.get(second) ?? -Infinity)
    ) {
      oxygen.set(second, spo2);
      oxygenTimes.set(second, sample.timestamp);
    }
    if (typeof movement === "number" && Number.isFinite(movement))
      motion.set(second, Math.max(motion.get(second) ?? 0, Math.abs(movement)));
  }
  return { hr, oxygen, motion };
}

// Bounded nearest sample at the beginning, then previous sample. Never cross
// the pre/post boundary; retain direct-observation counts to disclose estimates.
function trace(series: Series, start: number, length: number) {
  const values: number[] = [];
  let last = -1,
    observed = 0;
  for (let i = 0; i < length; i++) {
    const value = series.get(start + i);
    if (value !== undefined) {
      if (last < 0) values.push(...Array<number>(i).fill(value));
      last = i;
      observed++;
      values.push(value);
    } else if (i - last >= maxGap) return null;
    else if (last >= 0) values.push(values[last]);
  }
  return { values, observed };
}

function measure(
  series: ReturnType<typeof readSeries>,
  start: number,
  end: number,
): ResponseWindow | null {
  const hrBefore = trace(series.hr, start, before),
    hrAfter = trace(series.hr, end - after, after);
  const oBefore = trace(series.oxygen, start, before),
    oAfter = trace(series.oxygen, end - after, after);
  if (!hrBefore || !hrAfter || !oBefore || !oAfter) return null;
  const hrBase = mean(hrBefore.values),
    oxygenBase = mean(oBefore.values);
  const drops = oAfter.values.map((value) => Math.max(0, oxygenBase - value));
  return {
    hr: [...hrBefore.values, ...hrAfter.values].map((value) => value - hrBase),
    oxygen: [...oBefore.values, ...oAfter.values].map(
      (value) => value - oxygenBase,
    ),
    hrBase,
    oxygenBase,
    area: drops.reduce((sum, d) => sum + d, 0),
    seconds: drops.filter((d) => d > 1e-8).length,
    hrObservedBefore: hrBefore.observed,
    hrObservedAfter: hrAfter.observed,
    oxygenObservedBefore: oBefore.observed,
    oxygenObservedAfter: oAfter.observed,
    motionObserved: null,
  };
}

function summarize(windows: ResponseWindow[]) {
  const average = (pick: (row: ResponseWindow) => number) =>
    windows.length ? mean(windows.map(pick)) : null;
  const percent = (pick: (row: ResponseWindow) => number, length: number) =>
    average((row) => (pick(row) * 100) / length);
  const motionWindows = windows.filter((row) => row.motionObserved !== null);
  return {
    count: windows.length,
    meanHrBefore: average((row) => row.hrBase),
    meanSpo2Before: average((row) => row.oxygenBase),
    meanHrDelta: average((row) => mean(row.hr.slice(before))),
    meanSpo2Delta: average((row) => mean(row.oxygen.slice(before))),
    meanArea: average((row) => row.area),
    meanSeconds: average((row) => row.seconds),
    observed: {
      hrBeforePercent: percent((row) => row.hrObservedBefore, before),
      hrAfterPercent: percent((row) => row.hrObservedAfter, after),
      spo2BeforePercent: percent((row) => row.oxygenObservedBefore, before),
      spo2AfterPercent: percent((row) => row.oxygenObservedAfter, after),
      motionPercent: motionWindows.length
        ? mean(
            motionWindows.map(
              (row) => (row.motionObserved! * 100) / (before + after),
            ),
          )
        : null,
    },
    curve: Array.from(
      { length: windows.length ? before + after : 0 },
      (_, i) => ({
        hr: mean(windows.map((row) => row.hr[i])),
        oxygen: mean(windows.map((row) => row.oxygen[i])),
      }),
    ),
  };
}

function lowerBound(sorted: number[], value: number, inclusive = false) {
  let left = 0,
    right = sorted.length;
  while (left < right) {
    const mid = Math.floor((left + right) / 2);
    if (sorted[mid] < value || (inclusive && sorted[mid] === value))
      left = mid + 1;
    else right = mid;
  }
  return left;
}

export function analyzeEventResponse(recording: Recording) {
  const episodes = cardioEpisodes(recording).filter(
    (episode) =>
      recording.bedroomMode !== "partner" || episode.speakerLabel === "user",
  );
  if (!hasContinuousAudioClock(recording)) {
    return {
      ...summarize([]),
      total: episodes.length,
      clockDiscontinuous: true,
      excluded: {
        edge: 0,
        overlap: 0,
        cuff: 0,
        sparse: 0,
        sync: episodes.length,
      },
      control: summarize([]),
    };
  }
  const snore = getValidSnoreEvents(recording);
  const respiratory = getValidRespiratoryAcousticEvents(recording);
  // A rhythm-cycle is a screening window, not a discrete neighbouring sound.
  // It still guards the quiet control from suspected respiratory activity.
  const discrete = [
    ...snore,
    ...respiratory.filter((e) => e.kind !== "rhythm-cycle"),
  ];
  const events = [...snore, ...respiratory];
  const starts = discrete.map((e) => e.startSecond).sort((a, b) => a - b);
  const ends = discrete.map((e) => e.endSecond).sort((a, b) => a - b);
  const cuffs = (recording.abpm?.readings ?? [])
    .map((r) => (r.timestamp - recording.startedAt) / 1000)
    .filter(Number.isFinite)
    .sort((a, b) => a - b);
  const cuffClear = (start: number, end: number) => {
    const cuff = cuffs[lowerBound(cuffs, start - 60)];
    return cuff === undefined || cuff > end + 60;
  };
  const eventCount = (start: number, end: number) =>
    lowerBound(starts, end) - lowerBound(ends, start, true);
  const series = readSeries(recording),
    usable: ResponseWindow[] = [],
    controls: ResponseWindow[] = [];
  const excluded = { edge: 0, overlap: 0, cuff: 0, sparse: 0, sync: 0 };
  // Guard all acoustic events, including partner and excluded episodes, from
  // contaminating controls with pre-event or post-event measurements.
  const ranges = events
    .map((e) => ({
      start: Math.floor(e.startSecond) - before,
      end: Math.ceil(e.endSecond) + after,
    }))
    .sort((a, b) => a.start - b.start);
  const merged: typeof ranges = [];
  for (const range of ranges) {
    const last = merged.at(-1);
    if (last && last.end >= range.start)
      last.end = Math.max(last.end, range.end);
    else merged.push(range);
  }
  for (const episode of episodes) {
    const start = Math.floor(episode.startSecond) - before,
      end = Math.ceil(episode.endSecond) + after;
    if (start < 0 || end > recording.duration) {
      excluded.edge++;
      continue;
    }
    if (!cuffClear(start, end)) {
      excluded.cuff++;
      continue;
    }
    if (eventCount(start, end) !== 1) {
      excluded.overlap++;
      continue;
    }
    const window = measure(series, start, end);
    if (!window) {
      excluded.sparse++;
      continue;
    }
    usable.push(window);
  }
  if (usable.length && series.motion.size) {
    const levels = recording.cardioRms
      ? null
      : new Map(getValidSoundSamples(recording).map((s) => [s.second, s.rms]));
    // Consecutive measured quiet seconds, microphone-relative -40 dBFS.
    const seconds = recording.cardioRms?.keys() ?? levels?.keys() ?? [];
    let quiet = 0,
      range = 0,
      previous = -1;
    for (const second of seconds) {
      if (second >= recording.duration) break;
      if (!Number.isSafeInteger(second)) continue;
      if (second !== previous + 1) quiet = 0;
      previous = second;
      while (range < merged.length && merged[range].end <= second) range++;
      const level = recording.cardioRms?.[second] ?? levels?.get(second);
      if (
        (merged[range] && merged[range].start <= second) ||
        level === undefined ||
        !(level >= 0 && level <= 0.01)
      ) {
        quiet = 0;
        continue;
      }
      quiet++;
      if (quiet < before + after) continue;
      const end = second + 1,
        start = end - before - after;
      if (end > recording.duration || !cuffClear(start, end)) continue;
      const movement = trace(series.motion, start, before + after);
      if (!movement || movement.values.some((value) => value !== 0)) continue;
      const control = measure(series, start, end);
      if (control) {
        controls.push({ ...control, motionObserved: movement.observed });
        quiet = 0;
      }
    }
  }
  return {
    ...summarize(usable),
    total: episodes.length,
    clockDiscontinuous: false,
    excluded,
    control: summarize(controls),
  };
}
