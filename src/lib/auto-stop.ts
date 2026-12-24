import type { AutoStopMode } from "./recordings";

export type AutoStopReason = "duration" | "time" | null;
export function nextLocalClockTarget(
  fromTimestamp: number,
  clock: string,
): number | null {
  const match = /^(\d{2}):(\d{2})$/.exec(clock);
  if (!Number.isFinite(fromTimestamp) || !match) return null;
  const hour = Number(match[1]);
  const minute = Number(match[2]);
  if (hour > 23 || minute > 59) return null;
  const target = new Date(fromTimestamp);
  target.setHours(hour, minute, 0, 0);
  if (target.getTime() <= fromTimestamp) target.setDate(target.getDate() + 1);
  return target.getTime();
}
export function evaluateAutoStop(args: {
  mode: AutoStopMode;
  elapsedSeconds: number;
  durationHours: number;
  now: number;
  targetTimestamp: number | null;
}): AutoStopReason {
  if (
    args.mode === "duration" &&
    Number.isFinite(args.elapsedSeconds) &&
    args.elapsedSeconds >= Math.max(1, args.durationHours) * 3_600
  )
    return "duration";
  if (
    (args.mode === "time" || args.mode === "alarm") &&
    args.targetTimestamp !== null &&
    Number.isFinite(args.now) &&
    args.now >= args.targetTimestamp
  )
    return "time";
  return null;
}
export function nextAlarmStopTarget(
  now: number,
  schedules: Array<{ enabled: boolean; time: string; repeatDays: number[] }>,
) {
  return (
    schedules
      .filter((schedule) => schedule.enabled)
      .map((schedule) =>
        nextReminderOccurrence(now, schedule.time, schedule.repeatDays),
      )
      .filter((target): target is number => target !== null)
      .sort((a, b) => a - b)[0] ?? null
  );
}

export function resolveNextAutoStopTarget(args: {
  mode: AutoStopMode;
  now: number;
  clock: string;
  primaryAlarm?: {
    enabled: boolean;
    stopRecordingAtAlarm: boolean;
    time: string;
    repeatDays: number[];
  };
  extraAlarms?: Array<{
    enabled: boolean;
    time: string;
    repeatDays: number[];
  }>;
}) {
  if (args.mode === "time") return nextLocalClockTarget(args.now, args.clock);
  if (args.mode !== "alarm") return null;
  return nextAlarmStopTarget(args.now, [
    ...(args.primaryAlarm?.enabled && args.primaryAlarm.stopRecordingAtAlarm
      ? [
          {
            enabled: true,
            time: args.primaryAlarm.time,
            repeatDays: args.primaryAlarm.repeatDays,
          },
        ]
      : []),
    ...(args.extraAlarms ?? []),
  ]);
}

export function localDayKey(timestamp: number) {
  const date = new Date(timestamp);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}
export function nextReminderOccurrence(
  now: number,
  clock: string,
  weekdays: number[],
  skippedDate?: string,
) {
  const match = /^(\d{2}):(\d{2})$/.exec(clock);
  if (!match || !Number.isFinite(now)) return null;
  const hour = Number(match[1]);
  const minute = Number(match[2]);
  if (hour > 23 || minute > 59) return null;
  const allowed = new Set(
    weekdays.filter((day) => Number.isInteger(day) && day >= 0 && day <= 6),
  );
  if (!allowed.size) return null;
  for (let offset = 0; offset < 8; offset++) {
    const candidate = new Date(now);
    candidate.setDate(candidate.getDate() + offset);
    candidate.setHours(hour, minute, 0, 0);
    if (
      candidate.getTime() <= now ||
      !allowed.has(candidate.getDay()) ||
      localDayKey(candidate.getTime()) === skippedDate
    )
      continue;
    return candidate.getTime();
  }
  return null;
}
