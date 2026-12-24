import { useMemo } from "react";
import {
  filterAnalyticsPeriod,
  getPeriodBounds,
  localDateKey,
  type AnalyticsPeriod,
} from "@/lib/analytics-stage9";
import type { NightJournal, Recording } from "@/lib/recordings";
import {
  formatCandidateSoundSummary,
  getCandidateSoundRateComparison,
  getCandidateSoundTrend,
  getReviewedSnoreTrend,
  getSleepDiaryAnalytics,
} from "@/lib/sleep-insights";

type TrendRange = 7 | 14 | 30 | 90;
type Props = {
  recordings: Recording[];
  now: number;
  rangeDays: TrendRange;
  onRangeChange: (days: TrendRange) => void;
  analyticsPeriod?: AnalyticsPeriod;
  onAnalyticsPeriodChange?: (period: AnalyticsPeriod) => void;
  onOpenNight: (recordingId: string) => void;
};

const dateKey = (value: Date) =>
  `${value.getFullYear()}-${value.getMonth()}-${value.getDate()}`;
const dateLabel = (time: number) =>
  new Intl.DateTimeFormat("ru-RU", { day: "numeric", month: "short" }).format(
    new Date(time),
  );
const russianPlural = (value: number, forms: [string, string, string]) => {
  const remainder100 = value % 100;
  const remainder10 = value % 10;
  if (remainder100 >= 11 && remainder100 <= 14) return forms[2];
  if (remainder10 === 1) return forms[0];
  if (remainder10 >= 2 && remainder10 <= 4) return forms[1];
  return forms[2];
};

