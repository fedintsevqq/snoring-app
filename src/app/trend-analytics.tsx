"use client";

import { useMemo, useState } from "react";
import type { NightJournal, Recording } from "@/lib/recordings";
import {
  ANALYTICS_METRICS,
  type AnalyticsMetric,
  type AnalyticsPeriod,
  describeMetric,
  filterAnalyticsPeriod,
  getNightMetric,
  getPeriodBounds,
  localDateKey,
  makeCalendarMonth,
  makeHourlyHeatmap,
  median,
  quantile,
} from "@/lib/analytics-stage9";

const fmt = (value: number | null, unit = "") =>
  value === null
    ? "нет данных"
    : `${value.toLocaleString("ru-RU", { maximumFractionDigits: 1 })}${unit ? ` ${unit}` : ""}`;
const todayKey = (timestamp: number) => {
  const date = new Date(timestamp);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
};

export function TrendAnalytics({
  recordings,
  journals,
  now,
  period,
  onPeriodChange,
  onOpenNight,
}: {
  recordings: Recording[];
  journals: Record<string, NightJournal>;
  now: number;
  period: AnalyticsPeriod;
  onPeriodChange: (period: AnalyticsPeriod) => void;
  onOpenNight: (id: string) => void;
}) {
  const [metric, setMetric] = useState<AnalyticsMetric>("episodes");
  const [month, setMonth] = useState(() => {
    const date = new Date(now);
    return { year: date.getFullYear(), month: date.getMonth() };
  });
  const [selectedDate, setSelectedDate] = useState(() => todayKey(now));
  const [nightSearch, setNightSearch] = useState("");
  const [nightA, setNightA] = useState("");
  const [nightB, setNightB] = useState("");
  const current = useMemo(
    () => filterAnalyticsPeriod(recordings, period, now),
    [recordings, period, now],
  );
  const previous = useMemo(() => {
    const bounds = getPeriodBounds(period, now);
    if (!bounds) return [];
    const span = bounds.end - bounds.start;
    const previousStart = bounds.start - span;
    return recordings.filter(
      (row) => row.startedAt >= previousStart && row.startedAt < bounds.start,
    );
  }, [recordings, period, now]);
  const journalRating = useMemo(
    () => (row: Recording) => journals[row.id]?.rested ?? null,
    [journals],
  );
  const values = (rows: Recording[]) =>
    rows
      .map((row) => getNightMetric(row, metric, journalRating(row)))
      .filter(
        (value): value is number => value !== null && Number.isFinite(value),
      );
  const currentValues = values(current);
  const previousValues = values(previous);
  const currentMedian = median(currentValues);
  const previousMedian = median(previousValues);
  const enough = currentValues.length >= 2 && previousValues.length >= 2;
  const absolute = enough ? currentMedian! - previousMedian! : null;
  const relative =
    enough && previousMedian !== 0
      ? (absolute! / Math.abs(previousMedian!)) * 100
      : null;
  const selectedNight = recordings.find((row) => row.id === nightA);
  const nightBRecording = recordings.find((row) => row.id === nightB);
  const selectedMetric = ANALYTICS_METRICS.find((item) => item.id === metric)!;
  const absoluteUnit =
    metric === "coverage" || metric === "eventShare"
      ? "п.п."
      : selectedMetric.unit;
  const selectedValue = selectedNight
    ? getNightMetric(selectedNight, metric, journalRating(selectedNight))
    : null;
  const comparisonValue = nightBRecording
    ? getNightMetric(nightBRecording, metric, journalRating(nightBRecording))
    : null;
  const personalValues = selectedNight
    ? recordings
        .filter((row) => row.id !== nightA && row.id !== nightB)
        .map((row) => getNightMetric(row, metric, journalRating(row)))
        .filter(
          (value): value is number => value !== null && Number.isFinite(value),
        )
    : [];
  const baselineMedian = median(personalValues);
  const q1 = quantile(personalValues, 0.25);
  const q3 = quantile(personalValues, 0.75);
  const cells = useMemo(
    () => makeCalendarMonth(month.year, month.month, recordings),
    [month, recordings],
  );
  const selectedDay = cells.find(
    (cell) => todayKey(cell.date.getTime()) === selectedDate,
  );
  const monthName = new Intl.DateTimeFormat("ru-RU", {
    month: "long",
    year: "numeric",
  }).format(new Date(month.year, month.month, 1));
  const heat = useMemo(() => makeHourlyHeatmap(current), [current]);
  const maxHeat = Math.max(0, ...heat.map((cell) => cell.rate ?? 0));
  const observations = useMemo(() => {
    const entries = ANALYTICS_METRICS.map((item) => ({
      item,
      values: current
        .map((row) => getNightMetric(row, item.id, journalRating(row)))
        .filter(
          (value): value is number => value !== null && Number.isFinite(value),
        ),
    }));
    return entries
      .map(({ item, values }) => describeMetric(values, item.label))
      .filter((text): text is string => text !== null)
      .slice(0, 3);
  }, [current, journalRating]);
  const chart = current
    .map((row) => ({
      row,
      value: getNightMetric(row, metric, journalRating(row)),
    }))
    .filter((entry) => entry.value !== null);
  const max = Math.max(1, ...chart.map((entry) => entry.value!));
  const moveMonth = (delta: number) => {
    const date = new Date(month.year, month.month + delta, 1);
    setMonth({ year: date.getFullYear(), month: date.getMonth() });
    setSelectedDate(
      localDateKey(
        new Date(date.getFullYear(), date.getMonth(), 1, 12).getTime(),
      ),
    );
  };
  const fmtDate = (row: Recording) =>
    new Intl.DateTimeFormat("ru-RU", {
      dateStyle: "medium",
      timeStyle: "short",
    }).format(row.startedAt);
  const sortedRecordings = useMemo(
    () => [...recordings].sort((a, b) => b.startedAt - a.startedAt),
    [recordings],
  );
  const options = useMemo(() => {
    const query = nightSearch.trim().toLocaleLowerCase("ru-RU");
    const matches = sortedRecordings.filter(
      (row) =>
        !query ||
        `${localDateKey(row.startedAt)} ${fmtDate(row)} ${row.id}`
          .toLocaleLowerCase("ru-RU")
          .includes(query),
    );
    const selected = sortedRecordings.filter(
      (row) => row.id === nightA || row.id === nightB,
    );
    const rest = matches.filter(
      (row) => row.id !== nightA && row.id !== nightB,
    );
    return [...selected, ...rest].slice(0, 100);
  }, [nightA, nightB, nightSearch, sortedRecordings]);

  return (
    <section
      className="trend-card stage9-analytics"
      aria-labelledby="stage9-title"
    >
      <div className="card-heading">
        <div>
          <h2 id="stage9-title">Календарь и расширенная аналитика</h2>
          <p>
            Локальная сводка по уже сохранённым метаданным. Аудио не загружается
            и повторный анализ не запускается.
          </p>
        </div>
      </div>
      <fieldset className="stage9-period">
        <legend>Общий период аналитики</legend>
        <div className="stage9-controls">
          <label>
            Готовый период
            <select
              aria-label="Период расширенной аналитики"
              value={
                period.kind === "days"
                  ? `d${period.value}`
                  : period.kind === "months"
                    ? `m${period.value}`
                    : "custom"
              }
              onChange={(event) => {
                const value = event.target.value;
                if (value === "custom")
                  onPeriodChange({
                    kind: "custom",
                    from: todayKey(now - 29 * 86_400_000),
                    through: todayKey(now),
                  });
                else if (value.startsWith("d"))
                  onPeriodChange({
                    kind: "days",
                    value: Number(value.slice(1)) as 7 | 14 | 30 | 90,
                  });
                else
                  onPeriodChange({
                    kind: "months",
                    value: Number(value.slice(1)) as 6 | 12,
                  });
              }}
            >
              <option value="d7">7 дней</option>
              <option value="d14">14 дней</option>
              <option value="d30">30 дней</option>
              <option value="d90">90 дней</option>
              <option value="m6">6 месяцев</option>
              <option value="m12">12 месяцев</option>
              <option value="custom">Произвольный диапазон</option>
            </select>
          </label>
          {period.kind === "custom" && (
            <>
              <label>
                С даты
                <input
                  type="date"
                  value={period.from}
                  onChange={(event) =>
                    onPeriodChange({ ...period, from: event.target.value })
                  }
                />
              </label>
              <label>
                По дату
                <input
                  type="date"
                  value={period.through}
                  onChange={(event) =>
                    onPeriodChange({ ...period, through: event.target.value })
                  }
                />
              </label>
            </>
          )}
          <label>
            Показатель
            <select
              value={metric}
              onChange={(event) =>
                setMetric(event.target.value as AnalyticsMetric)
              }
            >
              {ANALYTICS_METRICS.map((item) => (
                <option value={item.id} key={item.id}>
                  {item.label}
                </option>
              ))}
            </select>
          </label>
        </div>
      </fieldset>
      <div className="stage9-comparison" aria-live="polite">
        <strong>Сравнение периода с предыдущим равным интервалом</strong>
        <p>
          {enough
            ? `Медиана: ${fmt(previousMedian, selectedMetric.unit)} → ${fmt(currentMedian, selectedMetric.unit)}; абсолютное изменение ${absolute! > 0 ? "+" : ""}${fmt(absolute, absoluteUnit)}${relative === null ? " (относительное изменение не определено при нулевой базе)" : `; относительное ${relative > 0 ? "+" : ""}${fmt(relative, "%")}`}.`
            : `Недостаточно данных для сравнения: требуется не менее двух значений в каждом интервале; сейчас ${previousValues.length} и ${currentValues.length}.`}
        </p>
        <small>
          Описательная медиана ночных значений; проценты у доли времени и
          процентное изменение — разные единицы.
        </small>
      </div>
      <div className="candidate-trend-chart">
        <h3>{selectedMetric.label} по ночам</h3>
        {chart.length ? (
          <>
            <div
              className="candidate-night-bars"
              role="group"
              aria-label={`${selectedMetric.label}: ${chart.length} ночных значений. Перечень доступен ниже.`}
            >
              {chart.slice(-90).map(({ row, value }) => (
                <button
                  type="button"
                  key={row.id}
                  onClick={() => onOpenNight(row.id)}
                  aria-label={`${fmtDate(row)}: ${fmt(value, selectedMetric.unit)}. Открыть запись`}
                  title={`${fmtDate(row)}: ${fmt(value, selectedMetric.unit)}`}
                >
                  <span>
                    <i
                      style={{
                        height: `${Math.max(4, (value! / max) * 100)}%`,
                      }}
                    />
                    <b>{fmt(value)}</b>
                  </span>
                  <small>
                    {new Intl.DateTimeFormat("ru-RU", {
                      day: "numeric",
                      month: "short",
                    }).format(row.startedAt)}
                  </small>
                </button>
              ))}
            </div>
            <ul className="stage9-text-alternative">
              {chart.slice(-90).map(({ row, value }) => (
                <li key={row.id}>
                  <button type="button" onClick={() => onOpenNight(row.id)}>
                    {fmtDate(row)} — {fmt(value, selectedMetric.unit)}; открыть
                    запись
                  </button>
                </li>
              ))}
            </ul>
          </>
        ) : (
          <p>
            Для показателя нет доступных значений в выбранном периоде;
            отсутствие данных не считается нулём.
          </p>
        )}
      </div>
      <div className="candidate-calendar-section">
        <div className="candidate-calendar-heading">
          <h3>Календарь ночей</h3>
          <button
            type="button"
            onClick={() => moveMonth(-1)}
            aria-label="Предыдущий месяц"
          >
            ←
          </button>
          <span>{monthName}</span>
          <button
            type="button"
            onClick={() => moveMonth(1)}
            aria-label="Следующий месяц"
          >
            →
          </button>
        </div>
        <p>
          Ночь относится к локальной календарной дате начала записи. Несколько
          записей за дату показаны вместе; выберите дату, чтобы открыть
          последнюю запись.
        </p>
        <div
          className="candidate-calendar"
          role="group"
          aria-label={`Календарь ${monthName}`}
        >
          {["Пн", "Вт", "Ср", "Чт", "Пт", "Сб", "Вс"].map((day) => (
            <span className="candidate-calendar-weekday" key={day}>
              {day}
            </span>
          ))}
          {cells.map((cell, index) => (
            <button
              type="button"
              key={`${cell.date.toISOString()}-${index}`}
              disabled={!cell.recordings.length}
              className={`candidate-calendar-day ${cell.inMonth ? "" : "outside-month"} ${cell.analyzed === cell.recordings.length && cell.recordings.length ? "has-analysis" : cell.analyzed ? "is-partial" : "no-analysis"} ${cell.partial ? "is-partial" : ""}`}
              onClick={() => setSelectedDate(todayKey(cell.date.getTime()))}
              aria-pressed={selectedDate === todayKey(cell.date.getTime())}
              aria-label={`${new Intl.DateTimeFormat("ru-RU", { dateStyle: "full" }).format(cell.date)}: ${cell.recordings.length} записи, ${cell.analyzed} с результатом${cell.hasZero ? ", есть проанализированная ночь с нулём эпизодов" : ""}${cell.partial ? ", неполные данные" : ""}${cell.recordings.length ? ". Открыть последнюю запись" : ", записей нет"}`}
            >
              <span>{cell.date.getDate()}</span>
              {cell.recordings.length > 0 && (
                <small>
                  {cell.analyzed}/{cell.recordings.length}
                </small>
              )}
            </button>
          ))}
        </div>
        <div className="candidate-calendar-legend">
          <span>Есть записи</span>
          <span>
            Цветом отмечена полнота; текст и счётчики дублируют статус.
          </span>
        </div>
        <div className="stage9-date-summary" aria-live="polite">
          <strong>{selectedDate}</strong>
          {selectedDay?.recordings.length ? (
            <>
              <span>
                {" "}
                — {selectedDay.recordings.length} записей;{" "}
                {selectedDay.analyzed} с результатом анализа
                {selectedDay.partial ? "; есть неполная запись" : ""}.
              </span>
              <ul>
                {selectedDay.recordings.slice(0, 100).map((row) => (
                  <li key={row.id}>
                    <button type="button" onClick={() => onOpenNight(row.id)}>
                      Открыть запись {fmtDate(row)}
                      {row.snoreAnalysisStatus === "ready" &&
                      (row.snoreEpisodeCount ?? row.snoreEventCount) === 0
                        ? " · результат 0 эпизодов"
                        : ""}
                    </button>
                  </li>
                ))}
              </ul>
              {selectedDay.recordings.length > 100 && (
                <small>
                  Показаны первые 100 записей; найдите остальные по ID в поиске
                  сравнения ниже.
                </small>
              )}
            </>
          ) : (
            <span> — записей за дату нет.</span>
          )}
        </div>
      </div>
      <div className="stage9-night-compare">
        <h3>Сравнить две ночи</h3>
        <label>
          Найти дату или ID записи
          <input
            type="search"
            value={nightSearch}
            onChange={(event) => setNightSearch(event.target.value)}
            placeholder="ГГГГ-ММ-ДД или ID"
          />
        </label>
        <small>
          Для экономии DOM показаны до 100 совпадений; поиск проверяет всю
          историю.
        </small>
        <label>
          Ночь A
          <select
            value={nightA}
            onChange={(event) => setNightA(event.target.value)}
          >
            <option value="">Выберите запись</option>
            {options.map((row) => (
              <option key={row.id} value={row.id}>
                {fmtDate(row)}
              </option>
            ))}
          </select>
        </label>
        <label>
          Ночь B
          <select
            value={nightB}
            onChange={(event) => setNightB(event.target.value)}
          >
            <option value="">Выберите запись</option>
            {options.map((row) => (
              <option key={row.id} value={row.id}>
                {fmtDate(row)}
              </option>
            ))}
          </select>
        </label>
        {selectedNight && (
          <p>
            Ночь A: {fmt(selectedValue, selectedMetric.unit)}. Личная база без
            выбранных ночей A и B: n={personalValues.length}, медиана{" "}
            {fmt(baselineMedian, selectedMetric.unit)}, IQR{" "}
            {fmt(q1, selectedMetric.unit)}–{fmt(q3, selectedMetric.unit)}. Это
            сравнение только с вашей историей, не норма.
          </p>
        )}
        {selectedNight && nightBRecording && (
          <p>
            Ночь B: {fmt(comparisonValue, selectedMetric.unit)}; разница B−A:{" "}
            {selectedValue === null || comparisonValue === null
              ? "недоступна — отсутствуют значения"
              : fmt(comparisonValue - selectedValue, selectedMetric.unit)}
            .{" "}
            <button type="button" onClick={() => onOpenNight(selectedNight.id)}>
              Открыть ночь A
            </button>{" "}
            <button
              type="button"
              onClick={() => onOpenNight(nightBRecording.id)}
            >
              Открыть ночь B
            </button>
          </p>
        )}
      </div>
      <div className="stage9-heat">
        <h3>Почасовая карта отмеченных событий</h3>
        <p>
          Учитывается только известное локальное время фактического события и
          покрытых интервалов анализа. Ячейки без покрытия не нормируются и не
          трактуются как ноль.
        </p>
        <div
          className="stage9-heat-grid"
          role="img"
          aria-label="Почасовые нормированные секунды отмеченных событий на секунду известного покрытия анализа. Текстовая таблица ниже."
        >
          {heat.map((cell, hour) => (
            <div
              key={hour}
              style={{
                backgroundColor:
                  cell.rate === null
                    ? "#20283a"
                    : `hsl(170 58% ${35 + (30 * cell.rate) / (maxHeat || 1)}%)`,
                color:
                  cell.rate !== null &&
                  35 + (30 * cell.rate) / (maxHeat || 1) > 48
                    ? "#071521"
                    : "#f3f6ff",
              }}
            >
              <span>{String(hour).padStart(2, "0")}</span>
              <b>
                {cell.rate === null
                  ? "—"
                  : cell.rate.toLocaleString("ru-RU", {
                      maximumFractionDigits: 3,
                    })}
              </b>
            </div>
          ))}
        </div>
        <table className="stage9-heat-table">
          <caption>
            Нормированные секунды событий на секунду покрытого времени
          </caption>
          <thead>
            <tr>
              <th>Час</th>
              <th>Отмечено, с</th>
              <th>Покрыто, с</th>
              <th>Доля</th>
            </tr>
          </thead>
          <tbody>
            {heat.map((cell, hour) => (
              <tr key={hour}>
                <th>{String(hour).padStart(2, "0")}:00</th>
                <td>{fmt(cell.events, "с")}</td>
                <td>{fmt(cell.analyzed, "с")}</td>
                <td>
                  {cell.rate === null
                    ? "нет покрытия"
                    : fmt(cell.rate * 100, "%")}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="stage9-observations">
        <h3>Наблюдения по этой истории</h3>
        {observations.length ? (
          <ul>
            {observations.map((line) => (
              <li key={line}>{line}</li>
            ))}
          </ul>
        ) : (
          <p>
            Для автоматического описания нужно минимум три доступных ночных
            значения. Это не медицинское заключение.
          </p>
        )}
        <p>
          Периоды дат и календарь используют локальные календарные даты
          браузера; интервалы записей хранятся как абсолютное время. Часы
          перехода DST могут содержать 23 или 25 часов; тепловая карта
          объединяет повторившийся локальный час.
        </p>
      </div>
    </section>
  );
}
