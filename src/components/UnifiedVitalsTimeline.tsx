"use client";

import { useId, useMemo, useState } from "react";
import { Disclosure } from "./Disclosure";
import type { Recording } from "@/lib/recordings";
import type { HealthDeviceImport } from "@/lib/health-device-sync";
import {
  buildUnifiedTimeline,
  formatUnifiedInstant,
  type Source,
  type VitalLane,
  type Value,
  type UnifiedTimeline,
} from "@/lib/unified-timeline";

const sourceLabels: Record<Source, string> = {
  "apple-health": "Apple Health",
  "health-connect": "Health Connect",
  "manual-json": "Ручной JSON-импорт",
  "manual-abpm": "Ручной импорт СМАД",
};
const kindLabels: Record<VitalLane["kind"], string> = {
  heartRate: "Пульс",
  spo2: "SpO₂",
  respiratoryRate: "Частота дыхания",
  bloodPressure: "Артериальное давление",
  sleepStage: "Стадии сна",
};
const originLabels = {
  watch: "источник отмечен как часы",
  other: "другой источник",
  unknown: "происхождение неизвестно",
};
const units: Record<VitalLane["unit"], string> = {
  bpm: "уд/мин",
  "%": "%",
  "breaths/min": "вдох/мин",
  mmHg: "мм рт. ст.",
  stage: "",
};
const stages: Record<string, string> = {
  inBed: "В постели",
  asleep: "Сон (без стадии)",
  awake: "Бодрствование",
  core: "Основной сон (Apple)",
  deep: "Глубокий сон",
  rem: "БДГ / REM",
  light: "Лёгкий сон",
  outOfBed: "Вне постели",
  awakeInBed: "Бодрствование в постели",
  unknown: "Неизвестно",
};
const GRAPH_LIMIT = 160,
  PAGE_SIZE = 20;
const number = (n: number) =>
  n.toLocaleString("ru-RU", { maximumFractionDigits: 2 });
function valueLabel(value: Value, unit: VitalLane["unit"]) {
  if (typeof value === "number") return `${number(value)} ${units[unit]}`;
  if (typeof value === "string") return stages[value] ?? "Неизвестно";
  return `${number(value.systolic)}/${number(value.diastolic)} ${units[unit]}`;
}
function stamp(ms: number, displayZone: string) {
  const label =
    formatUnifiedInstant(ms, displayZone) ?? formatUnifiedInstant(ms, "UTC");
  return label ? (
    <>
      <time dateTime={label.utc}>{label.local}</time>
      <small className="unified-vitals-utc">{label.utc} UTC</small>
    </>
  ) : null;
}
function sampled<T>(rows: readonly T[], limit = GRAPH_LIMIT): T[] {
  if (rows.length <= limit) return [...rows];
  return Array.from(
    { length: limit },
    (_, i) => rows[Math.floor((i * (rows.length - 1)) / (limit - 1))],
  );
}
function laneLabel(lane: VitalLane) {
  return `${sourceLabels[lane.source]} · ${kindLabels[lane.kind]} · ${originLabels[lane.origin]}`;
}

/** Observed points/intervals only: no connected lines, resampling, interpolated
 * values or implied normal range. Geometry relative to selected UTC window. */
