import type { Recording, SoundSample } from "./recordings";

const validSamples = (samples: SoundSample[]) =>
  samples.filter(
    (sample) =>
      Number.isFinite(sample.rms) &&
      sample.rms >= 0 &&
      Number.isFinite(sample.peak) &&
      sample.peak >= 0,
  );

/** Microphone-relative dBFS, not calibrated sound-pressure level (dB SPL). */
export function toRelativeDbfs(amplitude: number): number | null {
  if (!Number.isFinite(amplitude) || amplitude < 0) return null;
  if (amplitude === 0) return -100;
  return Math.max(-100, Math.min(0, 20 * Math.log10(amplitude)));
}

export type NightAudioMetrics = {
  eventCount: number;
  estimatedEventMinutes: number;
  eventsPerHour: number | null;
  averageSignalDbfs: number | null;
  peakSignalDbfs: number | null;
  averageCandidateEventDbfs: number | null;
  peakCandidateEventDbfs: number | null;
  meanModelScore: number | null;
  candidateSnoreSharePercent: number | null;
  analysisCoveragePercent: number | null;
};

export function getNightAudioMetrics(recording: Recording): NightAudioMetrics {
  const events = (recording.snoreEvents ?? []).filter(
    (event) =>
      Number.isFinite(event.startSecond) &&
      Number.isFinite(event.endSecond) &&
      event.endSecond >= event.startSecond,
  );
  const samples = validSamples(recording.samples ?? []);
  const levels = samples
    .map((sample) => toRelativeDbfs(sample.rms))
    .filter((value): value is number => value !== null);
  const eventSamples = samples.filter((sample) =>
    events.some(
      (event) =>
        sample.second >= event.startSecond - 10 &&
        sample.second <= event.endSecond + 10,
    ),
  );
  const eventLevels = eventSamples
    .map((sample) => toRelativeDbfs(sample.rms))
    .filter((value): value is number => value !== null);
  const scores = events
    .map((event) => event.score)
    .filter((score) => Number.isFinite(score) && score >= 0);
  const hours = recording.duration > 0 ? recording.duration / 3600 : 0;
  const intervals = events
    .map((event) => ({
      start: Math.max(0, event.startSecond),
      end: Math.min(recording.duration, event.endSecond),
    }))
    .filter((event) => event.end > event.start)
    .sort((a, b) => a.start - b.start);
  let totalEventSeconds = 0;
  let intervalStart: number | null = null;
  let intervalEnd = 0;
  for (const interval of intervals) {
    if (intervalStart === null) {
      intervalStart = interval.start;
      intervalEnd = interval.end;
    } else if (interval.start <= intervalEnd) {
      intervalEnd = Math.max(intervalEnd, interval.end);
    } else {
      totalEventSeconds += intervalEnd - intervalStart;
      intervalStart = interval.start;
      intervalEnd = interval.end;
    }
  }
  if (intervalStart !== null) totalEventSeconds += intervalEnd - intervalStart;
  return {
    eventCount: events.length,
    estimatedEventMinutes: totalEventSeconds / 60,
    eventsPerHour: hours ? events.length / hours : null,
    averageSignalDbfs: levels.length
      ? levels.reduce((total, value) => total + value, 0) / levels.length
      : null,
    peakSignalDbfs: samples.length
      ? toRelativeDbfs(Math.max(...samples.map((sample) => sample.peak)))
      : null,
    averageCandidateEventDbfs: eventLevels.length
      ? eventLevels.reduce((total, value) => total + value, 0) /
        eventLevels.length
      : null,
    peakCandidateEventDbfs: eventSamples.length
      ? toRelativeDbfs(Math.max(...eventSamples.map((sample) => sample.peak)))
      : null,
    meanModelScore: scores.length
      ? scores.reduce((total, score) => total + score, 0) / scores.length
      : null,
    candidateSnoreSharePercent: hours
      ? Math.max(
          0,
          Math.min(100, (totalEventSeconds / recording.duration) * 100),
        )
      : null,
    analysisCoveragePercent:
      recording.snoreAnalysisCoverage === undefined
        ? null
        : Math.max(0, Math.min(100, recording.snoreAnalysisCoverage * 100)),
  };
}

export function ageInYears(birthDate: string, now = new Date()): number | null {
  const birth = new Date(`${birthDate}T00:00:00`);
  if (!birthDate || Number.isNaN(birth.getTime()) || birth > now) return null;
  let age = now.getFullYear() - birth.getFullYear();
  const birthdayPending =
    now.getMonth() < birth.getMonth() ||
    (now.getMonth() === birth.getMonth() && now.getDate() < birth.getDate());
  if (birthdayPending) age -= 1;
  return age;
}

export function calculateBmi(
  weightKg: number | null,
  heightCm: number | null,
): number | null {
  if (
    weightKg === null ||
    heightCm === null ||
    !Number.isFinite(weightKg) ||
    !Number.isFinite(heightCm) ||
    weightKg <= 0 ||
    heightCm <= 0
  )
    return null;
  const heightM = heightCm / 100;
  return weightKg / (heightM * heightM);
}

export function canUseAcousticWakeWindow(
  wakeWindowMinutes: number,
  recordingActive: boolean,
  audioMeterAvailable: boolean,
): boolean {
  return (
    Number.isFinite(wakeWindowMinutes) &&
    wakeWindowMinutes > 0 &&
    recordingActive &&
    audioMeterAvailable
  );
}

export function chooseQuietWakeDelay(
  currentLevel: number,
  quietForSeconds: number,
  requiredQuietSeconds = 90,
): boolean {
  return (
    Number.isFinite(currentLevel) &&
    currentLevel >= 0 &&
    currentLevel <= 0.025 &&
    quietForSeconds >= requiredQuietSeconds
  );
}
