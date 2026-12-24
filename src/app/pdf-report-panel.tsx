"use client";

import { useEffect, useMemo, useState } from "react";
import type { NightJournal, Recording, AppSettings } from "@/lib/recordings";
import {
  filterAnalyticsPeriod,
  localDateKey,
  median,
} from "@/lib/analytics-stage9";
import {
  buildPersonalObservations,
  comparePersonalGroups,
  generatePersonalObservationText,
} from "@/lib/personal-insights";
import {
  listExperiments,
  compareExperiment,
  summarizeExperiment,
  type PersonalExperiment,
} from "@/lib/experiments";

const checkboxDefaults = {
  summary: true,
  charts: true,
  name: false,
  age: false,
  body: false,
  extra: false,
  diary: false,
  notes: false,
  position: false,
  remedies: false,
  insights: true,
  table: true,
  experiments: true,
};
type IncludeState = typeof checkboxDefaults;
const fmt = (value: number | null, unit = "") =>
  value === null
    ? "—"
    : `${value.toLocaleString("ru-RU", { maximumFractionDigits: 1 })}${unit}`;
const printDate = (value: number) =>
  new Intl.DateTimeFormat("ru-RU", {
    dateStyle: "medium",
    timeZone: undefined,
  }).format(new Date(value));

export function PdfReportPanel({
  recordings,
  journals,
  now,
  settings = undefined,
  selectedExperimentId = undefined,
  selectedNightIds = undefined,
}: {
  recordings: Recording[];
  journals: Record<string, NightJournal>;
  now: number;
  settings?: AppSettings;
  selectedExperimentId?: string;
  selectedNightIds?: string[];
}) {
  const [range, setRange] = useState("30");
  const [from, setFrom] = useState(localDateKey(now - 29 * 86_400_000));
  const [through, setThrough] = useState(localDateKey(now));
  const [selectedIds, setSelectedIds] = useState<string[]>(
    selectedNightIds ?? [],
  );
  const [sections, setSections] = useState<IncludeState>(checkboxDefaults);
  const [experimentList, setExperimentList] = useState<PersonalExperiment[]>(
    [],
  );
  const [experimentId, setExperimentId] = useState(selectedExperimentId ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [preview, setPreview] = useState(false);
  useEffect(() => {
    let mounted = true;
    void listExperiments()
      .then((items) => {
        if (mounted) setExperimentList(items);
      })
      .catch(() => undefined);
    return () => {
      mounted = false;
    };
  }, []);
  const periodRecordings = useMemo(() => {
    if (range === "latest") {
      const latest = recordings
        .filter((r) => r.status !== "recording")
        .sort((a, b) => b.startedAt - a.startedAt)[0];
      return latest ? [latest] : [];
    }
    if (range === "selected")
      return recordings.filter((r) => selectedIds.includes(r.id));
    if (range === "custom")
      return filterAnalyticsPeriod(
        recordings,
        { kind: "custom", from, through },
        now,
      );
    if (range === "experiment") {
      const item = experimentList.find((x) => x.id === experimentId);
      return item
        ? recordings.filter(
            (r) =>
              localDateKey(r.startedAt) >= item.baselineFrom &&
              localDateKey(r.startedAt) <= item.plannedEndDate,
          )
        : [];
    }
    const days = Number(range) as 7 | 14 | 30 | 90;
    return filterAnalyticsPeriod(
      recordings,
      { kind: "days", value: days },
      now,
    );
  }, [
    recordings,
    range,
    from,
    through,
    now,
    selectedIds,
    experimentList,
    experimentId,
  ]);
  const periodJournals = useMemo(
    () =>
      Object.fromEntries(
        periodRecordings.flatMap((r) =>
          journals[r.id] ? [[r.id, journals[r.id]]] : [],
        ),
      ),
    [periodRecordings, journals],
  );
  const observations = useMemo(
    () =>
      buildPersonalObservations(periodRecordings, periodJournals, now, {
        kind: "all",
      }),
    [periodRecordings, periodJournals, now],
  );
  const metrics = useMemo(
    () =>
      observations.map((row) => ({
        row,
        value: row.snoreShare,
        episodes: row.episodesPerAnalyzedHour,
        rested: row.rested,
      })),
    [observations],
  );
  const validShares = metrics
    .map((x) => x.value)
    .filter((x): x is number => x !== null);
  const validEpisodes = metrics
    .map((x) => x.episodes)
    .filter((x): x is number => x !== null);
  const totalSeconds = periodRecordings.reduce(
    (sum, r) => sum + (Number.isFinite(r.duration) ? r.duration : 0),
    0,
  );
  const analysisSeconds = periodRecordings.reduce(
    (sum, r) =>
      sum + (r.duration > 0 ? (r.snoreAnalysisCoverage ?? 0) * r.duration : 0),
    0,
  );
  const fullRows = observations.filter((r) => r.snoreShare !== null);
  const markedSeconds = fullRows.reduce(
    (sum, r) => sum + ((r.snoreShare ?? 0) * r.durationSeconds) / 100,
    0,
  );
  const episodeCount = periodRecordings.reduce(
    (sum, r) => sum + (r.snoreEpisodeCount ?? r.snoreEventCount ?? 0),
    0,
  );
  const maxEpisode = Math.max(
    0,
    ...periodRecordings.map((r) => r.snoreEventLongestSeconds ?? 0),
  );
  const coverage = totalSeconds > 0 ? analysisSeconds / totalSeconds : null;
  const experiment = experimentList.find((x) => x.id === experimentId);
  const experimentComparison = experiment
    ? compareExperiment(experiment, recordings, journals, now)
    : null;
  const includedPersonal =
    [
      sections.name && "имя",
      sections.age && "возраст",
      sections.body && "рост и вес",
      sections.extra && "дополнительные сведения",
      sections.diary && "поля дневника",
      sections.notes && "заметки",
      sections.position && "положение тела",
      sections.remedies && "отмеченные средства",
      sections.insights && "наблюдения",
      sections.experiments && "эксперименты",
    ]
      .filter(Boolean)
      .join(", ") || "личные сведения не включены";
  const chosenPeriod =
    range === "latest"
      ? "Последняя ночь"
      : range === "selected"
        ? `Выбрано ночей: ${selectedIds.length}`
        : range === "custom"
          ? `${from} — ${through}`
          : range === "experiment"
            ? `Результаты эксперимента: ${experiment?.title ?? "не выбран"}`
            : `Последние ${range} дней`;
  const personalRows = useMemo(() => {
    if (
      !sections.diary &&
      !sections.notes &&
      !sections.position &&
      !sections.remedies
    )
      return [];
    return periodRecordings
      .map((r) => ({ r, j: journals[r.id] }))
      .filter(({ j }) => j);
  }, [
    periodRecordings,
    journals,
    sections.diary,
    sections.notes,
    sections.position,
    sections.remedies,
  ]);
  const openPrint = async () => {
    setBusy(true);
    setError("");
    try {
      await document.fonts.load('9pt "Backup Report Manrope"');
      await document.fonts.ready;
      if (!preview) setPreview(true);
      window.setTimeout(() => {
        try {
          window.print();
        } catch {
          setError(
            "Среда не поддерживает локальную печать. Попробуйте открыть приложение в браузере и выбрать «Сохранить как PDF».",
          );
        } finally {
          setBusy(false);
        }
      }, 100);
    } catch (e) {
      setError(
        e instanceof Error
          ? e.message
          : "Не удалось подготовить локальный документ.",
      );
      setBusy(false);
    }
  };
  const toggleId = (id: string) =>
    setSelectedIds((ids) =>
      ids.includes(id) ? ids.filter((x) => x !== id) : [...ids, id],
    );
  return (
    <section className="pdf-report-panel" aria-labelledby="pdf-report-title">
      <div className="settings-card">
        <h2 id="pdf-report-title">Подготовить PDF для печати</h2>
        <p>
          Предварительный просмотр остаётся на устройстве. Кнопка открывает
          системный диалог печати: выберите «Сохранить как PDF». Документ не
          отправляется автоматически.
        </p>
        <div className="pdf-controls">
          <label>
            Период
            <select value={range} onChange={(e) => setRange(e.target.value)}>
              <option value="latest">Последняя ночь</option>
              <option value="7">Последние 7 дней</option>
              <option value="14">Последние 14 дней</option>
              <option value="30">Последние 30 дней</option>
              <option value="90">Последние 90 дней</option>
              <option value="custom">Произвольный период</option>
              <option value="selected">Выбранные ночи</option>
              <option value="experiment">Результаты эксперимента</option>
            </select>
          </label>
          {range === "custom" && (
            <>
              <label>
                С даты
                <input
                  type="date"
                  value={from}
                  onChange={(e) => setFrom(e.target.value)}
                />
              </label>
              <label>
                По дату
                <input
                  type="date"
                  value={through}
                  onChange={(e) => setThrough(e.target.value)}
                />
              </label>
            </>
          )}
          {range === "experiment" && (
            <label>
              Эксперимент
              <select
                value={experimentId}
                onChange={(e) => setExperimentId(e.target.value)}
              >
                <option value="">Выберите</option>
                {experimentList.map((x) => (
                  <option key={x.id} value={x.id}>
                    {x.title}
                  </option>
                ))}
              </select>
            </label>
          )}
        </div>
        {range === "selected" && (
          <fieldset className="pdf-night-selector">
            <legend>Отметьте ночи для включения</legend>
            {recordings
              .filter((r) => r.status !== "recording")
              .map((r) => (
                <label key={r.id}>
                  <input
                    type="checkbox"
                    checked={selectedIds.includes(r.id)}
                    onChange={() => toggleId(r.id)}
                  />
                  {printDate(r.startedAt)} · {r.id.slice(0, 8)}
                </label>
              ))}
          </fieldset>
        )}
        <fieldset className="pdf-includes">
          <legend>
            Что включить (минимум персональных данных выбран по умолчанию)
          </legend>
          {(
            [
              ["summary", "Общая сводка"],
              ["charts", "Графики"],
              ["name", "Имя"],
              ["age", "Возраст"],
              ["body", "Рост и вес"],
              ["extra", "Дополнительные личные сведения"],
              ["diary", "Сведения дневника"],
              ["notes", "Пользовательские заметки"],
              ["position", "Положение тела"],
              ["remedies", "Отмеченные средства"],
              ["insights", "Персональные наблюдения"],
              ["experiments", "Результаты экспериментов"],
              ["table", "Подробная таблица ночей"],
            ] as [keyof IncludeState, string][]
          ).map(([key, label]) => (
            <label key={key}>
              <input
                type="checkbox"
                checked={sections[key]}
                onChange={(e) =>
                  setSections((s) => ({ ...s, [key]: e.target.checked }))
                }
              />
              {label}
            </label>
          ))}
        </fieldset>
        <p className="pdf-included-summary">
          <b>Период:</b> {chosenPeriod}. <b>Дополнительные личные сведения:</b>{" "}
          {includedPersonal}.
        </p>
        {error && <p role="alert">{error}</p>}
        <div className="pdf-actions">
          <button className="outline-button" onClick={() => setPreview(true)}>
            Предпросмотр содержимого
          </button>
          <button
            className="button-primary small"
            disabled={busy || !periodRecordings.length}
            onClick={() => void openPrint()}
          >
            {busy ? "Подготавливаем документ…" : "Сохранить / печать PDF"}
          </button>
          <button className="outline-button" onClick={() => setPreview(false)}>
            Отмена / закрыть предпросмотр
          </button>
        </div>
      </div>
      {preview && (
        <article
          id="pdf-print-root"
          className="pdf-document"
          aria-label="Предварительный просмотр PDF"
        >
          <header className="pdf-cover">
            <span>ХрапаНет</span>
            <h1>Отчёт о наблюдениях за ночным храпом</h1>
            <p>{chosenPeriod}</p>
            <p>
              Сформировано: {printDate(now)} · Версия приложения: локальная
              сборка
            </p>
            <p>
              Записей: {periodRecordings.length} · Дат с подходящими
              измерениями: {fullRows.length} · Доля длительности с анализом:{" "}
              {coverage === null
                ? "нет данных"
                : `${(coverage * 100).toFixed(1)}%`}
            </p>
            {sections.name && settings?.profile.name && (
              <p>Имя: {settings.profile.name}</p>
            )}
            {sections.age && settings?.profile.birthDate && (
              <p>
                Возраст:{" "}
                {new Date(now).getFullYear() -
                  new Date(settings.profile.birthDate).getFullYear()}{" "}
                лет
              </p>
            )}
            {sections.body && settings && (
              <p>
                Рост: {settings.profile.heightCm ?? "не указан"} см · Вес:{" "}
                {settings.profile.weightKg ?? "не указан"} кг
              </p>
            )}
            {sections.extra && settings?.profile.knownConditions && (
              <p>Личные сведения: {settings.profile.knownConditions}</p>
            )}
          </header>
          {sections.summary && (
            <section>
              <h2>Общая сводка</h2>
              <dl className="pdf-summary-grid">
                <div>
                  <dt>Общая длительность записей</dt>
                  <dd>{(totalSeconds / 3600).toFixed(1)} ч</dd>
                </div>
                <div>
                  <dt>Время с доступным анализом</dt>
                  <dd>{(analysisSeconds / 3600).toFixed(1)} ч</dd>
                </div>
                <div>
                  <dt>Суммарно отмечено времени храпа</dt>
                  <dd>
                    {fullRows.length
                      ? `${(markedSeconds / 60).toFixed(1)} мин`
                      : "недостаточно полного анализа"}
                  </dd>
                </div>
                <div>
                  <dt>Медианная доля храпа</dt>
                  <dd>{fmt(median(validShares), "%")}</dd>
                </div>
                <div>
                  <dt>Объединённые эпизоды</dt>
                  <dd>{episodeCount}</dd>
                </div>
                <div>
                  <dt>Эпизодов на час анализа (медиана)</dt>
                  <dd>{fmt(median(validEpisodes))}</dd>
                </div>
                <div>
                  <dt>Максимальная длительность события</dt>
                  <dd>{maxEpisode ? fmt(maxEpisode, " с") : "нет данных"}</dd>
                </div>
                <div>
                  <dt>Покрытие анализа</dt>
                  <dd>
                    {coverage === null
                      ? "нет данных"
                      : `${(coverage * 100).toFixed(1)}%`}
                  </dd>
                </div>
                <div>
                  <dt>Неполных/непригодных записей</dt>
                  <dd>{periodRecordings.length - fullRows.length}</dd>
                </div>
                <div>
                  <dt>Подходящих ночей</dt>
                  <dd>{fullRows.length}</dd>
                </div>
              </dl>
            </section>
          )}
          {sections.charts && (
            <section className="pdf-charts">
              <h2>Динамика наблюдений</h2>
              <h3>Доля отмеченного времени по дате</h3>
              <svg
                viewBox={`0 0 800 210`}
                role="img"
                aria-label="График динамики доли храпа"
              >
                {metrics.map(({ row, value }, i) => {
                  const x = 40 + (i * 720) / Math.max(metrics.length - 1, 1);
                  const y =
                    value === null
                      ? 180
                      : 180 - Math.min(100, Math.max(0, value)) * 1.4;
                  return (
                    <g key={row.localDate}>
                      <line
                        x1={x}
                        y1="25"
                        x2={x}
                        y2="180"
                        stroke={value === null ? "#ccc" : "#779"}
                        strokeDasharray={value === null ? "2 5" : undefined}
                      />
                      {value !== null && (
                        <circle cx={x} cy={y} r="4" fill="#456f75" />
                      )}
                      <text x={x} y="202" fontSize="9">
                        {row.localDate.slice(5)}
                      </text>
                    </g>
                  );
                })}
              </svg>
              <p>
                Пропуски оставлены пустыми; точки не соединяются через даты без
                данных. Это метаданные записей, не измеренное время сна.
              </p>
              <div className="pdf-chart-bars">
                <h3>Длительность записей по дням</h3>
                {metrics.map(({ row }) => (
                  <div key={row.localDate}>
                    <span>{row.localDate}</span>
                    <i
                      style={{
                        width: `${Math.min(100, (row.durationSeconds / 3600 / 12) * 100)}%`,
                      }}
                    />
                    <b>{(row.durationSeconds / 3600).toFixed(1)} ч</b>
                  </div>
                ))}
              </div>
              <div className="pdf-chart-bars">
                <h3>Объединённые эпизоды по записи</h3>
                {periodRecordings.map((r) => (
                  <div key={r.id}>
                    <span>{localDateKey(r.startedAt)}</span>
                    <i
                      style={{
                        width: `${Math.min(100, (r.snoreEpisodeCount ?? r.snoreEventCount ?? 0) * 5)}%`,
                      }}
                    />
                    <b>{r.snoreEpisodeCount ?? r.snoreEventCount ?? "—"}</b>
                  </div>
                ))}
              </div>
              <div className="pdf-chart-bars">
                <h3>Субъективная оценка отдыха</h3>
                {metrics.map(({ row, rested }) => (
                  <div key={row.localDate}>
                    <span>{row.localDate}</span>
                    <i
                      style={{
                        width: `${rested === null ? 0 : (rested / 5) * 100}%`,
                      }}
                    />
                    <b>{rested ?? "—"}/5</b>
                  </div>
                ))}
              </div>
              <h3>Распределение по локальному часу начала записи</h3>
              <div className="pdf-time-bars">
                {Array.from({ length: 24 }, (_, hour) => ({
                  hour,
                  count: periodRecordings.filter(
                    (r) => new Date(r.startedAt).getHours() === hour,
                  ).length,
                })).map(({ hour, count }) => (
                  <div key={hour}>
                    <span>{String(hour).padStart(2, "0")}:00</span>
                    <i style={{ height: `${Math.max(2, count * 8)}px` }} />
                    <b>{count || "—"}</b>
                  </div>
                ))}
              </div>
              <p>
                Время записи, не время засыпания. Нулевые и отсутствующие
                события визуально различаются в таблице.
              </p>
            </section>
          )}
          {sections.insights && (
            <section>
              <h2>Персональные наблюдения</h2>
              <p>
                {generatePersonalObservationText(
                  comparePersonalGroups(observations, "alcohol", "snoreShare"),
                  "алкоголь",
                  "долю отмеченного времени храпа",
                  chosenPeriod,
                ).join(" ")}
              </p>
              <p>
                Описательные сравнения могут зависеть от других совпадающих
                обстоятельств и не доказывают причинность.
              </p>
            </section>
          )}
          {sections.experiments && experiment && experimentComparison && (
            <section>
              <h2>Эксперимент: {experiment.title}</h2>
              <p>
                {summarizeExperiment(experimentComparison, experiment.title)}
              </p>
              <p>
                Исходная группа: n={experimentComparison.baseline.n}; с отметкой
                использования: n={experimentComparison.used.n}; без отметки: n=
                {experimentComparison.notUsed.n}.
              </p>
            </section>
          )}
          {(sections.diary ||
            sections.position ||
            sections.remedies ||
            sections.notes) &&
            personalRows.length > 0 && (
              <section>
                <h2>Выбранные сведения дневника</h2>
                {personalRows.map(({ r, j }) => (
                  <p key={r.id}>
                    {localDateKey(r.startedAt)}
                    {sections.diary && j?.alcohol !== undefined
                      ? ` · алкоголь: ${j.alcohol ? "да" : "нет"}`
                      : ""}
                    {sections.diary && j?.caffeine !== undefined
                      ? ` · кофеин: ${j.caffeine ? "да" : "нет"}`
                      : ""}
                    {sections.diary && j?.lateMeal !== undefined
                      ? ` · поздняя еда: ${j.lateMeal ? "да" : "нет"}`
                      : ""}
                    {sections.diary && j?.congestion !== undefined
                      ? ` · заложенность: ${j.congestion ? "да" : "нет"}`
                      : ""}
                    {sections.position && j?.position
                      ? ` · положение: ${j.position}`
                      : ""}
                    {sections.remedies && j?.remedyUse
                      ? ` · средства: ${j.remedyUse.state === "none" ? "не использовались" : j.remedyUse.state === "some" ? j.remedyUse.items.map((x) => x.label).join(", ") || "использование отмечено, средство не указано" : "не указано"}`
                      : ""}
                    {sections.notes && j?.note ? ` · заметка: ${j.note}` : ""}
                  </p>
                ))}
              </section>
            )}
          {sections.table && (
            <section>
              <h2>Подробная таблица ночей</h2>
              <div className="pdf-table-wrap">
                <table>
                  <thead>
                    <tr>
                      <th>Дата</th>
                      <th>Запись</th>
                      <th>Храп</th>
                      <th>Доля</th>
                      <th>Эпизоды</th>
                      <th>Покрытие</th>
                      {sections.diary && <th>Самочувствие</th>}
                    </tr>
                  </thead>
                  <tbody>
                    {periodRecordings.map((r) => {
                      const j = journals[r.id];
                      return (
                        <tr key={r.id}>
                          <td>{printDate(r.startedAt)}</td>
                          <td>
                            {(r.duration / 3600).toFixed(1)} ч
                            {r.status === "interrupted" ? " · прервана" : ""}
                          </td>
                          <td>
                            {r.snoreEventDurationSeconds === undefined
                              ? "—"
                              : `${Math.round(r.snoreEventDurationSeconds / 60)} мин`}
                          </td>
                          <td>
                            {r.snoreAnalysisCoverage === 1 && r.duration
                              ? fmt(
                                  ((r.snoreEventDurationSeconds ?? 0) /
                                    r.duration) *
                                    100,
                                  "%",
                                )
                              : "—"}
                          </td>
                          <td>
                            {r.snoreEpisodeCount ?? r.snoreEventCount ?? "—"}
                          </td>
                          <td>
                            {r.snoreAnalysisCoverage === undefined
                              ? "—"
                              : fmt(r.snoreAnalysisCoverage * 100, "%")}
                          </td>
                          {sections.diary && (
                            <td>
                              {j?.morningCheckIn?.feeling ?? j?.rested ?? "—"}
                            </td>
                          )}
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </section>
          )}
          <footer>
            <h2>Ограничения</h2>
            <ul>
              <li>
                Автоматические отметки могут быть ложными или пропускать
                события.
              </li>
              <li>Длительность аудиозаписи не является длительностью сна.</li>
              <li>
                Итоги ограничены доступным анализом, сохранёнными метаданными и
                заполненными дневниками.
              </li>
              <li>
                Отчёт не является диагнозом, медицинским заключением или
                назначением лечения.
              </li>
            </ul>
            <p>
              Локальная копия для личного обсуждения; содержание зависит от
              включённых разделов пользователя.
            </p>
          </footer>
        </article>
      )}
    </section>
  );
}
