import { isValidVitals } from "./bp-correlation";
import { hasContinuousAudioClock, type Recording } from "./recordings";

type Reading = { timestamp: number; sys: number; dia: number; hr?: number };
export type AbpmSession = {
  sleepStart: number;
  sleepEnd: number;
  readings: Reading[];
};

const minute = 60_000;
const hour = 60 * minute;
const maxRows = 500;
const endTime = (recording: Recording) =>
  Number.isSafeInteger(recording.endedAt) &&
  recording.endedAt! > recording.startedAt
    ? recording.endedAt!
    : recording.startedAt + Math.round(recording.duration * 1000);

function validReading(value: unknown): value is Reading {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const { timestamp, sys, dia, hr } = value as Reading;
  return (
    Object.keys(value).every((key) =>
      ["timestamp", "sys", "dia", "hr"].includes(key),
    ) &&
    Number.isSafeInteger(timestamp) &&
    timestamp > 0 &&
    timestamp <= 8.64e15 &&
    sys !== undefined &&
    dia !== undefined &&
    isValidVitals({ sys, dia, hr })
  );
}

export function isAbpmSession(
  value: unknown,
  recording: Recording,
): value is AbpmSession {
  if (
    !value ||
    typeof value !== "object" ||
    Array.isArray(value) ||
    Object.keys(value).some(
      (key) => !["readings", "sleepStart", "sleepEnd"].includes(key),
    )
  )
    return false;
  const { sleepStart, sleepEnd, readings } = value as AbpmSession;
  if (
    !Number.isSafeInteger(recording.startedAt) ||
    !Number.isSafeInteger(endTime(recording)) ||
    !Number.isSafeInteger(sleepStart) ||
    !Number.isSafeInteger(sleepEnd) ||
    !(
      sleepStart >= recording.startedAt &&
      sleepStart < sleepEnd &&
      sleepEnd <= endTime(recording)
    ) ||
    !Array.isArray(readings) ||
    !readings.length ||
    readings.length > maxRows
  )
    return false;
  let previous = 0;
  let overlaps = false;
  for (const row of readings) {
    if (!validReading(row) || row.timestamp <= previous) return false;
    previous = row.timestamp;
    if (previous >= recording.startedAt && previous < endTime(recording))
      overlaps = true;
  }
  return overlaps && previous - readings[0].timestamp <= 25 * hour;
}

/** Require an actual calendar date and unambiguous UTC offset. -00:00 means unknown offset, so reject. */
export function parseAbpmInstant(raw: string): number {
  const match =
    /^(\d{4}-\d\d-\d\d)T(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:\.\d{1,3})?)?(?:Z|[+-](?:(?:0\d|1[0-3]):[0-5]\d|14:00))$/.exec(
      raw.trim(),
    );
  if (!match || raw.trim().endsWith("-00:00")) return NaN;
  const date = new Date(match[1] + "T00:00:00Z");
  return Number.isFinite(date.getTime()) &&
    date.toISOString().slice(0, 10) === match[1]
    ? Date.parse(raw.trim())
    : NaN;
}

export function parseAbpmCsv(text: string, recording: Recording): AbpmSession {
  if (text.length > 1024 * 1024) throw new Error("Размер CSV превышает 1 МБ.");
  const [header, ...lines] = text.trim().split(/\r?\n/);
  const delimiter = header.includes(";") ? ";" : ",";
  const cells = (line: string) =>
    line
      .split(delimiter)
      .map((cell) => cell.trim().replace(/^"([^"]*)"$/, "$1"));
  const names = cells(header).join("|").toLowerCase();
  if (names !== "timestamp|sys|dia" && names !== "timestamp|sys|dia|hr")
    throw new Error(
      "Нужен заголовок timestamp,sys,dia или timestamp,sys,dia,hr.",
    );
  if (!lines.length || lines.length > maxRows)
    throw new Error("В CSV должно быть от 1 до 500 замеров.");
  const seen = new Set<number>();
  const integer = (raw: string) => (/^\d{1,3}$/.test(raw) ? Number(raw) : NaN);
  const readings = lines
    .map((line, i) => {
      const row = cells(line);
      const prefix = "Строка " + (i + 2) + ". ";
      if (row.length !== (names.endsWith("|hr") ? 4 : 3))
        throw new Error(prefix + "Неверное число столбцов.");
      const [instant, sys, dia, hr] = row;
      const timestamp = parseAbpmInstant(instant);
      if (!Number.isFinite(timestamp))
        throw new Error(
          prefix +
            "Нужны дата, время и часовой пояс, например 2026-03-03T23:15:00+03:00.",
        );
      if (seen.has(timestamp))
        throw new Error(prefix + "Повтор времени замера.");
      seen.add(timestamp);
      const reading = {
        timestamp,
        sys: integer(sys),
        dia: integer(dia),
        ...(hr ? { hr: integer(hr) } : {}),
      };
      if (!validReading(reading))
        throw new Error(
          prefix +
            "Нужны целые значения SYS 60–260, DIA 30–160, SYS больше DIA, HR 30–220 или пусто.",
        );
      return reading;
    })
    .sort((a, b) => a.timestamp - b.timestamp);
  const session = {
    sleepStart: recording.startedAt,
    sleepEnd: endTime(recording),
    readings,
  };
  if (!isAbpmSession(session, recording))
    throw new Error(
      "Нужен интервал до 25 часов хотя бы с одним замером во время записи.",
    );
  return session;
}

