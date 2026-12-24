import { median, quantile, localDateKey } from "./analytics-stage9";
import type { NightJournal, Recording } from "./recordings";
import {
  buildPersonalObservations,
  type PersonalObservation,
} from "./personal-insights";

export const EXPERIMENT_CATEGORIES = [
  "position",
  "pillow",
  "nasal-strip",
  "nasal-dilator",
  "dental-appliance",
  "humidifier",
  "room-temperature",
  "bedtime",
  "evening-activity",
  "other",
] as const;
export type ExperimentCategory = (typeof EXPERIMENT_CATEGORIES)[number];
export type ExperimentStatus =
  "planned" | "active" | "paused" | "completed" | "cancelled";
export type ExperimentMetric =
  | "snoreShare"
  | "markedSeconds"
  | "episodesPerHour"
  | "maxEpisodeSeconds"
  | "rested"
  | "durationHours";
export type PersonalExperiment = {
  id: string;
  title: string;
  category: ExperimentCategory;
  description: string;
  startDate: string;
  plannedEndDate: string;
  baselineFrom: string;
  baselineThrough: string;
  metric: ExperimentMetric;
  notes: string;
  status: ExperimentStatus;
  archived: boolean;
  createdAt: number;
  updatedAt: number;
  completedAt?: number;
  selectedRemedyId?: string;
};
export type RemedyOption = {
  id: string;
  label: string;
  category: ExperimentCategory;
  favorite: boolean;
};
export type ExperimentPreferences = {
  remedies: RemedyOption[];
  lastUsed: { id: string; label: string }[];
};
export type ExperimentDataBundle = {
  experiments: PersonalExperiment[];
  preferences: ExperimentPreferences;
};

const DB_NAME = "hrapanet-experiments";
const DB_VERSION = 1;
const EXP_STORE = "experiments";
const PREF_STORE = "preferences";
const STATUSES = new Set<ExperimentStatus>([
  "planned",
  "active",
  "paused",
  "completed",
  "cancelled",
]);
const METRICS = new Set<ExperimentMetric>([
  "snoreShare",
  "markedSeconds",
  "episodesPerHour",
  "maxEpisodeSeconds",
  "rested",
  "durationHours",
]);
const CATEGORY_SET = new Set<string>(EXPERIMENT_CATEGORIES);
const text = (value: unknown, max: number) =>
  typeof value === "string" ? value.trim().slice(0, max) : "";
const validDate = (value: unknown) =>
  typeof value === "string" &&
  /^\d{4}-\d{2}-\d{2}$/.test(value) &&
  !Number.isNaN(new Date(`${value}T12:00:00`).getTime());

export function normalizeExperiment(value: unknown): PersonalExperiment | null {
  if (!value || typeof value !== "object") return null;
  const row = value as Partial<PersonalExperiment>;
  if (typeof row.id !== "string" || row.id.length < 1 || row.id.length > 128)
    return null;
  if (
    !text(row.title, 100) ||
    !CATEGORY_SET.has(String(row.category)) ||
    !STATUSES.has(row.status as ExperimentStatus) ||
    !METRICS.has(row.metric as ExperimentMetric)
  )
    return null;
  if (
    ![
      row.startDate,
      row.plannedEndDate,
      row.baselineFrom,
      row.baselineThrough,
    ].every(validDate)
  )
    return null;
  if (
    row.plannedEndDate! < row.startDate! ||
    row.baselineThrough! < row.baselineFrom!
  )
    return null;
  return {
    id: row.id,
    title: text(row.title, 100),
    category: row.category!,
    description: text(row.description, 2_000),
    startDate: row.startDate!,
    plannedEndDate: row.plannedEndDate!,
    baselineFrom: row.baselineFrom!,
    baselineThrough: row.baselineThrough!,
    metric: row.metric!,
    notes: text(row.notes, 4_000),
    status: row.status!,
    archived: row.archived === true,
    createdAt: Number.isFinite(row.createdAt) ? row.createdAt! : Date.now(),
    updatedAt: Number.isFinite(row.updatedAt) ? row.updatedAt! : Date.now(),
    ...(Number.isFinite(row.completedAt)
      ? { completedAt: row.completedAt }
      : {}),
    ...(typeof row.selectedRemedyId === "string"
      ? { selectedRemedyId: text(row.selectedRemedyId, 128) }
      : {}),
  };
}

