import { deletePersonalExamplesForRecording } from "./personalization";

export type RecordingStatus = "recording" | "ready" | "interrupted";
export type SoundSample = { second: number; rms: number; peak: number };
/** Timestamp is Unix epoch milliseconds, matching Recording.startedAt. */
export type BiometricSample = {
  timestamp: number;
  heartRate?: number;
  spo2?: number;
  motion?: number;
  sleepStage?: string;
};
export type SnoreEventReview = "sounds_like_snore" | "other_sound";
export type SnoreEvent = {
  id: string;
  startSecond: number;
  endSecond: number;
  score: number;
  model: string;
  userReview?: SnoreEventReview;
  userNote?: string;
  /** Retained only for borderline review windows and local opt-in adaptation. */
  personalizationEmbedding?: number[];
};
export type SnoreReviewCandidate = SnoreEvent & {
  personalizationEmbedding: number[];
};
export type RespiratoryAcousticEvent = {
  id: string;
  kind:
    "pause-like-transition" | "gasp-like-sound" | "other-respiratory-pattern";
  startSecond: number;
  endSecond: number;
  score: number;
  model: string;
};
export type SnoreAnalysisStatus = "ready" | "unavailable" | "incomplete";
export type SnoreAnalysisInterval = {
  startSecond: number;
  endSecond: number;
};
export type SnoreTimelineBucket = {
  localDate: string;
  hour: number;
  eventSeconds: number;
  analyzedSeconds: number;
};
export type MorningFeeling = "well" | "okay" | "tired";
export type RemedyUse = {
  state: "unknown" | "none" | "some";
  items: { id: string; label: string }[];
};
export type MorningCheckIn = {
  rested?: number;
  feeling?: MorningFeeling;
  position?: "side" | "back" | "stomach";
  congestion?: boolean;
  comment?: string;
  updatedAt: number;
};
export type Recording = {
  id: string;
  startedAt: number;
  lastActivityAt?: number;
  endedAt?: number;
  recoveryPending?: boolean;
  duration: number;
  size: number;
  /** Present after an explicit audio-only purge; analytics and journal remain intact. */
  audioDeletedAt?: number;
  audioDeletedBytes?: number;
  audioDeletedPartCount?: number;
  mimeType: string;
  status: RecordingStatus;
  samples: SoundSample[];
  /** Transient lightweight summary used by history charts when raw samples are omitted. */
  soundSignalSummary?: { meanRms: number; peak: number; sampleCount: number };
  /** Optional wearable/HealthKit time series; kept local and aligned by epoch-ms timestamp. */
  biometrics?: BiometricSample[];
  snoreEvents?: SnoreEvent[];
  /** Transient validated aggregates for history summaries that omit event payloads. */
  snoreEventCount?: number;
  snoreEventDurationSeconds?: number;
  /** Transient longest merged event duration, derived from event metadata without reading audio. */
  snoreEventLongestSeconds?: number;
  /** Transient merged-interval count (episodes); raw detector event count remains snoreEventCount. */
  snoreEpisodeCount?: number;
  /** Transient exact local wall-clock bins, including only known event and analysis intervals. */
  snoreTimelineBuckets?: SnoreTimelineBucket[];
  snoreEventTimingBuckets?: number[];
  /** Optional outputs from future audio-pattern heads; never interpreted as a diagnosis. */
  respiratoryAcousticEvents?: RespiratoryAcousticEvent[];
  snoreReviewCandidates?: SnoreReviewCandidate[];
  snoreAnalysisStatus?: SnoreAnalysisStatus;
  snoreAnalysisCoverage?: number;
  /** Versioned detector provenance and merged processed-time ranges; optional for legacy nights. */
  snoreModelVersion?: string;
  snoreAnalysisIntervals?: SnoreAnalysisInterval[];
  note?: string;
};
export const SLEEP_DEVICE_OPTIONS = [
  { id: "nasal_aid", label: "Назальная полоска / расширитель" },
  {
    id: "dental_appliance",
    label: "Капа, подобранная стоматологом / врачом",
  },
  { id: "chin_strap", label: "Подбородочный ремешок / бандаж" },
  { id: "pap_device", label: "CPAP/PAP или другое назначенное устройство" },
  { id: "positional_aid", label: "Позиционное устройство / подушка" },
  { id: "other", label: "Другое" },
] as const;
export type SleepDeviceId = (typeof SLEEP_DEVICE_OPTIONS)[number]["id"];

export type JournalPosition =
  | "side"
  | "left-side"
  | "right-side"
  | "back"
  | "stomach"
  | "mixed"
  | "unknown";
export type NightJournal = {
  recordingId: string;
  /** Version 1 marks boolean false and empty device arrays as explicitly recorded, not legacy defaults. */
  factorDataVersion?: 1;
  alcohol?: boolean;
  caffeine?: boolean;
  lateMeal?: boolean;
  congestion?: boolean;
  nicotine?: boolean;
  eveningExercise?: boolean;
  cold?: boolean;
  openWindow?: boolean;
  humidifier?: boolean;
  highPillow?: boolean;
  stressLevel?: number;
  fatigueBeforeBed?: number;
  bedroomTemperatureC?: number;
  witnessedBreathingPause?: boolean;
  gaspingOrChoking?: boolean;
  daytimeSleepiness?: boolean;
  morningHeadache?: boolean;
  position?: JournalPosition;
  devicesUsed?: SleepDeviceId[];
  rested?: number;
  note: string;
  remedies?: string;
  additionalNotes?: string;
  /** Optional check-in stored inside the existing journal row, not a second store. */
  morningCheckIn?: MorningCheckIn;
  /** Explicit nightly use, distinct from an active experiment's assignment. */
  remedyUse?: RemedyUse;
  updatedAt: number;
};
export function hasJournalObservations(journal: NightJournal | undefined) {
  if (!journal) return false;
  const booleanKeys = [
    "alcohol",
    "caffeine",
    "lateMeal",
    "congestion",
    "nicotine",
    "eveningExercise",
    "cold",
    "openWindow",
    "humidifier",
    "highPillow",
    "witnessedBreathingPause",
    "gaspingOrChoking",
    "daytimeSleepiness",
    "morningHeadache",
  ] as const;
  return (
    booleanKeys.some((key) => journal[key] !== undefined) ||
    journal.position !== undefined ||
    journal.devicesUsed !== undefined ||
    journal.stressLevel !== undefined ||
    journal.fatigueBeforeBed !== undefined ||
    journal.bedroomTemperatureC !== undefined ||
    journal.rested !== undefined ||
    journal.remedyUse !== undefined ||
    journal.morningCheckIn?.rested !== undefined ||
    journal.morningCheckIn?.feeling !== undefined ||
    journal.morningCheckIn?.position !== undefined ||
    journal.morningCheckIn?.congestion !== undefined ||
    Boolean(journal.morningCheckIn?.comment?.trim()) ||
    Boolean(
      journal.note.trim() ||
      journal.remedies?.trim() ||
      journal.additionalNotes?.trim(),
    )
  );
}
export type UserProfile = {
  name: string;
  birthDate: string;
  sex: "female" | "male" | "unspecified";
  weightKg: number | null;
  heightCm: number | null;
  knownConditions: string;
  setupComplete: boolean;
};
export type AlarmSound =
  | "soft-chime"
  | "wood-bird"
  | "warm-bell"
  | "ocean"
  | "rain"
  | "piano"
  | "custom";
export type AlarmSchedule = {
  id: string;
  label: string;
  enabled: boolean;
  time: string;
  bedtime: string;
  repeatDays: number[];
  wakeWindowMinutes: number;
};
export type AlarmSettings = {
  enabled: boolean;
  time: string;
  bedtime: string;
  repeatDays: number[];
  wakeWindowMinutes: number;
  volume: number;
  sound: AlarmSound;
  fadeSeconds: number;
  stopRecordingAtAlarm: boolean;
  customAudioData?: string;
  customAudioName?: string;
  extraSchedules?: AlarmSchedule[];
};
export type AutoStopMode = "manual" | "duration" | "time" | "alarm";
export type NightAutomationSettings = {
  nightModeEnabled: boolean;
  lockControls: boolean;
  hideSecondary: boolean;
  autoStopMode: AutoStopMode;
  autoStopHours: number;
  autoStopAt: string;
  reminderEnabled: boolean;
  reminderTime: string;
  reminderDays: number[];
  skippedReminderDate?: string;
};
export type AppSettings = {
  deviceId: string;
  bitrate: number;
  keepAwake: boolean;
  snoreThreshold: number;
  profile: UserProfile;
  alarm: AlarmSettings;
  nightAutomation: NightAutomationSettings;
};
type AudioPart = {
  key: string;
  recordingId: string;
  index: number;
  data: Blob;
  /** Optional for compatibility with audio parts written before this field existed. */
  endSecond?: number;
};

const DB_NAME = "hrapnet-local";
const DB_VERSION = 2;
const RECORDING_STALE_AFTER_MS = 30_000;
export const DEFAULT_SETTINGS: AppSettings = {
  deviceId: "",
  bitrate: 20_000,
  keepAwake: true,
  snoreThreshold: 0.84,
  profile: {
    name: "",
    birthDate: "",
    sex: "unspecified",
    weightKg: null,
    heightCm: null,
    knownConditions: "",
    setupComplete: false,
  },
  alarm: {
    enabled: false,
    time: "07:30",
    bedtime: "23:00",
    repeatDays: [1, 2, 3, 4, 5, 6, 0],
    wakeWindowMinutes: 20,
    volume: 0.7,
    sound: "soft-chime",
    fadeSeconds: 30,
    stopRecordingAtAlarm: true,
    extraSchedules: [],
  },
  nightAutomation: {
    nightModeEnabled: false,
    lockControls: false,
    hideSecondary: false,
    autoStopMode: "manual",
    autoStopHours: 8,
    autoStopAt: "07:30",
    reminderEnabled: false,
    reminderTime: "22:30",
    reminderDays: [1, 2, 3, 4, 5, 6, 0],
  },
};

function openDb(): Promise<IDBDatabase> {
  if (typeof indexedDB === "undefined")
    return Promise.reject(
      new Error("Локальное хранилище недоступно в этой среде."),
    );
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    let settled = false;
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains("recordings"))
        db.createObjectStore("recordings", { keyPath: "id" });
      if (!db.objectStoreNames.contains("parts")) {
        const parts = db.createObjectStore("parts", { keyPath: "key" });
        parts.createIndex("by-recording", "recordingId", { unique: false });
      }
      if (!db.objectStoreNames.contains("journal"))
        db.createObjectStore("journal", { keyPath: "recordingId" });
      if (!db.objectStoreNames.contains("settings"))
        db.createObjectStore("settings", { keyPath: "key" });
    };
    request.onsuccess = () => {
      const db = request.result;
      if (settled) {
        db.close();
        return;
      }
      settled = true;
      db.onversionchange = () => db.close();
      resolve(db);
    };
    request.onerror = () => {
      if (settled) return;
      settled = true;
      reject(
        request.error ?? new Error("Не удалось открыть локальную базу данных."),
      );
    };
    request.onblocked = () => {
      if (settled) return;
      settled = true;
      reject(new Error("Закройте другие вкладки ХрапаНет и попробуйте снова."));
    };
  });
}

function run<T>(
  stores: string | string[],
  work: (tx: IDBTransaction) => IDBRequest<T>,
  mode: IDBTransactionMode = "readwrite",
): Promise<T> {
  return openDb().then(
    (db) =>
      new Promise<T>((resolve, reject) => {
        const tx = db.transaction(stores, mode);
        let result: T;
        try {
          const request = work(tx);
          request.onsuccess = () => {
            result = request.result;
          };
          request.onerror = () =>
            reject(request.error ?? new Error("Ошибка локального хранилища."));
        } catch (error) {
          db.close();
          reject(error);
          return;
        }
        tx.oncomplete = () => {
          db.close();
          resolve(result!);
        };
        tx.onerror = () => {
          db.close();
          reject(tx.error ?? new Error("Не удалось сохранить данные."));
        };
        tx.onabort = () => {
          db.close();
          reject(tx.error ?? new Error("Сохранение было прервано."));
        };
      }),
  );
}

export async function requestPersistentStorage(): Promise<boolean> {
  try {
    if (navigator.storage?.persist) return await navigator.storage.persist();
  } catch {
    return false;
  }
  return false;
}

export async function getPersistentStorageStatus(): Promise<boolean | null> {
  try {
    if (navigator.storage?.persisted)
      return await navigator.storage.persisted();
  } catch {
    return null;
  }
  return null;
}

export async function getStorageEstimate(): Promise<{
  used: number | null;
  quota: number | null;
}> {
  try {
    if (!navigator.storage?.estimate) return { used: null, quota: null };
    const estimate = await navigator.storage.estimate();
    const used =
      Number.isFinite(estimate.usage) && (estimate.usage ?? 0) >= 0
        ? estimate.usage!
        : null;
    const quota =
      Number.isFinite(estimate.quota) && (estimate.quota ?? 0) > 0
        ? estimate.quota!
        : null;
    return {
      used: used !== null && quota !== null ? Math.min(used, quota) : used,
      quota,
    };
  } catch {
    return { used: null, quota: null };
  }
}

function isStaleActivity(
  lastActivityAt: number,
  now: number,
  staleAfterMs: number,
) {
  return (
    !Number.isFinite(lastActivityAt) ||
    !Number.isFinite(now) ||
    !Number.isFinite(staleAfterMs) ||
    staleAfterMs < 0 ||
    Math.abs(now - lastActivityAt) > staleAfterMs
  );
}

