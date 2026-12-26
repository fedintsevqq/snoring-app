import {
  SLEEP_DEVICE_OPTIONS,
  type NightJournal,
  type Recording,
  type SnoreEvent,
} from "./recordings";
import {
  getValidSoundSamples,
  getValidSnoreEvents,
  getValidRespiratoryAcousticEvents,
} from "./sleep-insights";

export function speakerLabelText(label: SnoreEvent["speakerLabel"]) {
  switch (label) {
    case "user":
      return "Мои (по профилю или выбору)";
    case "likely_user":
      return "Вероятно мои";
    case "partner":
      return "Партнёр (предположительно)";
    default:
      return "Не определено";
  }
}

export function filterSpeakerEvents(
  events: SnoreEvent[],
  filter: "all" | "mine" | "partner" | "unknown",
) {
  return events.filter((event) => {
    if (filter === "all") return true;
    if (filter === "mine")
      return (
        event.speakerLabel === "user" || event.speakerLabel === "likely_user"
      );
    if (filter === "partner") return event.speakerLabel === "partner";
    return !event.speakerLabel || event.speakerLabel === "unknown";
  });
}

const csvCell = (value: string | number | boolean) => {
  let text = String(value);
  if (/^[\u0000-\u0020]*[=+\-@]/.test(text)) text = `'${text}`;
  return `"${text.replaceAll('"', '""')}"`;
};

const formatCsvDate = (time: number) => {
  if (!Number.isFinite(time)) return "";
  const date = new Date(time);
  return Number.isNaN(date.getTime()) ? "" : date.toISOString();
};
const clampSignal = (value: number) => Math.max(0, Math.min(1, value));
const nonnegativeInteger = (value: number) =>
  Number.isFinite(value) && value > 0 ? Math.round(value) : 0;
const journalFlag = (value: boolean | undefined) =>
  value === undefined ? "" : value ? "yes" : "no";

export function buildNightReportCsv(
  recordings: Recording[],
  journals: Record<string, NightJournal>,
) {
  const header = [
    "started_at_iso",
    "status",
    "duration_seconds",
    "audio_bytes",
    "mean_signal_rms",
    "peak_signal_rms",
    "sample_count",
    "alcohol_noted",
    "caffeine_noted",
    "late_meal_noted",
    "congestion_noted",
    "nicotine_noted",
    "evening_exercise_noted",
    "witnessed_breathing_pause_noted",
    "daytime_sleepiness_noted",
    "morning_headache_noted",
    "sleeping_position",
    "rested_rating",
    "gasping_or_choking_noted",
    "anti_snoring_devices_used",
    "bedroom_mode",
    "speaker_separation_status",
    "user_profile_or_confirmed_snore_events",
    "likely_user_snore_events",
    "partner_snore_events",
    "unknown_source_snore_events",
    "rhythm_model_available",
    "rhythm_cycle_acoustic_intervals",
    "rhythm_interpretation",
  ];
  const rows = recordings.map((recording) => {
    const journal = journals[recording.id];
    const validDuration =
      Number.isFinite(recording.duration) && recording.duration > 0
        ? recording.duration
        : 0;
    const samples = getValidSoundSamples({
      ...recording,
      duration: validDuration,
    });
    const meanRms = samples.length
      ? samples.reduce((sum, sample) => sum + clampSignal(sample.rms), 0) /
        samples.length
      : 0;
    const peakRms = samples.reduce(
      (peak, sample) => Math.max(peak, clampSignal(sample.peak)),
      0,
    );
    const usableSnoreEvents = getValidSnoreEvents(recording);
    const rhythmEvents = getValidRespiratoryAcousticEvents(recording).filter(
      (event) => event.kind === "rhythm-cycle",
    );
    const partnerMode = recording.bedroomMode === "partner";
    return [
      formatCsvDate(recording.startedAt),
      recording.status,
      nonnegativeInteger(recording.duration),
      nonnegativeInteger(recording.size),
      meanRms.toFixed(6),
      peakRms.toFixed(6),
      samples.length,
      journalFlag(journal?.alcohol),
      journalFlag(journal?.caffeine),
      journalFlag(journal?.lateMeal),
      journalFlag(journal?.congestion),
      journalFlag(journal?.nicotine),
      journalFlag(journal?.eveningExercise),
      journalFlag(journal?.witnessedBreathingPause),
      journalFlag(journal?.daytimeSleepiness),
      journalFlag(journal?.morningHeadache),
      journal?.position ?? "unknown",
      Number.isInteger(journal?.rested) &&
      journal!.rested >= 1 &&
      journal!.rested <= 5
        ? journal!.rested
        : "",
      journalFlag(journal?.gaspingOrChoking),
      journal?.devicesUsed === undefined
        ? ""
        : SLEEP_DEVICE_OPTIONS.filter((device) =>
            journal.devicesUsed!.includes(device.id),
          )
            .map((device) => device.label)
            .join("; ") || "none",
      recording.bedroomMode ?? "unknown",
      recording.bedroomDiarizationStatus ?? "unknown",
      partnerMode
        ? usableSnoreEvents.filter((event) => event.speakerLabel === "user")
            .length
        : "",
      partnerMode
        ? usableSnoreEvents.filter(
            (event) => event.speakerLabel === "likely_user",
          ).length
        : "",
      partnerMode
        ? usableSnoreEvents.filter((event) => event.speakerLabel === "partner")
            .length
        : "",
      partnerMode
        ? filterSpeakerEvents(usableSnoreEvents, "unknown").length
        : "",
      rhythmEvents.length > 0
        ? "yes"
        : journalFlag(recording.rhythmModelAvailable),
      recording.rhythmModelAvailable === true || rhythmEvents.length > 0
        ? rhythmEvents.length
        : "",
      "experimental 60-second acoustic rhythm screening; not apnea diagnosis or proof of breathing cessation",
    ];
  });
  return [header, ...rows]
    .map((row) => row.map(csvCell).join(","))
    .join("\r\n");
}
