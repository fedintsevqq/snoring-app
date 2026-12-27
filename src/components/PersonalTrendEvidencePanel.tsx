"use client";

import { useId, useMemo, useState } from "react";
import {
  comparableSources,
  habitBeforeAfter,
  nightLocalDate,
  personalBaseline,
  type Habit,
  type Metric,
  type NightInput,
  type Observation,
  type Reason,
} from "../lib/personal-trends";

const metricLabels: Record<Metric, string> = {
  recordedHours: "Часы записи",
  candidateMarkersPerRecordedHour:
    "Отметки предполагаемых звуков на час записи",
  restedRating: "Самооценка по дневнику (1–5)",
  observedWatchPulse: "Наблюдения пульса часов",
};
const habitLabels: Record<Habit, string> = {
  alcohol: "Алкоголь вечером",
  caffeine: "Кофеин вечером",
  lateMeal: "Поздний приём пищи",
  congestion: "Заложенность носа вечером",
  nicotine: "Никотин",
  eveningExercise: "Вечерняя физическая активность",
};
const reasons: Record<Reason, string> = {
  "no-recording": "Нет записи",
  "duplicate-id": "Повтор идентификатора записи",
  "multiple-recordings-same-day": "Несколько записей за день",
  "ineligible-recording":
    "Запись слишком короткая, неполная или с нарушенной временной шкалой",
  "analysis-unavailable": "Анализ отсутствует или покрытие менее 95%",
  "mixed-bedroom": "Запись комнаты не является подтверждённой одиночной",
  "unknown-model": "Версия модели неизвестна",
  "invalid-events": "Несогласованные отметки модели",
  "unconfirmed-diary": "Ответ в дневнике не подтверждён",
  "unavailable-watch-observations": "Недостаточно наблюдений часов",
  "unverified-device-provenance":
    "Не установлена сопоставимость устройств и условий измерения",
  "different-provenance": "Другой источник или версия измерения",
  "habit-unconfirmed": "Привычка не отмечена явно",
  "habit-not-as-planned": "Ответы не соответствуют выбранному изменению",
};
const fmt = new Intl.NumberFormat("ru-RU", { maximumFractionDigits: 2 });
const value = (observation: Observation) =>
  `${fmt.format(observation.value)} ${observation.unit}`;
function dayDisplay(date: string) {
  return date.split("-").reverse().join(".");
}
function sourceLabel(provenance: string) {
  if (provenance.startsWith("acoustic:"))
    return `Локальные отметки модели ${provenance.split(":")[1]} · одиночный режим`;
  if (provenance.startsWith("local:recording"))
    return "Локальная длительность записи";
  if (provenance.startsWith("diary-confirmed"))
    return "Явно подтверждённые ответы дневника";
  if (provenance.startsWith("health:apple-health"))
    return "Apple Health · наблюдения часов";
  if (provenance.startsWith("health:health-connect"))
    return "Health Connect · наблюдения часов";
  return provenance;
}
function missingSummary(list: readonly { reason: Reason }[]) {
  const counts = new Map<Reason, number>();
  for (const item of list)
    counts.set(item.reason, (counts.get(item.reason) ?? 0) + 1);
  return [...counts].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
}
function evidenceText(obs: Observation) {
  const e = obs.evidence;
  if (typeof e.markerCount === "number")
    return `${e.markerCount} отметок · ${fmt.format(Number(e.durationSeconds) / 3600)} ч записи · покрытие ${fmt.format(Number(e.analysisCoverage) * 100)}%`;
  if (typeof e.observedHourlyBins === "number")
    return `${e.sampleCount} наблюдений · ${e.observedHourlyBins} часовых интервалов`;
  if (typeof e.explicitRating === "number")
    return "Явно выбранная самооценка, не автоматический показатель";
  if (typeof e.durationSeconds === "number")
    return "Завершённая непрерывная запись, не измеренное время сна";
  return "Локальное наблюдение";
}
function EvidenceRow({
  observation,
  onOpenNight,
}: {
  observation: Observation;
  onOpenNight: (id: string) => void;
}) {
  return (
    <li className="personal-trend-row">
      <div>
        <strong>
          {dayDisplay(observation.localDate)} · {value(observation)}
        </strong>
        <small>{evidenceText(observation)}</small>
      </div>
      <button
        type="button"
        className="personal-trend-link"
        onClick={() => onOpenNight(observation.nightId)}
      >
        Открыть ночь {dayDisplay(observation.localDate)}
      </button>
    </li>
  );
}

