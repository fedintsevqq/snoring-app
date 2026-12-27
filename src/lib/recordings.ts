import {
  normalizeCheckIn,
  normalizeCheckInQuestions,
  type CheckInKey,
  type MorningCheckIn,
} from "./morning-check-in";
import {
  isStudioAlarmSound,
  type StudioAlarmSound,
} from "./studio-alarm-audio";
import { isBuiltInAlarmSound, type BuiltInAlarmSound } from "./alarm-melodies";
import { resetPrivateBetaParticipantId } from "./private-beta-participant";
import {
  HEALTH_SOURCES,
  healthNightWindow,
  sameHealthNightWindow,
  makeHealthDevicePreview,
  normalizeStoredHealthDeviceImport,
  summarizeHealthDeviceImport,
  type HealthDeviceImport,
  type HealthDevicePreview,
  type HealthDeviceSource,
} from "./health-device-sync";
import { isAbpmSession, type AbpmSession } from "./abpm";
import { isValidVitals, type Vitals } from "./bp-correlation";
import { isCardioAcoustics, type CardioAcoustics } from "./cardio-values";
import {
  clusterCentroid,
  diarizeBedPartner,
  normalizePartnerEmbedding,
  stripPartnerMetadata,
  validMedianDbfs,
} from "./bed-partner-diarization";

export type BedroomMode = "solo" | "partner";
export type SpeakerLabel = "user" | "likely_user" | "partner" | "unknown";
export type LocalSpeakerProfile = {
  embedding: number[];
  createdAt: number;
  sourceRecordingId?: string;
};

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
  acoustics?: CardioAcoustics;
  /** Retained only for borderline review windows and local opt-in adaptation. */
  personalizationEmbedding?: number[];
  partnerEmbedding?: number[];
  medianDbfs?: number;
  speakerLabel?: SpeakerLabel;
  speakerClusterId?: 0 | 1;
};
export type SnoreReviewCandidate = SnoreEvent & {
  personalizationEmbedding: number[];
};
export type RespiratoryAcousticEvent = {
  id: string;
  kind:
    | "pause-like-transition"
    | "gasp-like-sound"
    | "other-respiratory-pattern"
    | "rhythm-cycle";
  startSecond: number;
  endSecond: number;
  score: number;
  model: string;
};
export type SnoreAnalysisStatus = "ready" | "unavailable" | "incomplete";
export type Recording = {
  id: string;
  bedroomMode?: BedroomMode;
  bedroomDiarizationStatus?:
    "solo" | "insufficient" | "ambiguous" | "separated";
  rhythmModelAvailable?: boolean;
  startedAt: number;
  lastActivityAt?: number;
  endedAt?: number;
  /** Paused recorder time omits wall-clock intervals; absolute event alignment is unsafe. */
  audioClockDiscontinuous?: boolean;
  recoveryPending?: boolean;
  duration: number;
  size: number;
  mimeType: string;
  status: RecordingStatus;
  samples: SoundSample[];
  /** Среднеквадратичная амплитуда каждой полной секунды по шкале AST. */
  cardioRms?: number[];
  /** Optional wearable/HealthKit time series; kept local and aligned by epoch-ms timestamp. */
  biometrics?: BiometricSample[];
  abpm?: AbpmSession;
  snoreEvents?: SnoreEvent[];
  /** Optional outputs from future audio-pattern heads; never interpreted as a diagnosis. */
  respiratoryAcousticEvents?: RespiratoryAcousticEvent[];
  snoreReviewCandidates?: SnoreReviewCandidate[];
  snoreAnalysisStatus?: SnoreAnalysisStatus;
  snoreAnalysisCoverage?: number;
  snoreAnalysisModelVersion?: string;
  note?: string;
};
export function hasContinuousAudioClock(recording: Recording): boolean {
  if (recording.audioClockDiscontinuous === true) return false;
  return (
    recording.endedAt === undefined ||
    (Number.isFinite(recording.endedAt) &&
      Math.abs(
        recording.endedAt - recording.startedAt - recording.duration * 1000,
      ) <= 10_000)
  );
}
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

export type NightJournal = {
  observationsV1?: MorningCheckIn;
  recordingId: string;
  eveningVitals?: Vitals;
  morningVitals?: Vitals;
  alcohol: boolean;
  caffeine: boolean;
  lateMeal: boolean;
  congestion: boolean;
  nicotine?: boolean;
  eveningExercise?: boolean;
  witnessedBreathingPause?: boolean;
  gaspingOrChoking?: boolean;
  daytimeSleepiness?: boolean;
  morningHeadache?: boolean;
  position: "side" | "back" | "stomach" | "unknown";
  devicesUsed?: SleepDeviceId[];
  rested: number;
  note: string;
  remedies?: string;
  updatedAt: number;
};
export type UserProfile = {
  name: string;
  birthDate: string;
  sex: "female" | "male" | "unspecified";
  weightKg: number | null;
  heightCm: number | null;
  knownConditions: string;
  setupComplete: boolean;
};
export type AlarmSound = BuiltInAlarmSound | StudioAlarmSound | "custom";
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
export type AppSettings = {
  morningCheckInQuestions?: CheckInKey[];
  bedroomMode: BedroomMode;
  deviceId: string;
  bitrate: number;
  keepAwake: boolean;
  snoreThreshold: number;
  profile: UserProfile;
  alarm: AlarmSettings;
};
type AudioPart = {
  key: string;
  recordingId: string;
  index: number;
  nativeSha256?: string;
} & (
  { data: Blob; mimeType?: never } | { data: ArrayBuffer; mimeType: string }
);

function audioPartSize(part: AudioPart | undefined): number {
  return part
    ? typeof part.mimeType === "string"
      ? part.data.byteLength
      : part.data.size
    : 0;
}

function audioPartBlob(part: AudioPart): Blob {
  return typeof part.mimeType === "string"
    ? new Blob([part.data], { type: part.mimeType })
    : part.data;
}

function assembleAudioParts(parts: AudioPart[], recordingMimeType = ""): Blob {
  const chunks = parts.sort((a, b) => a.index - b.index).map(audioPartBlob);
  const audioMime = /^audio\/[a-z0-9.+-]+(?:\s*;|$)/i;
  const firstAudioType = chunks
    .find((chunk) => audioMime.test(chunk.type.trim()))
    ?.type.trim();
  const metadata =
    typeof recordingMimeType === "string" ? recordingMimeType.trim() : "";
  return new Blob(chunks, {
    type:
      firstAudioType ?? (audioMime.test(metadata) ? metadata : "audio/webm"),
  });
}