function hasLiveRecording(rows: Recording[], now = Date.now()) {
  return rows.some((row) => {
    if (
      row.status === "interrupted" &&
      row.recoveryPending &&
      Number.isFinite(row.endedAt) &&
      Math.abs(now - row.endedAt!) <= RECORDING_STALE_AFTER_MS
    )
      return true;
    if (row.status !== "recording") return false;
    const inferredActivityAt = row.startedAt + row.duration * 1_000;
    const lastActivityAt = Number.isFinite(row.lastActivityAt)
      ? row.lastActivityAt!
      : inferredActivityAt;
    return !isStaleActivity(lastActivityAt, now, RECORDING_STALE_AFTER_MS);
  });
}

export async function createRecording(recording: Recording) {
  if (recording.status !== "recording")
    return run("recordings", (tx) =>
      tx.objectStore("recordings").add(recording),
    );
  const db = await openDb();
  return new Promise<IDBValidKey>((resolve, reject) => {
    const tx = db.transaction(["recordings", "settings"], "readwrite");
    const store = tx.objectStore("recordings");
    let failure: Error | undefined;
    let key: IDBValidKey;
    let ready = 0;
    const request = store.getAll();
    const lockRequest = tx
      .objectStore("settings")
      .get(AUDIO_OPERATION_LOCK_KEY);
    const start = () => {
      if (++ready < 2) return;
      const now = Date.now();
      const lock = lockRequest.result?.value as
        AudioOperationLockRow | undefined;
      if (hasLiveRecording(request.result as Recording[], now)) {
        failure = new Error(
          "Запись уже выполняется в другой вкладке. Завершите её перед началом новой.",
        );
        tx.abort();
        return;
      }
      if (lock && lock.expiresAt > now) {
        failure = new Error(
          "Подождите завершения операции с аудиохранилищем перед началом записи.",
        );
        tx.abort();
        return;
      }
      const add = store.add({ ...recording, lastActivityAt: now });
      add.onsuccess = () => {
        key = add.result;
      };
    };
    request.onsuccess = start;
    lockRequest.onsuccess = start;
    request.onerror = () => {
      failure =
        request.error ?? new Error("Не удалось проверить активную запись.");
      tx.abort();
    };
    lockRequest.onerror = () => {
      failure =
        lockRequest.error ?? new Error("Не удалось проверить хранилище.");
      tx.abort();
    };
    tx.oncomplete = () => {
      db.close();
      resolve(key);
    };
    tx.onerror = () => {
      db.close();
      reject(failure ?? tx.error ?? new Error("Не удалось создать запись."));
    };
    tx.onabort = () => {
      db.close();
      reject(failure ?? tx.error ?? new Error("Создание записи прервано."));
    };
  });
}

export const savePart = async (
  recordingId: string,
  index: number,
  data: Blob,
  endSecond = (index + 1) * 10,
) => {
  if (!Number.isSafeInteger(index) || index < 0)
    throw new Error(
      "Индекс аудиофрагмента должен быть неотрицательным целым числом.",
    );
  const db = await openDb();
  return new Promise<void>((resolve, reject) => {
    let tx: IDBTransaction;
    try {
      tx = db.transaction(["parts", "recordings"], "readwrite", {
        durability: "strict",
      });
    } catch {
      tx = db.transaction(["parts", "recordings"], "readwrite");
    }
    let failure: Error | undefined;
    const partStore = tx.objectStore("parts");
    const store = tx.objectStore("recordings");
    const key = `${recordingId}:${index}`;
    let row: Recording | undefined;
    let previousPart: AudioPart | undefined;
    let rowLoaded = false;
    let partLoaded = false;
    const persist = () => {
      if (!rowLoaded || !partLoaded) return;
      if (!row) {
        failure = new Error("Запись удалена до сохранения аудиофрагмента.");
        tx.abort();
        return;
      }
      if (row.status !== "recording") {
        const now = Date.now();
        const canResumeRecovery =
          row.status === "interrupted" &&
          row.recoveryPending === true &&
          Number.isFinite(row.endedAt) &&
          Math.abs(now - row.endedAt!) <= RECORDING_STALE_AFTER_MS;
        if (!canResumeRecovery) {
          failure = new Error(
            "Нельзя добавлять аудио в окончательно завершённую запись.",
          );
          tx.abort();
          return;
        }
        row.status = "recording";
        row.recoveryPending = false;
      }
      const normalizedEndSecond = Number.isFinite(endSecond)
        ? Math.max(0, endSecond)
        : Math.max(0, row.duration ?? 0);
      partStore.put({
        key,
        recordingId,
        index,
        data,
        endSecond: normalizedEndSecond,
      } satisfies AudioPart);
      row.size = Math.max(
        0,
        (row.size ?? 0) + data.size - (previousPart?.data.size ?? 0),
      );
      const previousEndSecond = previousPart
        ? Number.isFinite(previousPart.endSecond)
          ? previousPart.endSecond!
          : (previousPart.index + 1) * 10
        : undefined;
      const mustRecountDuration =
        previousEndSecond !== undefined &&
        previousEndSecond >= (row.duration ?? 0) &&
        normalizedEndSecond < previousEndSecond;
      row.duration = Math.max(row.duration ?? 0, normalizedEndSecond);
      row.lastActivityAt = Date.now();
      row.samples ??= [];
      if (!mustRecountDuration) {
        store.put(row);
        return;
      }
      const cursorRequest = partStore
        .index("by-recording")
        .openCursor(IDBKeyRange.only(recordingId));
      let actualDuration = 0;
      cursorRequest.onsuccess = () => {
        const cursor = cursorRequest.result;
        if (cursor) {
          const part = cursor.value as AudioPart;
          actualDuration = Math.max(
            actualDuration,
            Number.isFinite(part.endSecond)
              ? part.endSecond!
              : (part.index + 1) * 10,
          );
          cursor.continue();
          return;
        }
        row!.duration = actualDuration;
        store.put(row!);
      };
    };
    const get = store.get(recordingId);
    get.onsuccess = () => {
      row = get.result as Recording | undefined;
      rowLoaded = true;
      persist();
    };
    const getPreviousPart = partStore.get(key);
    getPreviousPart.onsuccess = () => {
      previousPart = getPreviousPart.result as AudioPart | undefined;
      partLoaded = true;
      persist();
    };
    tx.oncomplete = () => {
      db.close();
      resolve();
    };
    tx.onerror = () => {
      db.close();
      reject(
        failure ?? tx.error ?? new Error("Не удалось записать аудиофрагмент."),
      );
    };
    tx.onabort = () => {
      db.close();
      reject(
        failure ?? tx.error ?? new Error("Запись аудиофрагмента прервана."),
      );
    };
  });
};

export async function appendSamples(
  recordingId: string,
  samples: SoundSample[],
) {
  if (!samples.length) return;
  const db = await openDb();
  return new Promise<void>((resolve, reject) => {
    const tx = db.transaction("recordings", "readwrite");
    const store = tx.objectStore("recordings");
    let failure: Error | undefined;
    const request = store.get(recordingId);
    request.onsuccess = () => {
      const row = request.result as Recording | undefined;
      if (!row) {
        failure = new Error(
          "Запись не найдена при сохранении уровней сигнала.",
        );
        tx.abort();
        return;
      }
      const samplesBySecond = new Map(
        (row.samples ?? []).map((sample) => [sample.second, sample]),
      );
      for (const sample of samples) samplesBySecond.set(sample.second, sample);
      row.samples = [...samplesBySecond.values()].sort(
        (left, right) => left.second - right.second,
      );
      store.put(row);
    };
    tx.oncomplete = () => {
      db.close();
      resolve();
    };
    tx.onerror = () => {
      db.close();
      reject(
        failure ??
          tx.error ??
          new Error("Не удалось сохранить уровень сигнала."),
      );
    };
    tx.onabort = () => {
      db.close();
      reject(
        failure ?? tx.error ?? new Error("Сохранение уровня сигнала прервано."),
      );
    };
  });
}

export const finishRecording = (recording: Recording) =>
  updateRecording(recording.id, (stored) => {
    if (
      stored.status === "ready" ||
      (stored.status === "interrupted" && !stored.recoveryPending)
    )
      return stored;
    const samplesBySecond = new Map<number, SoundSample>();
    for (const sample of [...(stored.samples ?? []), ...recording.samples]) {
      if (sample.second >= recording.duration) continue;
      samplesBySecond.set(sample.second, sample);
    }
    const eventsById = new Map(
      (stored.snoreEvents ?? []).map((event) => [event.id, event]),
    );
    for (const event of recording.snoreEvents ?? []) {
      const storedEvent = eventsById.get(event.id);
      eventsById.set(event.id, {
        ...event,
        userReview: event.userReview ?? storedEvent?.userReview,
        userNote: event.userNote ?? storedEvent?.userNote,
      });
    }
    const snoreEvents =
      recording.snoreEvents !== undefined || stored.snoreEvents !== undefined
        ? [...eventsById.values()]
            .filter((event) => event.startSecond < recording.duration)
            .map((event) => ({
              ...event,
              endSecond: Math.min(event.endSecond, recording.duration),
            }))
            .filter((event) => event.endSecond > event.startSecond)
            .sort((left, right) => left.startSecond - right.startSecond)
        : undefined;
    const respiratoryAcousticEvents = recording.respiratoryAcousticEvents
      ?.filter((event) => event.startSecond < recording.duration)
      .map((event) => ({
        ...event,
        endSecond: Math.min(event.endSecond, recording.duration),
      }))
      .filter((event) => event.endSecond > event.startSecond);
    const snoreReviewCandidates = recording.snoreReviewCandidates
      ?.filter((event) => event.startSecond < recording.duration)
      .map((event) => ({
        ...event,
        endSecond: Math.min(event.endSecond, recording.duration),
      }))
      .filter((event) => event.endSecond > event.startSecond);
    return {
      ...recording,
      size:
        Number.isFinite(stored.size) && stored.size >= 0
          ? stored.size
          : recording.size,
      recoveryPending: false,
      ...(snoreEvents ? { snoreEvents } : {}),
      ...(respiratoryAcousticEvents ? { respiratoryAcousticEvents } : {}),
      ...(snoreReviewCandidates ? { snoreReviewCandidates } : {}),
      samples: [...samplesBySecond.values()].sort(
        (left, right) => left.second - right.second,
      ),
    };
  });

function updateRecording(
  recordingId: string,
  update: (recording: Recording) => Recording,
): Promise<void> {
  return openDb().then(
    (db) =>
      new Promise<void>((resolve, reject) => {
        const tx = db.transaction("recordings", "readwrite");
        const store = tx.objectStore("recordings");
        let failure: Error | undefined;
        const request = store.get(recordingId);
        request.onsuccess = () => {
          const row = request.result as Recording | undefined;
          if (!row) {
            failure = new Error("Запись не найдена в локальном хранилище.");
            tx.abort();
            return;
          }
          try {
            store.put(update(row));
          } catch (error) {
            failure =
              error instanceof Error
                ? error
                : new Error("Не удалось обновить запись.");
            tx.abort();
          }
        };
        tx.oncomplete = () => {
          db.close();
          resolve();
        };
        tx.onerror = () => {
          db.close();
          reject(
            failure ??
              tx.error ??
              new Error("Не удалось сохранить анализ звука."),
          );
        };
        tx.onabort = () => {
          db.close();
          reject(
            failure ??
              tx.error ??
              new Error("Сохранение анализа звука прервано."),
          );
        };
      }),
  );
}

export function saveRespiratoryAcousticEvent(
  recordingId: string,
  event: RespiratoryAcousticEvent,
) {
  return updateRecording(recordingId, (row) => {
    const events =
      normalizeRespiratoryAcousticEvents(row.respiratoryAcousticEvents) ?? [];
    const index = events.findIndex((item) => item.id === event.id);
    if (index < 0) events.push(event);
    else events[index] = event;
    return {
      ...row,
      respiratoryAcousticEvents: events
        .sort((a, b) => a.startSecond - b.startSecond)
        .slice(-500),
    };
  });
}

export function saveSnoreEvent(recordingId: string, event: SnoreEvent) {
  return updateRecording(recordingId, (row) => {
    const events = [...(row.snoreEvents ?? [])];
    const existing = events.findIndex((item) => item.id === event.id);
    if (existing < 0) events.push(event);
    else
      events[existing] = {
        ...event,
        userReview: event.userReview ?? events[existing].userReview,
        userNote: event.userNote ?? events[existing].userNote,
      };
    events.sort((a, b) => a.startSecond - b.startSecond);
    return { ...row, snoreEvents: events };
  });
}

export function saveSnoreEventReview(
  recordingId: string,
  eventId: string,
  userReview: SnoreEventReview | undefined,
  userNote: string,
  expected?: Pick<SnoreEvent, "userReview" | "userNote">,
) {
  return updateRecording(recordingId, (row) => {
    const events = row.snoreEvents ?? [];
    const candidates = row.snoreReviewCandidates ?? [];
    const current =
      events.find((event) => event.id === eventId) ??
      candidates.find((event) => event.id === eventId);
    if (!current) throw new Error("Метка звука больше не найдена в записи.");
    if (
      expected &&
      (current.userReview !== expected.userReview ||
        (current.userNote ?? "") !== (expected.userNote ?? ""))
    )
      throw new Error(
        "Оценка этой метки изменена в другой вкладке. Закройте и откройте запись заново перед сохранением.",
      );
    return {
      ...row,
      snoreEvents: events.map((event) =>
        event.id === eventId
          ? {
              ...event,
              userReview,
              userNote: userNote.trim().slice(0, 500) || undefined,
            }
          : event,
      ),
      snoreReviewCandidates: candidates.map((event) =>
        event.id === eventId
          ? {
              ...event,
              userReview,
              userNote: userNote.trim().slice(0, 500) || undefined,
            }
          : event,
      ),
    };
  });
}

