export const DAY_MINUTES = 24 * 60;
export const DIAL_RADIUS = 112;
export const DIAL_CENTER = 160;

export function clockMinute(time: string): number | null {
  if (!/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(time)) return null;
  const [hours, minutes] = time.split(":").map(Number);
  return hours * 60 + minutes;
}

export function wrapMinute(minutes: number) {
  return ((Math.round(minutes) % DAY_MINUTES) + DAY_MINUTES) % DAY_MINUTES;
}

export function clockTime(minutes: number): string {
  const minute = wrapMinute(minutes);
  return `${String(Math.floor(minute / 60)).padStart(2, "0")}:${String(minute % 60).padStart(2, "0")}`;
}

export function plannedDuration(bedtime: string, time: string): number | null {
  const bed = clockMinute(bedtime);
  const wake = clockMinute(time);
  return bed === null || wake === null ? null : wrapMinute(wake - bed);
}

export function shiftSchedule(bedtime: string, time: string, delta: number) {
  const bed = clockMinute(bedtime);
  const wake = clockMinute(time);
  if (bed === null || wake === null || !Number.isFinite(delta)) return null;
  return { bedtime: clockTime(bed + delta), time: clockTime(wake + delta) };
}

export function pointerClockMinute(
  x: number,
  y: number,
  cx: number,
  cy: number,
) {
  const dx = x - cx;
  const dy = y - cy;
  if (!Number.isFinite(dx) || !Number.isFinite(dy) || Math.hypot(dx, dy) < 8)
    return null;
  return wrapMinute((Math.atan2(dx, -dy) * DAY_MINUTES) / (Math.PI * 2));
}

export function dialDirection(minutes: number) {
  const angle = (minutes / DAY_MINUTES) * Math.PI * 2;
  return { x: Math.sin(angle), y: -Math.cos(angle) };
}

export function dialPoint(minutes: number, radius = DIAL_RADIUS) {
  const direction = dialDirection(minutes);
  return {
    x: DIAL_CENTER + radius * direction.x,
    y: DIAL_CENTER + radius * direction.y,
  };
}

export function sleepArc(bedtime: string, time: string) {
  const bed = clockMinute(bedtime);
  const wake = clockMinute(time);
  const duration = plannedDuration(bedtime, time);
  if (bed === null || wake === null || !duration) return null;
  const start = dialPoint(bed);
  const end = dialPoint(wake);
  return `M ${start.x} ${start.y} A ${DIAL_RADIUS} ${DIAL_RADIUS} 0 ${duration > DAY_MINUTES / 2 ? 1 : 0} 1 ${end.x} ${end.y}`;
}