function LaneGraph({
  lane,
  window,
}: {
  lane: VitalLane;
  window: NonNullable<UnifiedTimeline["window"]>;
}) {
  const points = sampled(lane.observations);
  const numeric = lane.observations.flatMap(({ value }) =>
    typeof value === "number"
      ? [value]
      : typeof value === "object"
        ? [value.systolic, value.diastolic]
        : [],
  );
  const min = numeric.length
      ? numeric.reduce((a, b) => Math.min(a, b), Infinity)
      : 0,
    max = numeric.length
      ? numeric.reduce((a, b) => Math.max(a, b), -Infinity)
      : 0;
  const x = (ms: number) =>
    6 +
    308 *
      Math.min(
        1,
        Math.max(0, (ms - window.startMs) / (window.endMs - window.startMs)),
      );
  const y = (v: number) =>
    max === min ? 30 : 8 + (44 * (max - v)) / (max - min);
  return (
    <>
      <svg
        className="unified-vitals-graph"
        viewBox="0 0 320 60"
        preserveAspectRatio="none"
        aria-hidden="true"
        focusable="false"
      >
        <line
          className="unified-vitals-baseline"
          x1="6"
          y1="55"
          x2="314"
          y2="55"
          vectorEffect="non-scaling-stroke"
        />
        {points.map((p, i) => {
          const from = x(p.startMs),
            to = x(p.endMs),
            v = p.value;
          if (typeof v === "string")
            return (
              <g key={i}>
                {to > from ? (
                  <rect
                    className="unified-vitals-stage"
                    x={from}
                    y="19"
                    width={to - from}
                    height="22"
                    rx="1"
                  />
                ) : (
                  <circle
                    className="unified-vitals-stage"
                    cx={from}
                    cy="30"
                    r="3"
                  />
                )}
              </g>
            );
          if (typeof v === "object")
            return (
              <g key={i}>
                <circle
                  className="unified-vitals-point"
                  cx={from}
                  cy={y(v.systolic)}
                  r="3"
                />
                <rect
                  className="unified-vitals-diastolic"
                  x={from - 2.5}
                  y={y(v.diastolic) - 2.5}
                  width="5"
                  height="5"
                />
              </g>
            );
          return (
            <g key={i}>
              {to > from ? (
                <line
                  className="unified-vitals-interval"
                  x1={from}
                  y1={y(v)}
                  x2={to}
                  y2={y(v)}
                  vectorEffect="non-scaling-stroke"
                />
              ) : (
                <circle
                  className="unified-vitals-point"
                  cx={from}
                  cy={y(v)}
                  r="3"
                />
              )}
            </g>
          );
        })}
      </svg>
      {numeric.length > 0 && lane.kind !== "bloodPressure" && (
        <p className="unified-vitals-caption">
          Наблюдаемый диапазон: {number(min)}–{number(max)} {units[lane.unit]}.
          Не границы нормы.
        </p>
      )}
      {lane.kind === "bloodPressure" && (
        <p className="unified-vitals-caption">
          Круг — систолическое; квадрат — диастолическое. Единая шкала мм рт.
          ст., наблюдаемые значения без границ нормы.
        </p>
      )}
      {lane.kind === "sleepStage" && (
        <p className="unified-vitals-caption">
          Полосы — сообщённые интервалы стадий; точки — отдельные отметки без
          длительности. Названия стадий в списке.
        </p>
      )}
      {points.length < lane.observations.length && (
        <p className="unified-vitals-caption">
          На графике {points.length} из {lane.observations.length} фактических
          наблюдений. Все значения доступны в списке.
        </p>
      )}
    </>
  );
}
function Lane({
  lane,
  window,
  displayZone,
}: {
  lane: VitalLane;
  window: NonNullable<UnifiedTimeline["window"]>;
  displayZone: string;
}) {
  const heading = useId();
  const [page, setPage] = useState(0);
  const [listOpen, setListOpen] = useState(false);
  const title = laneLabel(lane),
    pages = Math.ceil(lane.observations.length / PAGE_SIZE),
    safePage = Math.min(page, pages - 1);
  return (
    <section className="unified-vitals-lane" aria-labelledby={heading}>
      <h4 id={heading}>{title}</h4>
      <p>
        {lane.observations.length} наблюдений · качество измерений неизвестно
        {lane.availability === "partial" ? " · выборка неполная" : ""}.
      </p>
      {lane.conflictingSameInstant && (
        <p role="note">
          В одном интервале источник сообщил разные значения. Они сохранены
          отдельно, без усреднения.
        </p>
      )}
      <LaneGraph lane={lane} window={window} />
      <details
        className="unified-vitals-data"
        onToggle={(event) => setListOpen(event.currentTarget.open)}
      >
        <summary>Все наблюдения ({lane.observations.length})</summary>
        {listOpen && (
          <>
            <ul aria-label={`Значения: ${title}`}>
              {lane.observations
                .slice(safePage * PAGE_SIZE, (safePage + 1) * PAGE_SIZE)
                .map((p, i) => (
                  <li key={i}>
                    <strong>{valueLabel(p.value, lane.unit)}</strong>
                    <div>{stamp(p.startMs, displayZone)}</div>
                    {p.endMs > p.startMs && (
                      <div>До {stamp(p.endMs, displayZone)}</div>
                    )}
                    {p.clipped && (
                      <small>Интервал ограничен рамками ночи.</small>
                    )}
                  </li>
                ))}
            </ul>
            {pages > 1 && (
              <div className="unified-vitals-pagination">
                <button
                  type="button"
                  className="outline-button"
                  aria-label={`Предыдущие наблюдения: ${title}`}
                  disabled={safePage === 0}
                  onClick={() => setPage(safePage - 1)}
                >
                  Назад
                </button>
                <span role="status">
                  Страница {safePage + 1} из {pages}
                </span>
                <button
                  type="button"
                  className="outline-button"
                  aria-label={`Следующие наблюдения: ${title}`}
                  disabled={safePage + 1 >= pages}
                  onClick={() => setPage(safePage + 1)}
                >
                  Далее
                </button>
              </div>
            )}
          </>
        )}
      </details>
    </section>
  );
}
function AudioMarks({ model }: { model: UnifiedTimeline }) {
  if (
    model.alignment !== "shared-approximate" ||
    !model.window ||
    !model.acoustic.length
  )
    return null;
  const x = (seconds: number) =>
    6 +
    308 *
      Math.min(
        1,
        Math.max(
          0,
          (seconds * 1000) / (model.window!.endMs - model.window!.startMs),
        ),
      );
  const points = sampled(model.acoustic);
  return (
    <div className="unified-vitals-audio-marker">
      <p>
        <strong>Звуковые метки выше</strong> · {model.acoustic.length} модельных
        отметок;{" "}
        {model.partnerMode
          ? "звук в комнате, принадлежность человеку не подтверждена"
          : "звук в комнате не подтверждает источник"}
        .
      </p>
      <svg
        className="unified-vitals-marker-strip"
        viewBox="0 0 320 24"
        preserveAspectRatio="none"
        aria-hidden="true"
        focusable="false"
      >
        <line
          className="unified-vitals-baseline"
          x1="6"
          y1="22"
          x2="314"
          y2="22"
          vectorEffect="non-scaling-stroke"
        />
        {points.map((p, i) => (
          <rect
            key={i}
            className={
              p.kind === "model-snore"
                ? "unified-vitals-acoustic-snore"
                : "unified-vitals-acoustic-other"
            }
            x={x(p.startSecond)}
            width={Math.max(0.5, x(p.endSecond) - x(p.startSecond))}
            y={p.kind === "model-snore" ? 3 : 12}
            height="7"
          />
        ))}
      </svg>
      <p className="unified-vitals-caption">
        Метки приведены для ориентира времени; прослушивание и полный список — в
        акустическом графике выше.
        {points.length < model.acoustic.length
          ? ` Здесь ${points.length} из ${model.acoustic.length} отметок.`
          : ""}
      </p>
    </div>
  );
}
export type UnifiedVitalsTimelineProps = {
  night: Recording;
  healthImports: readonly HealthDeviceImport[] | null;
  asOfMs: number;
  displayZone: string;
};
/** Pass only already confirmed and locally loaded selected-night imports.
 * No I/O inside this component, no audio control or diagnostic computation. */