export function CandidateSoundTrend({
  recordings,
  now,
  rangeDays,
  onRangeChange,
  analyticsPeriod,
  onAnalyticsPeriodChange,
  onOpenNight,
}: Props) {
  const sharedPeriod = useMemo(
    () => analyticsPeriod ?? { kind: "days" as const, value: rangeDays },
    [analyticsPeriod, rangeDays],
  );
  const periodBounds = getPeriodBounds(sharedPeriod, now);
  const currentPeriodRecordings = useMemo(
    () => filterAnalyticsPeriod(recordings, sharedPeriod, now),
    [now, sharedPeriod, recordings],
  );
  const previousPeriodRecordings = useMemo(() => {
    if (!periodBounds) return [];
    const span = periodBounds.end - periodBounds.start;
    return recordings.filter(
      (recording) =>
        recording.startedAt >= periodBounds.start - span &&
        recording.startedAt < periodBounds.start,
    );
  }, [periodBounds, recordings]);
  const currentPeriod = useMemo(
    () => getCandidateSoundTrend(currentPeriodRecordings),
    [currentPeriodRecordings],
  );
  const previousPeriod = useMemo(
    () => getCandidateSoundTrend(previousPeriodRecordings),
    [previousPeriodRecordings],
  );
  const comparison = useMemo(
    () =>
      getCandidateSoundRateComparison(
        currentPeriodRecordings,
        previousPeriodRecordings,
      ),
    [currentPeriodRecordings, previousPeriodRecordings],
  );
  const currentMonthKey = (() => {
    const date = new Date(now);
    return date.getFullYear() * 12 + date.getMonth();
  })();
  const monthStart = useMemo(
    () => new Date(Math.floor(currentMonthKey / 12), currentMonthKey % 12, 1),
    [currentMonthKey],
  );
  const monthEnd = useMemo(
    () => new Date(monthStart.getFullYear(), monthStart.getMonth() + 1),
    [monthStart],
  );
  const monthTrend = useMemo(
    () =>
      getCandidateSoundTrend(
        recordings.filter(
          (recording) =>
            recording.startedAt >= monthStart.getTime() &&
            recording.startedAt < monthEnd.getTime(),
        ),
      ),
    [monthEnd, monthStart, recordings],
  );
  const calendar = useMemo(() => {
    const firstWeekday = (monthStart.getDay() + 6) % 7;
    const monthDays = new Date(
      monthStart.getFullYear(),
      monthStart.getMonth() + 1,
      0,
    ).getDate();
    const cellCount = Math.ceil((firstWeekday + monthDays) / 7) * 7;
    const monthRecordings = recordings.filter(
      (recording) =>
        recording.startedAt >= monthStart.getTime() &&
        recording.startedAt < monthEnd.getTime(),
    );
    const analyzedById = new Map(
      monthTrend.nights.map((night) => [night.id, night]),
    );
    return Array.from({ length: cellCount }, (_, index) => {
      const day = index - firstWeekday + 1;
      const date = new Date(
        monthStart.getFullYear(),
        monthStart.getMonth(),
        day,
        12,
      );
      const rows = monthRecordings
        .filter(
          (recording) =>
            dateKey(new Date(recording.startedAt)) === dateKey(date),
        )
        .sort((a, b) => b.startedAt - a.startedAt);
      const analyzed = rows
        .map((recording) => analyzedById.get(recording.id))
        .filter((night) => night !== undefined);
      return {
        date,
        inMonth: date.getMonth() === monthStart.getMonth(),
        rows,
        analyzedCount: analyzed.length,
        eventCount: analyzed.reduce((sum, night) => sum + night.eventCount, 0),
        partial: analyzed.some((night) => night.partial),
      };
    });
  }, [monthEnd, monthStart, monthTrend.nights, recordings]);
  const allRecentNights = [...currentPeriod.nights].sort(
    (a, b) => a.startedAt - b.startedAt,
  );
  const recentNights = allRecentNights.slice(-90);
  const maxCount = Math.max(
    1,
    ...recentNights.map((night) => night.eventCount),
  );
  const maxTiming = Math.max(1, ...currentPeriod.timingBuckets);
  const summary = formatCandidateSoundSummary(currentPeriod);
  const timingLabels = [
    "0–3 ч",
    "3–6 ч",
    "6–9 ч",
    "9–12 ч",
    "12–15 ч",
    "15–18 ч",
    "18–21 ч",
    "21–24 ч",
    "24+ ч",
  ];
  const monthName = new Intl.DateTimeFormat("ru-RU", {
    month: "long",
    year: "numeric",
  }).format(monthStart);
  const weekdays = ["Пн", "Вт", "Ср", "Чт", "Пт", "Сб", "Вс"];

  return (
    <section className="trend-card candidate-sound-trend">
      <div className="card-heading candidate-trend-heading">
        <div>
          <h2>Отмеченные звуки</h2>
          <p>Сводка модельных меток, а не подтверждённый храп.</p>
        </div>
        <label className="candidate-range-control">
          Период
          <select
            aria-label="Период динамики звуков"
            value={
              sharedPeriod.kind === "days"
                ? `d${sharedPeriod.value}`
                : sharedPeriod.kind === "months"
                  ? `m${sharedPeriod.value}`
                  : "custom"
            }
            onChange={(event) => {
              const value = event.target.value;
              if (value === "custom")
                onAnalyticsPeriodChange?.({
                  kind: "custom",
                  from: localDateKey(now - 29 * 86_400_000),
                  through: localDateKey(now),
                });
              else if (value.startsWith("d")) {
                const days = Number(value.slice(1)) as TrendRange;
                onRangeChange(days);
                onAnalyticsPeriodChange?.({ kind: "days", value: days });
              } else
                onAnalyticsPeriodChange?.({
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
      </div>
      {sharedPeriod.kind === "custom" && onAnalyticsPeriodChange && (
        <div className="stage9-controls">
          <label>
            С даты
            <input
              type="date"
              value={sharedPeriod.from}
              onChange={(event) =>
                onAnalyticsPeriodChange({
                  ...sharedPeriod,
                  from: event.target.value,
                })
              }
            />
          </label>
          <label>
            По дату
            <input
              type="date"
              value={sharedPeriod.through}
              onChange={(event) =>
                onAnalyticsPeriodChange({
                  ...sharedPeriod,
                  through: event.target.value,
                })
              }
            />
          </label>
        </div>
      )}
      <div className="candidate-trend-summary">
        <div>
          <span>Модельных меток за период</span>
          <b>{summary.markerCount}</b>
        </div>
        <div>
          <span>Отмеченная длительность</span>
          <b>{summary.markedDuration}</b>
        </div>
        <div>
          <span>Ночей с результатом анализа</span>
          <b>{currentPeriod.analyzedNights}</b>
        </div>
      </div>
      <div className="candidate-period-comparison" aria-live="polite">
        <b>
          {sharedPeriod.kind === "days"
            ? `Предыдущие ${sharedPeriod.value} дней:`
            : "Предыдущий равный период:"}
        </b>{" "}
        {previousPeriod.analyzedNights
          ? `${previousPeriod.eventCount} ${russianPlural(previousPeriod.eventCount, ["метка", "метки", "меток"])}`
          : "нет результатов анализа"}
        <span>
          {comparison.change === "insufficient"
            ? `Частота не сравнивается: нужно минимум две готовые ночи с покрытием от 95% в каждом периоде (сейчас ${comparison.currentNights} и ${comparison.previousNights}).`
            : `Модельных меток на час записи: ${comparison.currentMarkersPerHour!.toLocaleString("ru-RU", { maximumFractionDigits: 1 })} в выбранном периоде и ${comparison.previousMarkersPerHour!.toLocaleString("ru-RU", { maximumFractionDigits: 1 })} в предыдущем.`}
        </span>
        {(currentPeriod.analyzedNights > 0 ||
          previousPeriod.analyzedNights > 0) && (
          <small>
            Для сравнения учитываются только готовые записи с покрытием от 95%;
            это описательная частота модельных меток, не изменение здоровья.
          </small>
        )}
      </div>
      {currentPeriod.partialNights > 0 && (
        <p className="candidate-trend-partial" role="note">
          Для {currentPeriod.partialNights}{" "}
          {russianPlural(currentPeriod.partialNights, [
            "ночи",
            "ночей",
            "ночей",
          ])}{" "}
          анализ был неполным или запись восстановлена. Результаты могут быть
          частичными.
        </p>
      )}
      <div className="candidate-trend-chart">
        <h3>Модельные метки по ночам за выбранный период</h3>
        {recentNights.length ? (
          <div className="candidate-night-bars">
            {recentNights.map((night) => (
              <button
                type="button"
                key={night.id}
                className={night.partial ? "is-partial" : ""}
                title={`${dateLabel(night.startedAt)}: ${night.eventCount} ${russianPlural(night.eventCount, ["метка", "метки", "меток"])}${night.partial ? " · анализ неполный" : ""}`}
                aria-label={`${dateLabel(night.startedAt)}: ${night.eventCount} ${russianPlural(night.eventCount, ["модельная метка", "модельные метки", "модельных меток"])}${night.partial ? ", анализ неполный" : ""}. Открыть запись`}
                onClick={() => onOpenNight(night.id)}
              >
                <span>
                  <i
                    style={{
                      height: `${night.eventCount ? Math.max(6, (night.eventCount / maxCount) * 100) : 3}%`,
                    }}
                  />
                  <b>{night.eventCount}</b>
                </span>
                <small>{dateLabel(night.startedAt)}</small>
                {night.partial && <em>частично</em>}
              </button>
            ))}
          </div>
        ) : (
          <p className="candidate-trend-empty">
            За выбранный период нет ночей с результатом анализа. Это не
            означает, что звуков не было.
          </p>
        )}
        {allRecentNights.length > recentNights.length && (
          <p role="note">
            Показаны последние {recentNights.length} из {allRecentNights.length}{" "}
            ночей для ограничения числа элементов; остальные остаются в сводках
            и календаре.
          </p>
        )}
      </div>
      <div className="candidate-timing-distribution">
        <h3>Время активной записи до фрагментов</h3>
        <p>
          Отсчёт идёт от начала записи; паузы не учитываются. Распределение не
          показывает стадии сна.
        </p>
        <div>
          {currentPeriod.timingBuckets.map((count, index) => (
            <div key={timingLabels[index]}>
              <span>{timingLabels[index]}</span>
              <i>
                <b style={{ width: `${(count / maxTiming) * 100}%` }} />
              </i>
              <strong>{count}</strong>
            </div>
          ))}
        </div>
      </div>
      <div className="candidate-calendar-section">
        <div className="candidate-calendar-heading">
          <h3>Календарь анализа</h3>
          <span>{monthName}</span>
        </div>
        <p>
          День определяется по дате начала записи. Нажмите на дату, чтобы
          открыть её запись.
        </p>
        <div
          className="candidate-calendar"
          aria-label={`Календарь записей за ${monthName}`}
          role="group"
        >
          {weekdays.map((weekday) => (
            <span className="candidate-calendar-weekday" key={weekday}>
              {weekday}
            </span>
          ))}
          {calendar.map((day, index) => (
            <button
              type="button"
              key={`${dateKey(day.date)}-${index}`}
              className={`candidate-calendar-day ${day.inMonth ? "" : "outside-month"} ${day.analyzedCount ? "has-analysis" : "no-analysis"} ${day.partial ? "is-partial" : ""}`}
              disabled={!day.rows.length}
              aria-label={`${new Intl.DateTimeFormat("ru-RU", { dateStyle: "full" }).format(day.date)}. ${day.rows.length ? `${day.analyzedCount} ${russianPlural(day.analyzedCount, ["запись с анализом", "записи с анализом", "записей с анализом"])}, ${day.eventCount} ${russianPlural(day.eventCount, ["модельная метка", "модельные метки", "модельных меток"])}` : "записей нет"}${day.partial ? ", есть неполный анализ" : ""}${day.rows.length ? ". Открыть запись" : ""}`}
              title={
                day.rows.length
                  ? `${day.analyzedCount} ${russianPlural(day.analyzedCount, ["анализ", "анализа", "анализов"])} · ${day.eventCount} ${russianPlural(day.eventCount, ["метка", "метки", "меток"])}`
                  : "Записей нет"
              }
              onClick={() => day.rows[0] && onOpenNight(day.rows[0].id)}
            >
              <span>{day.date.getDate()}</span>
              {day.rows.length > 0 && (
                <small>{day.analyzedCount ? day.eventCount : "—"}</small>
              )}
            </button>
          ))}
        </div>
        <div className="candidate-calendar-legend">
          <span>
            <i className="has-analysis" />
            Есть результат анализа
          </span>
          <span>
            <i className="no-analysis" />
            Запись без результата
          </span>
          <span>— анализ не выполнен</span>
        </div>
      </div>
      <p className="candidate-trend-disclaimer">
        Модель может ошибаться. Длительность объединяет пересекающиеся
        интервалы; число меток и временное распределение — описательные данные,
        не диагноз и не оценка стадий сна.
      </p>
    </section>
  );
}

export function SleepDiaryAnalyticsPanel({
  recordings,
  journals,
  now,
  rangeDays,
  analyticsPeriod,
}: {
  recordings: Recording[];
  journals: Record<string, NightJournal>;
  now: number;
  rangeDays: TrendRange;
  analyticsPeriod?: AnalyticsPeriod;
}) {
  const periodRecordings = filterAnalyticsPeriod(
    recordings,
    analyticsPeriod ?? { kind: "days", value: rangeDays },
    now,
  );
  const periodRecordingIds = new Set(
    periodRecordings.map((recording) => recording.id),
  );
  const periodJournals = Object.fromEntries(
    Object.entries(journals).filter(([recordingId]) =>
      periodRecordingIds.has(recordingId),
    ),
  );
  const analytics = getSleepDiaryAnalytics(periodRecordings, periodJournals);
  const reportBounds = getPeriodBounds(
    analyticsPeriod ?? { kind: "days", value: rangeDays },
    now,
  );
  const previousPeriodRecordings = reportBounds
    ? recordings.filter((recording) => {
        const span = reportBounds.end - reportBounds.start;
        return (
          recording.startedAt >= reportBounds.start - span &&
          recording.startedAt < reportBounds.start
        );
      })
    : [];
  const snoreTrend = getReviewedSnoreTrend(
    recordings,
    journals,
    now,
    rangeDays,
    { current: periodRecordings, previous: previousPeriodRecordings },
  );
  const deviceRows = analytics.deviceSummaries.filter(
    (summary) => summary.nights,
  );
  const periodLabel =
    analyticsPeriod?.kind === "custom"
      ? `${analyticsPeriod.from} — ${analyticsPeriod.through}`
      : analyticsPeriod?.kind === "months"
        ? `${analyticsPeriod.value} месяцев`
        : `${analyticsPeriod?.value ?? rangeDays} дней`;
  const symptomCount =
    analytics.symptomNights.witnessedBreathingPause +
    analytics.symptomNights.gaspingOrChoking +
    analytics.symptomNights.daytimeSleepiness +
    analytics.symptomNights.morningHeadache;
  const medicalGuidance = (
    <div className="sleep-medical-guidance">
      <h3>Медицинские рекомендации</h3>
      {analytics.nightsWithBreathingConcern > 0 ? (
        <p className="sleep-medical-alert" role="note">
          В дневнике отмечены паузы дыхания, пробуждения с удушьем или сильная
          дневная сонливость. Это не диагноз, но повод обсудить симптомы с
          врачом или специалистом по сну — не полагайтесь на аудиозапись для
          исключения апноэ.
        </p>
      ) : (
        <p>
          Если близкие замечают паузы дыхания, вы просыпаетесь с удушьем или
          регулярно испытываете сильную дневную сонливость, обратитесь к врачу
          или специалисту по сну. Приложение не может подтвердить или исключить
          апноэ.
        </p>
      )}
      {symptomCount > 0 && (
        <p className="sleep-medical-count">
          В дневнике отмечено {symptomCount} наблюдений из этой группы; это
          количество отметок, а не оценка риска.
        </p>
      )}
      <ul>
        <li>
          Не отменяйте и не меняйте назначенные лекарства или PAP/CPAP терапию
          на основании графиков приложения.
        </li>
        <li>
          Капу для выдвижения нижней челюсти подбирайте с квалифицированным
          стоматологом или врачом; отметка в дневнике не заменяет подбор.
        </li>
        <li>
          Назальные полоски, ремешки и позиционные средства не позволяют
          исключить апноэ и не заменяют назначенное лечение.
        </li>
      </ul>
      <small>
        Это общая информация, не персональный диагноз или план лечения. При
        затруднённом дыхании в бодрствовании обращайтесь за срочной медицинской
        помощью.
      </small>
    </div>
  );
  return (
    <section className="trend-card sleep-diary-analytics">
      <div className="card-heading">
        <div>
          <h2>Аналитика сна</h2>
          <p>Личные отметки, самооценка и наблюдения по ночам.</p>
        </div>
      </div>
      <div className="sleep-analytics-summary">
        <div>
          <span>Ночей с дневником</span>
          <b>{analytics.journalNights}</b>
        </div>
        <div>
          <span>Средняя самооценка отдыха</span>
          <b>
            {analytics.averageRested === null
              ? "—"
              : `${analytics.averageRested.toFixed(1)} / 5`}
          </b>
        </div>
        <div>
          <span>Ночей с отмеченными симптомами</span>
          <b>{analytics.nightsWithBreathingConcern}</b>
        </div>
      </div>
      <div
        className="personal-sleep-recommendations"
        role="region"
        aria-labelledby="personal-sleep-recommendations-title"
      >
        <h3 id="personal-sleep-recommendations-title">Ваши следующие шаги</h3>
        <p>
          За выбранный период ({periodLabel}) готовый анализ с покрытием от 95%
          есть у {snoreTrend.currentAnalyzedNights}{" "}
          {russianPlural(snoreTrend.currentAnalyzedNights, [
            "ночи",
            "ночей",
            "ночей",
          ])}
          ; все кандидатные метки проверены за{" "}
          {snoreTrend.currentReviewedNights}{" "}
          {russianPlural(snoreTrend.currentReviewedNights, [
            "ночь",
            "ночи",
            "ночей",
          ])}
          , дневник заполнен за {analytics.journalNights}{" "}
          {russianPlural(analytics.journalNights, ["ночь", "ночи", "ночей"])}.
        </p>
        <ul>
          {analytics.nightsWithBreathingConcern > 0 ? (
            <li>
              Поскольку вы отметили паузы дыхания, пробуждения с удушьем или
              сильную дневную сонливость, обсудите это с врачом или специалистом
              по сну. Не ждите, пока изменятся графики приложения.
            </li>
          ) : (
            <li>
              Если такие симптомы появятся или их заметит близкий человек,
              обратитесь к врачу: аудиозапись не может исключить апноэ.
            </li>
          )}
          {snoreTrend.change === "higher" ? (
            <li>
              В проверенных вами ночах стало больше подтверждённых вами
              модельных меток на час записи, чем в предыдущем равном периоде.
              Если это совпадает с вашими ощущениями или беспокоит, обсудите
              наблюдения с врачом; это не подтверждает ухудшение или диагноз.
            </li>
          ) : snoreTrend.change === "lower" ? (
            <li>
              В проверенных вами ночах стало меньше подтверждённых вами
              модельных меток на час записи. Считайте это личным наблюдением, а
              не доказательством улучшения или основанием менять лечение.
            </li>
          ) : snoreTrend.change === "same" ? (
            <li>
              Частота подтверждённых вами модельных меток на час записи
              сопоставима с предыдущим периодом. Продолжайте отмечать
              самочувствие, если хотите наблюдать личную динамику.
            </li>
          ) : (
            <li>
              Для сравнения нужны минимум две полностью проверенные ночи в
              каждом периоде. Проверяйте метки вручную и заполняйте дневник —
              пропуски и неполный анализ не означают отсутствия храпа.
            </li>
          )}
          {analytics.averageRested !== null && analytics.averageRested < 3 && (
            <li>
              В дневнике средняя оценка отдыха ниже 3 из 5. Если усталость
              сохраняется или мешает днём, обсудите это с медицинским
              специалистом.
            </li>
          )}
          {deviceRows.length > 0 && (
            <li>
              Вы отмечали устройство «{deviceRows[0].label}». Продолжайте
              фиксировать его использование и самочувствие, но не считайте
              совпадение доказательством эффективности или заменой назначенного
              лечения.
            </li>
          )}
        </ul>
        <small>
          Модельные метки — только описательные звуковые данные, а не диагноз.
          Частота рассчитана по часам записи, не по фактическому времени сна. Не
          меняйте лечение по этим сравнениям.
        </small>
      </div>
      {analytics.journalNights ? (
        <>
          <div className="sleep-device-analytics">
            <h3>Устройства и личные наблюдения</h3>
            <p>
              Сравниваем только ночи, где вы сами отметили использование.
              Отметка устройства не означает, что оно помогло или подходит вам.
            </p>
            <div className="sleep-device-rows">
              {deviceRows.length ? (
                deviceRows.map((summary) => (
                  <div
                    className="sleep-device-row"
                    key={summary.deviceId ?? "none"}
                  >
                    <b>{summary.label}</b>
                    <span>
                      {summary.nights}{" "}
                      {russianPlural(summary.nights, ["ночь", "ночи", "ночей"])}
                    </span>
                    <span>
                      Отдых:{" "}
                      {summary.averageRested === null
                        ? "нет оценки"
                        : `${summary.averageRested.toFixed(1)} / 5`}
                    </span>
                    <span>
                      Полный анализ: {summary.fullyAnalyzedNights}{" "}
                      {russianPlural(summary.fullyAnalyzedNights, [
                        "ночь",
                        "ночи",
                        "ночей",
                      ])}
                    </span>
                    <span>
                      Модельные метки/час записи:{" "}
                      {summary.candidateMarkersPerRecordedHour === null
                        ? "—"
                        : summary.candidateMarkersPerRecordedHour.toFixed(1)}
                    </span>
                  </div>
                ))
              ) : (
                <p>Пока нет ночей с отметками об устройствах.</p>
              )}
            </div>
            <p className="sleep-analytics-caveat">
              Метки аудиомодели могут ошибаться и не подтверждают храп. Запись
              измеряет время работы микрофона, а не фактическое время сна.
              Наблюдения не доказывают эффективность устройства: на них влияют
              продолжительность и полнота записи, другие привычки и случайные
              факторы.
            </p>
          </div>
        </>
      ) : (
        <p className="sleep-analytics-empty">
          После заполнения дневника здесь появятся личные наблюдения по отдыху,
          симптомам и устройствам. Пока недостаточно данных для сравнения.
        </p>
      )}
      {medicalGuidance}
    </section>
  );
}