export function touchRecording(recordingId: string, now = Date.now()) {
  return updateRecording(recordingId, (row) => {
    if (row.status === "recording") return { ...row, lastActivityAt: now };
    if (
      row.status === "interrupted" &&
      row.recoveryPending &&
      Number.isFinite(row.endedAt) &&
      Math.abs(now - row.endedAt!) <= RECORDING_STALE_AFTER_MS
    )
      return {
        ...row,
        status: "recording",
        recoveryPending: false,
        lastActivityAt: now,
      };
    return row;
  });
}

export function saveRecordingBiometrics(
  recordingId: string,
  biometrics: BiometricSample[],
) {
  return updateRecording(recordingId, (row) => ({
    ...row,
    biometrics: normalizeBiometrics(biometrics) ?? [],
  }));
}

export function updateSnoreAnalysisStatus(
  recordingId: string,
  status: SnoreAnalysisStatus,
) {
  return updateRecording(recordingId, (row) => {
    if (
      status === "ready" &&
      (row.status !== "recording" || row.snoreAnalysisStatus === "incomplete")
    )
      return row;
    return { ...row, snoreAnalysisStatus: status };
  });
}
const validTimestamp = (value: number | undefined) =>
  typeof value === "number" &&
  Number.isFinite(value) &&
  Number.isFinite(new Date(value).getTime())
    ? value
    : undefined;

const isBiometricSample = (value: unknown): value is BiometricSample => {
  if (typeof value !== "object" || value === null) return false;
  const sample = value as Partial<BiometricSample>;
  return (
    typeof sample.timestamp === "number" &&
    Number.isFinite(sample.timestamp) &&
    Number.isFinite(new Date(sample.timestamp).getTime()) &&
    (sample.heartRate === undefined ||
      (Number.isFinite(sample.heartRate) &&
        sample.heartRate! >= 20 &&
        sample.heartRate! <= 250)) &&
    (sample.spo2 === undefined ||
      (Number.isFinite(sample.spo2) &&
        sample.spo2! >= 50 &&
        sample.spo2! <= 100)) &&
    (sample.motion === undefined ||
      (Number.isFinite(sample.motion) && Math.abs(sample.motion!) < 1e6)) &&
    (sample.sleepStage === undefined ||
      (typeof sample.sleepStage === "string" &&
        sample.sleepStage.length <= 100))
  );
};

const normalizeBiometrics = (
  values: unknown,
): BiometricSample[] | undefined => {
  if (!Array.isArray(values)) return undefined;
  const byTimestamp = new Map<number, BiometricSample>();
  for (const value of values) {
    if (!isBiometricSample(value)) continue;
    const { timestamp, heartRate, spo2, motion, sleepStage } = value;
    byTimestamp.set(timestamp, {
      timestamp,
      ...(heartRate !== undefined ? { heartRate } : {}),
      ...(spo2 !== undefined ? { spo2 } : {}),
      ...(motion !== undefined ? { motion } : {}),
      ...(sleepStage !== undefined
        ? { sleepStage: sleepStage.slice(0, 100) }
        : {}),
    });
  }
  return [...byTimestamp.values()]
    .sort((a, b) => a.timestamp - b.timestamp)
    .slice(-20_000);
};

const isSoundSample = (value: unknown): value is SoundSample => {
  if (typeof value !== "object" || value === null) return false;
  const sample = value as Partial<SoundSample>;
  return (
    typeof sample.second === "number" &&
    Number.isFinite(sample.second) &&
    sample.second >= 0 &&
    typeof sample.rms === "number" &&
    Number.isFinite(sample.rms) &&
    sample.rms >= 0 &&
    sample.rms <= 1 &&
    typeof sample.peak === "number" &&
    Number.isFinite(sample.peak) &&
    sample.peak >= 0 &&
    sample.peak <= 1
  );
};

const isSnoreEvent = (value: unknown): value is SnoreEvent => {
  if (typeof value !== "object" || value === null) return false;
  const event = value as Partial<SnoreEvent>;
  return (
    typeof event.id === "string" &&
    event.id.length > 0 &&
    typeof event.startSecond === "number" &&
    Number.isFinite(event.startSecond) &&
    event.startSecond >= 0 &&
    typeof event.endSecond === "number" &&
    Number.isFinite(event.endSecond) &&
    event.endSecond > event.startSecond &&
    typeof event.score === "number" &&
    Number.isFinite(event.score) &&
    event.score >= 0 &&
    event.score <= 1 &&
    typeof event.model === "string" &&
    event.model.length > 0
  );
};

const normalizeSnoreEvent = (event: SnoreEvent): SnoreEvent => {
  const { userReview, userNote, personalizationEmbedding, ...modelEvent } =
    event;
  const validEmbedding =
    event.score >= 0.45 &&
    event.score <= 0.8 &&
    Array.isArray(personalizationEmbedding) &&
    personalizationEmbedding.length === 1_024 &&
    personalizationEmbedding.every(
      (value) => Number.isFinite(value) && Math.abs(value) < 1e6,
    );
  return {
    ...modelEvent,
    ...(validEmbedding ? { personalizationEmbedding } : {}),
    ...(userReview === "sounds_like_snore" || userReview === "other_sound"
      ? { userReview }
      : {}),
    ...(typeof userNote === "string"
      ? { userNote: userNote.slice(0, 500) }
      : {}),
  };
};

const normalizeSoundSamples = (values: unknown): SoundSample[] => {
  if (!Array.isArray(values)) return [];
  const samplesBySecond = new Map<number, SoundSample>();
  for (const value of values) {
    if (isSoundSample(value)) samplesBySecond.set(value.second, value);
  }
  return [...samplesBySecond.values()].sort(
    (left, right) => left.second - right.second,
  );
};

const normalizeSnoreEvents = (values: unknown): SnoreEvent[] | undefined => {
  if (!Array.isArray(values)) return undefined;
  const eventsById = new Map<string, SnoreEvent>();
  for (const value of values) {
    if (!isSnoreEvent(value)) continue;
    const event = normalizeSnoreEvent(value);
    const previous = eventsById.get(event.id);
    const userReview = event.userReview ?? previous?.userReview;
    const userNote = event.userNote ?? previous?.userNote;
    eventsById.set(event.id, {
      ...event,
      ...(userReview ? { userReview } : {}),
      ...(userNote ? { userNote } : {}),
    });
  }
  return [...eventsById.values()].sort(
    (left, right) => left.startSecond - right.startSecond,
  );
};

const normalizeRespiratoryAcousticEvents = (
  values: unknown,
): RespiratoryAcousticEvent[] | undefined => {
  if (!Array.isArray(values)) return undefined;
  return values
    .flatMap((value): RespiratoryAcousticEvent[] => {
      if (typeof value !== "object" || value === null) return [];
      const item = value as Partial<RespiratoryAcousticEvent>;
      if (
        typeof item.id !== "string" ||
        item.id.length === 0 ||
        (item.kind !== "pause-like-transition" &&
          item.kind !== "gasp-like-sound" &&
          item.kind !== "other-respiratory-pattern") ||
        !Number.isFinite(item.startSecond) ||
        item.startSecond! < 0 ||
        !Number.isFinite(item.endSecond) ||
        item.endSecond! <= item.startSecond! ||
        !Number.isFinite(item.score) ||
        item.score! < 0 ||
        item.score! > 1 ||
        typeof item.model !== "string" ||
        item.model.length === 0
      )
        return [];
      return [
        {
          id: item.id,
          kind: item.kind,
          startSecond: item.startSecond!,
          endSecond: item.endSecond!,
          score: item.score!,
          model: item.model.slice(0, 100),
        },
      ];
    })
    .slice(0, 500);
};

const normalizeSnoreAnalysisIntervals = (
  value: unknown,
): SnoreAnalysisInterval[] | undefined => {
  if (!Array.isArray(value)) return undefined;
  const intervals = value
    .flatMap((item) => {
      if (!isRecord(item)) return [];
      const startSecond = item.startSecond;
      const endSecond = item.endSecond;
      if (
        typeof startSecond !== "number" ||
        !Number.isFinite(startSecond) ||
        startSecond < 0 ||
        typeof endSecond !== "number" ||
        !Number.isFinite(endSecond) ||
        endSecond <= startSecond
      )
        return [];
      return [{ startSecond, endSecond }];
    })
    .sort((left, right) => left.startSecond - right.startSecond)
    .slice(0, 20_000);
  if (!intervals.length) return [];
  const merged: SnoreAnalysisInterval[] = [];
  for (const interval of intervals) {
    const previous = merged.at(-1);
    if (previous && interval.startSecond <= previous.endSecond)
      previous.endSecond = Math.max(previous.endSecond, interval.endSecond);
    else merged.push({ ...interval });
  }
  return merged;
};

const normalizeRecording = (row: Recording): Recording => ({
  ...row,
  startedAt: validTimestamp(row.startedAt) ?? 0,
  lastActivityAt: validTimestamp(row.lastActivityAt),
  endedAt: validTimestamp(row.endedAt),
  recoveryPending: row.recoveryPending === true,
  status:
    row.status === undefined
      ? "ready"
      : row.status === "recording" ||
          row.status === "interrupted" ||
          row.status === "ready"
        ? row.status
        : "interrupted",
  samples: normalizeSoundSamples(row.samples),
  biometrics: normalizeBiometrics(row.biometrics),
  snoreEvents: normalizeSnoreEvents(row.snoreEvents),
  respiratoryAcousticEvents: normalizeRespiratoryAcousticEvents(
    row.respiratoryAcousticEvents,
  ),
  snoreReviewCandidates: (normalizeSnoreEvents(row.snoreReviewCandidates) ?? [])
    .filter(
      (event): event is SnoreReviewCandidate =>
        event.personalizationEmbedding !== undefined,
    )
    .slice(0, 5),
  snoreAnalysisStatus:
    row.snoreAnalysisStatus === "ready" ||
    row.snoreAnalysisStatus === "unavailable" ||
    row.snoreAnalysisStatus === "incomplete"
      ? row.snoreAnalysisStatus
      : undefined,
  size: Number.isFinite(row.size) && row.size >= 0 ? row.size : 0,
  audioDeletedAt: validTimestamp(row.audioDeletedAt),
  audioDeletedBytes:
    Number.isFinite(row.audioDeletedBytes) && row.audioDeletedBytes! >= 0
      ? row.audioDeletedBytes
      : undefined,
  audioDeletedPartCount:
    Number.isSafeInteger(row.audioDeletedPartCount) &&
    row.audioDeletedPartCount! >= 0
      ? row.audioDeletedPartCount
      : undefined,
  duration:
    Number.isFinite(row.duration) && row.duration >= 0 ? row.duration : 0,
  snoreAnalysisCoverage: Number.isFinite(row.snoreAnalysisCoverage)
    ? Math.max(0, Math.min(1, row.snoreAnalysisCoverage!))
    : undefined,
  snoreModelVersion:
    typeof row.snoreModelVersion === "string" && row.snoreModelVersion.trim()
      ? row.snoreModelVersion.trim().slice(0, 100)
      : undefined,
  snoreAnalysisIntervals: normalizeSnoreAnalysisIntervals(
    row.snoreAnalysisIntervals,
  )
    ?.map((interval) => ({
      startSecond: Math.max(0, interval.startSecond),
      endSecond: Math.min(
        Number.isFinite(row.duration) && row.duration >= 0
          ? row.duration
          : interval.endSecond,
        interval.endSecond,
      ),
    }))
    .filter((interval) => interval.endSecond > interval.startSecond),
});

export const listRecordings = async (): Promise<Recording[]> =>
  (
    await run<Recording[]>(
      "recordings",
      (tx) => tx.objectStore("recordings").getAll(),
      "readonly",
    )
  )
    .map(normalizeRecording)
    .sort((a, b) => b.startedAt - a.startedAt);
export async function getRecording(id: string) {
  const row = await run<Recording | undefined>(
    "recordings",
    (tx) => tx.objectStore("recordings").get(id),
    "readonly",
  );
  return row ? normalizeRecording(row) : undefined;
}

/** Counts matching audio-part keys without reading or materializing any Blob data. */
export async function hasRecordingAudio(id: string): Promise<boolean> {
  if (!id) return false;
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction("parts", "readonly");
    const request = tx
      .objectStore("parts")
      .index("by-recording")
      .count(IDBKeyRange.only(id));
    let hasAudio = false;
    request.onsuccess = () => {
      hasAudio = request.result > 0;
    };
    tx.oncomplete = () => {
      db.close();
      resolve(hasAudio);
    };
    tx.onerror = () => {
      db.close();
      reject(tx.error ?? new Error("Не удалось проверить наличие аудио."));
    };
    tx.onabort = () => {
      db.close();
      reject(tx.error ?? new Error("Проверка аудио прервана."));
    };
  });
}

async function recoverIfStillStale(
  recordingId: string,
  now: number,
  staleAfterMs: number,
): Promise<Recording | undefined> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction("recordings", "readwrite");
    const store = tx.objectStore("recordings");
    let recovered: Recording | undefined;
    const request = store.get(recordingId);
    request.onsuccess = () => {
      const value = request.result as Recording | undefined;
      if (!value || value.status !== "recording") return;
      const current = normalizeRecording(value);
      const lastActivityAt =
        current.lastActivityAt ?? current.startedAt + current.duration * 1_000;
      if (!isStaleActivity(lastActivityAt, now, staleAfterMs)) return;
      recovered = {
        ...current,
        status: "interrupted",
        endedAt: Date.now(),
        recoveryPending: true,
        samples: (current.samples ?? []).filter(
          (sample) => sample.second < current.duration,
        ),
        ...(current.snoreEvents
          ? {
              snoreEvents: current.snoreEvents
                .filter((event) => event.startSecond < current.duration)
                .map((event) => ({
                  ...event,
                  endSecond: Math.min(event.endSecond, current.duration),
                }))
                .filter((event) => event.endSecond > event.startSecond),
            }
          : {}),
        ...(current.snoreAnalysisStatus !== "unavailable"
          ? { snoreAnalysisStatus: "incomplete" as const }
          : {}),
      };
      store.put(recovered);
    };
    tx.oncomplete = () => {
      db.close();
      resolve(recovered);
    };
    tx.onerror = () => {
      db.close();
      reject(tx.error ?? new Error("Не удалось восстановить запись."));
    };
    tx.onabort = () => {
      db.close();
      reject(tx.error ?? new Error("Восстановление записи прервано."));
    };
  });
}

