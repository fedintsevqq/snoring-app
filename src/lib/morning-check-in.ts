import type { NightJournal } from "./recordings";

// Deliberately separate versioned provenance. Old default false/rested=3 was
// not evidence of an answer and remains readable without modifying storage.
export const CHECK_IN_QUESTIONS = [
  { key: "rested", label: "Насколько вы отдохнули?", kind: "rating" },
  {
    key: "morningHeadache",
    label: "Есть головная боль после пробуждения?",
    kind: "flag",
  },
  {
    key: "gaspingOrChoking",
    label: "Просыпались ночью с ощущением удушья?",
    kind: "flag",
  },
  {
    key: "witnessedBreathingPause",
    label: "Кто-то заметил паузы дыхания этой ночью?",
    kind: "flag",
  },
  { key: "congestion", label: "Нос был заложен ночью?", kind: "flag" },
  { key: "alcohol", label: "Употребляли алкоголь перед сном?", kind: "flag" },
  { key: "caffeine", label: "Употребляли кофеин вечером?", kind: "flag" },
  { key: "lateMeal", label: "Ужинали поздно?", kind: "flag" },
  { key: "nicotine", label: "Употребляли никотин вечером?", kind: "flag" },
  {
    key: "eveningExercise",
    label: "Была интенсивная тренировка вечером?",
    kind: "flag",
  },
  {
    key: "daytimeSleepiness",
    label: "Была выраженная сонливость днём перед этой ночью?",
    kind: "flag",
  },
] as const;
export type CheckInKey = (typeof CHECK_IN_QUESTIONS)[number]["key"];
export type Rating = 1 | 2 | 3 | 4 | 5;
export type CheckInAnswers = Partial<
  { rested: Rating | null } & Record<
    Exclude<CheckInKey, "rested">,
    boolean | null
  >
>;
export type MorningCheckIn = {
  version: 1;
  recordingId: string;
  updatedAt: number;
  answers: CheckInAnswers;
};
export type Observation = {
  value: Rating | boolean | null;
  source: "explicit-check-in" | "legacy-nondefault" | "unknown";
};
export const DEFAULT_CHECK_IN_KEYS: readonly CheckInKey[] = [
  "rested",
  "morningHeadache",
  "gaspingOrChoking",
];
const own = (value: object, key: PropertyKey) => Object.hasOwn(value, key);
const obj = (x: unknown): x is Record<string, unknown> =>
  !!x && typeof x === "object" && !Array.isArray(x);
const validNow = (x: unknown): x is number =>
  typeof x === "number" &&
  Number.isSafeInteger(x) &&
  x > 0 &&
  x <= 8640000000000000;
const rating = (x: unknown): x is Rating =>
  typeof x === "number" && Number.isInteger(x) && x >= 1 && x <= 5;
const validAnswer = (key: CheckInKey, value: unknown): boolean =>
  value === null ||
  (key === "rested" ? rating(value) : typeof value === "boolean");

// Undefined means new install/default config. An explicitly empty array means
// disabled; never silently repopulate disabled questions.
export function normalizeCheckInQuestions(value: unknown): CheckInKey[] {
  if (value === undefined) return [...DEFAULT_CHECK_IN_KEYS];
  if (!Array.isArray(value)) return [];
  return [
    ...new Set(
      value.filter((key): key is CheckInKey =>
        CHECK_IN_QUESTIONS.some((question) => question.key === key),
      ),
    ),
  ];
}
function answersOnly(
  value: unknown,
  keys: readonly CheckInKey[] = CHECK_IN_QUESTIONS.map((q) => q.key),
): CheckInAnswers {
  if (!obj(value)) return {};
  return Object.fromEntries(
    keys.flatMap((key) =>
      own(value, key) && validAnswer(key, value[key])
        ? [[key, value[key]]]
        : [],
    ),
  ) as CheckInAnswers;
}
export function normalizeCheckIn(
  value: unknown,
  recordingId: string,
): MorningCheckIn | undefined {
  if (
    !obj(value) ||
    value.version !== 1 ||
    value.recordingId !== recordingId ||
    !validNow(value.updatedAt)
  )
    return undefined;
  const answers = answersOnly(value.answers);
  return Object.keys(answers).length
    ? { version: 1, recordingId, updatedAt: value.updatedAt, answers }
    : undefined;
}
// Only questions presented in this session and explicitly touched may update.
// Null=explicit «Не знаю», omitted=skip. Config changes don't erase history.
export function applyCheckInPatch({
  recordingId,
  prior,
  configuredKeys,
  touched,
  nowMs,
}: {
  recordingId: string;
  prior?: unknown;
  configuredKeys: unknown;
  touched: unknown;
  nowMs: number;
}): MorningCheckIn | undefined {
  if (typeof recordingId !== "string" || !recordingId || !validNow(nowMs))
    throw new Error("Invalid check-in identity or timestamp");
  const existing = normalizeCheckIn(prior, recordingId);
  const update = answersOnly(
    touched,
    normalizeCheckInQuestions(configuredKeys),
  );
  if (!Object.keys(update).length) return existing;
  if (existing && nowMs < existing.updatedAt)
    throw new Error("Stale check-in update");
  return {
    version: 1,
    recordingId,
    updatedAt: nowMs,
    answers: { ...existing?.answers, ...update },
  };
}
export function observedCheckIn(
  recordingId: string,
  key: CheckInKey,
  journal?: NightJournal,
  explicit?: unknown,
): Observation {
  const checkIn = normalizeCheckIn(explicit, recordingId);
  if (checkIn && own(checkIn.answers, key))
    return { value: checkIn.answers[key] ?? null, source: "explicit-check-in" };
  // Legacy true and nonmidpoint rating are the only unambiguous non-defaults.
  // Never alter old records or count a legacy false/default midpoint as a no.
  const raw = journal?.recordingId === recordingId ? journal[key] : undefined;
  if (key === "rested" ? rating(raw) && raw !== 3 : raw === true)
    return { value: raw as Rating | true, source: "legacy-nondefault" };
  return { value: null, source: "unknown" };
}
