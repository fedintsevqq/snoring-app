import {
  SLEEP_DEVICE_OPTIONS,
  type NightJournal,
  type Recording,
  type RespiratoryAcousticEvent,
  type SleepDeviceId,
  type SnoreEvent,
  type SoundSample,
} from "./recordings";
import {
  observedCheckIn,
  type CheckInKey,
  type Observation,
  type Rating,
} from "./morning-check-in";

export function getValidSoundSamples(recording: Recording): SoundSample[] {
  const duration =
    Number.isFinite(recording.duration) && recording.duration > 0
      ? recording.duration
      : 0;
  const samplesBySecond = new Map<number, SoundSample>();
  for (const sample of recording.samples ?? []) {
    if (
      duration > 0 &&
      Number.isFinite(sample.second) &&
      sample.second >= 0 &&
      sample.second < duration &&
      Number.isFinite(sample.rms) &&
      sample.rms >= 0 &&
      sample.rms <= 1 &&
      Number.isFinite(sample.peak) &&
      sample.peak >= 0 &&
      sample.peak <= 1
    )
      samplesBySecond.set(sample.second, sample);
  }
  return [...samplesBySecond.values()].sort(
    (left, right) => left.second - right.second,
  );
}

/** Microphone-relative dBFS, not calibrated sound-pressure level (dB SPL). */
export function toRelativeDbfs(amplitude: number): number | null {
  if (!Number.isFinite(amplitude) || amplitude < 0) return null;
  if (amplitude === 0) return -100;
  return Math.max(-100, Math.min(0, 20 * Math.log10(amplitude)));
}

const isValidCandidateEvent = (event: SnoreEvent, duration: number) =>
  duration > 0 &&
  Number.isFinite(event.startSecond) &&
  Number.isFinite(event.endSecond) &&
  Number.isFinite(event.score) &&
  event.score >= 0 &&
  event.score <= 1 &&
  event.endSecond > event.startSecond &&
  event.endSecond > 0 &&
  event.startSecond < duration;

export function getValidSnoreEvents(recording: Recording): SnoreEvent[] {
  const duration =
    Number.isFinite(recording.duration) && recording.duration > 0
      ? recording.duration
      : 0;
  const eventsById = new Map<string, SnoreEvent>();
  for (const event of recording.snoreEvents ?? []) {
    if (!isValidCandidateEvent(event, duration)) continue;
    const clipped = {
      ...event,
      startSecond: Math.max(0, event.startSecond),
      endSecond: Math.min(event.endSecond, duration),
    };
    if (clipped.endSecond <= clipped.startSecond) continue;
    const previous = eventsById.get(event.id);
    const userReview = clipped.userReview ?? previous?.userReview;
    const userNote = clipped.userNote ?? previous?.userNote;
    eventsById.set(event.id, {
      ...clipped,
      ...(userReview ? { userReview } : {}),
      ...(userNote ? { userNote } : {}),
    });
  }
  return [...eventsById.values()].sort(
    (left, right) => left.startSecond - right.startSecond,
  );
}