export async function recoverInterruptedRecordings(
  now = Date.now(),
  staleAfterMs = RECORDING_STALE_AFTER_MS,
): Promise<Recording[]> {
  const db = await openDb();
  const pendingIds = await new Promise<string[]>((resolve, reject) => {
    const tx = db.transaction("recordings", "readonly");
    const pending: string[] = [];
    const request = tx.objectStore("recordings").openCursor();
    request.onsuccess = () => {
      const cursor = request.result;
      if (!cursor) return;
      const row = cursor.value as Recording;
      if (row.status === "recording") {
        const lastActivityAt =
          row.lastActivityAt ?? row.startedAt + row.duration * 1_000;
        if (isStaleActivity(lastActivityAt, now, staleAfterMs))
          pending.push(row.id);
      }
      cursor.continue();
    };
    tx.oncomplete = () => {
      db.close();
      resolve(pending);
    };
    tx.onerror = () => {
      db.close();
      reject(
        tx.error ?? new Error("Не удалось проверить незавершённые записи."),
      );
    };
    tx.onabort = () => {
      db.close();
      reject(tx.error ?? new Error("Проверка восстановления прервана."));
    };
  });
  const recovered: Recording[] = [];
  for (const id of pendingIds) {
    const recoveredRow = await recoverIfStillStale(id, now, staleAfterMs);
    if (recoveredRow) recovered.push(recoveredRow);
  }
  return recovered;
}

export async function getRecordingBlob(id: string): Promise<Blob> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction("parts", "readonly");
    const chunks: Array<{ index: number; data: Blob }> = [];
    const request = tx
      .objectStore("parts")
      .index("by-recording")
      .openCursor(IDBKeyRange.only(id));
    request.onsuccess = () => {
      const cursor = request.result;
      if (!cursor) return;
      const part = cursor.value as AudioPart;
      chunks.push({ index: part.index, data: part.data });
      cursor.continue();
    };
    tx.oncomplete = () => {
      db.close();
      chunks.sort((left, right) => left.index - right.index);
      resolve(
        new Blob(
          chunks.map((part) => part.data),
          { type: chunks[0]?.data.type || "audio/webm" },
        ),
      );
    };
    tx.onerror = () => {
      db.close();
      reject(tx.error);
    };
    tx.onabort = () => {
      db.close();
      reject(tx.error ?? new Error("Чтение аудиозаписи прервано."));
    };
  });
}

function normalizeMorningCheckIn(value: unknown): MorningCheckIn | undefined {
  if (!isRecord(value)) return undefined;
  const rested = value.rested;
  const position = value.position;
  const feeling = value.feeling;
  const updatedAt = value.updatedAt;
  return {
    ...(typeof rested === "number" &&
    Number.isInteger(rested) &&
    rested >= 1 &&
    rested <= 5
      ? { rested }
      : {}),
    ...(feeling === "well" || feeling === "okay" || feeling === "tired"
      ? { feeling }
      : {}),
    ...(position === "side" || position === "back" || position === "stomach"
      ? { position }
      : {}),
    ...(typeof value.congestion === "boolean"
      ? { congestion: value.congestion }
      : {}),
    ...(typeof value.comment === "string"
      ? { comment: value.comment.slice(0, 1_000) }
      : {}),
    updatedAt:
      typeof updatedAt === "number" &&
      Number.isFinite(updatedAt) &&
      Number.isFinite(new Date(updatedAt).getTime())
        ? updatedAt
        : 0,
  };
}

function normalizeRemedyUse(value: unknown): RemedyUse | undefined {
  if (!isRecord(value)) return undefined;
  const state = value.state;
  if (state !== "unknown" && state !== "none" && state !== "some")
    return undefined;
  const items = Array.isArray(value.items)
    ? value.items
        .flatMap((item) => {
          if (
            !isRecord(item) ||
            typeof item.id !== "string" ||
            typeof item.label !== "string"
          )
            return [];
          const id = item.id.trim().slice(0, 128);
          const label = item.label.trim().slice(0, 100);
          return id && label ? [{ id, label }] : [];
        })
        .filter(
          (item, index, all) =>
            all.findIndex((candidate) => candidate.id === item.id) === index,
        )
        .slice(0, 20)
    : [];
  return { state, items: state === "some" ? items : [] };
}

function normalizeJournal(
  value: unknown,
  recordingId: string,
): NightJournal | undefined {
  if (!isRecord(value)) return undefined;
  const versioned = value.factorDataVersion === 1;
  const explicitBoolean = (key: string): boolean | undefined => {
    const field = value[key];
    if (field === true) return true;
    if (field === false && versioned) return false;
    return undefined;
  };
  const position = value.position;
  const validPosition =
    position === "side" ||
    position === "left-side" ||
    position === "right-side" ||
    position === "back" ||
    position === "stomach" ||
    position === "mixed" ||
    position === "unknown";
  const rested = value.rested;
  const validRested =
    typeof rested === "number" &&
    Number.isInteger(rested) &&
    rested >= 1 &&
    rested <= 5 &&
    (versioned || rested !== 3);
  const devicesUsed = Array.isArray(value.devicesUsed)
    ? [...new Set(value.devicesUsed)].filter(
        (device): device is SleepDeviceId =>
          typeof device === "string" &&
          SLEEP_DEVICE_OPTIONS.some((option) => option.id === device),
      )
    : undefined;
  return {
    recordingId,
    ...(versioned ? { factorDataVersion: 1 as const } : {}),
    ...(explicitBoolean("alcohol") !== undefined
      ? { alcohol: explicitBoolean("alcohol") }
      : {}),
    ...(explicitBoolean("caffeine") !== undefined
      ? { caffeine: explicitBoolean("caffeine") }
      : {}),
    ...(explicitBoolean("lateMeal") !== undefined
      ? { lateMeal: explicitBoolean("lateMeal") }
      : {}),
    ...(explicitBoolean("congestion") !== undefined
      ? { congestion: explicitBoolean("congestion") }
      : {}),
    ...(explicitBoolean("nicotine") !== undefined
      ? { nicotine: explicitBoolean("nicotine") }
      : {}),
    ...(explicitBoolean("eveningExercise") !== undefined
      ? { eveningExercise: explicitBoolean("eveningExercise") }
      : {}),
    ...(explicitBoolean("cold") !== undefined
      ? { cold: explicitBoolean("cold") }
      : {}),
    ...(explicitBoolean("openWindow") !== undefined
      ? { openWindow: explicitBoolean("openWindow") }
      : {}),
    ...(explicitBoolean("humidifier") !== undefined
      ? { humidifier: explicitBoolean("humidifier") }
      : {}),
    ...(explicitBoolean("highPillow") !== undefined
      ? { highPillow: explicitBoolean("highPillow") }
      : {}),
    ...(typeof value.stressLevel === "number" &&
    Number.isInteger(value.stressLevel) &&
    value.stressLevel >= 1 &&
    value.stressLevel <= 5
      ? { stressLevel: value.stressLevel }
      : {}),
    ...(typeof value.fatigueBeforeBed === "number" &&
    Number.isInteger(value.fatigueBeforeBed) &&
    value.fatigueBeforeBed >= 1 &&
    value.fatigueBeforeBed <= 5
      ? { fatigueBeforeBed: value.fatigueBeforeBed }
      : {}),
    ...(typeof value.bedroomTemperatureC === "number" &&
    Number.isFinite(value.bedroomTemperatureC) &&
    value.bedroomTemperatureC >= -40 &&
    value.bedroomTemperatureC <= 60
      ? { bedroomTemperatureC: value.bedroomTemperatureC }
      : {}),
    ...(validPosition && (versioned || position !== "unknown")
      ? { position }
      : {}),
    ...(devicesUsed !== undefined && (versioned || devicesUsed.length > 0)
      ? { devicesUsed }
      : {}),
    ...(validRested ? { rested } : {}),
    note: typeof value.note === "string" ? value.note.slice(0, 1_000) : "",
    ...(typeof value.remedies === "string"
      ? { remedies: value.remedies.slice(0, 1_000) }
      : {}),
    ...(typeof value.additionalNotes === "string"
      ? { additionalNotes: value.additionalNotes.slice(0, 2_000) }
      : {}),
    ...(value.witnessedBreathingPause === true ||
    (versioned && value.witnessedBreathingPause === false)
      ? { witnessedBreathingPause: value.witnessedBreathingPause }
      : {}),
    ...(value.gaspingOrChoking === true ||
    (versioned && value.gaspingOrChoking === false)
      ? { gaspingOrChoking: value.gaspingOrChoking }
      : {}),
    ...(value.daytimeSleepiness === true ||
    (versioned && value.daytimeSleepiness === false)
      ? { daytimeSleepiness: value.daytimeSleepiness }
      : {}),
    ...(value.morningHeadache === true ||
    (versioned && value.morningHeadache === false)
      ? { morningHeadache: value.morningHeadache }
      : {}),
    ...(value.morningCheckIn !== undefined
      ? { morningCheckIn: normalizeMorningCheckIn(value.morningCheckIn) }
      : {}),
    ...(value.remedyUse !== undefined
      ? { remedyUse: normalizeRemedyUse(value.remedyUse) }
      : {}),
    updatedAt:
      typeof value.updatedAt === "number" &&
      Number.isFinite(value.updatedAt) &&
      Number.isFinite(new Date(value.updatedAt).getTime())
        ? value.updatedAt
        : 0,
  };
}

export async function getJournal(id: string) {
  const value = await run<unknown>(
    "journal",
    (tx) => tx.objectStore("journal").get(id),
    "readonly",
  );
  return normalizeJournal(value, id);
}

export function hasContinuousRecordingTimeline(recording: {
  startedAt: number;
  endedAt?: number;
  duration: number;
}) {
  return (
    Number.isFinite(recording.startedAt) &&
    Number.isFinite(recording.endedAt) &&
    Number.isFinite(recording.duration) &&
    recording.duration > 0 &&
    Math.abs(
      recording.endedAt! - recording.startedAt - recording.duration * 1_000,
    ) <= 2_000
  );
}

export function splitLocalHourSegments(startAt: number, endAt: number) {
  if (!Number.isFinite(startAt) || !Number.isFinite(endAt) || endAt <= startAt)
    return [];
  const segments: Array<{ localDate: string; hour: number; seconds: number }> =
    [];
  let cursor = startAt;
  while (cursor < endAt) {
    const date = new Date(cursor);
    if (Number.isNaN(date.getTime())) return segments;
    const localDate = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
    const hour = date.getHours();
    let nextBoundary = Math.floor(cursor / 60_000) * 60_000 + 60_000;
    for (let minute = 0; minute < 62; minute += 1, nextBoundary += 60_000) {
      const boundary = new Date(nextBoundary);
      const boundaryDate = `${boundary.getFullYear()}-${boundary.getMonth()}-${boundary.getDate()}`;
      const currentDate = `${date.getFullYear()}-${date.getMonth()}-${date.getDate()}`;
      if (
        boundary.getMinutes() === 0 ||
        boundary.getHours() !== hour ||
        boundaryDate !== currentDate
      )
        break;
    }
    if (!Number.isFinite(nextBoundary) || nextBoundary <= cursor)
      nextBoundary = cursor + 60_000;
    const segmentEnd = Math.min(endAt, nextBoundary);
    segments.push({ localDate, hour, seconds: (segmentEnd - cursor) / 1_000 });
    cursor = segmentEnd;
  }
  return segments;
}

const addLocalClockRange = (
  buckets: Map<string, SnoreTimelineBucket>,
  startedAt: number,
  startSecond: number,
  endSecond: number,
  field: "eventSeconds" | "analyzedSeconds",
) => {
  if (
    !Number.isFinite(startedAt) ||
    !Number.isFinite(startSecond) ||
    !Number.isFinite(endSecond) ||
    endSecond <= startSecond
  )
    return;
  for (const segment of splitLocalHourSegments(
    startedAt + startSecond * 1_000,
    startedAt + endSecond * 1_000,
  )) {
    const key = `${segment.localDate}/${segment.hour}`;
    const bucket = buckets.get(key) ?? {
      localDate: segment.localDate,
      hour: segment.hour,
      eventSeconds: 0,
      analyzedSeconds: 0,
    };
    bucket[field] += segment.seconds;
    buckets.set(key, bucket);
  }
};

