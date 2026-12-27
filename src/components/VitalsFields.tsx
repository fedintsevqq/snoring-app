"use client";

import { useId } from "react";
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
            <label key={key} style={{ minWidth: 0 }}>
              Время {label} замера
              <span className="date-time-field">
                <input
                  type="time"
                  step={60}
                  aria-label={title + " — время " + label + " замера"}
                  aria-describedby={hintId}
                  aria-invalid={invalid}
                  value={value[key] ?? ""}
                  onChange={({ currentTarget }) =>
                    update(key, currentTarget.value || undefined)
                  }
                  className="vitals-time-input"
                  style={{ ...fieldStyle, colorScheme: "dark" }}
                />
                {!value[key] && (
                  <span aria-hidden="true" className="empty-date-time-hint">
                    ЧЧ:ММ
                  </span>
                )}
              </span>
            </label>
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
        ровно в минуту.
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
            width: "100%",
            marginTop: 6,
            background: "#0d1322",
            color: "#e8edff",
            border: "1px solid #52617e",
            borderRadius: 9,
            padding: 9,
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