export function PersonalTrendEvidencePanel({
  nights,
  timeZone,
  asOf,
  onOpenNight,
  variant = "trends",
}: {
  nights: readonly NightInput[];
  timeZone: string;
  asOf: number;
  onOpenNight: (id: string) => void;
  variant?: "today" | "trends";
}) {
  const id = useId();
  const [metric, setMetric] = useState<Metric>(
    "candidateMarkersPerRecordedHour",
  );
  const [habit, setHabit] = useState<Habit>("eveningExercise");
  const [direction, setDirection] = useState<"add" | "remove">("add");
  const [changeDate, setChangeDate] = useState("");
  const [periodDays, setPeriodDays] = useState<7 | 14 | 21 | 28>(7);
  const [provenance, setProvenance] = useState("");
  const [submitted, setSubmitted] = useState(false);
  const latestDate = useMemo(() => {
    const latest = nights
      .filter(
        (n) =>
          n.recording.status !== "recording" &&
          Number.isFinite(n.recording.startedAt) &&
          n.recording.startedAt > 0 &&
          n.recording.startedAt <= asOf,
      )
      .reduce<number | null>(
        (a, n) =>
          a === null || n.recording.startedAt > a ? n.recording.startedAt : a,
        null,
      );
    if (latest === null) return null;
    try {
      return nightLocalDate(latest, timeZone);
    } catch {
      return null;
    }
  }, [nights, asOf, timeZone]);
  const latest = useMemo(() => {
    if (!latestDate) return null;
    try {
      return personalBaseline(nights, {
        metric,
        targetDate: latestDate,
        timeZone,
        asOf,
      });
    } catch {
      return null;
    }
  }, [nights, metric, latestDate, timeZone, asOf]);
  const sources = useMemo(() => {
    if (variant !== "trends") return [];
    try {
      return comparableSources(nights, { metric, timeZone, asOf });
    } catch {
      return [];
    }
  }, [nights, metric, timeZone, asOf, variant]);
  const comparison = useMemo(() => {
    if (!submitted) return null;
    try {
      return {
        data: habitBeforeAfter(nights, {
          metric,
          habit,
          from: direction === "remove",
          to: direction === "add",
          changeDate,
          periodDays,
          timeZone,
          asOf,
          provenance,
        }),
        error: null,
      };
    } catch {
      return {
        data: null,
        error:
          "Проверьте выбранную дату и источник. Оба периода должны полностью завершиться.",
      };
    }
  }, [
    submitted,
    nights,
    metric,
    habit,
    direction,
    changeDate,
    periodDays,
    timeZone,
    asOf,
    provenance,
  ]);
  const comparisonSource = sources.some((s) => s.provenance === provenance);
  const reset = () => setSubmitted(false);
  const priorN =
    latest && "observedPriorN" in latest ? latest.observedPriorN : 0;
  const result = comparison?.data;
  return (
    <section className="personal-trend-panel" aria-labelledby={`${id}-heading`}>
      <header className="personal-trend-heading">
        <div>
          <span className="personal-trend-kicker">ЛИЧНЫЕ НАБЛЮДЕНИЯ</span>
          <h2 id={`${id}-heading`}>Ваша личная динамика</h2>
          <p>Сравнение с вашими записями, а не с медицинскими нормами.</p>
        </div>
      </header>
      <label className="personal-trend-field">
        Показатель
        <select
          aria-label="Показатель личной динамики"
          value={metric}
          onChange={(event) => {
            setMetric(event.target.value as Metric);
            setProvenance("");
            reset();
          }}
        >
          {Object.entries(metricLabels).map(([m, label]) => (
            <option key={m} value={m}>
              {label}
            </option>
          ))}
        </select>
      </label>
      {!latest?.target ? (
        <p className="personal-trend-empty">
          {latest?.exclusions[0]
            ? reasons[latest.exclusions[0].reason]
            : "Пока нет подходящей записи."}{" "}
          Пока не сравниваем.
        </p>
      ) : (
        <>
          <div className="personal-trend-current">
            <span>
              Последняя наблюдаемая ночь · {dayDisplay(latest.target.localDate)}
            </span>
            <strong>{value(latest.target)}</strong>
            <small>{sourceLabel(latest.target.provenance)}</small>
          </div>
          {latest.baseline ? (
            <div className="personal-trend-baseline">
              <div>
                <span>Ваша медиана за предыдущие ночи</span>
                <strong>
                  {fmt.format(latest.baseline.median)} {latest.target.unit}
                </strong>
                <small>
                  Средние 50% наблюдений: {fmt.format(latest.baseline.q1)}–
                  {fmt.format(latest.baseline.q3)} {latest.target.unit}.
                </small>
              </div>
              <div>
                <span>Разница с личной медианой</span>
                <strong>
                  {(latest.difference ?? 0) > 0 ? "+" : ""}
                  {fmt.format(latest.difference ?? 0)} {latest.target.unit}
                </strong>
                <small>
                  {latest.baseline.n} из {latest.expectedPriorDays} дней с
                  сопоставимыми записями.
                </small>
              </div>
            </div>
          ) : (
            <p className="personal-trend-empty">
              {metric === "observedWatchPulse"
                ? "Пульс показывается за одну запись. Для сравнения пока не установлена сопоставимость устройства и условий измерения."
                : `Пока ${priorN} сопоставимых предыдущих ночей. Для личной медианы нужно не менее семи; разницу пока не показываем.`}
            </p>
          )}
          <details className="personal-trend-details">
            <summary>Из каких записей получено наблюдение</summary>
            <ul className="personal-trend-evidence">
              <EvidenceRow
                observation={latest.target}
                onOpenNight={onOpenNight}
              />
              {(
                latest.baseline?.observations ??
                ("eligiblePrior" in latest ? (latest.eligiblePrior ?? []) : [])
              ).map((obs) => (
                <EvidenceRow
                  key={obs.nightId}
                  observation={obs}
                  onOpenNight={onOpenNight}
                />
              ))}
            </ul>
            {latest.exclusions.length > 0 && (
              <div className="personal-trend-missing">
                <strong>Не включено / пропущено</strong>
                <ul>
                  {missingSummary(latest.exclusions).map(([reason, n]) => (
                    <li key={reason}>
                      {reasons[reason]}: {n}
                    </li>
                  ))}
                </ul>
              </div>
            )}
            <p className="personal-trend-meta">
              Даты сгруппированы по началу записи в часовом поясе {timeZone}.
              Версии источников не смешиваются.
            </p>
          </details>
        </>
      )}
      {variant === "trends" && (
        <details className="personal-trend-details personal-trend-comparison">
          <summary>Сравнить привычки до и после</summary>
          <p>
            Выберите изменение и первый день нового периода. Сравним только пары
            одинаковых дней недели, где оба ответа подтверждены и источники
            совпадают.
          </p>
          <form
            className="personal-trend-form"
            onSubmit={(event) => {
              event.preventDefault();
              setSubmitted(true);
            }}
          >
            <label className="personal-trend-field">
              Привычка
              <select
                value={habit}
                onChange={(e) => {
                  setHabit(e.target.value as Habit);
                  reset();
                }}
              >
                {Object.entries(habitLabels).map(([h, label]) => (
                  <option key={h} value={h}>
                    {label}
                  </option>
                ))}
              </select>
            </label>
            <label className="personal-trend-field">
              Изменение
              <select
                value={direction}
                onChange={(e) => {
                  setDirection(e.target.value as "add" | "remove");
                  reset();
                }}
              >
                <option value="add">Было «Нет» → стало «Да»</option>
                <option value="remove">Было «Да» → стало «Нет»</option>
              </select>
            </label>
            <label className="personal-trend-field">
              Первый день после изменения
              <input
                type="date"
                value={changeDate}
                onChange={(e) => {
                  setChangeDate(e.target.value);
                  reset();
                }}
                required
              />
            </label>
            <label className="personal-trend-field">
              Дней в каждом периоде
              <select
                value={periodDays}
                onChange={(e) => {
                  setPeriodDays(Number(e.target.value) as 7 | 14 | 21 | 28);
                  reset();
                }}
              >
                {[7, 14, 21, 28].map((n) => (
                  <option key={n} value={n}>
                    {n}
                  </option>
                ))}
              </select>
            </label>
            <label className="personal-trend-field personal-trend-wide">
              Сопоставимый источник
              <select
                value={provenance}
                onChange={(e) => {
                  setProvenance(e.target.value);
                  reset();
                }}
                required
              >
                <option value="">Выберите источник</option>
                {sources.map((s) => (
                  <option key={s.provenance} value={s.provenance}>
                    {sourceLabel(s.provenance)} · {s.n} ночей
                  </option>
                ))}
              </select>
            </label>
            <button
              className="personal-trend-link personal-trend-wide"
              type="submit"
              disabled={!changeDate || !comparisonSource}
            >
              Сравнить периоды
            </button>
          </form>
          {metric === "observedWatchPulse" && (
            <p className="personal-trend-empty">
              Для межночного сравнения пульса пока недостаточно сведений об
              условиях измерения.
            </p>
          )}
          {comparison?.error && (
            <p role="status" className="personal-trend-empty">
              {comparison.error}
            </p>
          )}
          {result && (
            <div className="personal-trend-result" aria-live="polite">
              <p>
                Сопоставимые пары: {result.observedPairs} из{" "}
                {result.expectedPairs}; минимум {result.minimumPairs}.
              </p>
              {result.before &&
              result.after &&
              result.pairedMedianDifference !== null ? (
                <div className="personal-trend-baseline">
                  <div>
                    <span>До (медиана)</span>
                    <strong>
                      {fmt.format(result.before.median)}{" "}
                      {result.before.observations[0].unit}
                    </strong>
                  </div>
                  <div>
                    <span>После (медиана)</span>
                    <strong>
                      {fmt.format(result.after.median)}{" "}
                      {result.after.observations[0].unit}
                    </strong>
                  </div>
                  <div>
                    <span>Медиана парных разниц</span>
                    <strong>
                      {result.pairedMedianDifference > 0 ? "+" : ""}
                      {fmt.format(result.pairedMedianDifference)}{" "}
                      {result.after.observations[0].unit}
                    </strong>
                  </div>
                </div>
              ) : (
                <p className="personal-trend-empty">
                  Недостаточно сопоставимых подтверждённых пар. Разницу не
                  показываем.
                </p>
              )}
              {result.exclusions.length > 0 && (
                <ul className="personal-trend-missing">
                  {missingSummary(result.exclusions).map(([reason, n]) => (
                    <li key={reason}>
                      {reasons[reason]}: {n} пар
                    </li>
                  ))}
                </ul>
              )}
              {result.pairs.length > 0 && (
                <details className="personal-trend-details">
                  <summary>Записи, включённые в сравнение</summary>
                  <ul className="personal-trend-evidence">
                    {result.pairs.map((pair) => (
                      <li
                        key={pair.before.nightId}
                        className="personal-trend-pair"
                      >
                        <span>До · {dayDisplay(pair.before.localDate)}</span>
                        <button
                          type="button"
                          className="personal-trend-link"
                          onClick={() => onOpenNight(pair.before.nightId)}
                        >
                          {value(pair.before)}
                        </button>
                        <span>После · {dayDisplay(pair.after.localDate)}</span>
                        <button
                          type="button"
                          className="personal-trend-link"
                          onClick={() => onOpenNight(pair.after.nightId)}
                        >
                          {value(pair.after)}
                        </button>
                      </li>
                    ))}
                  </ul>
                </details>
              )}
              <p className="personal-trend-meta">
                Это сравнение наблюдений, не контролируемый эксперимент. Нельзя
                заключить, что изменение привычки вызвало разницу.
              </p>
            </div>
          )}
        </details>
      )}
      <p className="personal-trend-meta">
        Локально на устройстве. Не диагноз, не оценка риска. Часы записи не
        равны времени сна; отметки модели не равны подтверждённому храпу.
      </p>
    </section>
  );
}
