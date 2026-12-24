"use client";

import { useEffect, useMemo, useState } from "react";
import type { NightJournal, Recording } from "@/lib/recordings";
import {
  compareExperiment,
  deleteExperiment,
  EXPERIMENT_CATEGORIES,
  getExperimentPreferences,
  listExperiments,
  saveExperiment,
  setExperimentArchived,
  summarizeExperiment,
  type ExperimentCategory,
  type ExperimentMetric,
  type ExperimentStatus,
  type PersonalExperiment,
  type RemedyOption,
} from "@/lib/experiments";

const todayKey = (now: number) => {
  const d = new Date(now);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};
const categoryLabels: Record<ExperimentCategory, string> = {
  position: "Положение тела",
  pillow: "Подушка",
  "nasal-strip": "Носовая полоска",
  "nasal-dilator": "Назальный расширитель",
  "dental-appliance": "Индивидуальная капа",
  humidifier: "Увлажнитель",
  "room-temperature": "Температура спальни",
  bedtime: "Время отхода ко сну",
  "evening-activity": "Вечерняя активность",
  other: "Другое",
};
const metricLabels: Record<ExperimentMetric, string> = {
  snoreShare: "Медианная доля отмеченного храпа",
  markedSeconds: "Длительность отмеченного храпа",
  episodesPerHour: "Объединённые эпизоды на час анализа",
  maxEpisodeSeconds: "Максимальный эпизод",
  rested: "Утренняя оценка отдыха",
  durationHours: "Длительность записи",
};
const statusLabels: Record<ExperimentStatus, string> = {
  planned: "Запланирован",
  active: "Активен",
  paused: "Приостановлен",
  completed: "Завершён",
  cancelled: "Отменён",
};
const fmt = (n: number | null, metric: ExperimentMetric) =>
  n === null
    ? "нет данных"
    : `${n.toLocaleString("ru-RU", { maximumFractionDigits: 1 })}${metric === "snoreShare" ? "%" : metric === "durationHours" ? " ч" : metric === "markedSeconds" || metric === "maxEpisodeSeconds" ? " с" : ""}`;
const makeNew = (now: number): PersonalExperiment => {
  const today = todayKey(now);
  const before = new Date(now);
  before.setDate(before.getDate() - 13);
  const from = todayKey(before.getTime());
  return {
    id: crypto.randomUUID(),
    title: "",
    category: "other",
    description: "",
    startDate: today,
    plannedEndDate: today,
    baselineFrom: from,
    baselineThrough: today,
    metric: "snoreShare",
    notes: "",
    status: "planned",
    archived: false,
    createdAt: now,
    updatedAt: now,
  };
};

