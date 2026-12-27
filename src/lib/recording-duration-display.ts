/** Keep short test recordings visible instead of rounding them to zero hours. */
export function recordingDurationMetric(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return "—";
  if (seconds === 0) return "0 с";
  const rounded = Math.max(1, Math.round(seconds));
  if (rounded < 60) return `${rounded} с`;
  if (rounded < 3600) {
    const minutes = Math.floor(rounded / 60);
    const remainder = rounded % 60;
    return `${minutes} мин${remainder ? ` ${remainder} с` : ""}`;
  }
  return `${(seconds / 3600).toFixed(1)} ч`;
}
