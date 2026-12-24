import type { AlarmSettings } from "@/lib/recordings";

export function summarizeAlarmForMcp(alarm: AlarmSettings) {
  const enabledExtraSchedules = (alarm.extraSchedules ?? []).filter(
    (schedule) => schedule.enabled,
  ).length;

  return {
    enabled: alarm.enabled,
    activeScheduleCount: (alarm.enabled ? 1 : 0) + enabledExtraSchedules,
    sound: alarm.sound,
    hasCustomSound: Boolean(alarm.customAudioData),
  };
}