export async function getRecordingHistory(): Promise<{
  recordings: Recording[];
  journals: Record<string, NightJournal>;
}> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(["recordings", "journal"], "readonly");
    const recordingsRequest = tx.objectStore("recordings").openCursor();
    const journalsRequest = tx.objectStore("journal").getAll();
    const recordings: Recording[] = [];
    let journals: NightJournal[] = [];
    recordingsRequest.onsuccess = () => {
      const cursor = recordingsRequest.result;
      if (!cursor) return;
      const stored = cursor.value as Recording;
      const eventsById = new Map<string, SnoreEvent>();
      for (const value of Array.isArray(stored.snoreEvents)
        ? stored.snoreEvents
        : []) {
        if (
          isSnoreEvent(value) &&
          value.endSecond > 0 &&
          value.startSecond < stored.duration
        )
          eventsById.set(value.id, value);
      }
      const validEvents = [...eventsById.values()]
        .map((event) => ({
          ...event,
          endSecond: Math.min(event.endSecond, stored.duration),
        }))
        .filter((event) => event.endSecond > event.startSecond)
        .sort((left, right) => left.startSecond - right.startSecond);
      const eventTimingBuckets = Array.from({ length: 9 }, () => 0);
      const intervals: Array<{ start: number; end: number }> = [];
      for (const event of validEvents) {
        const midpoint = (event.startSecond + event.endSecond) / 2;
        const timeBucket = Math.floor(Math.floor(midpoint / 3_600) / 3);
        if (Number.isFinite(timeBucket) && timeBucket >= 0)
          eventTimingBuckets[
            Math.min(timeBucket, eventTimingBuckets.length - 1)
          ] += 1;
        intervals.push({ start: event.startSecond, end: event.endSecond });
      }
      const mergedEventRanges: Array<{ start: number; end: number }> = [];
      for (const interval of intervals) {
        const normalized = {
          start: Math.max(0, interval.start),
          end: Math.min(stored.duration, interval.end),
        };
        const previous = mergedEventRanges.at(-1);
        if (previous && normalized.start <= previous.end)
          previous.end = Math.max(previous.end, normalized.end);
        else if (normalized.end > normalized.start)
          mergedEventRanges.push(normalized);
      }
      let snoreEventDurationSeconds = 0;
      let snoreEventLongestSeconds = 0;
      const timelineBuckets = new Map<string, SnoreTimelineBucket>();
      const reliableWallClock = hasContinuousRecordingTimeline(stored);
      for (const interval of mergedEventRanges) {
        const mergedDuration = interval.end - interval.start;
        snoreEventDurationSeconds += mergedDuration;
        snoreEventLongestSeconds = Math.max(
          snoreEventLongestSeconds,
          mergedDuration,
        );
        if (reliableWallClock)
          addLocalClockRange(
            timelineBuckets,
            stored.startedAt,
            interval.start,
            interval.end,
            "eventSeconds",
          );
      }
      const analysisWindows = (
        Array.isArray(stored.snoreAnalysisIntervals)
          ? stored.snoreAnalysisIntervals
          : []
      )
        .filter(
          (window) =>
            Number.isFinite(window.startSecond) &&
            Number.isFinite(window.endSecond) &&
            window.endSecond > window.startSecond,
        )
        .map((window) => ({
          start: Math.max(0, window.startSecond),
          end: Math.min(stored.duration, window.endSecond),
        }))
        .filter((window) => window.end > window.start)
        .sort((left, right) => left.start - right.start);
      const mergedAnalysisWindows: Array<{ start: number; end: number }> = [];
      for (const window of analysisWindows) {
        const previous = mergedAnalysisWindows.at(-1);
        if (previous && window.start <= previous.end)
          previous.end = Math.max(previous.end, window.end);
        else mergedAnalysisWindows.push({ ...window });
      }
      if (reliableWallClock)
        for (const interval of mergedAnalysisWindows)
          addLocalClockRange(
            timelineBuckets,
            stored.startedAt,
            interval.start,
            interval.end,
            "analyzedSeconds",
          );
      const signalSamples = normalizeSoundSamples(stored.samples).filter(
        (sample) =>
          Number.isFinite(stored.duration) &&
          stored.duration > 0 &&
          sample.second < stored.duration,
      );
      const soundSignalSummary = signalSamples.length
        ? {
            meanRms:
              signalSamples.reduce((sum, sample) => sum + sample.rms, 0) /
              signalSamples.length,
            peak: signalSamples.reduce(
              (peak, sample) => Math.max(peak, sample.peak),
              0,
            ),
            sampleCount: signalSamples.length,
          }
        : undefined;
      const summary = normalizeRecording({
        ...stored,
        samples: [],
        biometrics: undefined,
        snoreEvents: undefined,
        respiratoryAcousticEvents: undefined,
        snoreReviewCandidates: [],
        snoreAnalysisIntervals: undefined,
      });
      const eventModels = [
        ...new Set(validEvents.map((event) => event.model).filter(Boolean)),
      ];
      summary.snoreModelVersion =
        stored.snoreModelVersion ??
        (eventModels.length === 1 ? eventModels[0] : undefined);
      summary.snoreAnalysisIntervals = undefined;
      summary.soundSignalSummary = soundSignalSummary;
      summary.snoreEventCount = validEvents.length;
      summary.snoreEpisodeCount = mergedEventRanges.length;
      summary.snoreTimelineBuckets = [...timelineBuckets.values()].sort(
        (left, right) =>
          left.localDate.localeCompare(right.localDate) ||
          left.hour - right.hour,
      );
      summary.snoreEventDurationSeconds = snoreEventDurationSeconds;
      summary.snoreEventLongestSeconds = snoreEventLongestSeconds;
      summary.snoreEventTimingBuckets = eventTimingBuckets;
      recordings.push(summary);
      cursor.continue();
    };
    journalsRequest.onsuccess = () => {
      journals = (journalsRequest.result as unknown[]).flatMap((value) => {
        if (!isRecord(value) || typeof value.recordingId !== "string")
          return [];
        const journal = normalizeJournal(value, value.recordingId);
        return journal ? [journal] : [];
      });
    };
    tx.oncomplete = () => {
      db.close();
      const byRecordingId: Record<string, NightJournal> = {};
      for (const journal of journals)
        byRecordingId[journal.recordingId] = journal;
      recordings.sort((left, right) => right.startedAt - left.startedAt);
      resolve({ recordings, journals: byRecordingId });
    };
    tx.onerror = () => {
      db.close();
      reject(tx.error ?? new Error("Не удалось прочитать историю записей."));
    };
    tx.onabort = () => {
      db.close();
      reject(tx.error ?? new Error("Чтение истории записей прервано."));
    };
  });
}

export async function saveJournal(
  journal: NightJournal,
  expectedUpdatedAt = journal.updatedAt,
) {
  if (typeof journal.recordingId !== "string" || !journal.recordingId)
    throw new Error("Не указана запись для дневника.");
  const normalized = normalizeJournal(
    { ...journal, factorDataVersion: 1 },
    journal.recordingId,
  );
  if (!normalized) throw new Error("Данные дневника имеют неверный формат.");
  const expectedVersion =
    Number.isFinite(expectedUpdatedAt) &&
    Number.isFinite(new Date(expectedUpdatedAt).getTime())
      ? expectedUpdatedAt
      : 0;
  const db = await openDb();
  return new Promise<void>((resolve, reject) => {
    const tx = db.transaction(["recordings", "journal"], "readwrite");
    let failure: Error | undefined;
    let recordingLoaded = false;
    let journalLoaded = false;
    let recordingExists = false;
    let existingJournal: unknown;
    const persist = () => {
      if (!recordingLoaded || !journalLoaded) return;
      if (!recordingExists) {
        failure = new Error("Запись удалена до сохранения заметки.");
        tx.abort();
        return;
      }
      const current = normalizeJournal(existingJournal, journal.recordingId);
      if (current && current.updatedAt !== expectedVersion) {
        failure = new Error(
          "Дневник изменён в другой вкладке. Закройте и откройте его заново перед сохранением.",
        );
        tx.abort();
        return;
      }
      tx.objectStore("journal").put(
        current
          ? {
              ...normalized,
              updatedAt: Math.max(normalized.updatedAt, current.updatedAt + 1),
            }
          : normalized,
      );
    };
    const recordingRequest = tx
      .objectStore("recordings")
      .get(journal.recordingId);
    recordingRequest.onsuccess = () => {
      recordingExists = Boolean(recordingRequest.result);
      recordingLoaded = true;
      persist();
    };
    const journalRequest = tx.objectStore("journal").get(journal.recordingId);
    journalRequest.onsuccess = () => {
      existingJournal = journalRequest.result;
      journalLoaded = true;
      persist();
    };
    tx.oncomplete = () => {
      db.close();
      resolve();
    };
    tx.onerror = () => {
      db.close();
      reject(failure ?? tx.error ?? new Error("Не удалось сохранить заметку."));
    };
    tx.onabort = () => {
      db.close();
      reject(failure ?? tx.error ?? new Error("Сохранение заметки прервано."));
    };
  });
}
const alarmSounds: AlarmSound[] = [
  "soft-chime",
  "wood-bird",
  "warm-bell",
  "ocean",
  "rain",
  "piano",
  "custom",
];
const wakeWindows = [0, 10, 20, 30];
const fadeDurations = [5, 15, 30, 60];
const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);
const isClockTime = (value: unknown): value is string =>
  typeof value === "string" && /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(value);
const normalizeRepeatDays = (value: unknown, fallback: number[]) => {
  if (!Array.isArray(value)) return [...fallback];
  const days = [
    ...new Set(
      value.filter(
        (day): day is number =>
          Number.isInteger(day) &&
          typeof day === "number" &&
          day >= 0 &&
          day <= 6,
      ),
    ),
  ].sort((a, b) => ((a + 6) % 7) - ((b + 6) % 7));
  return days.length ? days : [...fallback];
};
function normalizeExtraSchedules(value: unknown, wakeWindow: number) {
  if (!Array.isArray(value)) return [];
  const ids = new Set<string>(["main"]);
  return value.flatMap((item, index): AlarmSchedule[] => {
    if (!isRecord(item)) return [];
    const { id, time } = item;
    if (
      typeof id !== "string" ||
      !id.trim() ||
      ids.has(id) ||
      !isClockTime(time) ||
      typeof item.enabled !== "boolean"
    )
      return [];
    ids.add(id);
    const label =
      typeof item.label === "string" && item.label.trim()
        ? item.label.trim().slice(0, 80)
        : `Будильник ${index + 2}`;
    const bedtime = isClockTime(item.bedtime)
      ? item.bedtime
      : DEFAULT_SETTINGS.alarm.bedtime;
    const itemWakeWindow =
      typeof item.wakeWindowMinutes === "number" &&
      wakeWindows.includes(item.wakeWindowMinutes)
        ? item.wakeWindowMinutes
        : wakeWindow;
    return [
      {
        id,
        label,
        enabled: item.enabled,
        time,
        bedtime,
        repeatDays: normalizeRepeatDays(
          item.repeatDays,
          DEFAULT_SETTINGS.alarm.repeatDays,
        ),
        wakeWindowMinutes: itemWakeWindow,
      },
    ];
  });
}
function normalizeProfile(value: unknown): UserProfile {
  const profile = isRecord(value) ? value : {};
  const weightKg = profile.weightKg;
  const heightCm = profile.heightCm;
  return {
    name:
      typeof profile.name === "string"
        ? profile.name
        : DEFAULT_SETTINGS.profile.name,
    birthDate:
      typeof profile.birthDate === "string"
        ? profile.birthDate
        : DEFAULT_SETTINGS.profile.birthDate,
    sex:
      profile.sex === "female" || profile.sex === "male"
        ? profile.sex
        : DEFAULT_SETTINGS.profile.sex,
    weightKg:
      typeof weightKg === "number" &&
      Number.isFinite(weightKg) &&
      weightKg >= 1 &&
      weightKg <= 500
        ? weightKg
        : null,
    heightCm:
      typeof heightCm === "number" &&
      Number.isFinite(heightCm) &&
      heightCm >= 50 &&
      heightCm <= 250
        ? heightCm
        : null,
    knownConditions:
      typeof profile.knownConditions === "string"
        ? profile.knownConditions
        : DEFAULT_SETTINGS.profile.knownConditions,
    setupComplete:
      typeof profile.setupComplete === "boolean"
        ? profile.setupComplete
        : DEFAULT_SETTINGS.profile.setupComplete,
  };
}

function mergeAlarmSettings(
  ...sources: (Partial<AlarmSettings> | undefined)[]
): AlarmSettings {
  const alarm = Object.assign({}, DEFAULT_SETTINGS.alarm, ...sources) as Record<
    string,
    unknown
  >;
  const wakeWindow =
    typeof alarm.wakeWindowMinutes === "number" &&
    wakeWindows.includes(alarm.wakeWindowMinutes)
      ? alarm.wakeWindowMinutes
      : DEFAULT_SETTINGS.alarm.wakeWindowMinutes;
  const customAudioData =
    typeof alarm.customAudioData === "string" &&
    alarm.customAudioData.length <= 15 * 1024 * 1024 * (4 / 3) + 256 &&
    /^data:[^,\s]+;base64,[A-Za-z0-9+/]+={0,2}$/i.test(alarm.customAudioData)
      ? alarm.customAudioData
      : undefined;
  const sound = alarmSounds.includes(alarm.sound as AlarmSound)
    ? (alarm.sound as AlarmSound)
    : DEFAULT_SETTINGS.alarm.sound;
  const normalizedAlarm = { ...alarm };
  delete normalizedAlarm.customAudioData;
  delete normalizedAlarm.customAudioName;
  return {
    ...DEFAULT_SETTINGS.alarm,
    ...normalizedAlarm,
    enabled:
      typeof alarm.enabled === "boolean"
        ? alarm.enabled
        : DEFAULT_SETTINGS.alarm.enabled,
    time: isClockTime(alarm.time) ? alarm.time : DEFAULT_SETTINGS.alarm.time,
    bedtime: isClockTime(alarm.bedtime)
      ? alarm.bedtime
      : DEFAULT_SETTINGS.alarm.bedtime,
    repeatDays: normalizeRepeatDays(
      alarm.repeatDays,
      DEFAULT_SETTINGS.alarm.repeatDays,
    ),
    wakeWindowMinutes: wakeWindow,
    volume:
      typeof alarm.volume === "number" && Number.isFinite(alarm.volume)
        ? Math.max(0, Math.min(1, alarm.volume))
        : DEFAULT_SETTINGS.alarm.volume,
    sound:
      sound === "custom" && !customAudioData
        ? DEFAULT_SETTINGS.alarm.sound
        : sound,
    ...(customAudioData
      ? {
          customAudioData,
          customAudioName:
            typeof alarm.customAudioName === "string"
              ? alarm.customAudioName.slice(0, 255)
              : "",
        }
      : {}),
    fadeSeconds: fadeDurations.includes(alarm.fadeSeconds as number)
      ? (alarm.fadeSeconds as number)
      : DEFAULT_SETTINGS.alarm.fadeSeconds,
    stopRecordingAtAlarm:
      typeof alarm.stopRecordingAtAlarm === "boolean"
        ? alarm.stopRecordingAtAlarm
        : DEFAULT_SETTINGS.alarm.stopRecordingAtAlarm,
    extraSchedules: normalizeExtraSchedules(alarm.extraSchedules, wakeWindow),
  };
}