export function getValidRespiratoryAcousticEvents(
  recording: Recording,
): RespiratoryAcousticEvent[] {
  const duration =
    Number.isFinite(recording.duration) && recording.duration > 0
      ? recording.duration
      : 0;
  if (!duration) return [];
  return (recording.respiratoryAcousticEvents ?? [])
    .filter(
      (event) =>
        Number.isFinite(event.startSecond) &&
        event.startSecond >= 0 &&
        Number.isFinite(event.endSecond) &&
        event.endSecond > event.startSecond &&
        event.startSecond < duration &&
        Number.isFinite(event.score) &&
        event.score >= 0 &&
        event.score <= 1 &&
        (event.kind === "pause-like-transition" ||
          event.kind === "gasp-like-sound" ||
          event.kind === "other-respiratory-pattern" ||
          event.kind === "rhythm-cycle"),
    )
    .map((event) => ({
      ...event,
      endSecond: Math.min(duration, event.endSecond),
    }))
    .filter((event) => event.endSecond > event.startSecond)
    .sort((a, b) => a.startSecond - b.startSecond);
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
  const duration =
    Number.isFinite(recording.duration) && recording.duration > 0
      ? recording.duration
      : 0;
  const events = getValidSnoreEvents(recording);
  const samples = getValidSoundSamples(recording);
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
  const hours = duration / 3_600;
  const intervals = events
    .map((event) => ({
      start: Math.max(0, event.startSecond),
      end: Math.min(duration, event.endSecond),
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
      ? toRelativeDbfs(
          samples.reduce((peak, sample) => Math.max(peak, sample.peak), 0),
        )
      : null,
    averageCandidateEventDbfs: eventLevels.length
      ? eventLevels.reduce((total, value) => total + value, 0) /
        eventLevels.length
      : null,
    peakCandidateEventDbfs: eventSamples.length
      ? toRelativeDbfs(
          eventSamples.reduce((peak, sample) => Math.max(peak, sample.peak), 0),
        )
      : null,
    meanModelScore: scores.length
      ? scores.reduce((total, score) => total + score, 0) / scores.length
      : null,
    candidateSnoreSharePercent: hours
      ? Math.max(0, Math.min(100, (totalEventSeconds / duration) * 100))
      : null,
    analysisCoveragePercent: Number.isFinite(recording.snoreAnalysisCoverage)
      ? Math.max(0, Math.min(100, recording.snoreAnalysisCoverage! * 100))
      : null,
  };
}

export type CandidateSoundNight = {
  id: string;
  startedAt: number;
  eventCount: number;
  estimatedEventMinutes: number;
  partial: boolean;
};

export type CandidateSoundTrend = {
  analyzedNights: number;
  partialNights: number;
  eventCount: number;
  estimatedEventMinutes: number;
  timingBuckets: number[];
  nights: CandidateSoundNight[];
};

/** Aggregate model-marked sound events without implying a clinical result. */
export function getCandidateSoundTrend(
  recordings: Recording[],
): CandidateSoundTrend {
  const eligible = recordings.filter((recording) => {
    if (
      recording.status === "recording" ||
      !Number.isFinite(recording.duration) ||
      recording.duration <= 0
    )
      return false;
    const hasEvents = (recording.snoreEvents ?? []).some((event) =>
      isValidCandidateEvent(event, recording.duration),
    );
    const hasCoverage =
      Number.isFinite(recording.snoreAnalysisCoverage) &&
      recording.snoreAnalysisCoverage! > 0;
    if (recording.snoreAnalysisStatus === "ready")
      return (
        recording.snoreAnalysisCoverage === undefined ||
        hasCoverage ||
        hasEvents
      );
    if (recording.snoreAnalysisStatus === "incomplete")
      return hasCoverage || hasEvents;
    return !recording.snoreAnalysisStatus && hasEvents;
  });
  const timingBuckets = Array.from({ length: 9 }, () => 0);
  let eventCount = 0;
  let estimatedEventMinutes = 0;
  let partialNights = 0;
  const nights = eligible.map((recording) => {
    const duration = Number.isFinite(recording.duration)
      ? Math.max(0, recording.duration)
      : 0;
    const safeEvents = duration
      ? getValidSnoreEvents({ ...recording, duration })
      : [];
    const metrics = getNightAudioMetrics({
      ...recording,
      duration,
      snoreEvents: safeEvents,
    });
    for (const event of safeEvents) {
      const midpoint =
        (Math.max(0, event.startSecond) + Math.min(duration, event.endSecond)) /
        2;
      const elapsedHour = Math.floor(midpoint / 3_600);
      const timeBucket = Math.floor(elapsedHour / 3);
      if (
        event.endSecond > 0 &&
        midpoint >= 0 &&
        Number.isFinite(timeBucket) &&
        timeBucket >= 0
      )
        timingBuckets[Math.min(timeBucket, timingBuckets.length - 1)] += 1;
    }
    const partial =
      recording.status === "interrupted" ||
      recording.snoreAnalysisStatus === "incomplete" ||
      (recording.snoreAnalysisStatus === "ready" &&
        recording.snoreAnalysisCoverage !== undefined &&
        (!Number.isFinite(recording.snoreAnalysisCoverage) ||
          recording.snoreAnalysisCoverage < 0.95 ||
          recording.snoreAnalysisCoverage > 1));
    if (partial) partialNights += 1;
    eventCount += safeEvents.length;
    estimatedEventMinutes += metrics.estimatedEventMinutes;
    return {
      id: recording.id,
      startedAt: recording.startedAt,
      eventCount: safeEvents.length,
      estimatedEventMinutes: metrics.estimatedEventMinutes,
      partial,
    };
  });
  return {
    analyzedNights: eligible.length,
    partialNights,
    eventCount,
    estimatedEventMinutes,
    timingBuckets,
    nights,
  };
}

export type SleepDiaryDeviceSummary = {
  deviceId: SleepDeviceId | null;
  label: string;
  nights: number;
  averageRested: number | null;
  restedObservationCounts: ObservationCounts;
  fullyAnalyzedNights: number;
  candidateMarkersPerRecordedHour: number | null;
};

export type ObservationCounts = {
  explicit: number;
  legacy: number;
  unknown: number;
};
const BREATHING_CONCERN_KEYS = [
  "witnessedBreathingPause",
  "gaspingOrChoking",
  "daytimeSleepiness",
] as const;
const SYMPTOM_KEYS = [...BREATHING_CONCERN_KEYS, "morningHeadache"] as const;
const diaryObservation = (
  recordingId: string,
  key: CheckInKey,
  journal?: NightJournal,
) => observedCheckIn(recordingId, key, journal, journal?.observationsV1);
function observationCounts(rows: readonly Observation[]): ObservationCounts {
  const counts = { explicit: 0, legacy: 0, unknown: 0 };
  for (const obs of rows) {
    if (obs.value === null) counts.unknown++;
    else if (obs.source === "explicit-check-in") counts.explicit++;
    else if (obs.source === "legacy-nondefault") counts.legacy++;
    else counts.unknown++;
  }
  return counts;
}
export type SleepDiaryAnalytics = {
  journalNights: number;
  averageRested: number | null;
  restedObservationCounts: ObservationCounts;
  symptomObservationCounts: ObservationCounts;
  breathingConcernKnownNights: number;
  deviceUnknownNights: number;
  symptomNights: {
    witnessedBreathingPause: number;
    gaspingOrChoking: number;
    daytimeSleepiness: number;
    morningHeadache: number;
  };
  nightsWithBreathingConcern: number;
  deviceSummaries: SleepDiaryDeviceSummary[];
};

/**
 * Summarizes self-reported diary context. Audio rates use only ready analyses
 * with at least 95% coverage; these remain model markers, not diagnoses.
 */
export function getSleepDiaryAnalytics(
  recordings: Recording[],
  journals: Record<string, NightJournal>,
): SleepDiaryAnalytics {
  const entries = recordings
    .filter(
      (recording) =>
        recording.status !== "recording" &&
        Number.isFinite(recording.duration) &&
        recording.duration > 0 &&
        journals[recording.id]?.recordingId === recording.id,
    )
    .map((recording) => {
      const journal = journals[recording.id];
      const rested = diaryObservation(recording.id, "rested", journal);
      const symptoms = Object.fromEntries(
        SYMPTOM_KEYS.map((key) => [
          key,
          diaryObservation(recording.id, key, journal),
        ]),
      ) as Record<(typeof SYMPTOM_KEYS)[number], Observation>;
      const devices = (journal.devicesUsed ?? []).filter((device) =>
        SLEEP_DEVICE_OPTIONS.some((option) => option.id === device),
      );
      return { recording, journal, rested, symptoms, devices };
    });
  const average = (values: number[]) =>
    values.length
      ? values.reduce((sum, value) => sum + value, 0) / values.length
      : null;
  const positive = (entry: (typeof entries)[number]) =>
    BREATHING_CONCERN_KEYS.some((key) => entry.symptoms[key].value === true);
  // A positive explicit or legacy observation counts. A negative night is
  // ascertainable only when every question in the unchanged triad was answered no.
  const knownConcern = (entry: (typeof entries)[number]) =>
    positive(entry) ||
    BREATHING_CONCERN_KEYS.every((key) => entry.symptoms[key].value === false);
  const symptomNights = Object.fromEntries(
    SYMPTOM_KEYS.map((key) => [
      key,
      entries.filter((entry) => entry.symptoms[key].value === true).length,
    ]),
  ) as SleepDiaryAnalytics["symptomNights"];
  // Empty device arrays were persisted by the blank journal template; they
  // cannot establish a deliberate "no device" response. Retain the null row
  // for old consumers, but never count it as a selected device.
  const deviceSummaries: SleepDiaryDeviceSummary[] = [
    ...SLEEP_DEVICE_OPTIONS.map(({ id, label }) => ({ deviceId: id, label })),
    { deviceId: null, label: "Сведения об устройстве отсутствуют" },
  ].map(({ deviceId, label }) => {
    const group = entries.filter(
      (entry) => deviceId !== null && entry.devices.includes(deviceId),
    );
    const rested = group
      .map((entry) => entry.rested.value)
      .filter((value): value is Rating => typeof value === "number");
    const analyzed = group.filter(
      ({ recording }) =>
        recording.status === "ready" &&
        Number.isFinite(recording.snoreAnalysisCoverage) &&
        recording.snoreAnalysisCoverage! >= 0.95 &&
        recording.snoreAnalysisCoverage! <= 1,
    );
    const recordedHours = analyzed.reduce(
      (sum, { recording }) => sum + recording.duration / 3_600,
      0,
    );
    const candidateMarkers = analyzed.reduce(
      (sum, { recording }) => sum + getValidSnoreEvents(recording).length,
      0,
    );
    return {
      deviceId,
      label,
      nights: group.length,
      averageRested: average(rested),
      restedObservationCounts: observationCounts(
        group.map((entry) => entry.rested),
      ),
      fullyAnalyzedNights: analyzed.length,
      candidateMarkersPerRecordedHour:
        recordedHours > 0 ? candidateMarkers / recordedHours : null,
    };
  });
  return {
    journalNights: entries.length,
    averageRested: average(
      entries
        .map((entry) => entry.rested.value)
        .filter((value): value is Rating => typeof value === "number"),
    ),
    restedObservationCounts: observationCounts(
      entries.map((entry) => entry.rested),
    ),
    symptomObservationCounts: observationCounts(
      entries.flatMap((entry) => Object.values(entry.symptoms)),
    ),
    breathingConcernKnownNights: entries.filter(knownConcern).length,
    deviceUnknownNights: entries.filter((entry) => entry.devices.length === 0)
      .length,
    symptomNights,
    nightsWithBreathingConcern: entries.filter(positive).length,
    deviceSummaries,
  };
}

export type ReviewedSnoreTrend = {
  rangeDays: number;
  currentReviewedNights: number;
  previousReviewedNights: number;
  currentAnalyzedNights: number;
  currentModelMarkedNights: number;
  currentUnreviewedNights: number;
  currentConfirmedMarkersPerRecordedHour: number | null;
  previousConfirmedMarkersPerRecordedHour: number | null;
  change: "higher" | "lower" | "same" | "insufficient";
  nightsWithBreathingConcern: number;
};

/**
 * Compares only high-coverage nights where the user reviewed every candidate
 * sound. This is a personal review trend, not a validated measure of snoring.
 */
export function getReviewedSnoreTrend(
  recordings: Recording[],
  journals: Record<string, NightJournal>,
  now: number,
  rangeDays: 7 | 14 | 30 | 90,
): ReviewedSnoreTrend {
  const periodStart = now - rangeDays * 86_400_000;
  const currentRecordings = recordings.filter(
    (recording) =>
      recording.startedAt >= periodStart && recording.startedAt <= now,
  );
  const previousRecordings = recordings.filter(
    (recording) =>
      recording.startedAt >= periodStart - rangeDays * 86_400_000 &&
      recording.startedAt < periodStart,
  );
  const summarize = (periodRecordings: Recording[]) => {
    const analyzed = periodRecordings.filter(
      (recording) =>
        recording.status === "ready" &&
        Number.isFinite(recording.duration) &&
        recording.duration > 0 &&
        Number.isFinite(recording.snoreAnalysisCoverage) &&
        recording.snoreAnalysisCoverage! >= 0.95 &&
        recording.snoreAnalysisCoverage! <= 1,
    );
    const marked = analyzed
      .map((recording) => ({
        recording,
        events: getValidSnoreEvents(recording),
      }))
      .filter(({ events }) => events.length > 0);
    const reviewed = marked.filter(({ events }) =>
      events.every((event) => event.userReview !== undefined),
    );
    const recordedHours = reviewed.reduce(
      (sum, { recording }) => sum + recording.duration / 3_600,
      0,
    );
    const confirmedMarkers = reviewed.reduce(
      (sum, { events }) =>
        sum +
        events.filter((event) => event.userReview === "sounds_like_snore")
          .length,
      0,
    );
    return {
      analyzedNights: analyzed.length,
      markedNights: marked.length,
      reviewedNights: reviewed.length,
      unreviewedNights: marked.length - reviewed.length,
      confirmedMarkersPerRecordedHour:
        recordedHours > 0 ? confirmedMarkers / recordedHours : null,
    };
  };
  const current = summarize(currentRecordings);
  const previous = summarize(previousRecordings);
  const change =
    current.reviewedNights < 2 || previous.reviewedNights < 2
      ? "insufficient"
      : current.confirmedMarkersPerRecordedHour! >
          previous.confirmedMarkersPerRecordedHour!
        ? "higher"
        : current.confirmedMarkersPerRecordedHour! <
            previous.confirmedMarkersPerRecordedHour!
          ? "lower"
          : "same";
  const nightsWithBreathingConcern = currentRecordings.filter((recording) => {
    const journal = journals[recording.id];
    return (
      recording.status !== "recording" &&
      BREATHING_CONCERN_KEYS.some(
        (key) => diaryObservation(recording.id, key, journal).value === true,
      )
    );
  }).length;
  return {
    rangeDays,
    currentReviewedNights: current.reviewedNights,
    previousReviewedNights: previous.reviewedNights,
    currentAnalyzedNights: current.analyzedNights,
    currentModelMarkedNights: current.markedNights,
    currentUnreviewedNights: current.unreviewedNights,
    currentConfirmedMarkersPerRecordedHour:
      current.confirmedMarkersPerRecordedHour,
    previousConfirmedMarkersPerRecordedHour:
      previous.confirmedMarkersPerRecordedHour,
    change,
    nightsWithBreathingConcern,
  };
}

export function ageInYears(birthDate: string, now = new Date()): number | null {
  if (!Number.isFinite(now.getTime())) return null;
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(birthDate);
  if (!match) return null;
  const [, yearText, monthText, dayText] = match;
  const year = Number(yearText);
  const month = Number(monthText);
  const day = Number(dayText);
  const birth = new Date(year, month - 1, day);
  if (
    birth.getFullYear() !== year ||
    birth.getMonth() !== month - 1 ||
    birth.getDate() !== day ||
    birth > now
  )
    return null;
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
  const bmi = weightKg / (heightM * heightM);
  return Number.isFinite(bmi) ? bmi : null;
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
    Number.isFinite(quietForSeconds) &&
    quietForSeconds >= 0 &&
    Number.isFinite(requiredQuietSeconds) &&
    requiredQuietSeconds > 0 &&
    quietForSeconds >= requiredQuietSeconds
  );
}
