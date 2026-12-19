export type RecordingStatus = "recording" | "ready" | "interrupted";
export type SoundSample = { second: number; rms: number; peak: number };
export type SnoreEvent = {
  id: string;
  startSecond: number;
  endSecond: number;
  score: number;
  model: string;
};
export type SnoreAnalysisStatus = "ready" | "unavailable" | "incomplete";
export type Recording = {
  id: string;
  startedAt: number;
  endedAt?: number;
  duration: number;
  size: number;
  mimeType: string;
  status: RecordingStatus;
  samples: SoundSample[];
  snoreEvents?: SnoreEvent[];
  snoreAnalysisStatus?: SnoreAnalysisStatus;
  snoreAnalysisCoverage?: number;
  note?: string;
};
export type NightJournal = {
  recordingId: string;
  alcohol: boolean;
  caffeine: boolean;
  lateMeal: boolean;
  congestion: boolean;
  nicotine?: boolean;
  eveningExercise?: boolean;
  witnessedBreathingPause?: boolean;
  daytimeSleepiness?: boolean;
  morningHeadache?: boolean;
  position: "side" | "back" | "stomach" | "unknown";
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
export type AppSettings = {
  deviceId: string;
  bitrate: number;
  keepAwake: boolean;
  profile: UserProfile;
  alarm: AlarmSettings;
};
type AudioPart = {
  key: string;
  recordingId: string;
  index: number;
  data: Blob;
};

const DB_NAME = "hrapnet-local";
const DB_VERSION = 2;
export const DEFAULT_SETTINGS: AppSettings = {
  deviceId: "",
  bitrate: 20_000,
  keepAwake: true,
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
): Promise<T> {
  return openDb().then(
    (db) =>
      new Promise<T>((resolve, reject) => {
        const tx = db.transaction(stores, "readwrite");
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

export async function getStorageEstimate() {
  if (!navigator.storage?.estimate) return { used: 0, quota: 0 };
  const estimate = await navigator.storage.estimate();
  return { used: estimate.usage ?? 0, quota: estimate.quota ?? 0 };
}

export const createRecording = (recording: Recording) =>
  run("recordings", (tx) => tx.objectStore("recordings").add(recording));

export const savePart = async (
  recordingId: string,
  index: number,
  data: Blob,
) => {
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
      key: `${recordingId}:${index}`,
      recordingId,
      index,
      data,
    } satisfies AudioPart);
    const store = tx.objectStore("recordings");
    const get = store.get(recordingId);
    get.onsuccess = () => {
      const row = get.result as Recording | undefined;
      if (row) {
        row.size += data.size;
        row.duration = Math.max(row.duration ?? 0, (index + 1) * 10);
        row.samples ??= [];
        store.put(row);
      }
    };
    tx.oncomplete = () => {
      db.close();
      resolve();
    };
    tx.onerror = () => {
      db.close();
      reject(tx.error ?? new Error("Не удалось записать аудиофрагмент."));
    };
    tx.onabort = () => {
      db.close();
      reject(tx.error ?? new Error("Запись аудиофрагмента прервана."));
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
    const request = store.get(recordingId);
    request.onsuccess = () => {
      const row = request.result as Recording | undefined;
      if (row) {
        row.samples = [...(row.samples ?? []), ...samples];
        store.put(row);
      }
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
      reject(tx.error ?? new Error("Сохранение уровня сигнала прервано."));
    };
  });
}

export const finishRecording = (recording: Recording) =>
  run("recordings", (tx) => tx.objectStore("recordings").put(recording));

function updateRecording(
  recordingId: string,
  update: (recording: Recording) => Recording,
): Promise<void> {
  return openDb().then(
    (db) =>
      new Promise<void>((resolve, reject) => {
        const tx = db.transaction("recordings", "readwrite");
        const store = tx.objectStore("recordings");
        const request = store.get(recordingId);
        request.onsuccess = () => {
          const row = request.result as Recording | undefined;
          if (row) store.put(update(row));
        };
        tx.oncomplete = () => {
          db.close();
          resolve();
        };
        tx.onerror = () => {
          db.close();
          reject(tx.error ?? new Error("Не удалось сохранить анализ звука."));
        };
        tx.onabort = () => {
          db.close();
          reject(tx.error ?? new Error("Сохранение анализа звука прервано."));
        };
      }),
  );
}

export function saveSnoreEvent(recordingId: string, event: SnoreEvent) {
  return updateRecording(recordingId, (row) => {
    const events = [...(row.snoreEvents ?? [])];
    const existing = events.findIndex((item) => item.id === event.id);
    if (existing < 0) events.push(event);
    else events[existing] = event;
    events.sort((a, b) => a.startSecond - b.startSecond);
    return { ...row, snoreEvents: events };
  });
}

export function updateSnoreAnalysisStatus(
  recordingId: string,
  status: SnoreAnalysisStatus,
) {
  return updateRecording(recordingId, (row) => ({
    ...row,
    snoreAnalysisStatus: status,
  }));
}
export const listRecordings = async (): Promise<Recording[]> =>
  (
    await run<Recording[]>("recordings", (tx) =>
      tx.objectStore("recordings").getAll(),
    )
  )
    .map((row) => ({
      ...row,
      status: row.status ?? "ready",
      samples: row.samples ?? [],
      size: row.size ?? 0,
      duration: row.duration ?? 0,
    }))
    .sort((a, b) => b.startedAt - a.startedAt);
export const getRecording = (id: string) =>
  run<Recording | undefined>("recordings", (tx) =>
    tx.objectStore("recordings").get(id),
  );

export async function recoverInterruptedRecordings(): Promise<Recording[]> {
  const rows = await listRecordings();
  const pending = rows.filter((row) => row.status === "recording");
  const recovered: Recording[] = [];
  for (const row of pending) {
    const recoveredRow: Recording = {
      ...row,
      status: "interrupted",
      endedAt: Date.now(),
      ...(row.snoreAnalysisStatus && row.snoreAnalysisStatus !== "unavailable"
        ? { snoreAnalysisStatus: "incomplete" as const }
        : {}),
    };
    await finishRecording(recoveredRow);
    recovered.push(recoveredRow);
  }
  return recovered;
}

export async function getRecordingBlob(id: string): Promise<Blob> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction("parts", "readonly");
    const request = tx.objectStore("parts").index("by-recording").getAll(id);
    request.onsuccess = () => {
      const chunks = (request.result as AudioPart[])
        .sort((a, b) => a.index - b.index)
        .map((part) => part.data);
      resolve(new Blob(chunks, { type: chunks[0]?.type || "audio/webm" }));
    };
    tx.oncomplete = () => db.close();
    tx.onerror = () => {
      db.close();
      reject(tx.error);
    };
    tx.onabort = () => {
      db.close();
      reject(tx.error ?? new Error("Чтение аудиозаписи прервано."));
    };
    request.onerror = () => {
      db.close();
      reject(request.error);
    };
  });
}