function isValidLocalDateKey(value: unknown): value is string {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value))
    return false;
  const date = new Date(`${value}T12:00:00`);
  if (Number.isNaN(date.getTime())) return false;
  const [year, month, day] = value.split("-").map(Number);
  return (
    date.getFullYear() === year &&
    date.getMonth() + 1 === month &&
    date.getDate() === day
  );
}

function normalizeNightAutomation(value: unknown): NightAutomationSettings {
  const input = isRecord(value) ? value : {};
  const mode = input.autoStopMode;
  const days = Array.isArray(input.reminderDays)
    ? [
        ...new Set(
          input.reminderDays.filter(
            (day): day is number =>
              Number.isInteger(day) && day >= 0 && day <= 6,
          ),
        ),
      ].slice(0, 7)
    : DEFAULT_SETTINGS.nightAutomation.reminderDays;
  const skippedDate = input.skippedReminderDate;
  const validSkippedDate = isValidLocalDateKey(skippedDate);
  return {
    nightModeEnabled: input.nightModeEnabled === true,
    lockControls: input.lockControls === true,
    hideSecondary: input.hideSecondary === true,
    autoStopMode:
      mode === "duration" || mode === "time" || mode === "alarm"
        ? mode
        : "manual",
    autoStopHours: Number.isInteger(input.autoStopHours)
      ? Math.max(1, Math.min(48, Number(input.autoStopHours)))
      : DEFAULT_SETTINGS.nightAutomation.autoStopHours,
    autoStopAt: isClockTime(input.autoStopAt)
      ? input.autoStopAt
      : DEFAULT_SETTINGS.nightAutomation.autoStopAt,
    reminderEnabled: input.reminderEnabled === true,
    reminderTime: isClockTime(input.reminderTime)
      ? input.reminderTime
      : DEFAULT_SETTINGS.nightAutomation.reminderTime,
    reminderDays: days,
    ...(validSkippedDate ? { skippedReminderDate: skippedDate as string } : {}),
  };
}

function normalizeSettingsValue(stored: unknown): AppSettings {
  const value = isRecord(stored) && isRecord(stored.value) ? stored.value : {};
  const bitrate = value.bitrate;
  const snoreThreshold = value.snoreThreshold;
  return {
    deviceId:
      typeof value.deviceId === "string"
        ? value.deviceId
        : DEFAULT_SETTINGS.deviceId,
    bitrate:
      typeof bitrate === "number" && [16_000, 20_000, 32_000].includes(bitrate)
        ? bitrate
        : DEFAULT_SETTINGS.bitrate,
    keepAwake:
      typeof value.keepAwake === "boolean"
        ? value.keepAwake
        : DEFAULT_SETTINGS.keepAwake,
    snoreThreshold:
      typeof snoreThreshold === "number" &&
      Number.isFinite(snoreThreshold) &&
      snoreThreshold >= 0.5 &&
      snoreThreshold <= 0.95
        ? snoreThreshold
        : DEFAULT_SETTINGS.snoreThreshold,
    profile: normalizeProfile(value.profile),
    alarm: mergeAlarmSettings(
      isRecord(value.alarm)
        ? (value.alarm as Partial<AlarmSettings>)
        : undefined,
    ),
    nightAutomation: normalizeNightAutomation(value.nightAutomation),
  };
}

export const getSettings = async (): Promise<AppSettings> =>
  normalizeSettingsValue(
    await run<unknown>(
      "settings",
      (tx) => tx.objectStore("settings").get("app"),
      "readonly",
    ),
  );

export type AlarmRuntimeState = {
  snoozes: Array<{
    id: string;
    wakeAt: number;
    targetAt: number;
    scheduleKey: string;
  }>;
  dismissed: Array<{ id: string; targetAt: number }>;
};

export async function getAlarmRuntimeState(): Promise<AlarmRuntimeState> {
  const row = await run<{ value?: unknown } | undefined>(
    "settings",
    (tx) => tx.objectStore("settings").get("alarm-runtime"),
    "readonly",
  );
  const value = row?.value;
  if (!isRecord(value)) return { snoozes: [], dismissed: [] };
  const snoozes = Array.isArray(value.snoozes)
    ? value.snoozes.flatMap((item) => {
        if (
          !isRecord(item) ||
          typeof item.id !== "string" ||
          typeof item.scheduleKey !== "string" ||
          !Number.isFinite(item.wakeAt) ||
          !Number.isFinite(item.targetAt)
        )
          return [];
        return [
          {
            id: item.id.slice(0, 200),
            wakeAt: item.wakeAt as number,
            targetAt: item.targetAt as number,
            scheduleKey: item.scheduleKey.slice(0, 500),
          },
        ];
      })
    : [];
  const dismissed = Array.isArray(value.dismissed)
    ? value.dismissed.flatMap((item) => {
        if (
          !isRecord(item) ||
          typeof item.id !== "string" ||
          !Number.isFinite(item.targetAt)
        )
          return [];
        return [
          { id: item.id.slice(0, 200), targetAt: item.targetAt as number },
        ];
      })
    : [];
  return { snoozes: snoozes.slice(-100), dismissed: dismissed.slice(-100) };
}

export async function saveAlarmRuntimeState(state: AlarmRuntimeState) {
  const normalized: AlarmRuntimeState = {
    snoozes: state.snoozes
      .filter(
        (item) =>
          typeof item.id === "string" &&
          typeof item.scheduleKey === "string" &&
          Number.isFinite(item.wakeAt) &&
          Number.isFinite(item.targetAt),
      )
      .slice(-100),
    dismissed: state.dismissed
      .filter(
        (item) => typeof item.id === "string" && Number.isFinite(item.targetAt),
      )
      .slice(-100),
  };
  await run("settings", (tx) =>
    tx.objectStore("settings").put({ key: "alarm-runtime", value: normalized }),
  );
}

export async function saveSettings(
  settings: Partial<Omit<AppSettings, "profile" | "alarm">> & {
    profile?: Partial<UserProfile>;
    alarm?: Partial<AlarmSettings>;
  },
) {
  const db = await openDb();
  return new Promise<AppSettings>((resolve, reject) => {
    const tx = db.transaction("settings", "readwrite");
    const store = tx.objectStore("settings");
    let failure: Error | undefined;
    let savedValue: AppSettings;
    const request = store.get("app");
    request.onsuccess = () => {
      const current = (
        request.result as
          { key: string; value?: Partial<AppSettings> } | undefined
      )?.value;
      const value: AppSettings = {
        ...DEFAULT_SETTINGS,
        ...current,
        ...settings,
        profile: normalizeProfile({
          ...DEFAULT_SETTINGS.profile,
          ...current?.profile,
          ...settings.profile,
        }),
        alarm: mergeAlarmSettings(current?.alarm, settings.alarm),
      };
      savedValue = normalizeSettingsValue({ key: "app", value });
      store.put({ key: "app", value: savedValue });
    };
    request.onerror = () => {
      failure = request.error ?? new Error("Не удалось прочитать настройки.");
      tx.abort();
    };
    tx.oncomplete = () => {
      db.close();
      resolve(savedValue);
    };
    tx.onerror = () => {
      db.close();
      reject(
        failure ?? tx.error ?? new Error("Не удалось сохранить настройки."),
      );
    };
    tx.onabort = () => {
      db.close();
      reject(failure ?? tx.error ?? new Error("Сохранение настроек прервано."));
    };
  });
}

export async function getRecordingAudioPart(
  id: string,
  index: number,
): Promise<Blob> {
  if (!Number.isSafeInteger(index) || index < 0)
    throw new Error("Invalid audio part index.");
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction("parts", "readonly");
    const request = tx.objectStore("parts").get(`${id}:${index}`);
    request.onsuccess = () => {
      const part = request.result as AudioPart | undefined;
      if (!part) {
        reject(new Error("Audio part was not found."));
        return;
      }
      resolve(part.data);
    };
    tx.oncomplete = () => db.close();
    tx.onerror = () => {
      db.close();
      reject(tx.error ?? new Error("Unable to read audio part."));
    };
    tx.onabort = () => {
      db.close();
      reject(tx.error ?? new Error("Audio part read was interrupted."));
    };
  });
}

export async function removeRecording(id: string) {
  const db = await openDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(
      ["recordings", "parts", "journal", "settings"],
      "readwrite",
    );
    const recordings = tx.objectStore("recordings");
    const parts = tx.objectStore("parts");
    let failure: Error | undefined;
    let ready = 0;
    const recordingRequest = recordings.get(id);
    const lockRequest = tx
      .objectStore("settings")
      .get(AUDIO_OPERATION_LOCK_KEY);
    const apply = () => {
      if (++ready < 2) return;
      const lock = lockRequest.result?.value as
        AudioOperationLockRow | undefined;
      if (lock && lock.expiresAt > Date.now()) {
        failure = new Error(
          "Дождитесь завершения резервного копирования или экспорта перед удалением записи.",
        );
        tx.abort();
        return;
      }
      const recording = recordingRequest.result as Recording | undefined;
      if (recording && hasLiveRecording([recording])) {
        failure = new Error("Завершите активную запись перед её удалением.");
        tx.abort();
        return;
      }
      recordings.delete(id);
      tx.objectStore("journal").delete(id);
      const request = parts
        .index("by-recording")
        .openKeyCursor(IDBKeyRange.only(id));
      request.onsuccess = () => {
        const cursor = request.result;
        if (cursor) {
          parts.delete(cursor.primaryKey);
          cursor.continue();
        }
      };
      request.onerror = () => {
        failure =
          request.error ?? new Error("Не удалось удалить аудиофрагменты.");
        tx.abort();
      };
    };
    recordingRequest.onsuccess = apply;
    lockRequest.onsuccess = apply;
    recordingRequest.onerror = () => {
      failure =
        recordingRequest.error ?? new Error("Не удалось проверить запись.");
      tx.abort();
    };
    lockRequest.onerror = () => {
      failure =
        lockRequest.error ??
        new Error("Не удалось проверить резервную операцию.");
      tx.abort();
    };
    tx.oncomplete = () => {
      db.close();
      resolve();
    };
    tx.onerror = () => {
      db.close();
      reject(failure ?? tx.error);
    };
    tx.onabort = () => {
      db.close();
      reject(failure ?? tx.error);
    };
  });
  try {
    await deletePersonalExamplesForRecording(id);
  } catch (error) {
    throw new Error(
      `Запись, аудио и дневник уже удалены, но связанные персональные примеры не очищены. Повторите удаление персональных оценок в настройках. Причина: ${error instanceof Error ? error.message : "неизвестная ошибка"}`,
    );
  }
}

export async function clearAllData() {
  const db = await openDb();
  return new Promise<void>((resolve, reject) => {
    const tx = db.transaction(
      ["recordings", "parts", "journal", "settings"],
      "readwrite",
    );
    let failure: Error | undefined;
    let ready = 0;
    const request = tx.objectStore("recordings").getAll();
    const lockRequest = tx
      .objectStore("settings")
      .get(AUDIO_OPERATION_LOCK_KEY);
    const apply = () => {
      if (++ready < 2) return;
      if (hasLiveRecording(request.result as Recording[])) {
        failure = new Error(
          "Завершите запись в другой вкладке перед удалением всех данных.",
        );
        tx.abort();
        return;
      }
      const lock = lockRequest.result?.value as
        AudioOperationLockRow | undefined;
      if (lock && lock.expiresAt > Date.now()) {
        failure = new Error(
          "Дождитесь завершения резервного копирования или экспорта перед удалением данных.",
        );
        tx.abort();
        return;
      }
      tx.objectStore("recordings").clear();
      tx.objectStore("parts").clear();
      tx.objectStore("journal").clear();
      tx.objectStore("settings").clear();
    };
    request.onsuccess = apply;
    lockRequest.onsuccess = apply;
    request.onerror = () => {
      failure = request.error ?? new Error("Не удалось проверить записи.");
      tx.abort();
    };
    lockRequest.onerror = () => {
      failure =
        lockRequest.error ??
        new Error("Не удалось проверить резервную операцию.");
      tx.abort();
    };
    tx.oncomplete = () => {
      db.close();
      resolve();
    };
    tx.onerror = () => {
      db.close();
      reject(failure ?? tx.error ?? new Error("Не удалось удалить данные."));
    };
    tx.onabort = () => {
      db.close();
      reject(failure ?? tx.error ?? new Error("Удаление данных прервано."));
    };
  });
}