/** Exact writer key format; reject shared textual prefixes and invalid indices. */
function isCanonicalRecordingPartKey(
  id: string,
  key: IDBValidKey,
): key is string {
  const prefix = id + ":";
  if (typeof key !== "string" || !key.startsWith(prefix)) return false;
  const suffix = key.slice(prefix.length);
  return /^(0|[1-9]\d*)$/.test(suffix) && Number.isSafeInteger(Number(suffix));
}

// Query the index, then reconcile only canonical primary keys for this night.
// A partially missing index is just as unsafe as an empty index: do not
// assemble a truncated stream merely because its first fragment survived.
// Key enumeration is lightweight; only missing/zero parts need a second read.
function readRecordingParts(
  tx: IDBTransaction,
  id: string,
  complete: (parts: AudioPart[]) => void,
) {
  const store = tx.objectStore("parts");
  const prefix = id + ":";
  const validKey = (key: IDBValidKey): key is string =>
    isCanonicalRecordingPartKey(id, key);
  const validPart = (part: AudioPart | undefined): part is AudioPart =>
    !!part &&
    part.recordingId === id &&
    Number.isSafeInteger(part.index) &&
    part.index >= 0 &&
    validKey(part.key) &&
    part.key === prefix + part.index &&
    (typeof part.mimeType === "string"
      ? part.data instanceof ArrayBuffer
      : part.data instanceof Blob);
  const request = store.index("by-recording").getAll(IDBKeyRange.only(id));
  request.onsuccess = () => {
    const byKey = new Map<string, AudioPart>();
    for (const part of request.result as AudioPart[])
      if (validPart(part)) byKey.set(part.key, part);
    const keys = store.getAllKeys(IDBKeyRange.bound(prefix, prefix + "\uffff"));
    keys.onsuccess = () => {
      const missing = keys.result
        .filter(validKey)
        .filter((key) => !audioPartSize(byKey.get(key)));
      if (!missing.length) {
        complete([...byKey.values()]);
        return;
      }
      let pending = missing.length;
      for (const key of missing) {
        const direct = store.get(key);
        direct.onsuccess = () => {
          const part = direct.result as AudioPart | undefined;
          if (validPart(part) && part.key === key) byKey.set(key, part);
          if (--pending === 0) complete([...byKey.values()]);
        };
      }
    };
  };
}

const DB_NAME = "hrapnet-local";
const DB_VERSION = 3;
const RECORDING_STALE_AFTER_MS = 30_000;
export const DEFAULT_SETTINGS: AppSettings = {
  bedroomMode: "solo",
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
};

