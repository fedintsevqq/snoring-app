import {
  correlateBP,
  isValidVitals,
  type BPObservation,
} from "./bp-correlation";
import {
  cardioEpisodes,
  summarizeCardioNight,
  type CardioNight,
} from "./cardio-acoustics";
import { sessionBiometricsProvider } from "./chronosense";
import {
  hasContinuousAudioClock,
  type NightJournal,
  type Recording,
  type SnoreEvent,
} from "./recordings";
import { median } from "./rhythm-detection";
import { getValidRespiratoryAcousticEvents } from "./sleep-insights";
import { observedCheckIn } from "./morning-check-in";
import { snoreAnalysisAttribution } from "./snore-analysis-attribution";

export type CardioRow = BPObservation & {
  recording: Recording;
  snorePerHour: number | null;
  pausesPerHour: number | null;
  jitterBaseline: number | null;
  tiltBaseline: number | null;
  episodes: SnoreEvent[];
};

function localDate(date: Date) {
  return [
    date.getFullYear(),
    String(date.getMonth() + 1).padStart(2, "0"),
    String(date.getDate()).padStart(2, "0"),
  ].join("-");
}

// Дубли одной даты не должны повышать вес этой ночи в регрессии и личной норме.
export function onePerDate(rows: CardioRow[]): CardioRow[] {
  const chosen = new Map<string, CardioRow>();
  for (const row of rows) {
    const old = chosen.get(row.date);
    const hasBP = row.morning?.sys !== undefined;
    if (
      !old ||
      (hasBP !== (old.morning?.sys !== undefined)
        ? hasBP
        : row.recording.duration > old.recording.duration ||
          (row.recording.duration === old.recording.duration &&
            row.recording.startedAt > old.recording.startedAt))
    )
      chosen.set(row.date, row);
  }
  return [...chosen.values()];
}

function nightMeans(recording: Recording) {
  if (!hasContinuousAudioClock(recording))
    return { hr: undefined, spo2: undefined };
  const end = recording.startedAt + recording.duration * 1000;
  let pulse = 0,
    saturation = 0,
    pulseCount = 0,
    saturationCount = 0;
  for (const sample of sessionBiometricsProvider.getBiometrics(recording)) {
    if (!(sample.timestamp >= recording.startedAt && sample.timestamp < end))
      continue;
    const { heartRate, spo2 } = sample;
    if (heartRate !== undefined && heartRate >= 20 && heartRate <= 250) {
      pulse += heartRate;
      pulseCount++;
    }
    if (spo2 !== undefined && spo2 >= 50 && spo2 <= 100) {
      saturation += spo2;
      saturationCount++;
    }
  }
  return {
    hr: pulseCount ? pulse / pulseCount : undefined,
    spo2: saturationCount ? saturation / saturationCount : undefined,
  };
}

function baseline(history: CardioNight[], key: "jitterPct" | "tiltDb") {
  const values = history.flatMap((n) => n.acoustics?.[key] ?? []);
  return values.length >= 3 ? median(values) : null;
}

function hasKnownAnalysisCoverage(recording: Recording): boolean {
  const coverage = recording.snoreAnalysisCoverage;
  return (
    recording.snoreAnalysisStatus === "ready" &&
    !recording.recoveryPending &&
    hasContinuousAudioClock(recording) &&
    typeof coverage === "number" &&
    Number.isFinite(coverage) &&
    coverage >= 0.95 &&
    coverage <= 1
  );
}
function calmBaselineKey(recording: Recording): string | undefined {
  const version = recording.snoreAnalysisModelVersion;
  if (
    !hasKnownAnalysisCoverage(recording) ||
    recording.bedroomMode !== "solo" ||
    !version ||
    snoreAnalysisAttribution(version, true).family === "unknown" ||
    !Array.isArray(recording.snoreEvents) ||
    recording.snoreEvents.some((e) => e.model !== version)
  )
    return undefined;
  return version;
}
function isCalm({ journal, recording, night, pausesPerHour }: CardioRow) {
  if (!journal || journal.recordingId !== recording.id) return false;
  const rested = observedCheckIn(
    recording.id,
    "rested",
    journal,
    journal.observationsV1,
  );
  const gasping = observedCheckIn(
    recording.id,
    "gaspingOrChoking",
    journal,
    journal.observationsV1,
  ).value;
  const pause = observedCheckIn(
    recording.id,
    "witnessedBreathingPause",
    journal,
    journal.observationsV1,
  ).value;
  // Unknown is not a negative answer and cannot establish a calm baseline.
  return (
    rested.source === "explicit-check-in" &&
    typeof rested.value === "number" &&
    rested.value >= 4 &&
    gasping === false &&
    pause === false &&
    pausesPerHour === 0 &&
    night.cycles === 0 &&
    night.cyclesPerHour === 0 &&
    night.index !== null
  );
}

