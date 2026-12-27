"use client";

import {
  useId,
  useRef,
  type CSSProperties,
  type KeyboardEvent,
  type PointerEvent,
} from "react";
import {
  AlarmClock,
  BedDouble,
  ChevronLeft,
  ChevronRight,
  Moon,
  Sun,
} from "lucide-react";
import {
  clockMinute,
  clockTime,
  DAY_MINUTES,
  dialDirection,
  dialPoint,
  DIAL_RADIUS,
  plannedDuration,
  pointerClockMinute,
  shiftSchedule,
  sleepArc,
} from "@/lib/sleep-schedule-geometry";

type Schedule = { bedtime: string; time: string };
type Endpoint = keyof Schedule;
type Gesture = {
  pointerId: number;
  target: Endpoint | "both";
  initial: Schedule;
  minute: number;
};

/** A 24-hour schedule editor. Exact time inputs are equivalent non-drag controls. */
export function SleepScheduleDial({
  bedtime,
  time,
  onChange,
  disabled = false,
}: Schedule & {
  onChange: (value: Schedule) => void;
  disabled?: boolean;
}) {
  const gradientId = useId();
  const graphRef = useRef<HTMLDivElement>(null);
  const drag = useRef<Gesture | null>(null);
  const bed = clockMinute(bedtime);
  const wake = clockMinute(time);
  const duration = plannedDuration(bedtime, time);
  const arc = sleepArc(bedtime, time);
  // Separate almost coincident handles radially while preserving their angles.
  const closeHandles =
    duration !== null && Math.min(duration, DAY_MINUTES - duration) < 100;
  const durationText =
    duration === null
      ? "—"
      : `${Math.floor(duration / 60)} ч ${String(duration % 60).padStart(2, "0")} мин`;

  const minuteAt = (event: PointerEvent) => {
    const rect = graphRef.current?.getBoundingClientRect();
    if (!rect || rect.width <= 0 || rect.height <= 0) return null;
    return pointerClockMinute(
      event.clientX,
      event.clientY,
      rect.left + rect.width / 2,
      rect.top + rect.height / 2,
    );
  };

  const begin = (target: Gesture["target"], event: PointerEvent) => {
    if (
      disabled ||
      drag.current ||
      event.button !== 0 ||
      event.isPrimary === false
    )
      return;
    const minute = minuteAt(event);
    if (minute === null || (target === "both" && duration === null)) return;
    if (
      target !== "both" &&
      clockMinute(target === "bedtime" ? bedtime : time) === null
    )
      return;
    drag.current = {
      pointerId: event.pointerId,
      target,
      minute,
      initial: { bedtime, time },
    };
    // Capture makes dragging reliable outside the dial itself, including touch.
    try {
      event.currentTarget.setPointerCapture?.(event.pointerId);
    } catch {
      /* browser can cancel capture */
    }
    if (event.currentTarget.tagName.toLowerCase() === "button")
      (event.currentTarget as HTMLButtonElement).focus({ preventScroll: true });
    event.preventDefault();
  };

  const move = (event: PointerEvent) => {
    const current = drag.current;
    if (disabled || !current || event.pointerId !== current.pointerId) return;
    const minute = minuteAt(event);
    if (minute === null) return;
    let delta = minute - current.minute;
    if (delta > DAY_MINUTES / 2) delta -= DAY_MINUTES;
    if (delta < -DAY_MINUTES / 2) delta += DAY_MINUTES;
    delta = Math.round(delta / 5) * 5;
    const value =
      current.target === "both"
        ? shiftSchedule(current.initial.bedtime, current.initial.time, delta)
        : {
            ...current.initial,
            [current.target]: clockTime(
              clockMinute(current.initial[current.target])! + delta,
            ),
          };
    if (value) onChange(value);
    event.preventDefault();
  };

  const finish = (event: PointerEvent, cancel = false) => {
    const current = drag.current;
    if (!current || event.pointerId !== current.pointerId) return;
    drag.current = null;
    if (cancel && !disabled) onChange(current.initial);
  };

  const key = (endpoint: Endpoint, event: KeyboardEvent<HTMLButtonElement>) => {
    if (disabled) return;
    const current = clockMinute(endpoint === "bedtime" ? bedtime : time);
    if (current === null) return;
    let next: number;
    switch (event.key) {
      case "ArrowUp":
      case "ArrowRight":
        next = current + 5;
        break;
      case "ArrowDown":
      case "ArrowLeft":
        next = current - 5;
        break;
      case "PageUp":
        next = current + 15;
        break;
      case "PageDown":
        next = current - 15;
        break;
      case "Home":
        next = 0;
        break;
      case "End":
        next = DAY_MINUTES - 1;
        break;
      default:
        return;
    }
    event.preventDefault();
    onChange({ bedtime, time, [endpoint]: clockTime(next) });
  };

  const shift = (delta: number) => {
    const value = shiftSchedule(bedtime, time, delta);
    if (value) onChange(value);
  };

  const handle = (endpoint: Endpoint, minute: number | null) => {
    if (minute === null) return null;
    const { x, y } = dialDirection(minute);
    const offset = closeHandles && endpoint === "bedtime" ? -46 : 0;
    const style: CSSProperties = {
      left: `calc(${50 + x * 35}% + ${x * offset}px)`,
      top: `calc(${50 + y * 35}% + ${y * offset}px)`,
    };
    const isBed = endpoint === "bedtime";
    return (
      <button
        type="button"
        role="slider"
        className={`sleep-dial-handle ${isBed ? "is-bed" : "is-wake"}`}
        style={style}
        aria-label={
          isBed ? "Перетащить время отбоя" : "Перетащить время подъёма"
        }
        aria-valuemin={0}
        aria-valuemax={DAY_MINUTES - 1}
        aria-valuenow={minute}
        aria-valuetext={clockTime(minute)}
        disabled={disabled}
        onPointerDown={(event) => begin(endpoint, event)}
        onKeyDown={(event) => key(endpoint, event)}
      >
        {isBed ? (
          <BedDouble size={22} aria-hidden="true" />
        ) : (
          <AlarmClock size={22} aria-hidden="true" />
        )}
      </button>
    );
  };

  return (
    <section
      className="sleep-schedule-dial"
      aria-label="Суточное расписание сна"
    >
      <div className="sleep-dial-header">
        <p>Ваш режим сна</p>
        <span>24 часа</span>
      </div>
      <div className="sleep-dial-times">
        <label className="sleep-dial-time is-bed">
          <span>
            <BedDouble size={18} aria-hidden="true" /> Отбой
          </span>
          <input
            type="time"
            step="60"
            aria-label="Время отхода ко сну"
            value={bedtime}
            disabled={disabled}
            onChange={(event) =>
              onChange({ bedtime: event.target.value, time })
            }
          />
        </label>
        <label className="sleep-dial-time is-wake">
          <span>
            <AlarmClock size={18} aria-hidden="true" /> Подъём
          </span>
          <input
            type="time"
            step="60"
            aria-label="Время подъёма"
            value={time}
            disabled={disabled}
            onChange={(event) =>
              onChange({ bedtime, time: event.target.value })
            }
          />
        </label>
      </div>
      <div
        ref={graphRef}
        className="sleep-dial-graph"
        onPointerMove={move}
        onPointerUp={(event) => finish(event)}
        onPointerCancel={(event) => finish(event, true)}
        onLostPointerCapture={(event) => finish(event, true)}
      >
        <svg
          viewBox="0 0 320 320"
          className="sleep-dial-svg"
          aria-hidden="true"
        >
          <defs>
            <linearGradient id={gradientId} x1="0" y1="0" x2="1" y2="1">
              <stop offset="0%" stopColor="#9b98ff" />
              <stop offset="100%" stopColor="#69dbd7" />
            </linearGradient>
          </defs>
          <circle
            className="sleep-dial-track"
            cx="160"
            cy="160"
            r={DIAL_RADIUS}
            fill="none"
          />
          {Array.from({ length: 48 }, (_, index) => {
            const minute = index * 30;
            const long = index % 12 === 0;
            const start = dialPoint(minute, long ? 137 : 143);
            const end = dialPoint(minute, 149);
            return (
              <line
                key={minute}
                className={
                  long ? "sleep-dial-mark is-major" : "sleep-dial-mark"
                }
                x1={start.x}
                y1={start.y}
                x2={end.x}
                y2={end.y}
              />
            );
          })}
          {arc && (
            <>
              <path
                className="sleep-dial-range-hit"
                d={arc}
                fill="none"
                onPointerDown={(event) => begin("both", event)}
              />
              <path
                className="sleep-dial-range"
                d={arc}
                fill="none"
                stroke={`url(#${gradientId})`}
              />
            </>
          )}
          {[
            [0, "00"],
            [360, "06"],
            [720, "12"],
            [1080, "18"],
          ].map(([minute, label]) => {
            const { x, y } = dialPoint(Number(minute), 84);
            return (
              <text
                key={label}
                className="sleep-dial-hour"
                x={x}
                y={y}
                textAnchor="middle"
                dominantBaseline="central"
              >
                {label}
              </text>
            );
          })}
        </svg>
        <div className="sleep-dial-sky" aria-hidden="true">
          <Moon className="sleep-dial-moon" size={18} />
          <Sun className="sleep-dial-sun" size={18} />
          <i />
          <i />
          <i />
        </div>
        {handle("bedtime", bed)}
        {handle("time", wake)}
      </div>
      <div className="sleep-dial-center">
        <small>Планируемый сон</small>
        <strong>{durationText}</strong>
        {duration !== null &&
          duration > 0 &&
          bed !== null &&
          wake !== null &&
          wake < bed && <small>Подъём на следующий день</small>}
        {duration === 0 && <small>Время совпадает</small>}
      </div>
      <div className="sleep-dial-shift">
        <button
          type="button"
          aria-label="Сдвинуть весь интервал на 15 минут раньше"
          disabled={disabled || duration === null}
          onClick={() => shift(-15)}
        >
          <ChevronLeft size={17} aria-hidden="true" /> 15 мин
        </button>
        <span>Весь интервал</span>
        <button
          type="button"
          aria-label="Сдвинуть весь интервал на 15 минут позже"
          disabled={disabled || duration === null}
          onClick={() => shift(15)}
        >
          15 мин <ChevronRight size={17} aria-hidden="true" />
        </button>
      </div>
      <p className="sleep-dial-hint">
        Перетяните кровать, будильник или дугу. Или введите точное время. Это
        планируемая длительность, а не измеренный сон.
      </p>
    </section>
  );
}