function openDb(): Promise<IDBDatabase> {
  if (typeof indexedDB === "undefined")
    return Promise.reject(
      new Error("Локальное хранилище недоступно в этой среде."),
    );
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    let settled = false;
    request.onupgradeneeded = (event) => {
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
      // Legacy records have no explicit partner-session consent. Remove guessed fields.
      if (event.oldVersion > 0 && event.oldVersion < 3 && request.transaction) {
        const tx = request.transaction;
        const settingsStore = tx.objectStore("settings");
        settingsStore.delete("local-speaker-profile-v1");
        const settingsCursor = settingsStore.get("app");
        settingsCursor.onsuccess = () => {
          const saved = settingsCursor.result as
            { key: string; value?: Record<string, unknown> } | undefined;
          if (saved && saved.value)
            settingsStore.put({
              ...saved,
              value: { ...saved.value, bedroomMode: "solo" },
            });
        };
        const cursorRequest = tx.objectStore("recordings").openCursor();
        cursorRequest.onsuccess = () => {
          const cursor = cursorRequest.result;
          if (!cursor) return;
          cursor.update(
            sanitizeBedroomRecording({ ...cursor.value, bedroomMode: "solo" }),
          );
          cursor.continue();
        };
      }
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
      tx.objectStore("recordings").add(sanitizeBedroomRecording(recording)),
    );
  const db = await openDb();
  return new Promise<IDBValidKey>((resolve, reject) => {
    const tx = db.transaction("recordings", "readwrite");
    const store = tx.objectStore("recordings");
    let failure: Error | undefined;
    let key: IDBValidKey;
    const request = store.getAll();
    request.onsuccess = () => {
      const now = Date.now();
      if (hasLiveRecording(request.result as Recording[], now)) {
        failure = new Error(
          "Запись уже выполняется в другой вкладке. Завершите её перед началом новой.",
        );
        tx.abort();
        return;
      }
      const add = store.add(
        sanitizeBedroomRecording({ ...recording, lastActivityAt: now }),
      );
      add.onsuccess = () => {
        key = add.result;
      };
    };
    request.onerror = () => {
      failure =
        request.error ?? new Error("Не удалось проверить активную запись.");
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
  // MediaRecorder may return file-backed Blob handles. Materialize the bytes
  // before opening an IndexedDB transaction, so WebKit cannot silently lose
  // the external Blob backing while recording metadata still reports its size.
  const bytes = await data.arrayBuffer();
  if (bytes.byteLength !== data.size)
    throw new Error("Не удалось прочитать полный аудиофрагмент.");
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
      const currentRow = row;
      const put = partStore.put({
        key,
        recordingId,
        index,
        data: bytes,
        mimeType: data.type,
      } satisfies AudioPart);
      put.onsuccess = () => {
        const verify = partStore.get(key);
        verify.onsuccess = () => {
          const saved = verify.result as AudioPart | undefined;
          const original = new Uint8Array(bytes);
          if (
            !saved ||
            saved.mimeType !== data.type ||
            audioPartSize(saved) !== bytes.byteLength ||
            !(saved.data instanceof ArrayBuffer) ||
            !new Uint8Array(saved.data).every(
              (byte, offset) => byte === original[offset],
            )
          ) {
            failure = new Error(
              "Не удалось проверить сохранённый аудиофрагмент.",
            );
            tx.abort();
            return;
          }
          currentRow.size = Math.max(
            0,
            (currentRow.size ?? 0) +
              bytes.byteLength -
              audioPartSize(previousPart),
          );
          currentRow.duration = Math.max(
            currentRow.duration ?? 0,
            Number.isFinite(endSecond) ? Math.max(0, endSecond) : 0,
          );
          currentRow.lastActivityAt = Date.now();
          currentRow.samples ??= [];
          store.put(currentRow);
        };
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
        ...(event.acoustics === undefined && storedEvent?.acoustics
          ? { acoustics: storedEvent.acoustics }
          : {}),
        userReview: event.userReview ?? storedEvent?.userReview,
        userNote: event.userNote ?? storedEvent?.userNote,
      });
    }
    const snoreEvents =
      recording.snoreEvents !== undefined || stored.snoreEvents !== undefined
        ? [...eventsById.values()].sort(
            (left, right) => left.startSecond - right.startSecond,
          )
        : undefined;
    return {
      ...recording,
      snoreAnalysisModelVersion:
        recording.snoreAnalysisModelVersion &&
        LIVE_DETECTOR_VERSIONS.has(recording.snoreAnalysisModelVersion)
          ? recording.snoreAnalysisModelVersion
          : stored.snoreAnalysisModelVersion,
      bedroomMode: normalizeBedroomMode(stored.bedroomMode),
      recoveryPending: false,
      ...(snoreEvents ? { snoreEvents } : {}),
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
            store.put(sanitizeBedroomRecording(update(row)));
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
        ...(event.acoustics === undefined && events[existing].acoustics
          ? { acoustics: events[existing].acoustics }
          : {}),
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

export function saveRecordingAbpm(
  recordingId: string,
  session: AbpmSession | null,
  expected?: AbpmSession | null,
) {
  return updateRecording(recordingId, (row) => {
    if (row.status !== "ready")
      throw new Error("Для СМАД нужна завершённая запись.");
    const current = isAbpmSession(row.abpm, row) ? row.abpm : null;
    if (
      expected !== undefined &&
      JSON.stringify(current) !== JSON.stringify(expected)
    )
      throw new Error("СМАД изменился в другой вкладке. Откройте ночь заново.");
    if (session === null) {
      const clean = { ...row };
      delete clean.abpm;
      return clean;
    }
    if (!isAbpmSession(session, row))
      throw new Error("Проверьте время сна и показания СМАД.");
    return { ...row, abpm: session };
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

// Versions emitted by the verified detector branches, not marketing names or
// caller-supplied arbitrary identities. Missing historical identity stays unknown.
const LIVE_DETECTOR_VERSIONS = new Set([
  "v6.2",
  "v5-clinical",
  "approved-snore-head-v4",
  "yamnet-audioset-fallback",
]);

export function updateSnoreAnalysisStatus(
  recordingId: string,
  status: SnoreAnalysisStatus,
  modelVersion?: string,
) {
  return updateRecording(recordingId, (row) => {
    if (
      status === "ready" &&
      (row.status !== "recording" || row.snoreAnalysisStatus === "incomplete")
    )
      return row;
    return {
      ...row,
      snoreAnalysisStatus: status,
      ...(status === "ready" &&
      typeof modelVersion === "string" &&
      LIVE_DETECTOR_VERSIONS.has(modelVersion)
        ? { snoreAnalysisModelVersion: modelVersion }
        : {}),
    };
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
    .slice(-100_000);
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
  const {
    userReview,
    userNote,
    personalizationEmbedding,
    acoustics,
    ...modelEvent
  } = event;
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
    ...(isCardioAcoustics(acoustics) ? { acoustics } : {}),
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
          item.kind !== "other-respiratory-pattern" &&
          item.kind !== "rhythm-cycle") ||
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

const normalizeBedroomMode = (mode: unknown): BedroomMode =>
  mode === "partner" ? "partner" : "solo";
function sanitizeBedroomEvent(
  event: SnoreEvent,
  mode: BedroomMode,
): SnoreEvent {
  const clean = stripPartnerMetadata(event);
  if (mode === "solo") return clean;
  const embedding = normalizePartnerEmbedding(event.partnerEmbedding);
  const label = event.speakerLabel;
  return {
    ...clean,
    ...(embedding ? { partnerEmbedding: embedding } : {}),
    ...(validMedianDbfs(event.medianDbfs)
      ? { medianDbfs: event.medianDbfs }
      : {}),
    ...(label === "user" ||
    label === "likely_user" ||
    label === "partner" ||
    label === "unknown"
      ? { speakerLabel: label }
      : {}),
    ...(embedding &&
    (event.speakerClusterId === 0 || event.speakerClusterId === 1)
      ? { speakerClusterId: event.speakerClusterId }
      : {}),
  };
}
function sanitizeBedroomRecording(row: Recording): Recording {
  const mode = normalizeBedroomMode(row.bedroomMode);
  return {
    ...row,
    bedroomMode: mode,
    ...(Array.isArray(row.snoreEvents)
      ? {
          snoreEvents: row.snoreEvents.map((event) =>
            event && typeof event === "object"
              ? sanitizeBedroomEvent(event, mode)
              : event,
          ),
        }
      : {}),
    ...(Array.isArray(row.snoreReviewCandidates)
      ? {
          snoreReviewCandidates: row.snoreReviewCandidates.map((event) =>
            event && typeof event === "object"
              ? (stripPartnerMetadata(event) as SnoreReviewCandidate)
              : event,
          ),
        }
      : {}),
    ...(mode === "solo" ? { bedroomDiarizationStatus: "solo" as const } : {}),
  };
}
function stripBedroomExport(row: Recording): Recording {
  return {
    ...row,
    snoreEvents: row.snoreEvents?.map((event) => {
      const { partnerEmbedding, ...other } = event;
      void partnerEmbedding;
      return other;
    }),
    snoreReviewCandidates: row.snoreReviewCandidates?.map(
      (event) => stripPartnerMetadata(event) as SnoreReviewCandidate,
    ),
  };
}
const normalizeRecording = (row: Recording): Recording => ({
  ...row,
  startedAt: validTimestamp(row.startedAt) ?? 0,
  lastActivityAt: validTimestamp(row.lastActivityAt),
  endedAt: validTimestamp(row.endedAt),
  audioClockDiscontinuous:
    row.audioClockDiscontinuous === true ? true : undefined,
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
  cardioRms:
    Array.isArray(row.cardioRms) &&
    row.cardioRms.length <= row.duration &&
    row.cardioRms.every(
      (level) => Number.isFinite(level) && level >= 0 && level <= 1,
    )
      ? row.cardioRms
      : undefined,
  biometrics: normalizeBiometrics(row.biometrics),
  abpm: isAbpmSession(row.abpm, row) ? row.abpm : undefined,
  bedroomMode: normalizeBedroomMode(row.bedroomMode),
  bedroomDiarizationStatus:
    normalizeBedroomMode(row.bedroomMode) === "solo"
      ? "solo"
      : ["insufficient", "ambiguous", "separated"].includes(
            row.bedroomDiarizationStatus ?? "",
          )
        ? row.bedroomDiarizationStatus
        : undefined,
  rhythmModelAvailable:
    typeof row.rhythmModelAvailable === "boolean"
      ? row.rhythmModelAvailable
      : undefined,
  snoreEvents: normalizeSnoreEvents(row.snoreEvents)?.map((event) =>
    sanitizeBedroomEvent(event, normalizeBedroomMode(row.bedroomMode)),
  ),
  respiratoryAcousticEvents: normalizeRespiratoryAcousticEvents(
    row.respiratoryAcousticEvents,
  ),
  snoreReviewCandidates: (normalizeSnoreEvents(row.snoreReviewCandidates) ?? [])
    .filter(
      (event): event is SnoreReviewCandidate =>
        event.personalizationEmbedding !== undefined,
    )
    .slice(0, 5)
    .map((event) => stripPartnerMetadata(event) as SnoreReviewCandidate),
  snoreAnalysisStatus:
    row.snoreAnalysisStatus === "ready" ||
    row.snoreAnalysisStatus === "unavailable" ||
    row.snoreAnalysisStatus === "incomplete"
      ? row.snoreAnalysisStatus
      : undefined,
  size: Number.isFinite(row.size) && row.size >= 0 ? row.size : 0,
  duration:
    Number.isFinite(row.duration) && row.duration >= 0 ? row.duration : 0,
  snoreAnalysisCoverage: Number.isFinite(row.snoreAnalysisCoverage)
    ? Math.max(0, Math.min(1, row.snoreAnalysisCoverage!))
    : undefined,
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

/** Discard unsaved intervals and retain metadata for the audible part of a crossing event. */
function clipToSavedAudio<T extends { startSecond: number; endSecond: number }>(
  events: T[],
  duration: number,
): T[] {
  return events
    .filter((event) => event.startSecond < duration)
    .map((event) => ({
      ...event,
      endSecond: Math.min(event.endSecond, duration),
    }))
    .filter((event) => event.endSecond > event.startSecond);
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
              snoreEvents: clipToSavedAudio(
                current.snoreEvents,
                current.duration,
              ),
            }
          : {}),
        ...(current.respiratoryAcousticEvents
          ? {
              respiratoryAcousticEvents: clipToSavedAudio(
                current.respiratoryAcousticEvents,
                current.duration,
              ),
            }
          : {}),
        ...(current.snoreReviewCandidates
          ? {
              snoreReviewCandidates: clipToSavedAudio(
                current.snoreReviewCandidates,
                current.duration,
              ),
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
  const rows = await listRecordings();
  const pending = rows.filter((row) => {
    if (row.status !== "recording") return false;
    const lastActivityAt =
      row.lastActivityAt ?? row.startedAt + row.duration * 1_000;
    return isStaleActivity(lastActivityAt, now, staleAfterMs);
  });
  const recovered: Recording[] = [];
  for (const row of pending) {
    const recoveredRow = await recoverIfStillStale(row.id, now, staleAfterMs);
    if (recoveredRow) recovered.push(recoveredRow);
  }
  return recovered;
}

export async function getRecordingBlob(id: string): Promise<Blob> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    // Existence and parts are checked in the same readonly transaction. A
    // missing recording must never expose orphaned private audio.
    const tx = db.transaction(["recordings", "parts"], "readonly");
    let parts: AudioPart[] = [];
    const recording = tx.objectStore("recordings").get(id);
    recording.onsuccess = () => {
      if (recording.result?.id !== id) return;
      readRecordingParts(tx, id, (rows) => {
        parts = rows;
      });
    };
    tx.oncomplete = () => {
      db.close();
      resolve(assembleAudioParts(parts));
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

function normalizeJournal(
  value: unknown,
  recordingId: string,
): NightJournal | undefined {
  if (!isRecord(value)) return undefined;
  const rested = value.rested;
  const position = value.position;
  const updatedAt = value.updatedAt;
  const observationsV1 = normalizeCheckIn(value.observationsV1, recordingId);
  return {
    recordingId,
    ...(observationsV1 ? { observationsV1 } : {}),
    ...(isValidVitals(value.eveningVitals)
      ? { eveningVitals: value.eveningVitals }
      : {}),
    ...(isValidVitals(value.morningVitals)
      ? { morningVitals: value.morningVitals }
      : {}),
    alcohol: typeof value.alcohol === "boolean" ? value.alcohol : false,
    caffeine: typeof value.caffeine === "boolean" ? value.caffeine : false,
    lateMeal: typeof value.lateMeal === "boolean" ? value.lateMeal : false,
    congestion:
      typeof value.congestion === "boolean" ? value.congestion : false,
    ...(typeof value.nicotine === "boolean"
      ? { nicotine: value.nicotine }
      : {}),
    ...(typeof value.eveningExercise === "boolean"
      ? { eveningExercise: value.eveningExercise }
      : {}),
    ...(typeof value.witnessedBreathingPause === "boolean"
      ? { witnessedBreathingPause: value.witnessedBreathingPause }
      : {}),
    ...(typeof value.gaspingOrChoking === "boolean"
      ? { gaspingOrChoking: value.gaspingOrChoking }
      : {}),
    ...(typeof value.daytimeSleepiness === "boolean"
      ? { daytimeSleepiness: value.daytimeSleepiness }
      : {}),
    ...(typeof value.morningHeadache === "boolean"
      ? { morningHeadache: value.morningHeadache }
      : {}),
    position:
      position === "side" || position === "back" || position === "stomach"
        ? position
        : "unknown",
    ...(Array.isArray(value.devicesUsed)
      ? {
          devicesUsed: [...new Set(value.devicesUsed)].filter(
            (device): device is SleepDeviceId =>
              typeof device === "string" &&
              SLEEP_DEVICE_OPTIONS.some((option) => option.id === device),
          ),
        }
      : {}),
    rested:
      typeof rested === "number" &&
      Number.isInteger(rested) &&
      rested >= 1 &&
      rested <= 5
        ? rested
        : 3,
    note: typeof value.note === "string" ? value.note.slice(0, 1_000) : "",
    ...(typeof value.remedies === "string"
      ? { remedies: value.remedies.slice(0, 1_000) }
      : {}),
    updatedAt:
      typeof updatedAt === "number" &&
      Number.isFinite(updatedAt) &&
      Number.isFinite(new Date(updatedAt).getTime())
        ? updatedAt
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
export async function saveJournal(
  journal: NightJournal,
  expectedUpdatedAt = journal.updatedAt,
) {
  if (typeof journal.recordingId !== "string" || !journal.recordingId)
    throw new Error("Не указана запись для дневника.");
  for (const vitals of [journal.eveningVitals, journal.morningVitals]) {
    if (vitals !== undefined && !isValidVitals(vitals))
      throw new Error("Проверьте давление и пульс в дневнике.");
  }
  const normalized = normalizeJournal(journal, journal.recordingId);
  if (journal.observationsV1 !== undefined && !normalized?.observationsV1)
    throw new Error("Ответы утреннего чек-ина имеют неверный формат.");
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
      if (
        current?.observationsV1 &&
        normalized.observationsV1 &&
        normalized.observationsV1.updatedAt < current.observationsV1.updatedAt
      ) {
        failure = new Error(
          "Ответы чек-ина изменились. Откройте дневник заново.",
        );
        tx.abort();
        return;
      }
      tx.objectStore("journal").put(
        current
          ? {
              ...normalized,
              ...(!normalized.observationsV1 && current.observationsV1
                ? { observationsV1: current.observationsV1 }
                : {}),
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
  const sound =
    alarm.sound === "custom" ||
    isBuiltInAlarmSound(alarm.sound) ||
    isStudioAlarmSound(alarm.sound)
      ? alarm.sound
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

function normalizeSettingsValue(stored: unknown): AppSettings {
  const value = isRecord(stored) && isRecord(stored.value) ? stored.value : {};
  const bitrate = value.bitrate;
  const snoreThreshold = value.snoreThreshold;
  return {
    bedroomMode: normalizeBedroomMode(value.bedroomMode),
    ...(value.morningCheckInQuestions !== undefined
      ? {
          morningCheckInQuestions: normalizeCheckInQuestions(
            value.morningCheckInQuestions,
          ),
        }
      : {}),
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

const SPEAKER_PROFILE_KEY = "local-speaker-profile-v1";

export async function getSpeakerProfile(): Promise<LocalSpeakerProfile | null> {
  const stored = await run<unknown>(
    "settings",
    (tx) => tx.objectStore("settings").get(SPEAKER_PROFILE_KEY),
    "readonly",
  );
  if (!isRecord(stored) || !isRecord(stored.value)) return null;
  const embedding = normalizePartnerEmbedding(stored.value.embedding);
  const createdAt = validTimestamp(
    typeof stored.value.createdAt === "number"
      ? stored.value.createdAt
      : undefined,
  );
  if (!embedding || createdAt === undefined) return null;
  return {
    embedding,
    createdAt,
    ...(typeof stored.value.sourceRecordingId === "string"
      ? { sourceRecordingId: stored.value.sourceRecordingId }
      : {}),
  };
}

/** Requires explicit selection of an event cluster from a finished partner session. */
export async function confirmSpeakerProfile(
  recordingId: string,
  clusterId: 0 | 1,
): Promise<LocalSpeakerProfile> {
  if (clusterId !== 0 && clusterId !== 1)
    throw new Error("Invalid speaker cluster");
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(["recordings", "settings"], "readwrite");
    const store = tx.objectStore("recordings");
    let profile: LocalSpeakerProfile;
    let failure: Error | undefined;
    const abort = (message: string) => {
      failure = new Error(message);
      tx.abort();
    };
    const request = store.get(recordingId);
    request.onsuccess = () => {
      const row = request.result as Recording | undefined;
      if (!row || row.status !== "ready" || row.bedroomMode !== "partner") {
        abort("A finished partner session is required");
        return;
      }
      const normalized = normalizeRecording(row);
      const partition = diarizeBedPartner(
        normalized.snoreEvents ?? [],
        "partner",
      );
      if (partition.status !== "separated") {
        abort("Cannot confirm ambiguous clusters");
        return;
      }
      const embedding = clusterCentroid(partition.events, clusterId);
      if (!embedding) {
        abort("Insufficient valid events");
        return;
      }
      profile = {
        embedding,
        createdAt: Date.now(),
        sourceRecordingId: recordingId,
      };
      tx.objectStore("settings").put({
        key: SPEAKER_PROFILE_KEY,
        value: profile,
      });
      store.put({
        ...normalized,
        bedroomDiarizationStatus: "separated",
        snoreEvents: partition.events.map((event) => ({
          ...event,
          speakerLabel:
            event.speakerClusterId === undefined
              ? "unknown"
              : event.speakerClusterId === clusterId
                ? "user"
                : "partner",
        })),
      });
    };
    tx.oncomplete = () => {
      db.close();
      resolve(profile!);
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
}
export async function resetSpeakerProfile(): Promise<void> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(["recordings", "settings"], "readwrite");
    tx.objectStore("settings").delete(SPEAKER_PROFILE_KEY);
    const request = tx.objectStore("recordings").openCursor();
    request.onsuccess = () => {
      const cursor = request.result;
      if (!cursor) return;
      const row = cursor.value as Recording;
      if (row.bedroomMode === "partner" && Array.isArray(row.snoreEvents)) {
        cursor.update({
          ...row,
          snoreEvents: row.snoreEvents.map((event) => ({
            ...event,
            speakerLabel: "unknown",
          })),
        });
      }
      cursor.continue();
    };
    tx.oncomplete = () => {
      db.close();
      resolve();
    };
    tx.onerror = () => {
      db.close();
      reject(tx.error);
    };
    tx.onabort = () => {
      db.close();
      reject(tx.error);
    };
  });
}

// Sensitive per-night imports use exact private settings keys; never attach
// them to Recording, journal/backup exports, URL or beta contribution data.
const healthImportKey = (id: string, source: HealthDeviceSource) =>
  `health-import-v1:${id}:${source}`;

export async function getHealthDeviceImports(
  night: Recording,
): Promise<HealthDeviceImport[]> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(["recordings", "settings"], "readonly");
    const request = tx.objectStore("recordings").get(night.id);
    const values: unknown[] = [];
    for (const source of HEALTH_SOURCES) {
      const read = tx
        .objectStore("settings")
        .get(healthImportKey(night.id, source));
      const index = HEALTH_SOURCES.indexOf(source);
      read.onsuccess = () => {
        values[index] = read.result?.value;
      };
    }
    tx.oncomplete = () => {
      db.close();
      const current = request.result as Recording | undefined;
      const oldWindow = healthNightWindow(night);
      const currentWindow = current && healthNightWindow(current);
      if (
        !current ||
        !oldWindow ||
        !currentWindow ||
        !sameHealthNightWindow(oldWindow, currentWindow) ||
        current.status !== night.status ||
        current.duration !== night.duration ||
        current.startedAt !== night.startedAt ||
        current.endedAt !== night.endedAt
      ) {
        resolve([]);
        return;
      }
      resolve(
        HEALTH_SOURCES.flatMap((source, index) => {
          const imported = normalizeStoredHealthDeviceImport(
            current,
            values[index],
            source,
          );
          return imported ? [imported] : [];
        }),
      );
    };
    tx.onerror = tx.onabort = () => {
      db.close();
      reject(
        tx.error ?? new Error("Не удалось прочитать локальные наблюдения."),
      );
    };
  });
}

export async function getHealthDeviceSummaries(night: Recording) {
  return (await getHealthDeviceImports(night)).map(summarizeHealthDeviceImport);
}

export async function saveHealthDeviceImport(
  night: Recording,
  preview: HealthDevicePreview,
  options: {
    expectedPriorImportedAt: number | null;
    confirmed: true;
    signal?: AbortSignal;
  },
): Promise<HealthDeviceImport> {
  if (options.confirmed !== true || options.signal?.aborted)
    throw new Error("Сохранение отменено или не подтверждено.");
  const window = healthNightWindow(night);
  if (
    !window ||
    preview.version !== 1 ||
    preview.recordingId !== night.id ||
    !sameHealthNightWindow(window, preview.window)
  )
    throw new Error("Запись изменилась. Повторите импорт.");
  const safe = makeHealthDevicePreview(
    night,
    preview.source,
    preview,
    preview.includeExtra,
  );
  const db = await openDb();
  return new Promise((resolve, reject) => {
    if (options.signal?.aborted) {
      db.close();
      reject(new Error("Сохранение отменено."));
      return;
    }
    let tx: IDBTransaction;
    try {
      tx = db.transaction(["recordings", "settings"], "readwrite", {
        durability: "strict",
      });
    } catch {
      tx = db.transaction(["recordings", "settings"], "readwrite");
    }
    const settings = tx.objectStore("settings");
    const key = healthImportKey(night.id, safe.source);
    let saved: HealthDeviceImport | undefined,
      current: Recording | undefined,
      prior: unknown,
      currentLoaded = false,
      priorLoaded = false;
    let failure: Error | undefined;
    const abort = (message: string) => {
      failure = new Error(message);
      try {
        tx.abort();
      } catch {
        /* already settled */
      }
    };
    const cancel = () => abort("Сохранение отменено.");
    options.signal?.addEventListener("abort", cancel, { once: true });
    const close = () => {
      options.signal?.removeEventListener("abort", cancel);
      db.close();
    };
    const persist = () => {
      if (!currentLoaded || !priorLoaded) return;
      const currentWindow = current && healthNightWindow(current);
      if (options.signal?.aborted) {
        cancel();
        return;
      }
      if (
        !current ||
        !currentWindow ||
        !sameHealthNightWindow(window, currentWindow) ||
        current.status !== night.status ||
        current.duration !== night.duration ||
        current.startedAt !== night.startedAt ||
        current.endedAt !== night.endedAt
      ) {
        abort("Запись изменилась. Повторите импорт.");
        return;
      }
      const previous = normalizeStoredHealthDeviceImport(
        current,
        prior,
        safe.source,
      );
      if (prior !== undefined && !previous) {
        abort(
          "Сохранённые наблюдения изменились или повреждены. Повторите импорт.",
        );
        return;
      }
      if ((previous?.importedAt ?? null) !== options.expectedPriorImportedAt) {
        abort("Наблюдения изменились в другой вкладке. Повторите импорт.");
        return;
      }
      if (
        previous &&
        JSON.stringify({ ...previous, importedAt: 0 }) ===
          JSON.stringify({ ...safe, importedAt: 0 })
      ) {
        saved = previous;
        return;
      }
      saved = {
        ...safe,
        importedAt: Math.max(Date.now(), (previous?.importedAt ?? 0) + 1),
      };
      settings.put({ key, value: saved });
    };
    const request = tx.objectStore("recordings").get(night.id);
    request.onsuccess = () => {
      current = request.result;
      currentLoaded = true;
      persist();
    };
    const read = settings.get(key);
    read.onsuccess = () => {
      prior = read.result?.value;
      priorLoaded = true;
      persist();
    };
    tx.oncomplete = () => {
      close();
      if (saved) resolve(saved);
      else reject(new Error("Не удалось сохранить наблюдения."));
    };
    tx.onerror = tx.onabort = () => {
      close();
      reject(
        failure ?? tx.error ?? new Error("Сохранение наблюдений прервано."),
      );
    };
  });
}

/** Remove only the selected source's local copy. Never touch platform HealthKit/Health Connect. */
export async function removeHealthDeviceImport(
  night: Recording,
  source: HealthDeviceSource,
  options: {
    confirmed: true;
    expectedPriorImportedAt: number;
    signal?: AbortSignal;
  },
): Promise<void> {
  const window = healthNightWindow(night);
  if (
    !window ||
    !HEALTH_SOURCES.includes(source) ||
    options.confirmed !== true ||
    !Number.isFinite(options.expectedPriorImportedAt) ||
    options.expectedPriorImportedAt <= 0 ||
    options.signal?.aborted
  )
    throw new Error("Удаление отменено или не подтверждено.");
  const db = await openDb();
  return new Promise((resolve, reject) => {
    if (options.signal?.aborted) {
      db.close();
      reject(new Error("Удаление отменено."));
      return;
    }
    let tx: IDBTransaction;
    try {
      tx = db.transaction(["recordings", "settings"], "readwrite", {
        durability: "strict",
      });
    } catch {
      tx = db.transaction(["recordings", "settings"], "readwrite");
    }
    const settings = tx.objectStore("settings");
    const key = healthImportKey(night.id, source);
    let current: Recording | undefined,
      prior: unknown,
      currentLoaded = false,
      priorLoaded = false,
      failure: Error | undefined;
    const abort = (message: string) => {
      failure = new Error(message);
      try {
        tx.abort();
      } catch {
        /* already settled */
      }
    };
    const cancel = () => abort("Удаление отменено.");
    options.signal?.addEventListener("abort", cancel, { once: true });
    const close = () => {
      options.signal?.removeEventListener("abort", cancel);
      db.close();
    };
    const remove = () => {
      if (!currentLoaded || !priorLoaded) return;
      if (options.signal?.aborted) {
        cancel();
        return;
      }
      const currentWindow = current && healthNightWindow(current);
      if (
        !current ||
        !currentWindow ||
        !sameHealthNightWindow(window, currentWindow) ||
        current.status !== night.status ||
        current.duration !== night.duration ||
        current.startedAt !== night.startedAt ||
        current.endedAt !== night.endedAt
      ) {
        abort("Запись изменилась. Откройте её заново.");
        return;
      }
      const previous = normalizeStoredHealthDeviceImport(
        current,
        prior,
        source,
      );
      if (
        !previous ||
        previous.importedAt !== options.expectedPriorImportedAt
      ) {
        abort(
          "Наблюдения изменились в другой вкладке. Откройте запись заново.",
        );
        return;
      }
      settings.delete(key);
    };
    const request = tx.objectStore("recordings").get(night.id);
    request.onsuccess = () => {
      current = request.result;
      currentLoaded = true;
      remove();
    };
    const read = settings.get(key);
    read.onsuccess = () => {
      prior = read.result?.value;
      priorLoaded = true;
      remove();
    };
    tx.oncomplete = () => {
      close();
      resolve();
    };
    tx.onerror = tx.onabort = () => {
      close();
      reject(failure ?? tx.error ?? new Error("Удаление наблюдений прервано."));
    };
  });
}

export async function removeRecording(id: string) {
  const db = await openDb();
  return new Promise<void>((resolve, reject) => {
    let tx: IDBTransaction;
    try {
      tx = db.transaction(
        ["recordings", "parts", "journal", "settings"],
        "readwrite",
        { durability: "strict" },
      );
    } catch {
      tx = db.transaction(
        ["recordings", "parts", "journal", "settings"],
        "readwrite",
      );
    }
    const recordings = tx.objectStore("recordings");
    const parts = tx.objectStore("parts");
    let failure: Error | undefined;
    const recordingRequest = recordings.get(id);
    recordingRequest.onsuccess = () => {
      const recording = recordingRequest.result as Recording | undefined;
      if (recording && hasLiveRecording([recording])) {
        failure = new Error("Завершите активную запись перед её удалением.");
        tx.abort();
        return;
      }
      const profileStore = tx.objectStore("settings");
      for (const source of HEALTH_SOURCES)
        profileStore.delete(healthImportKey(id, source));
      const profileRequest = profileStore.get(SPEAKER_PROFILE_KEY);
      profileRequest.onsuccess = () => {
        if (profileRequest.result?.value?.sourceRecordingId === id)
          profileStore.delete(SPEAKER_PROFILE_KEY);
      };
      recordings.delete(id);
      tx.objectStore("journal").delete(id);
      // Delete owned index rows, including older noncanonical keys. Then
      // reconcile the exact canonical primary-key scope: an index can omit
      // surviving private fragments. The primary cursor loads one owned
      // candidate at a time; neighboring textual prefixes are never read.
      const request = parts
        .index("by-recording")
        .openCursor(IDBKeyRange.only(id));
      request.onsuccess = () => {
        const cursor = request.result;
        if (cursor) {
          if (cursor.value?.recordingId === id) parts.delete(cursor.primaryKey);
          cursor.continue();
          return;
        }
        const prefix = id + ":";
        const fallback = parts.openKeyCursor(
          IDBKeyRange.bound(prefix, prefix + "\uffff"),
        );
        fallback.onsuccess = () => {
          const keyCursor = fallback.result;
          if (!keyCursor) return;
          const key = keyCursor.primaryKey;
          if (!isCanonicalRecordingPartKey(id, key)) {
            keyCursor.continue();
            return;
          }
          const direct = parts.get(key);
          direct.onsuccess = () => {
            // Validate owner from the actual row, not merely its key prefix.
            if (direct.result?.recordingId === id) parts.delete(key);
            keyCursor.continue();
          };
        };
      };
    };
    recordingRequest.onerror = () => {
      failure =
        recordingRequest.error ?? new Error("Не удалось проверить запись.");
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
}

export async function clearAllData() {
  const db = await openDb();
  return new Promise<void>((resolve, reject) => {
    const tx = db.transaction(
      ["recordings", "parts", "journal", "settings"],
      "readwrite",
    );
    let failure: Error | undefined;
    const request = tx.objectStore("recordings").getAll();
    request.onsuccess = () => {
      if (hasLiveRecording(request.result as Recording[])) {
        failure = new Error(
          "Завершите запись в другой вкладке перед удалением всех данных.",
        );
        tx.abort();
        return;
      }
      tx.objectStore("recordings").clear();
      tx.objectStore("parts").clear();
      tx.objectStore("journal").clear();
      tx.objectStore("settings").clear();
    };
    request.onerror = () => {
      failure = request.error ?? new Error("Не удалось проверить записи.");
      tx.abort();
    };
    tx.oncomplete = () => {
      db.close();
      try {
        resetPrivateBetaParticipantId();
        resolve();
      } catch (error) {
        reject(error);
      }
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
            recording: stripBedroomExport(recording),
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

/** Metadata byte/part consistency only; not a claim that the media decoder verified playback. */
export type AudioReadIntegrity =
  "matches-metadata" | "size-or-parts-mismatch" | "empty";

export async function exportRecording(id: string) {
  const db = await openDb();
  return new Promise<{
    recording: Recording;
    blob: Blob;
    journal: NightJournal | undefined;
    audioIntegrity: AudioReadIntegrity;
  }>((resolve, reject) => {
    const tx = db.transaction(["recordings", "parts", "journal"], "readonly");
    const recordingRequest = tx.objectStore("recordings").get(id);
    const journalRequest = tx.objectStore("journal").get(id);
    let recording: Recording | undefined;
    let parts: AudioPart[] = [];
    let journal: NightJournal | undefined;
    recordingRequest.onsuccess = () => {
      if (recordingRequest.result)
        recording = normalizeRecording(recordingRequest.result);
    };
    readRecordingParts(tx, id, (rows) => {
      parts = rows;
    });
    journalRequest.onsuccess = () => {
      journal = normalizeJournal(journalRequest.result, id);
    };
    tx.oncomplete = () => {
      db.close();
      if (!recording) {
        reject(new Error("Запись не найдена."));
        return;
      }
      const blob = assembleAudioParts(parts, recording.mimeType);
      if (recording.size > 0 && !blob.size) {
        reject(
          new Error(
            "Сохранённые аудиофрагменты недоступны, хотя метаданные записи сохранились.",
          ),
        );
        return;
      }
      const audioIntegrity: AudioReadIntegrity = !blob.size
        ? "empty"
        : recording.size === blob.size &&
            parts.every(
              (part, index) => part.index === index && audioPartSize(part) > 0,
            )
          ? "matches-metadata"
          : "size-or-parts-mismatch";
      resolve({
        recording: stripBedroomExport(recording),
        blob,
        journal,
        audioIntegrity,
      });
    };
    tx.onerror = () => {
      db.close();
      reject(
        tx.error ??
          new Error("Чтение записи для экспорта прервано или недоступно."),
      );
    };
    tx.onabort = () => {
      db.close();
      reject(tx.error ?? new Error("Чтение записи для экспорта прервано."));
    };
  });
}

// Native imports use deterministic IDs. Parts remain invisible until final commit.
export async function saveNativeImportPart(
  recordingId: string,
  index: number,
  data: Blob,
  nativeSha256?: string,
) {
  const db = await openDb();
  return new Promise<void>((resolve, reject) => {
    let tx: IDBTransaction;
    try {
      tx = db.transaction("parts", "readwrite", { durability: "strict" });
    } catch {
      tx = db.transaction("parts", "readwrite");
    }
    tx.objectStore("parts").put({
      key: `${recordingId}:${index}`,
      recordingId,
      index,
      data,
      nativeSha256,
    } satisfies AudioPart);
    tx.oncomplete = () => {
      db.close();
      resolve();
    };
    tx.onabort = tx.onerror = () => {
      db.close();
      reject(tx.error ?? new Error("Native part save failed"));
    };
  });
}
export async function getNativeImportPartInfo(
  recordingId: string,
  index: number,
) {
  const part = await run<AudioPart | undefined>(
    "parts",
    (tx) => tx.objectStore("parts").get(`${recordingId}:${index}`),
    "readonly",
  );
  if (
    !part ||
    part.recordingId !== recordingId ||
    part.index !== index ||
    part.key !== `${recordingId}:${index}`
  )
    return undefined;
  return { data: audioPartBlob(part), nativeSha256: part.nativeSha256 };
}
export async function getNativeImportPart(recordingId: string, index: number) {
  return (await getNativeImportPartInfo(recordingId, index))?.data;
}
export async function commitNativeImport(recording: Recording, header: Blob) {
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
    tx.objectStore("parts").put({
      key: `${recording.id}:0`,
      recordingId: recording.id,
      index: 0,
      data: header,
    } satisfies AudioPart);
    // add instead of put: a prior successful import must not overwrite edits.
    tx.objectStore("recordings").add(sanitizeBedroomRecording(recording));
    tx.oncomplete = () => {
      db.close();
      resolve();
    };
    tx.onabort = tx.onerror = () => {
      db.close();
      reject(tx.error ?? new Error("Native import commit failed"));
    };
  });
}

export function countNativeImportParts(recordingId: string) {
  return run<number>(
    "parts",
    (tx) => tx.objectStore("parts").index("by-recording").count(recordingId),
    "readonly",
  );
}

/** Only update the amplitude envelope of a preserved native recording. */
export function commitNativeSoundSamples(
  original: Recording,
  samples: SoundSample[],
  signal?: AbortSignal,
) {
  return updateRecording(original.id, (row) => {
    if (signal?.aborted) throw new Error("Расчёт графика отменён");
    if (
      !row.id.startsWith("native-night-") ||
      row.status !== original.status ||
      row.status === "recording" ||
      row.size !== original.size ||
      row.duration !== original.duration ||
      row.mimeType !== "audio/wav"
    )
      throw new Error("Запись изменилась");
    return row.samples.length ? row : { ...row, samples };
  });
}
/** Commit only analysis fields for an imported native night. Never overwrite reviews. */
export function commitNativeNightAnalysis(
  original: Recording,
  result: Pick<
    Recording,
    | "snoreEvents"
    | "respiratoryAcousticEvents"
    | "snoreReviewCandidates"
    | "cardioRms"
    | "samples"
    | "rhythmModelAvailable"
    | "snoreAnalysisStatus"
    | "snoreAnalysisCoverage"
    | "bedroomMode"
    | "bedroomDiarizationStatus"
  > & { snoreAnalysisModelVersion?: string },
  signal?: AbortSignal,
) {
  return updateRecording(original.id, (row) => {
    if (signal?.aborted) throw new Error("Анализ отменён");
    if (
      !row.id.startsWith("native-night-") ||
      row.mimeType !== "audio/wav" ||
      row.status === "recording" ||
      row.status !== original.status ||
      row.duration !== original.duration ||
      row.size !== original.size ||
      row.snoreAnalysisStatus === "ready" ||
      (row.snoreEvents?.length ?? 0) > 0 ||
      (row.snoreReviewCandidates?.length ?? 0) > 0 ||
      (row.respiratoryAcousticEvents?.length ?? 0) > 0 ||
      (row.cardioRms?.length ?? 0) > 0
    )
      throw new Error(
        "Запись изменилась или уже содержит результаты. Анализ не был заменён.",
      );
    return {
      ...row,
      ...result,
      samples: row.samples.length ? row.samples : result.samples,
    };
  });
}