export function UnifiedVitalsTimeline({
  night,
  healthImports,
  asOfMs,
  displayZone,
}: UnifiedVitalsTimelineProps) {
  const model = useMemo(
    () => buildUnifiedTimeline(night, healthImports, asOfMs),
    [night, healthImports, asOfMs],
  );
  if (!model.window || !model.vitals.length) return null;
  const window = model.window;
  return (
    <div className="unified-vitals-timeline">
      <Disclosure
        title={`Показатели устройств на шкале ночи · рядов: ${model.vitals.length}`}
      >
        <p className="unified-vitals-caption">
          Фактически импортированные наблюдения, раздельно по источникам.
          Пропуски не заполняются. Горизонтальные отметки показывают сообщённый
          интервал наблюдения, а не непрерывное измерение. Числа округлены до
          двух знаков после запятой. Это не диагностика и не причинная связь
          между звуком и показателями.
        </p>
        {model.alignment === "shared-approximate" ? (
          <p role="note">
            Шкала по времени ориентировочная: совпадение не означает точную
            синхронизацию медицинских измерений.
          </p>
        ) : (
          <p role="note">
            Временная шкала звука неизвестна или прервана. Показатели устройств
            показаны отдельно, без точного сопоставления со звуком.
          </p>
        )}
        <p className="unified-vitals-axis-title">
          Интервал выбранной записи · часовой пояс отображения:{" "}
          {formatUnifiedInstant(window.startMs, displayZone)
            ? displayZone
            : "UTC"}
        </p>
        <div className="unified-vitals-axis">
          <div>Начало {stamp(window.startMs, displayZone)}</div>
          <div>Конец {stamp(window.endMs, displayZone)}</div>
        </div>
        {Object.entries(model.sourceStates).map(([source, state]) =>
          state === "partial" ? (
            <p key={source} role="note">
              {sourceLabels[source as Source]}: выборка неполная.
            </p>
          ) : state === "invalid" ? (
            <p key={source} role="note">
              {sourceLabels[source as Source]}: наблюдения не удалось проверить
              для этой ночи.
            </p>
          ) : null,
        )}
        <AudioMarks model={model} />
        {model.vitals.map((lane) => (
          <Lane
            key={`${night.id}/${lane.source}/${lane.origin}/${lane.kind}`}
            lane={lane}
            window={window}
            displayZone={displayZone}
          />
        ))}
      </Disclosure>
    </div>
  );
}