export function ExperimentsPanel({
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
  const [items, setItems] = useState<PersonalExperiment[]>([]);
  const [remedyOptions, setRemedyOptions] = useState<RemedyOption[]>([]);
  const [editing, setEditing] = useState<PersonalExperiment | null>(null);
  const [search, setSearch] = useState("");
  const [category, setCategory] = useState("all");
  const [view, setView] = useState("active");
  const [expanded, setExpanded] = useState<string | null>(null);
  const [error, setError] = useState("");
  const refresh = async () => {
    const [loaded, preferences] = await Promise.all([
      listExperiments(),
      getExperimentPreferences(),
    ]);
    setItems(loaded);
    setRemedyOptions(preferences.remedies);
  };
  useEffect(() => {
    let active = true;
    void Promise.all([listExperiments(), getExperimentPreferences()])
      .then(([loaded, preferences]) => {
        if (!active) return;
        setItems(loaded);
        setRemedyOptions(preferences.remedies);
      })
      .catch((e) => {
        if (!active) return;
        setError(
          e instanceof Error ? e.message : "Не удалось прочитать эксперименты.",
        );
      });
    return () => {
      active = false;
    };
  }, []);
  const shown = useMemo(
    () =>
      items
        .filter((x) =>
          x.archived
            ? view === "archived"
            : view === "all" ||
              (view === "active"
                ? x.status === "active" ||
                  x.status === "planned" ||
                  x.status === "paused"
                : x.status === "completed" || x.status === "cancelled"),
        )
        .filter((x) => category === "all" || x.category === category)
        .filter((x) =>
          x.title
            .toLocaleLowerCase("ru-RU")
            .includes(search.trim().toLocaleLowerCase("ru-RU")),
        )
        .sort((a, b) => b.startDate.localeCompare(a.startDate)),
    [items, view, category, search],
  );
  const persist = async (item: PersonalExperiment) => {
    setError("");
    try {
      await saveExperiment({
        ...item,
        updatedAt: Math.max(now, item.updatedAt + 1),
      });
      setEditing(null);
      await refresh();
    } catch (e) {
      setError(
        e instanceof Error ? e.message : "Не удалось сохранить эксперимент.",
      );
    }
  };
  const setStatus = async (
    item: PersonalExperiment,
    status: ExperimentStatus,
  ) => {
    await persist({
      ...item,
      status,
      ...(status === "completed" ? { completedAt: now } : {}),
    });
  };
  const repeat = async (item: PersonalExperiment) => {
    const d = new Date(now);
    d.setDate(d.getDate() - 13);
    await persist({
      ...item,
      id: crypto.randomUUID(),
      title: `${item.title} — повтор`,
      startDate: todayKey(now),
      plannedEndDate: todayKey(now),
      baselineFrom: todayKey(d.getTime()),
      baselineThrough: todayKey(now),
      status: "planned",
      archived: false,
      notes: "",
      createdAt: now,
      updatedAt: now,
      completedAt: undefined,
    });
  };
  return (
    <section
      className="experiments-panel"
      aria-labelledby="experiments-heading"
    >
      <div className="card-heading">
        <div>
          <h2 id="experiments-heading">Мои эксперименты</h2>
          <p>
            Пользовательские наблюдения, не назначение лечения. Не отменяйте
            назначенные устройства или лечение по результатам приложения.
          </p>
        </div>
        <button
          className="button-primary small"
          onClick={() => setEditing(makeNew(now))}
        >
          Новый эксперимент
        </button>
      </div>
      <div className="experiments-toolbar">
        <label>
          Показать
          <select
            aria-label="Фильтр экспериментов"
            value={view}
            onChange={(e) => setView(e.target.value)}
          >
            <option value="active">Активные и запланированные</option>
            <option value="completed">Завершённые и отменённые</option>
            <option value="archived">Архивированные</option>
            <option value="all">Все</option>
          </select>
        </label>
        <label>
          Категория
          <select
            aria-label="Категория эксперимента"
            value={category}
            onChange={(e) => setCategory(e.target.value)}
          >
            <option value="all">Все категории</option>
            {EXPERIMENT_CATEGORIES.map((id) => (
              <option key={id} value={id}>
                {categoryLabels[id]}
              </option>
            ))}
          </select>
        </label>
        <label>
          Поиск по названию
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </label>
      </div>
      {error && <p role="alert">{error}</p>}
      {shown.length === 0 && (
        <p>
          В этой подборке пока нет экспериментов. Ночные записи и дневники
          останутся на месте, если удалить эксперимент.
        </p>
      )}
      <div className="experiment-list">
        {shown.map((item) => {
          const result = compareExperiment(item, recordings, journals, now);
          const open = expanded === item.id;
          return (
            <article className="experiment-card" key={item.id}>
              <div className="experiment-card-heading">
                <div>
                  <span className={`experiment-status status-${item.status}`}>
                    {statusLabels[item.status]}
                    {item.archived ? " · Архив" : ""}
                  </span>
                  <h3>{item.title}</h3>
                  <p>
                    {categoryLabels[item.category]} · {item.startDate}—
                    {item.plannedEndDate}
                  </p>
                </div>
                <button
                  className="outline-button"
                  onClick={() => setExpanded(open ? null : item.id)}
                >
                  {open ? "Скрыть результат" : "Результаты"}
                </button>
              </div>
              <p>{item.description || "Описание не добавлено."}</p>
              <div className="experiment-summary-grid">
                <span>
                  Исходный период: {result.baseline.n} подходящих ночей ·
                  медиана {fmt(result.baseline.median, item.metric)}
                </span>
                <span>
                  Использование отмечено: {result.used.n} ночей · медиана{" "}
                  {fmt(result.used.median, item.metric)}
                </span>
                <span>
                  Покрытие периода использования:{" "}
                  {result.used.meanCoverage === null
                    ? "нет данных"
                    : `${(result.used.meanCoverage * 100).toFixed(0)}%`}
                </span>
              </div>
              {open && (
                <div className="experiment-result">
                  <p>
                    {summarizeExperiment(result, categoryLabels[item.category])}
                  </p>
                  <div className="experiment-summary-grid">
                    <span>
                      Исходный IQR: {fmt(result.baseline.q1, item.metric)}–
                      {fmt(result.baseline.q3, item.metric)}
                    </span>
                    <span>
                      Использование IQR: {fmt(result.used.q1, item.metric)}–
                      {fmt(result.used.q3, item.metric)}
                    </span>
                    <span>
                      Не использовалось (явная отметка): {result.notUsed.n}{" "}
                      ночей · {fmt(result.notUsed.median, item.metric)}
                    </span>
                    <span>
                      Ночи с несколькими факторами:{" "}
                      {result.used.concurrentFactorNights}
                    </span>
                    <span>
                      Средняя длительность:{" "}
                      {fmt(
                        result.baseline.averageDurationHours,
                        "durationHours",
                      )}{" "}
                      / {fmt(result.used.averageDurationHours, "durationHours")}
                    </span>
                    <span>
                      Анализ с полным eligibility: {result.used.completeCount}
                    </span>
                  </div>
                  <svg
                    className="experiment-chart"
                    viewBox="0 0 800 180"
                    role="img"
                    aria-label="График показателя по датам эксперимента"
                  >
                    <line
                      x1="40"
                      y1="145"
                      x2="780"
                      y2="145"
                      stroke="currentColor"
                    />
                    <line
                      x1="120"
                      y1="20"
                      x2="120"
                      y2="145"
                      stroke="#b46a4a"
                      strokeDasharray="5 4"
                    />
                    <text x="124" y="25">
                      начало
                    </text>
                    {result.series.map((point, index) => {
                      const values = result.series
                        .map((p) => p.value)
                        .filter((v): v is number => v !== null);
                      const min = Math.min(...values, 0);
                      const max = Math.max(...values, 1);
                      const x =
                        45 +
                        (index * 730) / Math.max(result.series.length - 1, 1);
                      const y =
                        135 -
                        (((point.value ?? min) - min) / (max - min || 1)) * 100;
                      return point.value === null ? (
                        <text
                          key={point.date}
                          x={x}
                          y="160"
                          aria-label={`Нет данных ${point.date}`}
                        >
                          ·
                        </text>
                      ) : (
                        <g key={point.date}>
                          <circle
                            cx={x}
                            cy={y}
                            r={point.used ? 5 : 3}
                            fill={point.used ? "#b46a4a" : "#4d7380"}
                          />
                          <title>
                            {point.date}: {point.value}{" "}
                            {point.used === true
                              ? "использование"
                              : "не отмечено"}
                          </title>
                        </g>
                      );
                    })}
                  </svg>
                  <p>
                    Точки «—» обозначают отсутствующие измерения; маркер с
                    обводкой — ночь с явной отметкой использования. Пустые даты
                    между наблюдениями не интерполируются.
                  </p>
                  <ol className="experiment-night-list">
                    {result.series.map((point) => (
                      <li key={point.date}>
                        {point.date}:{" "}
                        {point.value === null
                          ? "нет пригодного значения"
                          : fmt(point.value, item.metric)}{" "}
                        ·{" "}
                        {point.used === true
                          ? "средство отмечено"
                          : point.used === false
                            ? "явно не использовалось"
                            : "не указано"}{" "}
                        {point.recordingIds.map((id) => (
                          <button key={id} onClick={() => onOpenNight(id)}>
                            Открыть ночь {id.slice(0, 8)}
                          </button>
                        ))}
                      </li>
                    ))}
                  </ol>
                </div>
              )}
              <div className="experiment-actions">
                {item.status !== "active" &&
                  item.status !== "completed" &&
                  item.status !== "cancelled" && (
                    <button
                      className="outline-button"
                      onClick={() => void setStatus(item, "active")}
                    >
                      Начать
                    </button>
                  )}
                {item.status === "active" && (
                  <button
                    className="outline-button"
                    onClick={() => void setStatus(item, "paused")}
                  >
                    Приостановить
                  </button>
                )}
                {item.status === "paused" && (
                  <button
                    className="outline-button"
                    onClick={() => void setStatus(item, "active")}
                  >
                    Продолжить
                  </button>
                )}
                {item.status === "active" || item.status === "paused" ? (
                  <button
                    className="outline-button"
                    onClick={() => void setStatus(item, "completed")}
                  >
                    Завершить
                  </button>
                ) : null}
                {item.status !== "cancelled" && item.status !== "completed" && (
                  <button
                    className="outline-button"
                    onClick={() => void setStatus(item, "cancelled")}
                  >
                    Отменить
                  </button>
                )}
                <button
                  className="outline-button"
                  onClick={() => setEditing(item)}
                >
                  Редактировать
                </button>
                <button
                  className="outline-button"
                  onClick={() => void repeat(item)}
                >
                  Повторить
                </button>
                <button
                  className="outline-button"
                  onClick={() =>
                    void setExperimentArchived(item.id, !item.archived).then(
                      refresh,
                    )
                  }
                >
                  {item.archived ? "Вернуть из архива" : "Архивировать"}
                </button>
                <button
                  className="outline-button danger-button"
                  onClick={() => {
                    if (
                      window.confirm(
                        "Удалить только эксперимент? Ночные записи и дневники останутся.",
                      )
                    )
                      void deleteExperiment(item.id).then(refresh);
                  }}
                >
                  Удалить эксперимент
                </button>
              </div>
            </article>
          );
        })}
      </div>
      {editing && (
        <ExperimentEditor
          value={editing}
          options={remedyOptions}
          onCancel={() => setEditing(null)}
          onSave={persist}
        />
      )}
    </section>
  );
}
function ExperimentEditor({
  value,
  options,
  onCancel,
  onSave,
}: {
  value: PersonalExperiment;
  options: RemedyOption[];
  onCancel: () => void;
  onSave: (value: PersonalExperiment) => void;
}) {
  const [draft, setDraft] = useState(value);
  const update = (key: keyof PersonalExperiment, v: string) =>
    setDraft((d) => ({ ...d, [key]: v }));
  return (
    <div className="modal-backdrop">
      <section
        className="journal-modal experiment-editor"
        role="dialog"
        aria-modal="true"
        aria-labelledby="experiment-editor-title"
      >
        <div className="modal-top">
          <h2 id="experiment-editor-title">
            {value.title ? "Изменить эксперимент" : "Новый эксперимент"}
          </h2>
          <button
            className="modal-close"
            aria-label="Закрыть"
            onClick={onCancel}
          >
            ×
          </button>
        </div>
        <div className="journal-extra-fields">
          <label>
            Название
            <input
              required
              maxLength={100}
              value={draft.title}
              onChange={(e) => update("title", e.target.value)}
            />
          </label>
          <label>
            Категория
            <select
              value={draft.category}
              onChange={(e) => update("category", e.target.value)}
            >
              {EXPERIMENT_CATEGORIES.map((id) => (
                <option key={id} value={id}>
                  {categoryLabels[id]}
                </option>
              ))}
            </select>
          </label>
          <label>
            Описание
            <textarea
              maxLength={2000}
              value={draft.description}
              onChange={(e) => update("description", e.target.value)}
            />
          </label>
          <label>
            Дата начала
            <input
              type="date"
              value={draft.startDate}
              onChange={(e) => update("startDate", e.target.value)}
            />
          </label>
          <label>
            Планируемое завершение
            <input
              type="date"
              value={draft.plannedEndDate}
              onChange={(e) => update("plannedEndDate", e.target.value)}
            />
          </label>
          <label>
            Исходный период с
            <input
              type="date"
              value={draft.baselineFrom}
              onChange={(e) => update("baselineFrom", e.target.value)}
            />
          </label>
          <label>
            Исходный период по
            <input
              type="date"
              value={draft.baselineThrough}
              onChange={(e) => update("baselineThrough", e.target.value)}
            />
          </label>
          <label>
            Показатель
            <select
              value={draft.metric}
              onChange={(e) => update("metric", e.target.value)}
            >
              {Object.entries(metricLabels).map(([id, label]) => (
                <option key={id} value={id}>
                  {label}
                </option>
              ))}
            </select>
          </label>
          <label>
            Средство для отслеживания
            <select
              value={draft.selectedRemedyId ?? ""}
              onChange={(e) =>
                setDraft((d) => ({
                  ...d,
                  selectedRemedyId: e.target.value || undefined,
                }))
              }
            >
              <option value="">Любая отметка «использовал»</option>
              {options
                .filter((item) => item.category === draft.category)
                .map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.label}
                  </option>
                ))}
            </select>
          </label>
          <label>
            Статус
            <select
              value={draft.status}
              onChange={(e) => update("status", e.target.value)}
            >
              {Object.entries(statusLabels).map(([id, label]) => (
                <option key={id} value={id}>
                  {label}
                </option>
              ))}
            </select>
          </label>
          <label className="journal-extra-note">
            Заметки пользователя
            <textarea
              maxLength={4000}
              value={draft.notes}
              onChange={(e) => update("notes", e.target.value)}
            />
          </label>
        </div>
        <p>
          Никакие назначения не создаются. Не прекращайте назначенное лечение
          или использование медицинского устройства по итогам наблюдений.
        </p>
        <div className="modal-actions">
          <button className="outline-button" onClick={onCancel}>
            Отмена
          </button>
          <button
            className="button-primary small"
            disabled={!draft.title.trim()}
            onClick={() => onSave({ ...draft, updatedAt: Date.now() })}
          >
            Сохранить
          </button>
        </div>
      </section>
    </div>
  );
}
