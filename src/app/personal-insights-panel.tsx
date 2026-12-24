"use client";

import { useMemo, useState } from "react";
import type { NightJournal, Recording } from "@/lib/recordings";
import { localDateKey, median } from "@/lib/analytics-stage9";
import {
  PERSONAL_INSIGHT_FACTORS,
  PERSONAL_INSIGHT_METRICS,
  buildPersonalObservations,
  comparePersonalGroups,
  generatePersonalObservationText,
  getPersonalGroups,
  getPersonalMetric,
  getRegularitySummary,
  type PersonalInsightFactor,
  type PersonalInsightMetric,
  type PersonalInsightsPeriod,
} from "@/lib/personal-insights";

const fmt = (value: number | null, unit = "") =>
  value === null
    ? "нет данных"
    : `${value.toLocaleString("ru-RU", { maximumFractionDigits: 1 })}${unit ? ` ${unit}` : ""}`;
const clock = (minutes: number | null) =>
  minutes === null
    ? "нет данных"
    : `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;
const factorLabel = (id: PersonalInsightFactor) =>
  PERSONAL_INSIGHT_FACTORS.find((factor) => factor.id === id)?.label ?? id;
const periodText = (period: PersonalInsightsPeriod) =>
  period.kind === "all"
    ? "весь доступный период"
    : period.kind === "days"
      ? `последние ${period.value} дней`
      : `${period.from} — ${period.through}`;

export function PersonalInsightsPanel({
  recordings,
  journals,
  now,
  onOpenNight,
}: {
  recordings: Recording[];
  journals: Record<string, NightJournal>;
  now: number;
  onOpenNight: (id: string) => void;
}) {
  const [period, setPeriod] = useState<PersonalInsightsPeriod>({
    kind: "days",
    value: 30,
  });
  const [factor, setFactor] = useState<PersonalInsightFactor>("alcohol");
  const [metric, setMetric] = useState<PersonalInsightMetric>("snoreShare");
  const [groupSearch, setGroupSearch] = useState("");
  const endOfLocalDay = useMemo(() => {
    const date = new Date(now);
    date.setHours(23, 59, 59, 999);
    return date.getTime();
  }, [now]);
  const rows = useMemo(
    () =>
      buildPersonalObservations(recordings, journals, endOfLocalDay, period),
    [recordings, journals, endOfLocalDay, period],
  );
  const comparison = useMemo(
    () => comparePersonalGroups(rows, factor, metric),
    [rows, factor, metric],
  );
  const regularity = useMemo(
    () => getRegularitySummary(rows, endOfLocalDay),
    [rows, endOfLocalDay],
  );
  const factorName = factorLabel(factor);
  const metricInfo = PERSONAL_INSIGHT_METRICS.find(
    (item) => item.id === metric,
  )!;
  const narratives = useMemo(
    () =>
      generatePersonalObservationText(
        comparison,
        factorName,
        metricInfo.label,
        periodText(period),
      ),
    [comparison, factorName, metricInfo.label, period],
  );
  const qualityRows = useMemo(() => getPersonalGroups(rows, "rested"), [rows]);
  const matchedRowIds = useMemo(
    () => new Set(rows.flatMap((row) => row.recordingIds)),
    [rows],
  );
  const excludedDeletedOrOutOfRangeJournals = Object.keys(journals).filter(
    (id) => !matchedRowIds.has(id),
  ).length;
  const groupSearchKey = groupSearch.trim().toLocaleLowerCase("ru-RU");
  const statusText: Record<typeof comparison.status, string> = {
    "diary-empty": "Дневник ещё не заполнен для выбранного периода.",
    "factor-empty":
      "Для этого фактора пока нет явно указанных значений. «Не указано» не трактуется как «нет».",
    "no-comparison": "Нет подходящей второй группы для сравнения.",
    insufficient:
      "Недостаточно наблюдений: для предварительного сравнения нужно минимум 2 пригодные даты в каждой группе.",
    preliminary:
      "Предварительное описательное сравнение доступно; размеры групп меньше порога расширенного описания.",
    extended:
      "Доступно расширенное описательное сравнение (не менее 5 пригодных дат в каждой показанной группе). Это продуктовый порог, не научно подтверждённое правило.",
    heterogeneous:
      "Разброс значений в группах сопоставим с разницей медиан; данные слишком неоднородны для содержательного сравнения.",
  };

  return (
    <section
      className="trend-card personal-insights"
      aria-labelledby="personal-insights-title"
    >
      <div className="card-heading">
        <div>
          <h2 id="personal-insights-title">Что связано с храпом</h2>
          <p>
            Личное описательное сопоставление записей и заполненных вами полей
            дневника. Наблюдаемая связь не доказывает причину.
          </p>
        </div>
      </div>
      <div className="personal-insights-controls">
        <label>
          Период
          <select
            aria-label="Период персональной аналитики"
            value={
              period.kind === "all"
                ? "all"
                : period.kind === "days"
                  ? `d${period.value}`
                  : "custom"
            }
            onChange={(event) => {
              const value = event.target.value;
              if (value === "all") setPeriod({ kind: "all" });
              else if (value === "custom")
                setPeriod({
                  kind: "custom",
                  from: localDateKey(endOfLocalDay - 29 * 86_400_000),
                  through: localDateKey(endOfLocalDay),
                });
              else
                setPeriod({
                  kind: "days",
                  value: Number(value.slice(1)) as 14 | 30 | 90 | 180,
                });
            }}
          >
            <option value="d14">Последние 14 дней</option>
            <option value="d30">Последние 30 дней</option>
            <option value="d90">Последние 90 дней</option>
            <option value="d180">Последние 180 дней</option>
            <option value="all">Весь доступный период</option>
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
                  setPeriod({ ...period, from: event.target.value })
                }
              />
            </label>
            <label>
              По дату
              <input
                type="date"
                value={period.through}
                onChange={(event) =>
                  setPeriod({ ...period, through: event.target.value })
                }
              />
            </label>
          </>
        )}
        <label>
          Фактор
          <select
            aria-label="Фактор сравнения"
            value={factor}
            onChange={(event) =>
              setFactor(event.target.value as PersonalInsightFactor)
            }
          >
            {PERSONAL_INSIGHT_FACTORS.map((option) => (
              <option key={option.id} value={option.id}>
                {option.label}
              </option>
            ))}
          </select>
        </label>
        <label>
          Показатель
          <select
            aria-label="Показатель сравнения привычек"
            value={metric}
            onChange={(event) =>
              setMetric(event.target.value as PersonalInsightMetric)
            }
          >
            {PERSONAL_INSIGHT_METRICS.map((option) => (
              <option key={option.id} value={option.id}>
                {option.label}
              </option>
            ))}
          </select>
        </label>
      </div>
      <div className="personal-insights-summary" aria-live="polite">
        <span>
          Календарных дат с завершёнными записями: <b>{rows.length}</b>
        </span>
        <span>
          Даты с заполненным дневником:{" "}
          <b>
            {regularity.diaryFilledCount}/{rows.length}
          </b>{" "}
          ({fmt(regularity.diaryCoverage * 100, "%")})
        </span>
        <span>
          Даты с пригодными данными анализа:{" "}
          <b>
            {regularity.analysisEligibleCount}/{rows.length}
          </b>{" "}
          ({fmt(regularity.analysisCoverage * 100, "%")})
        </span>
      </div>
      <div className="personal-insight-status" role="status">
        {rows.length
          ? statusText[comparison.status]
          : "Нет завершённых записей за выбранный период."}
      </div>
      <div className="personal-factor-results">
        <div className="personal-factor-heading">
          <h3>{factorName}</h3>
          <p>
            Из {comparison.totalObservations} календарных дат значение фактора
            явно указано для {comparison.factorKnownCount} (
            {fmt(comparison.factorCoverage * 100, "%")}). Для сравнения
            используются только пригодные измерения.
          </p>
        </div>
        {comparison.groups.length > 0 && (
          <div className="personal-factor-groups">
            {comparison.groups.map((group) => {
              const reference = group.key === comparison.referenceKey;
              const difference = comparison.comparisons.find(
                (item) =>
                  item.other === group.label || item.reference === group.label,
              );
              const searched = group.values.filter(
                (row) =>
                  !groupSearchKey ||
                  `${row.localDate} ${row.recordingIds.join(" ")}`
                    .toLocaleLowerCase("ru-RU")
                    .includes(groupSearchKey),
              );
              return (
                <article className="personal-factor-group" key={group.key}>
                  <h4>
                    {group.label}
                    {reference ? " · базовая группа" : ""}
                  </h4>
                  <dl>
                    <div>
                      <dt>Наблюдений, n</dt>
                      <dd>{group.n}</dd>
                    </div>
                    <div>
                      <dt>Медиана</dt>
                      <dd>{fmt(group.median, metricInfo.unit)}</dd>
                    </div>
                    <div>
                      <dt>Q1–Q3</dt>
                      <dd>
                        {fmt(group.q1, metricInfo.unit)} –{" "}
                        {fmt(group.q3, metricInfo.unit)}
                      </dd>
                    </div>
                    <div>
                      <dt>IQR</dt>
                      <dd>{fmt(group.iqr, metricInfo.unit)}</dd>
                    </div>
                    {difference && !reference && (
                      <div>
                        <dt>Разница с {difference.reference}</dt>
                        <dd>
                          {difference.absoluteDifference === null
                            ? "Недостаточно измерений"
                            : `${difference.absoluteDifference > 0 ? "+" : ""}${fmt(difference.absoluteDifference, metric === "snoreShare" ? "п.п." : metricInfo.unit)}${difference.relativePercentDifference === null ? "" : ` · ${difference.relativePercentDifference > 0 ? "+" : ""}${fmt(difference.relativePercentDifference, "% от базовой медианы")}`}{difference.status === "heterogeneous" ? " · большой разброс" : ""}`}
                        </dd>
                      </div>
                    )}
                  </dl>
                  <details>
                    <summary>Ночи этой группы ({group.values.length})</summary>
                    {group.values.length > 20 && (
                      <label>
                        Найти дату/ID
                        <input
                          type="search"
                          aria-label={`Поиск ночей группы ${group.label}`}
                          value={groupSearch}
                          onChange={(event) =>
                            setGroupSearch(event.target.value)
                          }
                        />
                      </label>
                    )}
                    <ul>
                      {searched.slice(-100).map((row) => (
                        <li key={row.localDate}>
                          <button
                            type="button"
                            onClick={() =>
                              onOpenNight(row.representativeRecordingId)
                            }
                          >
                            {row.localDate} ·{" "}
                            {fmt(
                              getPersonalMetric(row, metric),
                              metricInfo.unit,
                            )}{" "}
                            · открыть подробный отчёт ({row.recordingIds.length}{" "}
                            сессий)
                          </button>
                        </li>
                      ))}
                    </ul>
                    {searched.length > 100 && (
                      <small>Показаны последние 100 совпадений.</small>
                    )}
                  </details>
                </article>
              );
            })}
          </div>
        )}
        {comparison.groups.length < 2 && (
          <p>
            Нет подходящей второй группы. Неизвестные и пустые поля исключены, а
            не записаны как «нет».
          </p>
        )}
        {comparison.excludedAnalysisCount > 0 &&
          metric !== "rested" &&
          metric !== "durationHours" && (
            <p className="personal-data-note">
              Не включено в этот показатель из-за отсутствующего анализа,
              покрытия ниже 95% или неизвестного результата:{" "}
              {comparison.excludedAnalysisCount} дат.
            </p>
          )}
        <p className="personal-data-note">
          Сравнение только описательное: возможны другие совпадающие
          обстоятельства. Никакой причинности или медицинской оценки оно не
          устанавливает.
        </p>
      </div>
      <div
        className="personal-insight-narratives"
        aria-label="Автоматические персональные наблюдения"
      >
        <h3>Короткие наблюдения</h3>
        <ul>
          {narratives.map((text) => (
            <li key={text}>{text}</li>
          ))}
        </ul>
      </div>
      <div className="personal-regularity">
        <h3>Регулярность по локальным отметкам времени</h3>
        <dl>
          <div>
            <dt>Типичное начало записи (круговое среднее)</dt>
            <dd>
              {clock(regularity.typicalStartMinute)} · n={regularity.startCount}
            </dd>
          </div>
          <div>
            <dt>Типичное окончание записи</dt>
            <dd>
              {clock(regularity.typicalEndMinute)} · n={regularity.endCount}
            </dd>
          </div>
          <div>
            <dt>Последние 30 дней: круговой разброс начала</dt>
            <dd>
              {regularity.recent30Days.spreadHours === null
                ? "недостаточно точек"
                : `${fmt(regularity.recent30Days.spreadHours, "ч")}; n=${regularity.recent30Days.n}`}
            </dd>
          </div>
          <div>
            <dt>Предыдущие 30 дней</dt>
            <dd>
              {regularity.previous30Days.spreadHours === null
                ? "недостаточно точек"
                : `${fmt(regularity.previous30Days.spreadHours, "ч")}; n=${regularity.previous30Days.n}`}
            </dd>
          </div>
          <div>
            <dt>Доля дат с заполненным дневником</dt>
            <dd>{fmt(regularity.diaryCoverage * 100, "%")}</dd>
          </div>
        </dl>
        <p>
          Дата относится к локальному дню начала записи; время окончания берётся
          только из сохранённого endedAt. Круговая статистика корректно
          обрабатывает переход 23:50 → 00:10 через полночь. Это время записи, не
          время засыпания или измеренная регулярность сна.
        </p>
      </div>
      <div className="personal-quality-distribution">
        <h3>Показатели по субъективной оценке отдыха</h3>
        <p>
          Оценка — ваше утреннее впечатление, не объективное измерение качества
          сна. Для доли доступны только записи с полным покрытием; эпизоды
          нормированы по оценённому времени анализа.
        </p>
        {qualityRows.length ? (
          <div className="personal-quality-grid">
            {qualityRows.map(({ key, label, values }) => {
              const shares = values
                .map((row) => row.snoreShare)
                .filter((value): value is number => value !== null);
              const rates = values
                .map((row) => row.episodesPerAnalyzedHour)
                .filter((value): value is number => value !== null);
              return (
                <article key={key}>
                  <h4>{label}</h4>
                  <p>Дат с этой оценкой: {values.length}</p>
                  <p>
                    Медианная доля обнаруженного храпа:{" "}
                    {fmt(median(shares), "%")} (n={shares.length})
                  </p>
                  <p>
                    Медиана эпизодов/час покрытия:{" "}
                    {fmt(median(rates), "эпизодов/ч")} (n={rates.length})
                  </p>
                  <p>
                    Медиана длительности записи:{" "}
                    {fmt(
                      median(
                        values
                          .map((row) => getPersonalMetric(row, "durationHours"))
                          .filter((value): value is number => value !== null),
                      ),
                      "ч",
                    )}
                  </p>
                </article>
              );
            })}
          </div>
        ) : (
          <p>
            Нет явно заполненной утренней оценки. Незаполненные оценки не
            становятся средним значением.
          </p>
        )}
      </div>
      <div className="personal-privacy-note" role="note">
        <b>Локальная аналитика</b>
        <p>
          Расчёты используют только метаданные записи и существующие локальные
          записи дневника. Аудио, embeddings и модель не загружаются; содержание
          заметок не выводится в логи. Удаление или очистка истории убирает
          записи из этих результатов после обновления локальной истории.
        </p>
        {excludedDeletedOrOutOfRangeJournals > 0 && (
          <small>
            {excludedDeletedOrOutOfRangeJournals} записей дневника вне текущего
            периода или без связанной записи не анализируются.
          </small>
        )}
      </div>
    </section>
  );
}
