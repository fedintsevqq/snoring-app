import { invoke, isTauri } from "@tauri-apps/api/core";

const MODES = [
  "alarmKit",
  "legacyReminder",
  "androidExactAlarm",
  "unavailable",
] as const;
const AUTHORIZATIONS = [
  "notDetermined",
  "authorized",
  "denied",
  "insufficient",
  "unavailable",
] as const;
const STATES = [
  "idle",
  "scheduled",
  "reminderScheduled",
  "conflict",
  "failed",
  "permissionRequired",
  "cancelled",
  "unavailable",
] as const;
export type WakeAlarmMode = (typeof MODES)[number];
export type WakeAlarmAuthorization = (typeof AUTHORIZATIONS)[number];
export type WakeAlarmState = (typeof STATES)[number];
export type WakeAlarmRule = { id: string; time: string; repeatDays: number[] };
export type WakeAlarmStatus = {
  mode: WakeAlarmMode;
  authorization: WakeAlarmAuthorization;
  state: WakeAlarmState;
  pendingCount?: number;
};
export type WakeAlarmEntry = {
  id: string;
  time?: string;
  repeatDays?: number[];
  state: WakeAlarmState;
};
export type WakeAlarmList = WakeAlarmStatus & { alarms: WakeAlarmEntry[] };

const UUID = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
const TIME = /^(?:[01][0-9]|2[0-3]):[0-5][0-9]$/;
const validID = (value: unknown): value is string =>
  typeof value === "string" &&
  value.length === 36 &&
  UUID.test(value) &&
  value !== "00000000-0000-0000-0000-000000000000";
const validTime = (value: unknown): value is string =>
  typeof value === "string" && value.length === 5 && TIME.test(value);
const validDays = (value: unknown): value is number[] =>
  Array.isArray(value) &&
  value.length > 0 &&
  value.length <= 7 &&
  Array.from(value).every(
    (day) => Number.isInteger(day) && day >= 0 && day <= 6,
  ) &&
  new Set(value).size === value.length;
const record = (value: unknown): Record<string, unknown> | null =>
  value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