export const getJournal = (id: string) =>
  run<NightJournal | undefined>("journal", (tx) =>
    tx.objectStore("journal").get(id),
  );
export const saveJournal = (journal: NightJournal) =>
  run("journal", (tx) => tx.objectStore("journal").put(journal));
export const getSettings = async (): Promise<AppSettings> => {
  const stored = await run<
    { key: string; value: Partial<AppSettings> } | undefined
  >("settings", (tx) => tx.objectStore("settings").get("app"));
  const value = stored?.value;
  return {
    ...DEFAULT_SETTINGS,
    ...value,
    profile: { ...DEFAULT_SETTINGS.profile, ...value?.profile },
    alarm: { ...DEFAULT_SETTINGS.alarm, ...value?.alarm },
  };
};
export const saveSettings = (settings: Partial<AppSettings>) =>
  run("settings", (tx) =>
    tx.objectStore("settings").put({ key: "app", value: settings }),
  );

export async function removeRecording(id: string) {
  const db = await openDb();
  return new Promise<void>((resolve, reject) => {
    const tx = db.transaction(["recordings", "parts", "journal"], "readwrite");
    tx.objectStore("recordings").delete(id);
    tx.objectStore("journal").delete(id);
    const parts = tx.objectStore("parts");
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

export async function clearAllData() {
  const db = await openDb();
  return new Promise<void>((resolve, reject) => {
    const tx = db.transaction(
      ["recordings", "parts", "journal", "settings"],
      "readwrite",
    );
    tx.objectStore("recordings").clear();
    tx.objectStore("parts").clear();
    tx.objectStore("journal").clear();
    tx.objectStore("settings").clear();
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
      reject(tx.error ?? new Error("Удаление данных прервано."));
    };
  });
}

export async function exportRecording(id: string) {
  const [recording, blob, journal] = await Promise.all([
    getRecording(id),
    getRecordingBlob(id),
    getJournal(id),
  ]);
  if (!recording) throw new Error("Запись не найдена.");
  return { recording, blob, journal };
}
