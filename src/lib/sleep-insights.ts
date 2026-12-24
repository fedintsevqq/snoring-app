import {
  hasJournalObservations,
  SLEEP_DEVICE_OPTIONS,
  type NightJournal,
  type Recording,
  type RespiratoryAcousticEvent,
  type SleepDeviceId,
  type SnoreEvent,
  type SoundSample,
} from "./recordings";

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
          event.kind === "other-respiratory-pattern"),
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

export type CandidateSoundRateComparison = {
  currentNights: number;
  previousNights: number;
  currentMarkersPerHour: number | null;
  previousMarkersPerHour: number | null;
  change: "higher" | "lower" | "same" | "insufficient";
};

/** Compare descriptive model-marker rates only with at least two ready, >=95%-coverage nights in each period. */
export function getCandidateSoundRateComparison(
  currentRecordings: Recording[],
  previousRecordings: Recording[],
): CandidateSoundRateComparison {
  const summarize = (recordings: Recording[]) => {
    const eligible = recordings.filter(
      (recording) =>
        recording.status === "ready" &&
        Number.isFinite(recording.duration) &&
        recording.duration > 0 &&
        Number.isFinite(recording.snoreAnalysisCoverage) &&
        recording.snoreAnalysisCoverage! >= 0.95 &&
        recording.snoreAnalysisCoverage! <= 1,
    );
    const hours = eligible.reduce(
      (sum, recording) => sum + recording.duration / 3_600,
      0,
    );
    const markers = eligible.reduce((sum, recording) => {
      const count = recording.snoreEventCount;
      const validCount =
        Number.isInteger(count) && count! >= 0
          ? count!
          : getValidSnoreEvents(recording).length;
      return sum + validCount;
    }, 0);
    return {
      nights: eligible.length,
      markersPerHour: hours > 0 ? markers / hours : null,
    };
  };
  const current = summarize(currentRecordings);
  const previous = summarize(previousRecordings);
  const enoughData = current.nights >= 2 && previous.nights >= 2;
  const change = !enoughData
    ? "insufficient"
    : current.markersPerHour! > previous.markersPerHour!
      ? "higher"
      : current.markersPerHour! < previous.markersPerHour!
        ? "lower"
        : "same";
  return {
    currentNights: current.nights,
    previousNights: previous.nights,
    currentMarkersPerHour: enoughData ? current.markersPerHour : null,
    previousMarkersPerHour: enoughData ? previous.markersPerHour : null,
    change,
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

export function formatCandidateSoundSummary(trend: CandidateSoundTrend) {
  if (trend.analyzedNights === 0)
    return { markerCount: "—", markedDuration: "—" };
  const seconds = trend.estimatedEventMinutes * 60;
  const decimal = (value: number) =>
    value.toLocaleString("ru-RU", {
      minimumFractionDigits: 1,
      maximumFractionDigits: 1,
    });
  return {
    markerCount: String(trend.eventCount),
    markedDuration:
      seconds < 60
        ? `${decimal(seconds)} с`
        : `${decimal(trend.estimatedEventMinutes)} мин`,
  };
}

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
    const hasEvents =
      (recording.snoreEventCount ?? 0) > 0 ||
      (recording.snoreEvents ?? []).some((event) =>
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
    if (recording.snoreEventTimingBuckets?.length === timingBuckets.length) {
      recording.snoreEventTimingBuckets.forEach((count, index) => {
        if (Number.isFinite(count) && count > 0) timingBuckets[index] += count;
      });
    } else {
      for (const event of safeEvents) {
        const midpoint =
          (Math.max(0, event.startSecond) +
            Math.min(duration, event.endSecond)) /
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
    const summarizedEventCount = recording.snoreEventCount ?? safeEvents.length;
    const summarizedEventMinutes =
      recording.snoreEventDurationSeconds === undefined
        ? metrics.estimatedEventMinutes
        : recording.snoreEventDurationSeconds / 60;
    eventCount += summarizedEventCount;
    estimatedEventMinutes += summarizedEventMinutes;
    return {
      id: recording.id,
      startedAt: recording.startedAt,
      eventCount: summarizedEventCount,
      estimatedEventMinutes: summarizedEventMinutes,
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
  fullyAnalyzedNights: number;
  candidateMarkersPerRecordedHour: number | null;
};

export type SleepDiaryAnalytics = {
  journalNights: number;
  averageRested: number | null;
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
        hasJournalObservations(journals[recording.id]),
    )
    .map((recording) => ({ recording, journal: journals[recording.id] }));
  const validRestEntries = entries.filter(
    ({ journal }) =>
      typeof journal.rested === "number" &&
      Number.isInteger(journal.rested) &&
      journal.rested >= 1 &&
      journal.rested <= 5,
  );
  const average = (values: number[]) =>
    values.length
      ? values.reduce((sum, value) => sum + value, 0) / values.length
      : null;
  const symptomNights = {
    witnessedBreathingPause: entries.filter(
      ({ journal }) => journal.witnessedBreathingPause === true,
    ).length,
    gaspingOrChoking: entries.filter(
      ({ journal }) => journal.gaspingOrChoking === true,
    ).length,
    daytimeSleepiness: entries.filter(
      ({ journal }) => journal.daytimeSleepiness === true,
    ).length,
    morningHeadache: entries.filter(
      ({ journal }) => journal.morningHeadache === true,
    ).length,
  };
  const deviceSummaries: SleepDiaryDeviceSummary[] = [
    ...SLEEP_DEVICE_OPTIONS.map(({ id, label }) => ({ deviceId: id, label })),
    { deviceId: null, label: "Без отмеченного устройства" },
  ].map(({ deviceId, label }) => {
    const group = entries.filter(({ journal }) =>
      deviceId === null
        ? journal.devicesUsed !== undefined && journal.devicesUsed.length === 0
        : (journal.devicesUsed ?? []).includes(deviceId),
    );
    const rested = group
      .map(({ journal }) => journal.rested)
      .filter(
        (value): value is number =>
          typeof value === "number" &&
          Number.isInteger(value) &&
          value >= 1 &&
          value <= 5,
      );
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
      (sum, { recording }) =>
        sum +
        (recording.snoreEventCount ?? getValidSnoreEvents(recording).length),
      0,
    );
    return {
      deviceId,
      label,
      nights: group.length,
      averageRested: average(rested),
      fullyAnalyzedNights: analyzed.length,
      candidateMarkersPerRecordedHour:
        recordedHours > 0 ? candidateMarkers / recordedHours : null,
    };
  });
  return {
    journalNights: entries.length,
    averageRested: average(
      validRestEntries.map(({ journal }) => journal.rested!),
    ),
    symptomNights,
    nightsWithBreathingConcern: entries.filter(
      ({ journal }) =>
        journal.witnessedBreathingPause === true ||
        journal.gaspingOrChoking === true ||
        journal.daytimeSleepiness === true,
    ).length,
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
  periodOverride?: { current: Recording[]; previous: Recording[] },
): ReviewedSnoreTrend {
  const periodStart = now - rangeDays * 86_400_000;
  const currentRecordings =
    periodOverride?.current ??
    recordings.filter(
      (recording) =>
        recording.startedAt >= periodStart && recording.startedAt <= now,
    );
  const previousRecordings =
    periodOverride?.previous ??
    recordings.filter(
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
      journal?.witnessedBreathingPause === true ||
      journal?.gaspingOrChoking === true ||
      journal?.daytimeSleepiness === true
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
