/** Display only: timestamps remain Unix epoch milliseconds from the selected
 * recording. A display zone is not the source/device's measurement zone. */
export function healthDeviceClock(
  displayZone?: string,
  precision: "minute" | "second" = "minute",
) {
  try {
    const zone =
      displayZone ?? Intl.DateTimeFormat().resolvedOptions().timeZone;
    if (!zone) throw new Error("Unavailable display zone");
    const formatter = new Intl.DateTimeFormat("ru-RU", {
      timeZone: zone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: precision === "second" ? "2-digit" : undefined,
      hourCycle: "h23",
      timeZoneName: "longOffset",
    });
    const resolved = formatter.resolvedOptions();
    if (resolved.timeZoneName !== "longOffset" || !resolved.timeZone)
      throw new Error("Unavailable display offset");
    return {
      label: `Время устройства: ${resolved.timeZone}. Часовой пояс источника не определяется.`,
      format: (ms: number) => formatter.format(ms),
    };
  } catch {
    // Older WebViews can lack an IANA zone or explicit DST offsets. Use a
    // clearly labeled UTC fallback, never an unlabeled local/source clock.
    return {
      label:
        "Время: UTC (часовой пояс устройства недоступен). Часовой пояс источника не определяется.",
      format: (ms: number) =>
        `${new Date(ms)
          .toISOString()
          .slice(0, precision === "second" ? 19 : 16)
          .replace("T", ", ")} UTC`,
    };
  }
}
