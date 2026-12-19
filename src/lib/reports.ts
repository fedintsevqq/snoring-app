import type { NightJournal, Recording } from "./recordings";

const csvCell = (value: string | number | boolean) => {
  let text = String(value);
  if (/^[\u0000-\u0020]*[=+\-@]/.test(text)) text = `'${text}`;
  return `"${text.replaceAll('"', '""')}"`;
};

const formatCsvDate = (time: number) =>
  Number.isFinite(time) ? new Date(time).toISOString() : "";
const clampSignal = (value: number) =>
  Number.isFinite(value) ? Math.max(0, Math.min(1, value)) : 0;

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
  ];
  const rows = recordings.map((recording) => {
    const journal = journals[recording.id];
    const samples = recording.samples ?? [];
    const meanRms = samples.length
      ? samples.reduce((sum, sample) => sum + clampSignal(sample.rms), 0) /
        samples.length
      : 0;
    const peakRms = samples.reduce(
      (peak, sample) => Math.max(peak, clampSignal(sample.peak)),
      0,
    );
    return [
      formatCsvDate(recording.startedAt),
      recording.status,
      Math.max(0, Math.round(recording.duration)),
      Math.max(0, Math.round(recording.size)),
      meanRms.toFixed(6),
      peakRms.toFixed(6),
      samples.length,
      journal?.alcohol ? "yes" : "no",
      journal?.caffeine ? "yes" : "no",
      journal?.lateMeal ? "yes" : "no",
      journal?.congestion ? "yes" : "no",
    ];
  });
  return [header, ...rows]
    .map((row) => row.map(csvCell).join(","))
    .join("\r\n");
}
