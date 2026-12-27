"use client";

import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type ComponentProps,
} from "react";
import { getHealthDeviceSummaries, type Recording } from "../lib/recordings";
import {
  healthNightWindow,
  sameHealthNightWindow,
  type HealthDeviceSummary,
} from "../lib/health-device-sync";
import { buildClinicianPeriod } from "../lib/period-clinical-report";
import { PeriodClinicalReportPanel } from "./PeriodClinicalReportPanel";

const MAX_LOCAL_SESSIONS = 180;
type Props = Omit<
  ComponentProps<typeof PeriodClinicalReportPanel>,
  "healthByRecording" | "healthReadState" | "healthControls"
> & { readSummaries?: (night: Recording) => Promise<HealthDeviceSummary[]> };
type SummaryMap = Record<string, readonly HealthDeviceSummary[]>;
type ReadState = {
  key: string;
  state: "loading" | "ready" | "error";
  summaries: SummaryMap;
  attempted: number;
  failed: number;
  withSummaries: number;
  capped: number;
};

/** Read only ready locally saved sessions in the same 90 local-start-date
 * horizon as the period report. One session on each date gets priority before
 * additional sessions, so the bound cannot crowd out entire dates. */
export function selectPeriodHealthNights(
  recordings: readonly Recording[],
  nowMs: number,
  timeZone: string,
) {
  const period = buildClinicianPeriod({
    recordings: [],
    days: 90,
    nowMs,
    timeZone,
  }).period;
  const fmt = new Intl.DateTimeFormat("en-CA", {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    timeZone,
  });
  const dates = new Map<string, Recording[]>();
  const ids = new Map<string, number>();
  for (const row of recordings) ids.set(row.id, (ids.get(row.id) ?? 0) + 1);
  for (const row of recordings) {
    if (
      row.status !== "ready" ||
      row.recoveryPending ||
      !row.id ||
      ids.get(row.id) !== 1 ||
      !Number.isSafeInteger(row.startedAt) ||
      row.startedAt <= 0 ||
      row.startedAt > nowMs ||
      !Number.isFinite(row.duration) ||
      row.duration <= 0 ||
      row.duration > 86400 ||
      row.startedAt + row.duration * 1000 > nowMs ||
      (typeof row.endedAt === "number" &&
        Number.isFinite(row.endedAt) &&
        row.endedAt > nowMs) ||
      !Number.isFinite(row.size) ||
      row.size <= 0
    )
      continue;
    if (
      row.id.startsWith("native-night-") &&
      row.mimeType === "audio/wav" &&
      (row.size < 44 ||
        (row.size - 44) % 2 !== 0 ||
        Math.abs(row.size - 44 - row.duration * 32000) > 0.0001)
    )
      continue;
    const parts = fmt.formatToParts(row.startedAt),
      date = ["year", "month", "day"]
        .map((key) => parts.find((p) => p.type === key)?.value)
        .join("-");
    if (date < period.start || date > period.end || !healthNightWindow(row))
      continue;
    const group = dates.get(date) ?? [];
    group.push(row);
    dates.set(date, group);
  }
  const primary: Recording[] = [],
    additional: Recording[] = [];
  for (const date of [...dates.keys()].sort().reverse()) {
    const sorted = dates
      .get(date)!
      .sort(
        (a, b) =>
          b.duration - a.duration ||
          b.startedAt - a.startedAt ||
          a.id.localeCompare(b.id),
      );
    primary.push(sorted[0]);
    additional.push(...sorted.slice(1));
  }
  const all = [...primary, ...additional];
  return {
    nights: all.slice(0, MAX_LOCAL_SESSIONS),
    capped: Math.max(0, all.length - MAX_LOCAL_SESSIONS),
  };
}

/** Explicit local summary read only. Never calls HealthKit/Health Connect,
 * requests permissions, accesses a provider or sends health data. Stale reads
 * cannot replace a different recording snapshot. */