function summarize(
  recording: Recording,
  date: string,
  journal: NightJournal | undefined,
  calm: CardioNight[],
): CardioRow {
  // Шум манжеты исключаем только в расчёте. Исходные метки остаются для прослушивания.
  const outsideCuff = (event: { startSecond: number; endSecond: number }) =>
    !recording.abpm?.readings.some(({ timestamp }) => {
      const second = (timestamp - recording.startedAt) / 1000;
      return second >= event.startSecond - 60 && second <= event.endSecond + 60;
    });
  const clockContinuous = hasContinuousAudioClock(recording);
  const acousticRecording =
    recording.abpm && clockContinuous
      ? {
          ...recording,
          snoreEvents: recording.snoreEvents?.filter(outsideCuff),
          respiratoryAcousticEvents:
            recording.respiratoryAcousticEvents?.filter(outsideCuff),
        }
      : recording;
  const episodes = cardioEpisodes(acousticRecording).sort(
    (a, b) => b.score - a.score,
  );
  const usableMarkers =
    clockContinuous &&
    recording.snoreAnalysisStatus !== "incomplete" &&
    recording.snoreAnalysisStatus !== "unavailable" &&
    (recording.snoreAnalysisCoverage === undefined ||
      (recording.snoreAnalysisCoverage >= 0.95 &&
        recording.snoreAnalysisCoverage <= 1)) &&
    (episodes.length > 0 ||
      (recording.snoreAnalysisStatus === "ready" &&
        recording.bedroomMode !== "partner"));
  const usableRates = usableMarkers && hasKnownAnalysisCoverage(recording);
  // Legacy marked episodes can retain their measured descriptors. Unverified
  // analysis coverage cannot establish a full-recording pause/cycle count.
  const night = summarizeCardioNight(
    {
      ...acousticRecording,
      ...(!usableMarkers ? { snoreEvents: [] } : {}),
      ...(!usableRates ? { samples: [], cardioRms: [] } : {}),
    },
    calm,
  );
  // Одно 60-секундное окно ритма может содержать несколько звуков или ни одной
  // паузы. Учитываем только явные переходы или циклы с измеренной тишиной.
  const transitions =
    recording.bedroomMode === "partner"
      ? 0
      : getValidRespiratoryAcousticEvents(acousticRecording).filter(
          (e) => e.kind === "pause-like-transition",
        ).length;
  const hours = recording.duration / 3600;
  return {
    date,
    recording,
    recordingId: recording.id,
    duration: recording.duration,
    journal,
    episodes: usableMarkers ? episodes : [],
    night,
    morning: isValidVitals(journal?.morningVitals)
      ? journal.morningVitals
      : undefined,
    evening: isValidVitals(journal?.eveningVitals)
      ? journal.eveningVitals
      : undefined,
    snorePerHour: usableRates ? episodes.length / hours : null,
    pausesPerHour: !usableRates
      ? null
      : transitions
        ? transitions / hours
        : night.cyclesPerHour,
    jitterBaseline: baseline(calm, "jitterPct"),
    tiltBaseline: baseline(calm, "tiltDb"),
    ...nightMeans(recording),
  };
}

export function buildCardioHistory(
  recordings: Recording[],
  journals: Record<string, NightJournal>,
) {
  const dates = new Map<string, Recording[]>();
  for (const recording of recordings) {
    const start = new Date(recording.startedAt);
    if (
      recording.status !== "ready" ||
      !Number.isFinite(start.getTime()) ||
      !Number.isFinite(recording.duration) ||
      recording.duration <= 0
    )
      continue;
    const day = localDate(start);
    const group = dates.get(day) ?? [];
    group.push(recording);
    dates.set(day, group);
  }
  const rows: CardioRow[] = [],
    calm = new Map<string, CardioNight[]>();
  for (const date of [...dates.keys()].sort()) {
    // Сначала считаем всю дату. Ни текущая, ни последующие ночи не попадут в её норму.
    const group = dates
      .get(date)!
      .sort((a, b) => a.startedAt - b.startedAt)
      .map((recording) => {
        const key = calmBaselineKey(recording);
        const journal =
          journals[recording.id]?.recordingId === recording.id
            ? journals[recording.id]
            : undefined;
        return summarize(
          recording,
          date,
          journal,
          key ? (calm.get(key) ?? []) : [],
        );
      });
    rows.push(...group);
    const [representative] = onePerDate(group);
    const key = calmBaselineKey(representative.recording);
    if (key && isCalm(representative)) {
      const history = calm.get(key) ?? [];
      history.push(representative.night);
      calm.set(key, history);
    }
  }
  rows.reverse();
  return { rows, ...correlateBP(onePerDate(rows)) };
}