export async function getLocalBackupSnapshot() {
  const db = await openDb();
  return new Promise<{
    settings: AppSettings;
    recordings: { recording: Recording; journal: NightJournal | null }[];
  }>((resolve, reject) => {
    const tx = db.transaction(
      ["settings", "recordings", "journal"],
      "readonly",
    );
    const settingsRequest = tx.objectStore("settings").get("app");
    const recordingsRequest = tx.objectStore("recordings").getAll();
    const journalsRequest = tx.objectStore("journal").getAll();
    let settings: AppSettings = DEFAULT_SETTINGS;
    let recordings: Recording[] = [];
    let journals: NightJournal[] = [];
    settingsRequest.onsuccess = () => {
      settings = normalizeSettingsValue(settingsRequest.result);
    };
    recordingsRequest.onsuccess = () => {
      recordings = (recordingsRequest.result as Recording[]).map(
        normalizeRecording,
      );
    };
    journalsRequest.onsuccess = () => {
      journals = (journalsRequest.result as NightJournal[])
        .map((journal) => normalizeJournal(journal, journal.recordingId))
        .filter((journal) => journal !== undefined);
    };
    tx.oncomplete = () => {
      db.close();
      const journalsById = new Map(
        journals.map((journal) => [journal.recordingId, journal]),
      );
      resolve({
        settings,
        recordings: recordings
          .sort((left, right) => right.startedAt - left.startedAt)
          .map((recording) => ({
            recording,
            journal: journalsById.get(recording.id) ?? null,
          })),
      });
    };
    tx.onerror = () => {
      db.close();
      reject(tx.error ?? new Error("Не удалось прочитать резервную копию."));
    };
    tx.onabort = () => {
      db.close();
      reject(tx.error ?? new Error("Чтение резервной копии прервано."));
    };
  });
}

export type RecordingAudioIntegrity = {
  partCount: number;
  actualSize: number;
  actualDuration: number;
  missingPartCount: number;
  /** At most 50 missing indexes are included to keep diagnostics bounded. */
  missingPartIndexes: number[];
  sizeMismatch: boolean;
  durationMismatch: boolean;
  isIncomplete: boolean;
};

export async function exportRecording(id: string) {
  const db = await openDb();
  return new Promise<{
    recording: Recording;
    blob: Blob;
    journal: NightJournal | undefined;
    audioIntegrity: RecordingAudioIntegrity;
  }>((resolve, reject) => {
    const tx = db.transaction(["recordings", "parts", "journal"], "readonly");
    const recordingRequest = tx.objectStore("recordings").get(id);
    const partsRequest = tx
      .objectStore("parts")
      .index("by-recording")
      .openCursor(IDBKeyRange.only(id));
    const journalRequest = tx.objectStore("journal").get(id);
    let recording: Recording | undefined;
    const parts: AudioPart[] = [];
    let journal: NightJournal | undefined;
    recordingRequest.onsuccess = () => {
      if (recordingRequest.result)
        recording = normalizeRecording(recordingRequest.result);
    };
    partsRequest.onsuccess = () => {
      const cursor = partsRequest.result;
      if (!cursor) return;
      parts.push(cursor.value as AudioPart);
      cursor.continue();
    };
    journalRequest.onsuccess = () => {
      journal = normalizeJournal(journalRequest.result, id);
    };
    tx.oncomplete = () => {
      db.close();
      if (!recording) {
        reject(new Error("Запись не найдена."));
        return;
      }
      if (!parts.length) {
        reject(new Error("В записи нет сохранённых аудиофрагментов."));
        return;
      }
      parts.sort((left, right) => left.index - right.index);
      const missingPartIndexes: number[] = [];
      let missingPartCount = 0;
      let previousIndex = -1;
      for (const part of parts) {
        const gap = Math.max(0, part.index - previousIndex - 1);
        missingPartCount += gap;
        const sampleCount = Math.min(gap, 50 - missingPartIndexes.length);
        for (let offset = 1; offset <= sampleCount; offset += 1)
          missingPartIndexes.push(previousIndex + offset);
        previousIndex = Math.max(previousIndex, part.index);
      }
      const actualSize = parts.reduce((size, part) => size + part.data.size, 0);
      const actualDuration = parts.reduce(
        (duration, part) =>
          Math.max(
            duration,
            Number.isFinite(part.endSecond)
              ? part.endSecond!
              : (part.index + 1) * 10,
          ),
        0,
      );
      const expectedPartCount = Math.max(
        Math.ceil(Math.max(recording.duration, actualDuration) / 10),
        parts[parts.length - 1].index + 1,
      );
      const missingTrailingParts =
        recording.duration > actualDuration
          ? Math.max(0, expectedPartCount - previousIndex - 1)
          : 0;
      missingPartCount += missingTrailingParts;
      const missingIndexSamples = Math.min(
        missingTrailingParts,
        50 - missingPartIndexes.length,
      );
      for (let offset = 1; offset <= missingIndexSamples; offset += 1)
        missingPartIndexes.push(previousIndex + offset);
      const audioIntegrity: RecordingAudioIntegrity = {
        partCount: parts.length,
        actualSize,
        actualDuration,
        missingPartCount,
        missingPartIndexes,
        sizeMismatch: actualSize !== recording.size,
        durationMismatch: actualDuration !== recording.duration,
        isIncomplete:
          missingPartCount > 0 ||
          actualSize !== recording.size ||
          actualDuration !== recording.duration,
      };
      const chunks = parts.map((part) => part.data);
      const recordingMimeType = recording.mimeType.trim();
      const firstAudioPartMimeType = chunks
        .find((chunk) =>
          /^audio\/[a-z0-9.+-]+(?:\s*;|$)/i.test(chunk.type.trim()),
        )
        ?.type.trim();
      // A specific MIME type on the actual stored chunks is the best evidence
      // for their container. Older metadata can be stale after a browser
      // upgrade; generic chunk types must not mask a valid recording MIME.
      const blobMimeType =
        firstAudioPartMimeType ??
        (/^audio\/[a-z0-9.+-]+(?:\s*;|$)/i.test(recordingMimeType)
          ? recordingMimeType
          : "audio/webm");
      resolve({
        recording,
        blob: new Blob(chunks, { type: blobMimeType }),
        journal,
        audioIntegrity,
      });
    };
    tx.onerror = () => {
      db.close();
      reject(
        tx.error ?? new Error("Не удалось прочитать запись для экспорта."),
      );
    };
    tx.onabort = () => {
      db.close();
      reject(tx.error ?? new Error("Чтение записи для экспорта прервано."));
    };
  });
}

export type LocalBackupRecording = {
  recording: Recording;
  journal: NightJournal | null;
};
export type LocalBackupMetadata = {
  settings?: AppSettings;
  alarmRuntime?: AlarmRuntimeState;
  recordings: LocalBackupRecording[];
};

/** Returns only lightweight part metadata; Blob bytes stay in IndexedDB. */
export async function listRecordingAudioPartMetadata(recordingId: string) {
  const db = await openDb();
  return new Promise<
    Array<{ index: number; endSecond?: number; size: number }>
  >((resolve, reject) => {
    const tx = db.transaction("parts", "readonly");
    const request = tx
      .objectStore("parts")
      .index("by-recording")
      .openCursor(IDBKeyRange.only(recordingId));
    const rows: Array<{ index: number; endSecond?: number; size: number }> = [];
    request.onsuccess = () => {
      const cursor = request.result;
      if (!cursor) return;
      const part = cursor.value as AudioPart;
      const prefix = `${recordingId}:`;
      if (typeof part.key === "string" && part.key.startsWith(prefix)) {
        const index = Number(part.key.slice(prefix.length));
        if (Number.isSafeInteger(index) && index >= 0)
          rows.push({
            index,
            ...(Number.isFinite(part.endSecond)
              ? { endSecond: part.endSecond }
              : {}),
            size: part.data?.size ?? 0,
          });
      }
      cursor.continue();
    };
    tx.oncomplete = () => {
      db.close();
      resolve(rows.sort((a, b) => a.index - b.index));
    };
    tx.onerror = () => {
      db.close();
      reject(
        tx.error ?? new Error("Не удалось прочитать список аудиофрагментов."),
      );
    };
    tx.onabort = () => {
      db.close();
      reject(tx.error ?? new Error("Чтение аудиофрагментов отменено."));
    };
  });
}

/** Add-only restore. Existing settings and records are never overwritten. */
export async function mergeLocalBackupMetadata(bundle: LocalBackupMetadata) {
  const db = await openDb();
  return new Promise<{
    addedRecordings: number;
    addedJournals: number;
    settingsAdded: boolean;
    conflicts: string[];
  }>((resolve, reject) => {
    const tx = db.transaction(
      ["recordings", "journal", "settings"],
      "readwrite",
    );
    const recordingsStore = tx.objectStore("recordings");
    const journalStore = tx.objectStore("journal");
    const settingsStore = tx.objectStore("settings");
    const existingRecordings = new Map<string, Recording>();
    const existingJournals = new Set<string>();
    let currentSettings: unknown;
    let currentAlarmRuntime: unknown;
    let addedRecordings = 0;
    let addedJournals = 0;
    let settingsAdded = false;
    const conflicts: string[] = [];
    const recordingsReq = recordingsStore.getAll();
    const journalsReq = journalStore.getAll();
    const settingsReq = settingsStore.get("app");
    const alarmReq = settingsStore.get("alarm-runtime");
    let ready = 0;
    const apply = () => {
      if (++ready < 4) return;
      for (const row of recordingsReq.result as Recording[])
        existingRecordings.set(row.id, row);
      for (const row of journalsReq.result as NightJournal[])
        existingJournals.add(row.recordingId);
      currentSettings = settingsReq.result;
      currentAlarmRuntime = alarmReq.result;
      for (const item of bundle.recordings) {
        const normalized = normalizeRecording(item.recording);
        if (!normalized.id || normalized.status === "recording") {
          conflicts.push(String(item.recording?.id ?? "unknown"));
          continue;
        }
        const current = existingRecordings.get(normalized.id);
        if (current) {
          const same =
            current.startedAt === normalized.startedAt &&
            current.duration === normalized.duration &&
            current.mimeType === normalized.mimeType;
          if (!same) conflicts.push(normalized.id);
        } else {
          recordingsStore.put(normalized);
          existingRecordings.set(normalized.id, normalized);
          addedRecordings++;
        }
        if (
          item.journal &&
          !conflicts.includes(normalized.id) &&
          !existingJournals.has(normalized.id)
        ) {
          const journal = normalizeJournal(item.journal, normalized.id);
          if (journal) {
            journalStore.put(journal);
            existingJournals.add(normalized.id);
            addedJournals++;
          }
        }
      }
      if (bundle.settings && currentSettings === undefined) {
        settingsStore.put({
          key: "app",
          value: normalizeSettingsValue({ key: "app", value: bundle.settings }),
        });
        settingsAdded = true;
      }
      if (bundle.alarmRuntime && currentAlarmRuntime === undefined)
        settingsStore.put({ key: "alarm-runtime", value: bundle.alarmRuntime });
    };
    recordingsReq.onsuccess = apply;
    journalsReq.onsuccess = apply;
    settingsReq.onsuccess = apply;
    alarmReq.onsuccess = apply;
    tx.oncomplete = () => {
      db.close();
      resolve({ addedRecordings, addedJournals, settingsAdded, conflicts });
    };
    tx.onerror = () => {
      db.close();
      reject(
        tx.error ?? new Error("Не удалось безопасно добавить метаданные."),
      );
    };
    tx.onabort = () => {
      db.close();
      reject(tx.error ?? new Error("Добавление резервной копии прервано."));
    };
  });
}

/** Insert a validated audio part only when its key is absent; repeat imports are idempotent. */
export async function restoreBackupAudioPart(
  recordingId: string,
  index: number,
  data: Blob,
  endSecond?: number,
  lease?: AudioStorageLease,
) {
  if (
    !recordingId ||
    recordingId.length > 128 ||
    !Number.isSafeInteger(index) ||
    index < 0 ||
    data.size > 64 * 1024 * 1024
  )
    throw new Error("Аудиофрагмент вне допустимых ограничений.");
  if (lease) await lease.assertValid();
  const db = await openDb();
  return new Promise<boolean>((resolve, reject) => {
    const tx = db.transaction(["recordings", "parts", "settings"], "readwrite");
    let inserted = false;
    let failed: Error | undefined;
    const recReq = tx.objectStore("recordings").get(recordingId);
    const partStore = tx.objectStore("parts");
    const partReq = partStore.get(`${recordingId}:${index}`);
    const lockReq = tx.objectStore("settings").get(AUDIO_OPERATION_LOCK_KEY);
    let ready = 0;
    const persist = () => {
      if (++ready < 3) return;
      const activeLock = lockReq.result?.value as
        AudioOperationLockRow | undefined;
      if (
        activeLock &&
        activeLock.expiresAt > Date.now() &&
        (!lease || activeLock.owner !== lease.owner)
      ) {
        failed = new Error(
          "Аудиохранилище занято резервным копированием или очисткой.",
        );
        tx.abort();
        return;
      }
      if (
        lease &&
        (!activeLock ||
          activeLock.owner !== lease.owner ||
          activeLock.expiresAt <= Date.now())
      ) {
        failed = new Error("Блокировка восстановления потеряна.");
        tx.abort();
        return;
      }
      if (!recReq.result) {
        failed = new Error("В архиве есть аудио без связанной записи.");
        tx.abort();
        return;
      }
      if (partReq.result) return;
      const current = normalizeRecording(recReq.result as Recording);
      partStore.put({
        key: `${recordingId}:${index}`,
        recordingId,
        index,
        data,
        ...(Number.isFinite(endSecond) ? { endSecond } : {}),
      } satisfies AudioPart);
      if (current.audioDeletedAt !== undefined) {
        const left = Math.max(0, (current.audioDeletedPartCount ?? 1) - 1);
        const bytesLeft = Math.max(
          0,
          (current.audioDeletedBytes ?? data.size) - data.size,
        );
        tx.objectStore("recordings").put({
          ...current,
          size: current.size + data.size,
          ...(left === 0
            ? {
                audioDeletedAt: undefined,
                audioDeletedBytes: undefined,
                audioDeletedPartCount: undefined,
              }
            : { audioDeletedBytes: bytesLeft, audioDeletedPartCount: left }),
        });
      }
      inserted = true;
    };
    recReq.onsuccess = persist;
    partReq.onsuccess = persist;
    lockReq.onsuccess = persist;
    recReq.onerror = () => {
      failed =
        recReq.error ?? new Error("Не удалось проверить запись для аудио.");
      tx.abort();
    };
    partReq.onerror = () => {
      failed =
        partReq.error ?? new Error("Не удалось проверить аудиофрагмент.");
      tx.abort();
    };
    lockReq.onerror = () => {
      failed =
        lockReq.error ??
        new Error("Не удалось проверить блокировку восстановления.");
      tx.abort();
    };
    tx.oncomplete = () => {
      db.close();
      resolve(inserted);
    };
    tx.onerror = () => {
      db.close();
      reject(
        failed ?? tx.error ?? new Error("Не удалось добавить аудиофрагмент."),
      );
    };
    tx.onabort = () => {
      db.close();
      reject(
        failed ?? tx.error ?? new Error("Добавление аудиофрагмента прервано."),
      );
    };
  });
}

