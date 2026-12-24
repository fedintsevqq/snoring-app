import type { NightJournal, Recording, RecordingStatus } from "./recordings";

export type HistoryStatus = RecordingStatus | "all";
export type HistoryRange = "all" | 7 | 30 | 90;

export function filterRecordingHistory(
  recordings: Recording[],
  journals: Record<string, NightJournal>,
  options: {
    search: string;
    range: HistoryRange;
    status: HistoryStatus;
    now: number;
  },
): Recording[] {
  const query = options.search.trim().toLocaleLowerCase("ru-RU");
  const cutoff =
    options.range === "all" ? 0 : options.now - options.range * 86_400_000;
  return recordings.filter((recording) => {
    if (options.status !== "all" && recording.status !== options.status)
      return false;
    if (cutoff && recording.startedAt < cutoff) return false;
    if (!query) return true;
    const date = new Date(recording.startedAt);
    const dateLong = Number.isNaN(date.getTime())
      ? "Дата неизвестна"
      : new Intl.DateTimeFormat("ru-RU", {
          weekday: "long",
          day: "numeric",
          month: "long",
          year: "numeric",
        }).format(date);
    const dateShort = Number.isNaN(date.getTime())
      ? "—"
      : new Intl.DateTimeFormat("ru-RU", {
          day: "numeric",
          month: "short",
        }).format(date);
    return [dateLong, dateShort, journals[recording.id]?.note ?? ""]
      .join(" ")
      .toLocaleLowerCase("ru-RU")
      .includes(query);
  });
}