const defaultPreferences = (): ExperimentPreferences => ({
  remedies: [
    {
      id: "position-change",
      label: "Изменение положения тела",
      category: "position",
      favorite: false,
    },
    {
      id: "different-pillow",
      label: "Другая подушка",
      category: "pillow",
      favorite: false,
    },
    {
      id: "nasal-strip",
      label: "Носовая полоска",
      category: "nasal-strip",
      favorite: false,
    },
    {
      id: "nasal-dilator",
      label: "Назальный расширитель",
      category: "nasal-dilator",
      favorite: false,
    },
    {
      id: "dental-appliance",
      label: "Индивидуальная капа",
      category: "dental-appliance",
      favorite: false,
    },
    {
      id: "humidifier",
      label: "Увлажнитель воздуха",
      category: "humidifier",
      favorite: false,
    },
    {
      id: "room-temperature",
      label: "Изменение температуры спальни",
      category: "room-temperature",
      favorite: false,
    },
    {
      id: "bedtime",
      label: "Изменение времени отхода ко сну",
      category: "bedtime",
      favorite: false,
    },
    {
      id: "evening-activity",
      label: "Вечерняя физическая активность",
      category: "evening-activity",
      favorite: false,
    },
  ],
  lastUsed: [],
});
function normalizePreferences(value: unknown): ExperimentPreferences {
  if (!value || typeof value !== "object") return defaultPreferences();
  const input = value as Partial<ExperimentPreferences>;
  const defaults = defaultPreferences();
  const byId = new Map(defaults.remedies.map((item) => [item.id, item]));
  for (const item of Array.isArray(input.remedies) ? input.remedies : []) {
    if (
      !item ||
      typeof item.id !== "string" ||
      !item.id.trim() ||
      typeof item.label !== "string" ||
      !CATEGORY_SET.has(item.category)
    )
      continue;
    byId.set(item.id.slice(0, 128), {
      id: item.id.slice(0, 128),
      label: item.label.trim().slice(0, 100),
      category: item.category,
      favorite: item.favorite === true,
    });
  }
  return {
    remedies: [...byId.values()].slice(0, 100),
    lastUsed: Array.isArray(input.lastUsed)
      ? input.lastUsed
          .filter(
            (item) =>
              item &&
              typeof item.id === "string" &&
              typeof item.label === "string",
          )
          .slice(0, 30)
          .map((item) => ({
            id: item.id.slice(0, 128),
            label: item.label.trim().slice(0, 100),
          }))
      : [],
  };
}

function openDb(): Promise<IDBDatabase> {
  if (typeof indexedDB === "undefined")
    return Promise.reject(new Error("Локальное хранилище недоступно."));
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      if (!request.result.objectStoreNames.contains(EXP_STORE))
        request.result.createObjectStore(EXP_STORE, { keyPath: "id" });
      if (!request.result.objectStoreNames.contains(PREF_STORE))
        request.result.createObjectStore(PREF_STORE, { keyPath: "key" });
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () =>
      reject(
        request.error ??
          new Error("Не удалось открыть локальные эксперименты."),
      );
    request.onblocked = () =>
      reject(
        new Error("Закройте другие вкладки ХрапаНет и повторите попытку."),
      );
  });
}
function readWrite<T>(
  storeName: string,
  work: (store: IDBObjectStore) => IDBRequest<T>,
): Promise<T> {
  return openDb().then(
    (db) =>
      new Promise<T>((resolve, reject) => {
        const tx = db.transaction(storeName, "readwrite");
        const request = work(tx.objectStore(storeName));
        let result: T;
        request.onsuccess = () => {
          result = request.result;
        };
        tx.oncomplete = () => {
          db.close();
          resolve(result!);
        };
        tx.onerror = () => {
          db.close();
          reject(tx.error ?? new Error("Ошибка локального хранилища."));
        };
        tx.onabort = () => {
          db.close();
          reject(tx.error ?? new Error("Операция отменена."));
        };
      }),
  );
}