export function duringSleep(session: AbpmSession, timestamp: number) {
  return timestamp >= session.sleepStart && timestamp < session.sleepEnd;
}

function profile(rows: Reading[], minimum: number, minHours: number) {
  const hours = new Set(
    rows.map((row) => Math.floor((row.timestamp - rows[0].timestamp) / hour)),
  ).size;
  const mean = (key: "sys" | "dia") =>
    rows.reduce((sum, row) => sum + row[key], 0) / rows.length;
  return {
    count: rows.length,
    hours,
    average:
      rows.length >= minimum && hours >= minHours
        ? { sys: mean("sys"), dia: mean("dia") }
        : null,
  };
}

export function summarizeAbpm(session: AbpmSession) {
  const dayStats = profile(
    session.readings.filter((row) => !duringSleep(session, row.timestamp)),
    20,
    8,
  );
  const nightStats = profile(
    session.readings.filter((row) => duringSleep(session, row.timestamp)),
    7,
    4,
  );
  const day = dayStats.average;
  const night = nightStats.average;
  return {
    day,
    night,
    dayStats,
    nightStats,
    sysDip: day && night ? (100 * (day.sys - night.sys)) / day.sys : null,
  };
}

/** Last continuous >=1min within [-5,-1] minutes of a measured BP reading,
 * minus +/-1min guards around every other measured reading. Guard approximates cuff noise,
 * not a guarantee of quiet audio or proof of time of cuff inflation.
 */
export function beforeAbpm(
  session: AbpmSession,
  recording: Recording,
  timestamp: number,
) {
  const empty = { clip: null, snores: null, heartRate: null, spo2: null };
  if (
    !hasContinuousAudioClock(recording) ||
    !isAbpmSession(session, recording) ||
    !session.readings.some((row) => row.timestamp === timestamp) ||
    timestamp < recording.startedAt ||
    timestamp >= endTime(recording)
  )
    return empty;
  const left = Math.max(recording.startedAt, timestamp - 5 * minute);
  const right = timestamp - minute;
  let fragments: [number, number][] = [[left, right]];
  for (const row of session.readings) {
    if (row.timestamp >= timestamp) break;
    const lower = row.timestamp - minute,
      upper = row.timestamp + minute;
    fragments = fragments.flatMap(([a, b]) => {
      if (upper <= a || lower >= b) return [[a, b]];
      return [
        ...(lower > a ? [[a, lower] as [number, number]] : []),
        ...(upper < b ? [[upper, b] as [number, number]] : []),
      ];
    });
  }
  const span = fragments.filter(([a, b]) => b - a >= minute).at(-1);
  if (!span) return empty;
  const [start, end] = span;
  const startSecond = (start - recording.startedAt) / 1000;
  const endSecond = (end - recording.startedAt) / 1000;
  const eligible = recording.snoreEvents?.filter(
    (event) =>
      event.startSecond < endSecond &&
      event.endSecond > startSecond &&
      event.userReview !== "other_sound",
  );
  // Unknown/provisional identities cannot establish the user's snore count in partner mode.
  const unassigned =
    recording.bedroomMode === "partner" &&
    eligible?.some(
      (event) =>
        event.speakerLabel !== "user" && event.speakerLabel !== "partner",
    );
  const provisional =
    recording.bedroomMode === "partner" &&
    recording.snoreEvents?.some(
      (event) => event.speakerLabel === "likely_user",
    );
  const snores =
    recording.snoreAnalysisStatus === "ready" &&
    (recording.snoreAnalysisCoverage === undefined ||
      recording.snoreAnalysisCoverage >= 0.95) &&
    !unassigned &&
    !provisional
      ? (eligible?.filter(
          (event) =>
            event.startSecond >= startSecond &&
            event.endSecond <= endSecond &&
            (recording.bedroomMode !== "partner" ||
              event.speakerLabel === "user"),
        ).length ?? null)
      : null;
  const samples =
    recording.biometrics?.filter(
      (row) => row.timestamp >= start && row.timestamp < end,
    ) ?? [];
  function average(key: "heartRate" | "spo2") {
    const values = samples.flatMap((row) => {
      const v = row[key];
      return typeof v === "number" &&
        Number.isFinite(v) &&
        (key === "heartRate" ? v >= 30 && v <= 220 : v > 0 && v <= 100)
        ? [v]
        : [];
    });
    return values.length
      ? values.reduce((a, b) => a + b, 0) / values.length
      : null;
  }
  return {
    clip: { startSecond, endSecond },
    snores,
    heartRate: average("heartRate"),
    spo2: average("spo2"),
  };
}