function oneOf<T extends string>(
  value: unknown,
  choices: readonly T[],
): value is T {
  return typeof value === "string" && choices.includes(value as T);
}
export function validWakeAlarmRule(value: unknown): value is WakeAlarmRule {
  const row = record(value);
  return (
    !!row &&
    validID(row.id) &&
    validTime(row.time) &&
    validDays(row.repeatDays) &&
    Object.keys(row).length === 3
  );
}
function unavailable(): WakeAlarmStatus {
  return {
    mode: "unavailable",
    authorization: "unavailable",
    state: "unavailable",
  };
}
function unknown(): WakeAlarmStatus {
  return { ...unavailable(), state: "failed" };
}
function compatibleState(
  mode: WakeAlarmMode,
  authorization: WakeAlarmAuthorization,
  state: WakeAlarmState,
): boolean {
  if (state === "failed") return true;
  if (mode === "unavailable")
    return state === "unavailable" && authorization === "unavailable";
  if (state === "unavailable") return false;
  if (state === "scheduled")
    return (
      authorization === "authorized" &&
      (mode === "alarmKit" || mode === "androidExactAlarm")
    );
  if (state === "reminderScheduled")
    return authorization === "authorized" && mode === "legacyReminder";
  if (state === "permissionRequired") return authorization !== "authorized";
  if (state === "cancelled") return true;
  return authorization === "authorized";
}
export function parseWakeAlarmStatus(value: unknown): WakeAlarmStatus | null {
  const row = record(value);
  if (
    !row ||
    !oneOf(row.mode, MODES) ||
    !oneOf(row.authorization, AUTHORIZATIONS) ||
    !oneOf(row.state, STATES) ||
    !compatibleState(row.mode, row.authorization, row.state)
  )
    return null;
  const { mode, authorization, state, pendingCount } = row;
  if (
    pendingCount !== undefined &&
    (typeof pendingCount !== "number" ||
      !Number.isSafeInteger(pendingCount) ||
      pendingCount < 0)
  )
    return null;
  if (
    (state === "scheduled" || state === "reminderScheduled") &&
    !(typeof pendingCount === "number" && pendingCount > 0)
  )
    return null;
  return {
    mode,
    authorization,
    state,
    ...(typeof pendingCount === "number" ? { pendingCount } : {}),
  };
}
export function parseWakeAlarmList(value: unknown): WakeAlarmList | null {
  const result = parseWakeAlarmStatus(value);
  const rows = record(value)?.alarms;
  if (!result || !Array.isArray(rows) || rows.length > 10000) return null;
  if (
    [
      "unavailable",
      "permissionRequired",
      "failed",
      "idle",
      "cancelled",
    ].includes(result.state) &&
    rows.length !== 0
  )
    return null;
  const alarms: WakeAlarmEntry[] = [];
  const ids = new Set<string>();
  for (const value of rows) {
    const row = record(value);
    if (
      !row ||
      !validID(row.id) ||
      ids.has(row.id) ||
      !oneOf(row.state, [
        "scheduled",
        "reminderScheduled",
        "conflict",
      ] as const) ||
      !compatibleState(result.mode, result.authorization, row.state)
    )
      return null;
    if (
      row.state === "conflict" &&
      row.time === undefined &&
      row.repeatDays === undefined
    )
      alarms.push({ id: row.id, state: row.state });
    else if (validTime(row.time) && validDays(row.repeatDays))
      alarms.push({
        id: row.id,
        time: row.time,
        repeatDays: [...row.repeatDays],
        state: row.state,
      });
    else return null;
    ids.add(row.id);
  }
  if (result.pendingCount !== undefined && result.pendingCount < alarms.length)
    return null;
  if (
    ["scheduled", "reminderScheduled", "conflict"].includes(result.state) &&
    alarms.length === 0
  )
    return null;
  if (
    alarms.some((alarm) => alarm.state === "conflict") !==
    (result.state === "conflict")
  )
    return null;
  return { ...result, alarms };
}

/** Read-only bridge. Mutating commands are intentionally not exposed to the UI. */
export type WakeAlarmReadBridge = {
  status: (payload: WakeAlarmRule | Record<string, never>) => Promise<unknown>;
  list: () => Promise<unknown>;
};
const nativeBridge: WakeAlarmReadBridge = {
  status: (payload) =>
    invoke("plugin:night-recorder|wake_alarm_status", { payload }),
  list: () => invoke("plugin:night-recorder|wake_alarm_list", { payload: {} }),
};
function isNativeAlarmPlatform(): boolean {
  return (
    isTauri() &&
    typeof navigator !== "undefined" &&
    (/Android|iPhone|iPad|iPod/i.test(navigator.userAgent) ||
      (/MacIntel/i.test(navigator.platform) && navigator.maxTouchPoints > 1))
  );
}
/** An unavailable native platform is distinct from a failed/inaccessible IPC call. No permissions are requested. */
export async function readNativeWakeAlarmStatus(
  rule?: WakeAlarmRule,
  bridge?: WakeAlarmReadBridge,
): Promise<WakeAlarmStatus> {
  if (rule !== undefined && !validWakeAlarmRule(rule)) return unknown();
  if (!bridge && !isNativeAlarmPlatform()) return unavailable();
  try {
    return (
      parseWakeAlarmStatus(await (bridge ?? nativeBridge).status(rule ?? {})) ??
      unknown()
    );
  } catch {
    return unknown();
  }
}
export async function listNativeWakeAlarms(
  bridge?: WakeAlarmReadBridge,
): Promise<WakeAlarmList> {
  if (!bridge && !isNativeAlarmPlatform())
    return { ...unavailable(), alarms: [] };
  try {
    return (
      parseWakeAlarmList(await (bridge ?? nativeBridge).list()) ?? {
        ...unknown(),
        alarms: [],
      }
    );
  } catch {
    return { ...unknown(), alarms: [] };
  }
}