export async function listExperiments(): Promise<PersonalExperiment[]> {
  const db = await openDb();
  try {
    const values = await new Promise<unknown[]>((resolve, reject) => {
      const request = db
        .transaction(EXP_STORE, "readonly")
        .objectStore(EXP_STORE)
        .getAll();
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    return values
      .map(normalizeExperiment)
      .filter((item): item is PersonalExperiment => item !== null)
      .sort((a, b) => b.updatedAt - a.updatedAt);
  } finally {
    db.close();
  }
}
export async function saveExperiment(value: PersonalExperiment) {
  const normalized = normalizeExperiment(value);
  if (!normalized)
    throw new Error(
      "Проверьте название, даты, категорию и статус эксперимента.",
    );
  await readWrite(EXP_STORE, (store) => store.put(normalized));
  return normalized;
}
export async function deleteExperiment(id: string) {
  if (!id) throw new Error("Не выбран эксперимент.");
  await readWrite(EXP_STORE, (store) => store.delete(id));
}
export async function setExperimentArchived(id: string, archived: boolean) {
  const experiments = await listExperiments();
  const found = experiments.find((item) => item.id === id);
  if (!found) throw new Error("Эксперимент не найден.");
  return saveExperiment({ ...found, archived, updatedAt: Date.now() });
}
export async function getExperimentPreferences(): Promise<ExperimentPreferences> {
  const db = await openDb();
  try {
    return await new Promise((resolve, reject) => {
      const request = db
        .transaction(PREF_STORE, "readonly")
        .objectStore(PREF_STORE)
        .get("main");
      request.onsuccess = () =>
        resolve(normalizePreferences(request.result?.value));
      request.onerror = () => reject(request.error);
    });
  } finally {
    db.close();
  }
}
export async function saveExperimentPreferences(value: ExperimentPreferences) {
  const normalized = normalizePreferences(value);
  await readWrite(PREF_STORE, (store) =>
    store.put({ key: "main", value: normalized }),
  );
  return normalized;
}
export async function exportExperimentBundle(): Promise<ExperimentDataBundle> {
  return {
    experiments: await listExperiments(),
    preferences: await getExperimentPreferences(),
  };
}
export async function mergeExperimentBundle(bundle: ExperimentDataBundle) {
  for (const item of bundle.experiments) {
    const normalized = normalizeExperiment(item);
    if (!normalized) continue;
    const current = (await listExperiments()).find(
      (row) => row.id === normalized.id,
    );
    if (!current) await saveExperiment(normalized);
  }
  const incoming = normalizePreferences(bundle.preferences);
  const current = await getExperimentPreferences();
  const merged = {
    remedies: [
      ...new Map(
        [...incoming.remedies, ...current.remedies].map((item) => [
          item.id,
          item,
        ]),
      ).values(),
    ],
    lastUsed: current.lastUsed.length ? current.lastUsed : incoming.lastUsed,
  };
  await saveExperimentPreferences(merged);
}

export type ExperimentMetricValue = number | null;
export type ExperimentSeriesPoint = {
  date: string;
  recordingIds: string[];
  value: number | null;
  used: boolean | null;
  row: PersonalObservation;
};
export type ExperimentGroupSummary = {
  n: number;
  median: number | null;
  q1: number | null;
  q3: number | null;
  iqr: number | null;
  averageDurationHours: number | null;
  meanCoverage: number | null;
  completeCount: number;
  concurrentFactorNights: number;
};
export type ExperimentComparison = {
  baseline: ExperimentGroupSummary;
  used: ExperimentGroupSummary;
  notUsed: ExperimentGroupSummary;
  series: ExperimentSeriesPoint[];
  difference: number | null;
  status: "insufficient" | "preliminary" | "descriptive";
  metric: ExperimentMetric;
};

const metricFor = (
  row: PersonalObservation,
  metric: ExperimentMetric,
): number | null => {
  if (metric === "snoreShare") return row.snoreShare;
  if (metric === "episodesPerHour") return row.episodesPerAnalyzedHour;
  if (metric === "rested") return row.rested;
  if (metric === "durationHours")
    return row.durationSeconds > 0 ? row.durationSeconds / 3600 : null;
  if (metric === "markedSeconds")
    return row.recordings.every(
      (rec) =>
        rec.snoreAnalysisStatus === "ready" &&
        rec.snoreAnalysisCoverage === 1 &&
        Number.isFinite(rec.snoreEventDurationSeconds),
    )
      ? row.recordings.reduce(
          (sum, rec) => sum + (rec.snoreEventDurationSeconds ?? 0),
          0,
        )
      : null;
  const values = row.recordings
    .map((rec) => rec.snoreEventLongestSeconds)
    .filter(
      (value): value is number =>
        typeof value === "number" && Number.isFinite(value),
    );
  return values.length === row.recordings.length && values.length
    ? Math.max(...values)
    : null;
};
const usageFor = (row: PersonalObservation, remedyId?: string) => {
  const usages = row.journals.map((journal) => journal?.remedyUse);
  if (
    !usages.length ||
    usages.some((item) => !item || item.state === "unknown")
  )
    return null;
  if (remedyId)
    return (
      usages.every((item) => item!.state === "some") &&
      usages.every((item) =>
        item!.items.some((remedy) => remedy.id === remedyId),
      )
    );
  if (usages.every((item) => item!.state === "none")) return false;
  if (usages.every((item) => item!.state === "some")) return true;
  return null;
};
const summary = (
  rows: PersonalObservation[],
  metric: ExperimentMetric,
  remedyId?: string,
  expected?: boolean,
): ExperimentGroupSummary => {
  const selected = rows.filter(
    (row) => expected === undefined || usageFor(row, remedyId) === expected,
  );
  const values = selected
    .map((row) => metricFor(row, metric))
    .filter(
      (value): value is number => value !== null && Number.isFinite(value),
    );
  const durations = selected
    .map((row) => row.durationSeconds / 3600)
    .filter((value) => value > 0);
  const coverage = selected
    .map((row) => row.coverage)
    .filter((value): value is number => value !== null);
  const concurrent = selected.filter((row) =>
    row.journals.some(
      (journal) =>
        journal &&
        (journal.alcohol === true ||
          journal.caffeine === true ||
          journal.lateMeal === true ||
          journal.congestion === true ||
          journal.eveningExercise === true ||
          journal.nicotine === true ||
          journal.position !== undefined ||
          (journal.devicesUsed?.length ?? 0) > 0),
    ),
  ).length;
  return {
    n: values.length,
    median: median(values),
    q1: quantile(values, 0.25),
    q3: quantile(values, 0.75),
    iqr: values.length
      ? quantile(values, 0.75)! - quantile(values, 0.25)!
      : null,
    averageDurationHours: durations.length
      ? durations.reduce((a, b) => a + b, 0) / durations.length
      : null,
    meanCoverage: coverage.length
      ? coverage.reduce((a, b) => a + b, 0) / coverage.length
      : null,
    completeCount: selected.filter((row) => row.analysisEligible).length,
    concurrentFactorNights: concurrent,
  };
};
export function compareExperiment(
  experiment: PersonalExperiment,
  recordings: Recording[],
  journals: Record<string, NightJournal>,
  now: number,
): ExperimentComparison {
  const rows = buildPersonalObservations(recordings, journals, now, {
    kind: "all",
  });
  const baselineRows = rows.filter(
    (row) =>
      row.localDate >= experiment.baselineFrom &&
      row.localDate <= experiment.baselineThrough,
  );
  const activeEnd =
    experiment.status === "completed" && experiment.completedAt
      ? localDateKey(experiment.completedAt)
      : localDateKey(now);
  const useRows = rows.filter(
    (row) =>
      row.localDate >= experiment.startDate && row.localDate <= activeEnd,
  );
  const id = experiment.selectedRemedyId;
  const baseline = summary(baselineRows, experiment.metric);
  const used = summary(useRows, experiment.metric, id, true);
  const notUsed = summary(useRows, experiment.metric, id, false);
  const series = rows
    .filter(
      (row) =>
        row.localDate >= experiment.baselineFrom && row.localDate <= activeEnd,
    )
    .map((row) => ({
      date: row.localDate,
      recordingIds: row.recordingIds,
      value: metricFor(row, experiment.metric),
      used: usageFor(row, id),
      row,
    }));
  const difference =
    baseline.median !== null && used.median !== null
      ? used.median - baseline.median
      : null;
  const status: ExperimentComparison["status"] =
    baseline.n < 2 || used.n < 2
      ? "insufficient"
      : baseline.n < 5 || used.n < 5
        ? "preliminary"
        : "descriptive";
  return {
    baseline,
    used,
    notUsed,
    series,
    difference,
    status,
    metric: experiment.metric,
  };
}

export function summarizeExperiment(
  comparison: ExperimentComparison,
  label: string,
) {
  if (
    comparison.baseline.n < 2 ||
    comparison.used.n < 2 ||
    comparison.difference === null
  )
    return `Пока недостаточно данных для сравнения «${label}»: исходных подходящих ночей — ${comparison.baseline.n}, с отметкой использования — ${comparison.used.n}. Неизвестные отметки и непригодные измерения исключены.`;
  const unit =
    comparison.metric === "snoreShare"
      ? "%"
      : comparison.metric === "durationHours"
        ? " ч"
        : comparison.metric === "markedSeconds" ||
            comparison.metric === "maxEpisodeSeconds"
          ? " с"
          : "";
  const shownDifference =
    comparison.metric === "snoreShare"
      ? `${Math.abs(comparison.difference).toFixed(1)} п.п.`
      : `${Math.abs(comparison.difference).toFixed(1)}${unit}`;
  const concurrent =
    comparison.used.concurrentFactorNights > 0
      ? ` Одновременно с целевым средством отмечены и другие факторы в ${comparison.used.concurrentFactorNights} ночах.`
      : "";
  const durationWarning =
    comparison.baseline.averageDurationHours !== null &&
    comparison.used.averageDurationHours !== null &&
    Math.abs(
      comparison.baseline.averageDurationHours -
        comparison.used.averageDurationHours,
    ) > 0.5
      ? " Средняя длительность записей различается более чем на полчаса."
      : "";
  const coverageWarning =
    comparison.baseline.meanCoverage !== null &&
    comparison.used.meanCoverage !== null &&
    Math.min(comparison.baseline.meanCoverage, comparison.used.meanCoverage) < 1
      ? " Есть ночи с неполным покрытием анализа."
      : "";
  return `До начала — медиана ${comparison.baseline.median!.toFixed(1)}${unit} за ${comparison.baseline.n} подходящих ночей; с отметкой «${label}» — ${comparison.used.median!.toFixed(1)}${unit} за ${comparison.used.n}. Описательная разница: ${shownDifference}. Это наблюдение не доказывает эффективность или причинную связь.${durationWarning}${coverageWarning}${concurrent}`;
}

export function localDateIsValid(value: string) {
  return validDate(value);
}
