"use client";

import { useId, useRef } from "react";
import { isValidVitals, meanPressure, type Vitals } from "@/lib/bp-correlation";

const measurements = [
  ["sys", "SYS", "Верхнее АД", 60, 260],
  ["dia", "DIA", "Нижнее АД", 30, 160],
  ["hr", "ЧСС", "Пульс", 30, 220],
  ["sys2", "SYS 2", "Верхнее АД", 60, 260],
  ["dia2", "DIA 2", "Нижнее АД", 30, 160],
] as const;

const fieldStyle = {
  display: "block",
  width: "100%",
  minWidth: 0,
  maxWidth: "100%",
  boxSizing: "border-box" as const,
  marginBlock: 6,
  background: "#0d1322",
  color: "#e8edff",
  border: "1px solid #52617e",
  borderRadius: 9,
  padding: "9px 5px",
};

export function VitalsFields({
  period,
  value = {},
  onChange,
  disabled = false,
}: {
  period: "evening" | "morning";
  value?: Vitals;
  onChange: (value: Vitals) => void;
  disabled?: boolean;
}) {
  const title = period === "evening" ? "Вечер" : "Утро";
  const hintId = useId();
  const timeInputs = useRef<
    Partial<Record<"time" | "time2", HTMLInputElement | null>>
  >({});
  const invalid = !isValidVitals(value);
  const pressure = meanPressure(value);
  function update<K extends keyof Vitals>(key: K, next: Vitals[K]) {
    const draft = { ...value, [key]: next };
    if (next === undefined) delete draft[key];
    onChange(draft);
  }
  return (
    <fieldset
      disabled={disabled}
      style={{
        minWidth: 0,
        border: "1px solid #39455f",
        borderRadius: 14,
        padding: 14,
        margin: "10px 0",
        color: "#e8edff",
        fontSize: 13,
      }}
    >
      <legend style={{ paddingInline: 6 }}>{title} · по желанию</legend>
      <div
        style={{
          display: "grid",
          gridTemplateColumns: "repeat(3,minmax(0,1fr))",
          gap: 8,
        }}
      >
        {measurements.map(([key, label, description, min, max]) => (
          <label key={key} style={{ minWidth: 0 }}>
            <b>{label}</b>
            <span style={{ display: "block", fontSize: 11, color: "#becae4" }}>
              {description}
            </span>
            <input
              aria-label={title + " — " + label}
              aria-describedby={hintId}
              aria-invalid={invalid}
              type="number"
              step={1}
              min={min}
              max={max}
              inputMode="numeric"
              placeholder={min + "–" + max}
              value={Number.isNaN(value[key]) ? "" : (value[key] ?? "")}
              onChange={({ currentTarget: input }) =>
                update(
                  key,
                  input.validity.badInput
                    ? NaN
                    : input.value === ""
                      ? undefined
                      : input.valueAsNumber,
                )
              }
              style={fieldStyle}
            />
          </label>
        ))}
      </div>
      <div
        style={{
          display: "grid",
          gridTemplateColumns: "repeat(2,minmax(0,1fr))",
          gap: 8,
        }}
      >
        {(["time", "time2"] as const).map((key) => {
          const label = key === "time" ? "первого" : "второго";
          return (
            <div key={key} style={{ minWidth: 0 }}>
              <label htmlFor={hintId + "-" + key}>Время {label} замера</label>
              <span style={{ display: "flex", alignItems: "center", gap: 6 }}>
                <input
                  id={hintId + "-" + key}
                  ref={(input) => {
                    timeInputs.current[key] = input;
                  }}
                  // WebKit can paint a fictitious native time-wheel value
                  // when type=time is empty. A text field has no such default.
                  type="text"
                  inputMode="numeric"
                  autoComplete="off"
                  enterKeyHint="next"
                  maxLength={5}
                  pattern="(?:[01][0-9]|2[0-3]):[0-5][0-9]"
                  placeholder="ЧЧ:ММ"
                  aria-label={title + " — время " + label + " замера"}
                  aria-describedby={hintId}
                  aria-invalid={invalid}
                  value={value[key] ?? ""}
                  onChange={({ currentTarget }) => {
                    const raw = currentTarget.value;
                    // The mobile numeric keyboard need not include a colon.
                    // Keep partial/invalid entries visible; validation blocks
                    // saving rather than silently dropping an entered value.
                    const next = /^\d{4}$/.test(raw)
                      ? raw.slice(0, 2) + ":" + raw.slice(2)
                      : raw;
                    update(key, next || undefined);
                  }}
                  style={{ ...fieldStyle, flex: "1 1 0%", fontSize: 16 }}
                />
                {value[key] && (
                  <button
                    type="button"
                    aria-label={
                      title + " — очистить время " + label + " замера"
                    }
                    onClick={() => {
                      update(key, undefined);
                      timeInputs.current[key]?.focus();
                    }}
                    style={{
                      flex: "none",
                      width: 44,
                      height: 44,
                      border: "1px solid #52617e",
                      borderRadius: 9,
                      color: "#e8edff",
                      background: "#0d1322",
                      fontSize: 20,
                    }}
                  >
                    <span aria-hidden="true">×</span>
                  </button>
                )}
              </span>
            </div>
          );
        })}
      </div>
      <p
        id={hintId}
        role={invalid ? "alert" : undefined}
        style={{
          margin: "4px 0 12px",
          color: invalid ? "#ffb6ad" : "#becae4",
          fontSize: 12,
          lineHeight: 1.55,
        }}
      >
        {invalid
          ? "Проверьте значения. Введите целые числа. Для каждого замера заполните SYS и DIA. Верхнее давление должно быть выше нижнего. "
          : ""}
        АД в мм рт. ст. (60–260 / 30–160), ЧСС в уд/мин (30–220). Для повторного
        замера заполните SYS 2 и DIA 2. Укажите время обоих замеров с интервалом
        ровно в минуту. Формат ЧЧ:ММ: можно ввести четыре цифры, например 0730.
        {pressure && value.sys2 !== undefined && (
          <strong style={{ display: "block" }}>
            Среднее АД — {pressure.sys.toLocaleString("ru-RU")}/
            {pressure.dia.toLocaleString("ru-RU")} мм рт. ст.
          </strong>
        )}
      </p>
      <label>
        Приём назначенных врачом препаратов
        <select
          aria-label={title + " — приём назначенных врачом препаратов"}
          style={{
            ...fieldStyle,
            minHeight: 44,
            fontSize: 16,
            padding: "9px 32px 9px 9px",
          }}
          value={
            value.medication === undefined
              ? ""
              : value.medication
                ? "yes"
                : "no"
          }
          onChange={({ target }) =>
            update(
              "medication",
              target.value === "" ? undefined : target.value === "yes",
            )
          }
        >
          <option value="">Без отметки</option>
          <option value="yes">Да</option>
          <option value="no">Нет</option>
        </select>
      </label>
    </fieldset>
  );
}
