import type { AlarmSettings, AppSettings } from "@/lib/recordings";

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

export function settingsForMcp(settings: AppSettings) {
  const alarm = { ...settings.alarm };
  delete alarm.customAudioData;
  return { ...settings, alarm };
}

export async function startForMcp(start: () => Promise<boolean>) {
  if (!(await start())) throw new Error("Не удалось начать запись.");
  return { starting: true, status: "recording" };
}

export function stopForMcp(stop: () => boolean) {
  if (!stop()) throw new Error("Нет активной записи для остановки.");
  return { stopping: true };
}