const AUDIO_OPERATION_LOCK_KEY = "__audio-operation-lock__";
const AUDIO_OPERATION_LOCK_MS = 60_000;
type AudioOperationLockRow = {
  key: string;
  owner: string;
  kind: string;
  expiresAt: number;
};
export type AudioStorageLease = {
  owner: string;
  kind: string;
  assertValid: () => Promise<void>;
  release: () => Promise<void>;
};

/** Cross-tab lease coordinates long-running ZIP work with destructive audio-only removal. */
export async function acquireAudioStorageLease(
  kind: string,
): Promise<AudioStorageLease> {
  const db = await openDb();
  const owner =
    globalThis.crypto?.randomUUID?.() ??
    `${Date.now()}-${Math.random().toString(36).slice(2)}`;
  let busy = false;
  let failure: Error | undefined;
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(["settings", "recordings"], "readwrite");
    const store = tx.objectStore("settings");
    const request = store.get(AUDIO_OPERATION_LOCK_KEY);
    const recordingsRequest = tx.objectStore("recordings").getAll();
    let ready = 0;
    const reserve = () => {
      if (++ready < 2) return;
      const current = request.result?.value as
        AudioOperationLockRow | undefined;
      const now = Date.now();
      if (hasLiveRecording(recordingsRequest.result as Recording[], now)) {
        failure = new Error(
          "Завершите активную запись перед резервным копированием или удалением аудио.",
        );
        tx.abort();
        return;
      }
      if (
        current &&
        Number.isFinite(current.expiresAt) &&
        current.expiresAt > now
      ) {
        busy = true;
        failure = new Error(
          `Операция «${current.kind}» уже выполняется в другой вкладке. Дождитесь её завершения.`,
        );
        tx.abort();
        return;
      }
      store.put({
        key: AUDIO_OPERATION_LOCK_KEY,
        value: {
          key: AUDIO_OPERATION_LOCK_KEY,
          owner,
          kind,
          expiresAt: now + AUDIO_OPERATION_LOCK_MS,
        } satisfies AudioOperationLockRow,
      });
    };
    request.onsuccess = reserve;
    recordingsRequest.onsuccess = reserve;
    request.onerror = () => {
      failure =
        request.error ??
        new Error("Не удалось проверить блокировку аудиохранилища.");
      tx.abort();
    };
    recordingsRequest.onerror = () => {
      failure =
        recordingsRequest.error ??
        new Error("Не удалось проверить активные записи.");
      tx.abort();
    };
    tx.oncomplete = () => resolve();
    tx.onerror = () =>
      reject(
        failure ?? tx.error ?? new Error("Не удалось занять аудиохранилище."),
      );
    tx.onabort = () =>
      reject(
        failure ??
          tx.error ??
          new Error("Операция с аудиохранилищем отменена."),
      );
  }).finally(() => db.close());
  if (busy) throw failure!;
  let released = false;
  let lost = false;
  const renew = async () => {
    if (released || lost)
      throw new Error(
        "Срок блокировки аудиохранилища истёк; операция остановлена для защиты данных.",
      );
    const currentDb = await openDb();
    try {
      await new Promise<void>((resolve, reject) => {
        const tx = currentDb.transaction("settings", "readwrite");
        const store = tx.objectStore("settings");
        const request = store.get(AUDIO_OPERATION_LOCK_KEY);
        request.onsuccess = () => {
          const current = request.result?.value as
            AudioOperationLockRow | undefined;
          if (
            !current ||
            current.owner !== owner ||
            current.expiresAt <= Date.now()
          ) {
            lost = true;
            try {
              tx.abort();
            } catch {}
            return;
          }
          store.put({
            key: AUDIO_OPERATION_LOCK_KEY,
            value: {
              ...current,
              expiresAt: Date.now() + AUDIO_OPERATION_LOCK_MS,
            } satisfies AudioOperationLockRow,
          });
        };
        request.onerror = () => {
          lost = true;
          try {
            tx.abort();
          } catch {}
        };
        tx.oncomplete = () => resolve();
        tx.onerror = () =>
          reject(
            tx.error ??
              new Error("Не удалось продлить блокировку аудиохранилища."),
          );
        tx.onabort = () =>
          reject(tx.error ?? new Error("Блокировка аудиохранилища потеряна."));
      });
    } finally {
      currentDb.close();
    }
    if (lost)
      throw new Error(
        "Блокировка аудиохранилища потеряна; операция остановлена для защиты данных.",
      );
  };
  const heartbeat = setInterval(
    () => {
      void renew().catch(() => {
        lost = true;
      });
    },
    Math.floor(AUDIO_OPERATION_LOCK_MS / 3),
  );
  return {
    owner,
    kind,
    assertValid: renew,
    release: async () => {
      if (released) return;
      released = true;
      clearInterval(heartbeat);
      const currentDb = await openDb();
      try {
        await new Promise<void>((resolve, reject) => {
          const tx = currentDb.transaction("settings", "readwrite");
          const store = tx.objectStore("settings");
          const request = store.get(AUDIO_OPERATION_LOCK_KEY);
          request.onsuccess = () => {
            const current = request.result?.value as
              AudioOperationLockRow | undefined;
            if (current?.owner === owner)
              store.delete(AUDIO_OPERATION_LOCK_KEY);
          };
          tx.oncomplete = () => resolve();
          tx.onerror = () =>
            reject(
              tx.error ??
                new Error("Не удалось снять блокировку аудиохранилища."),
            );
          tx.onabort = () =>
            reject(tx.error ?? new Error("Снятие блокировки прервано."));
        });
      } finally {
        currentDb.close();
      }
    },
  };
}

export type StorageAuditPartSummary = {
  bytes: number;
  count: number;
  indexes: number[];
  maxEndSecond: number;
  readErrors: number;
};
export type StorageAuditSnapshot = {
  recordings: Recording[];
  journals: NightJournal[];
  settings: AppSettings;
  audioByRecording: Record<string, StorageAuditPartSummary>;
  orphanPartRecordingIds: string[];
  orphanJournalRecordingIds: string[];
};
/** Read-only inventory; it does not attempt to repair or normalize values in IndexedDB. */
export async function getStorageAuditSnapshot(): Promise<StorageAuditSnapshot> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(
      ["recordings", "parts", "journal", "settings"],
      "readonly",
    );
    const recordingRequest = tx.objectStore("recordings").getAll();
    const journalRequest = tx.objectStore("journal").getAll();
    const settingsRequest = tx.objectStore("settings").get("app");
    const partRequest = tx
      .objectStore("parts")
      .index("by-recording")
      .openCursor();
    let recordings: Recording[] = [];
    let journals: NightJournal[] = [];
    let settings = DEFAULT_SETTINGS;
    const audioByRecording = new Map<string, StorageAuditPartSummary>();
    recordingRequest.onsuccess = () => {
      recordings = (recordingRequest.result as Recording[]).map(
        normalizeRecording,
      );
    };
    journalRequest.onsuccess = () => {
      journals = (journalRequest.result as NightJournal[])
        .map((row) => normalizeJournal(row, row.recordingId))
        .filter((row): row is NightJournal => !!row);
    };
    settingsRequest.onsuccess = () => {
      settings = normalizeSettingsValue(settingsRequest.result);
    };
    partRequest.onsuccess = () => {
      const cursor = partRequest.result;
      if (!cursor) return;
      const part = cursor.value as AudioPart;
      const id = typeof part.recordingId === "string" ? part.recordingId : "";
      const summary = audioByRecording.get(id) ?? {
        bytes: 0,
        count: 0,
        indexes: [],
        maxEndSecond: 0,
        readErrors: 0,
      };
      summary.count++;
      if (Number.isSafeInteger(part.index) && part.index >= 0) {
        summary.indexes.push(part.index);
        summary.maxEndSecond = Math.max(
          summary.maxEndSecond,
          Number.isFinite(part.endSecond)
            ? part.endSecond!
            : (part.index + 1) * 10,
        );
      }
      if (part.data instanceof Blob && Number.isFinite(part.data.size))
        summary.bytes += part.data.size;
      else summary.readErrors++;
      audioByRecording.set(id, summary);
      cursor.continue();
    };
    tx.oncomplete = () => {
      db.close();
      const recordingIds = new Set(recordings.map((row) => row.id));
      const journalIds = new Set(journals.map((row) => row.recordingId));
      const orphanPartRecordingIds = [...audioByRecording.keys()].filter(
        (id) => !recordingIds.has(id),
      );
      const orphanJournalRecordingIds = [...journalIds].filter(
        (id) => !recordingIds.has(id),
      );
      resolve({
        recordings: recordings.sort((a, b) => b.startedAt - a.startedAt),
        journals,
        settings,
        audioByRecording: Object.fromEntries(
          [...audioByRecording].map(([id, row]) => [
            id,
            { ...row, indexes: row.indexes.sort((a, b) => a - b) },
          ]),
        ),
        orphanPartRecordingIds,
        orphanJournalRecordingIds,
      });
    };
    tx.onerror = () => {
      db.close();
      reject(
        tx.error ?? new Error("Не удалось прочитать диагностику хранилища."),
      );
    };
    tx.onabort = () => {
      db.close();
      reject(tx.error ?? new Error("Чтение диагностики хранилища прервано."));
    };
  });
}

/** Atomic per-recording audio purge. Analytics/journal/model review fields remain untouched. */
export async function deleteAudioKeepAnalytics(
  recordingId: string,
  lease: AudioStorageLease,
): Promise<{ removed: boolean; freedBytes: number; removedParts: number }> {
  if (!recordingId) throw new Error("Не выбрана запись.");
  await lease.assertValid();
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(["recordings", "parts", "settings"], "readwrite");
    const recordings = tx.objectStore("recordings");
    const parts = tx.objectStore("parts");
    const recordingRequest = recordings.get(recordingId);
    const lockRequest = tx
      .objectStore("settings")
      .get(AUDIO_OPERATION_LOCK_KEY);
    let ready = 0;
    let row: Recording | undefined;
    let failure: Error | undefined;
    const result = { removed: false, freedBytes: 0, removedParts: 0 };
    let cursorRequest: IDBRequest<IDBCursorWithValue | null> | undefined;
    const apply = () => {
      if (++ready !== 2) return;
      const lock = lockRequest.result?.value as
        AudioOperationLockRow | undefined;
      if (!lock || lock.owner !== lease.owner || lock.expiresAt <= Date.now()) {
        failure = new Error(
          "Операция резервного копирования/экспорта изменила блокировку. Повторите удаление позже.",
        );
        tx.abort();
        return;
      }
      row = recordingRequest.result
        ? normalizeRecording(recordingRequest.result)
        : undefined;
      if (!row) {
        failure = new Error("Запись не найдена.");
        tx.abort();
        return;
      }
      if (hasLiveRecording([row])) {
        failure = new Error(
          "Активную запись нельзя очистить. Сначала завершите её.",
        );
        tx.abort();
        return;
      }
      cursorRequest = parts
        .index("by-recording")
        .openCursor(IDBKeyRange.only(recordingId));
      cursorRequest.onsuccess = () => {
        const cursor = cursorRequest!.result;
        if (cursor) {
          const part = cursor.value as AudioPart;
          result.removedParts++;
          if (part.data instanceof Blob && Number.isFinite(part.data.size))
            result.freedBytes += part.data.size;
          parts.delete(cursor.primaryKey);
          cursor.continue();
          return;
        }
        if (!result.removedParts) return;
        result.removed = true;
        recordings.put({
          ...row!,
          size: 0,
          audioDeletedAt: Date.now(),
          audioDeletedBytes: result.freedBytes,
          audioDeletedPartCount: result.removedParts,
        });
      };
      cursorRequest.onerror = () => {
        failure =
          cursorRequest?.error ?? new Error("Не удалось удалить часть аудио.");
        tx.abort();
      };
    };
    recordingRequest.onsuccess = apply;
    lockRequest.onsuccess = apply;
    recordingRequest.onerror = () => {
      failure =
        recordingRequest.error ?? new Error("Не удалось проверить запись.");
      tx.abort();
    };
    lockRequest.onerror = () => {
      failure =
        lockRequest.error ?? new Error("Не удалось проверить блокировку.");
      tx.abort();
    };
    tx.oncomplete = () => {
      db.close();
      resolve(result);
    };
    tx.onerror = () => {
      db.close();
      reject(
        failure ?? tx.error ?? new Error("Удаление аудио не завершилось."),
      );
    };
    tx.onabort = () => {
      db.close();
      reject(
        failure ??
          tx.error ??
          new Error("Удаление аудио отменено; локальные данные не изменены."),
      );
    };
  });
}