export function PeriodClinicalReportWithLocalHealth({
  recordings,
  journals,
  checkIns,
  nowMs,
  timeZone,
  onPrint,
  readSummaries = getHealthDeviceSummaries,
}: Props) {
  const [defaultNow] = useState(() => Date.now());
  const reportNow = nowMs ?? defaultNow;
  const zone =
    timeZone ?? Intl.DateTimeFormat().resolvedOptions().timeZone ?? "UTC";
  const selection = useMemo(
    () => selectPeriodHealthNights(recordings, reportNow, zone),
    [recordings, reportNow, zone],
  );
  const identity = useMemo(
    () =>
      JSON.stringify({
        day: zone,
        rows: selection.nights.map((row) => [
          row.id,
          row.startedAt,
          row.endedAt,
          row.duration,
          row.size,
          row.audioClockDiscontinuous,
          row.status,
          row.recoveryPending,
        ]),
        capped: selection.capped,
      }),
    [zone, selection],
  );
  const [read, setRead] = useState<ReadState | null>(null);
  const generation = useRef(0);
  useEffect(
    () => () => {
      generation.current += 1;
    },
    [identity],
  );
  const current = read?.key === identity ? read : null;
  function cancel() {
    generation.current += 1;
    setRead(null);
  }
  async function load() {
    const request = ++generation.current;
    const start: ReadState = {
      key: identity,
      state: "loading",
      summaries: {},
      attempted: 0,
      failed: 0,
      withSummaries: 0,
      capped: selection.capped,
    };
    setRead(start);
    const summaries: SummaryMap = Object.create(null);
    let failed = 0,
      withSummaries = 0,
      attempted = 0;
    for (const night of selection.nights) {
      if (request !== generation.current) return;
      try {
        const expected = healthNightWindow(night);
        if (!expected) throw new Error("Unavailable recording window");
        const actual = await readSummaries(night);
        if (request !== generation.current) return;
        if (
          !Array.isArray(actual) ||
          actual.length > 2 ||
          actual.some(
            (row) =>
              !row ||
              !["apple-health", "health-connect"].includes(row.source) ||
              !row.window ||
              !sameHealthNightWindow(row.window, expected),
          ) ||
          new Set(actual.map((row) => row.source)).size !== actual.length
        )
          throw new Error("Mismatched or duplicate local summaries");
        summaries[night.id] = actual;
        if (actual.length) withSummaries++;
      } catch {
        if (request !== generation.current) return;
        failed++;
      }
      attempted++;
      setRead({ ...start, attempted, failed, withSummaries });
    }
    if (request === generation.current)
      setRead({
        ...start,
        state: failed || selection.capped ? "error" : "ready",
        summaries,
        attempted,
        failed,
        withSummaries,
      });
  }
  return (
    <PeriodClinicalReportPanel
      recordings={recordings}
      journals={journals}
      checkIns={checkIns}
      nowMs={reportNow}
      timeZone={zone}
      onPrint={onPrint}
      healthByRecording={current?.summaries}
      healthReadState={current?.state}
      healthControls={
        <section
          className="clinician-local-health"
          aria-label="Сохранённые измерения устройств"
        >
          <p>
            Можно добавить уже сохранённые на устройстве сводки Apple Health /
            Health Connect за последние 90 дат. Не запрашиваем новые данные или
            разрешения.
          </p>
          <div className="clinician-actions">
            <button
              type="button"
              className="outline-button"
              disabled={
                current?.state === "loading" || !selection.nights.length
              }
              onClick={() => void load()}
            >
              {current?.state === "ready" || current?.state === "error"
                ? "Обновить сохранённые измерения устройств"
                : "Добавить сохранённые измерения устройств"}
            </button>
            {current?.state === "loading" && (
              <button
                type="button"
                className="clinician-text-button"
                onClick={cancel}
              >
                Отменить чтение
              </button>
            )}
          </div>
          {current ? (
            <p role="status">
              Проверено {current.attempted} из {selection.nights.length} сессий;
              со сводками: {current.withSummaries}.{" "}
              {current.failed ? `Не прочитано: ${current.failed}. ` : ""}
              {current.capped
                ? `Дополнительные сессии вне лимита (${current.capped}) не прочитаны. `
                : ""}
              {current.state === "loading"
                ? "Чтение локальных данных…"
                : "Отсутствие сводки не означает отсутствие измерений."}
            </p>
          ) : (
            <p>Сводки ещё не загружены в отчёт.</p>
          )}
        </section>
      }
    />
  );
}
