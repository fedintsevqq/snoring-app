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
import {
  observedCheckIn,
  type CheckInKey,
  type Observation,
} from "./morning-check-in";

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
const journalFlag = (value: boolean | undefined | null) =>
  typeof value !== "boolean" ? "" : value ? "yes" : "no";
const diaryFields = [
  ["alcohol_noted", "alcohol"],
  ["caffeine_noted", "caffeine"],
  ["late_meal_noted", "lateMeal"],
  ["congestion_noted", "congestion"],
  ["nicotine_noted", "nicotine"],
  ["evening_exercise_noted", "eveningExercise"],
  ["witnessed_breathing_pause_noted", "witnessedBreathingPause"],
  ["daytime_sleepiness_noted", "daytimeSleepiness"],
  ["morning_headache_noted", "morningHeadache"],
  ["rested_rating", "rested"],
  ["gasping_or_choking_noted", "gaspingOrChoking"],
] as const satisfies readonly (readonly [string, CheckInKey])[];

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
    // Append provenance columns; preserve positional compatibility of all
    // existing fields. Explicit unknown and an unasked question are both blank
    // values, with different evidence sources.
    ...diaryFields.map(([column]) => column + "_source"),
    "anti_snoring_devices_used_source",
  ];
  const rows = recordings.map((recording) => {
    const journal =
      journals[recording.id]?.recordingId === recording.id
        ? journals[recording.id]
        : undefined;
    const observations = Object.fromEntries(
      diaryFields.map(([, key]) => [
        key,
        observedCheckIn(recording.id, key, journal, journal?.observationsV1),
      ]),
    ) as Record<CheckInKey, Observation>;
    const diaryFlag = (key: CheckInKey) => {
      const value = observations[key].value;
      return journalFlag(typeof value === "boolean" ? value : null);
    };
    const rested = observations.rested.value;
    const devices = Array.isArray(journal?.devicesUsed)
      ? SLEEP_DEVICE_OPTIONS.filter((device) =>
          journal.devicesUsed!.includes(device.id),
        )
          .map((device) => device.label)
          .join("; ")
      : "";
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
      diaryFlag("alcohol"),
      diaryFlag("caffeine"),
      diaryFlag("lateMeal"),
      diaryFlag("congestion"),
      diaryFlag("nicotine"),
      diaryFlag("eveningExercise"),
      diaryFlag("witnessedBreathingPause"),
      diaryFlag("daytimeSleepiness"),
      diaryFlag("morningHeadache"),
      journal?.position ?? "unknown",
      typeof rested === "number" ? rested : "",
      diaryFlag("gaspingOrChoking"),
      devices,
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
      ...diaryFields.map(([, key]) => observations[key].source),
      devices ? "recorded-selection" : "unknown",
    ];
  });
  return [header, ...rows]
    .map((row) => row.map(csvCell).join(","))
    .join("\r\n");
}
