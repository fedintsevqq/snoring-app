"use client";

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import {
  Activity,
  ArrowDownToLine,
  ArrowLeft,
  AudioLines,
  BarChart3,
  BellRing,
  BookOpen,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  CircleHelp,
  Clock3,
  Download,
  FileAudio2,
  FileText,
  Info,
  LayoutDashboard,
  LockKeyhole,
  Menu,
  Mic,
  Moon,
  MoreHorizontal,
  Pause,
  Play,
  Plus,
  Settings2,
  ShieldCheck,
  Search,
  Sparkles,
  Square,
  Sun,
  Trash2,
  TriangleAlert,
  X,
} from "lucide-react";
import { invoke, isTauri } from "@tauri-apps/api/core";
import {
  appendSamples,
  clearAllData,
  createRecording,
  exportRecording,
  finishRecording,
  getJournal,
  getSettings,
  getStorageEstimate,
  DEFAULT_SETTINGS,
  listRecordings,
  recoverInterruptedRecordings,
  removeRecording,
  requestPersistentStorage,
  saveJournal,
  savePart,
  saveSettings,
  saveSnoreEvent,
  updateSnoreAnalysisStatus,
  type AppSettings,
  type NightJournal,
  type Recording,
  type RecordingStatus,
  type SnoreAnalysisStatus,
  type SnoreEvent,
  type SoundSample,
  type UserProfile,
} from "@/lib/recordings";
import {
  attachSnoreDetection,
  type SnoreDetectionSession,
} from "@/lib/snore-detection";
import {
  attachAcousticMotionSensor,
  type AcousticMotionSession,
  type MotionSensorStatus,
} from "@/lib/acoustic-motion";
import { buildNightReportCsv } from "@/lib/reports";
import {
  ageInYears,
  calculateBmi,
  getNightAudioMetrics,
} from "@/lib/sleep-insights";
import { AlarmPanel, BedtimeScene } from "./sleep-tools";

type HistoryStatus = RecordingStatus | "all";
type Page =
  "overview" | "record" | "nights" | "trends" | "journal" | "settings";
type RecordMode = "idle" | "preparing" | "recording" | "saving";
type MicDevice = { deviceId: string; label: string };
const pad = (value: number) => String(value).padStart(2, "0");
const elapsedLabel = (value: number) =>
  `${pad(Math.floor(Math.max(0, value) / 3600))}:${pad(Math.floor((Math.max(0, value) % 3600) / 60))}:${pad(Math.floor(Math.max(0, value) % 60))}`;
const dateLong = (time: number) =>
  new Intl.DateTimeFormat("ru-RU", {
    weekday: "long",
    day: "numeric",
    month: "long",
    year: "numeric",
  }).format(new Date(time));
const dateShort = (time: number) =>
  new Intl.DateTimeFormat("ru-RU", { day: "numeric", month: "short" }).format(
    new Date(time),
  );
const clock = (time: number) =>
  new Intl.DateTimeFormat("ru-RU", {
    hour: "2-digit",
    minute: "2-digit",
  }).format(new Date(time));
const audioSize = (bytes: number) =>
  bytes <= 0
    ? "0 КБ"
    : bytes < 1024 * 1024
      ? `${Math.max(1, Math.round(bytes / 1024))} КБ`
      : `${(bytes / 1024 / 1024).toFixed(1)} МБ`;
const plural = (count: number, one: string, few: string, many: string) =>
  count % 10 === 1 && count % 100 !== 11
    ? one
    : count % 10 >= 2 &&
        count % 10 <= 4 &&
        (count % 100 < 12 || count % 100 > 14)
      ? few
      : many;
const subscribeSecureContext = () => () => undefined;
const getSecureContext = () => window.isSecureContext;
const subscribeEmbeddedPreview = () => () => undefined;
const getIsEmbeddedPreview = () => window.self !== window.top;
let clockSnapshot = 0;
let clockTimer: number | undefined;
const clockListeners = new Set<() => void>();
const getClockSnapshot = () => clockSnapshot;
const subscribeClock = (listener: () => void) => {
  clockListeners.add(listener);
  if (clockTimer === undefined) {
    clockSnapshot = Date.now();
    listener();
    clockTimer = window.setInterval(() => {
      clockSnapshot = Date.now();
      clockListeners.forEach((notify) => notify());
    }, 60_000);
  }
  return () => {
    clockListeners.delete(listener);
    if (clockListeners.size === 0 && clockTimer !== undefined) {
      window.clearInterval(clockTimer);
      clockTimer = undefined;
    }
  };
};

const blankJournal = (recordingId: string): NightJournal => ({
  recordingId,
  alcohol: false,
  caffeine: false,
  lateMeal: false,
  congestion: false,
  nicotine: false,
  eveningExercise: false,
  witnessedBreathingPause: false,
  daytimeSleepiness: false,
  morningHeadache: false,
  position: "unknown",
  rested: 3,
  note: "",
  updatedAt: Date.now(),
});

const navItems: {
  id: Page;
  label: string;
  icon: typeof LayoutDashboard;
  group: string;
}[] = [
  { id: "overview", label: "Обзор", icon: LayoutDashboard, group: "СОН" },
  { id: "record", label: "Записать ночь", icon: AudioLines, group: "СОН" },
  { id: "nights", label: "История ночей", icon: Moon, group: "АНАЛИЗ" },
  { id: "trends", label: "Динамика", icon: BarChart3, group: "АНАЛИЗ" },
  { id: "journal", label: "Дневник", icon: BookOpen, group: "АНАЛИЗ" },
  { id: "settings", label: "Настройки", icon: Settings2, group: "ПРИЛОЖЕНИЕ" },
];

export default function Home() {
  const [page, setPage] = useState<Page>("overview");
  const [mobileMenu, setMobileMenu] = useState(false);
  const [historySearch, setHistorySearch] = useState("");
  const [historyRange, setHistoryRange] = useState("all");
  const [historyStatus, setHistoryStatus] = useState<HistoryStatus>("all");
  const [mode, setMode] = useState<RecordMode>("idle");
  const [paused, setPaused] = useState(false);
  const [elapsed, setElapsed] = useState(0);
  const [level, setLevel] = useState(0);
  const [audioMeterAvailable, setAudioMeterAvailable] = useState(false);
  const [motionSensorStatus, setMotionSensorStatus] =
    useState<MotionSensorStatus>("unavailable");
  const [motionEvents, setMotionEvents] = useState<number[]>([]);
  const [audioFormat, setAudioFormat] = useState("ОПУС");
  const [snoreEventCount, setSnoreEventCount] = useState(0);
  const [recordings, setRecordings] = useState<Recording[]>([]);
  const [journals, setJournals] = useState<Record<string, NightJournal>>({});
  const [settings, setSettings] = useState<AppSettings>(DEFAULT_SETTINGS);
  const [setupRequired, setSetupRequired] = useState(false);
  const [settingsLoaded, setSettingsLoaded] = useState(false);
  const [settingsSaveState, setSettingsSaveState] = useState<
    "idle" | "saving" | "saved" | "error"
  >("idle");
  const [persistentRequesting, setPersistentRequesting] = useState(false);
  const [eveningContext, setEveningContext] = useState({
    alcohol: false,
    caffeine: false,
    lateMeal: false,
    congestion: false,
    nicotine: false,
    eveningExercise: false,
  });
  const [showBedtimeScene, setShowBedtimeScene] = useState(false);
  const [showAlarmPanel, setShowAlarmPanel] = useState(false);
  const [alarmStartIntent, setAlarmStartIntent] = useState(false);
  const [devices, setDevices] = useState<MicDevice[]>([]);
  const [storage, setStorage] = useState({ used: 0, quota: 0 });
  const [persistent, setPersistent] = useState<boolean | null>(null);
  const [notice, setNotice] = useState<{
    text: string;
    tone: "info" | "success" | "warning" | "error";
  } | null>(null);
  const [selectedNight, setSelectedNight] = useState<Recording | null>(null);
  const [playerUrl, setPlayerUrl] = useState<string | null>(null);
  const [journalNight, setJournalNight] = useState<Recording | null>(null);
  const now = useSyncExternalStore(subscribeClock, getClockSnapshot, () => 0);
  const firstEnabledExtraAlarm = settings.alarm.extraSchedules?.find(
    (schedule) => schedule.enabled,
  );
  const secureContext = useSyncExternalStore(
    subscribeSecureContext,
    getSecureContext,
    () => true,
  );
  const isEmbeddedPreview = useSyncExternalStore(
    subscribeEmbeddedPreview,
    getIsEmbeddedPreview,
    () => false,
  );

  const settingsRef = useRef(settings);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const audioContextRef = useRef<AudioContext | null>(null);
  const snoreDetectorRef = useRef<SnoreDetectionSession | null>(null);
  const acousticMotionRef = useRef<AcousticMotionSession | null>(null);
  const keepMotionSensorRef = useRef(false);
  const snoreStopRef = useRef<Promise<void> | null>(null);
  const snoreEventsRef = useRef<SnoreEvent[]>([]);
  const snoreAnalysisStatusRef = useRef<SnoreAnalysisStatus>("unavailable");
  const snoreAnalysisCoverageRef = useRef<number | undefined>(undefined);
  const wakeLockRef = useRef<WakeLockSentinel | null>(null);
  const sleepLockRef = useRef(false);
  const liveLevelRef = useRef(0);
  const rafRef = useRef(0);
  const startAtRef = useRef(0);
  const elapsedRef = useRef(0);
  const chunkNoRef = useRef(0);
  const savedBytesRef = useRef(0);
  const writeChainRef = useRef<Promise<void>>(Promise.resolve());
  const stopRecordingRef = useRef<() => void>(() => undefined);
  const samplerRef = useRef<() => void>(() => undefined);
  const writeFailedRef = useRef(false);
  const sampleBucketRef = useRef<{
    at: number;
    sum: number;
    peak: number;
    count: number;
  }>({ at: 0, sum: 0, peak: 0, count: 0 });
  const lastMeterAtRef = useRef(0);
  const finalSamplesRef = useRef<SoundSample[]>([]);
  const audioRef = useRef<HTMLAudioElement>(null);
  const previousUrlRef = useRef<string | null>(null);
  const selectedNightRef = useRef<Recording | null>(null);

  useEffect(() => {
    settingsRef.current = settings;
  }, [settings]);

  const refresh = useCallback(async () => {
    try {
      const [rows, estimate] = await Promise.all([
        listRecordings(),
        getStorageEstimate(),
      ]);
      setRecordings(rows);
      setStorage(estimate);
      const nextJournals: Record<string, NightJournal> = {};
      await Promise.all(
        rows.map(async (row) => {
          const journal = await getJournal(row.id);
          if (journal) nextJournals[row.id] = journal;
        }),
      );
      setJournals(nextJournals);
    } catch (error) {
      setNotice({
        text:
          error instanceof Error
            ? error.message
            : "Не удалось прочитать локальное хранилище.",
        tone: "error",
      });
    }
  }, []);

  useEffect(() => {
    let live = true;
    void (async () => {
      const [storedSettings, interrupted] = await Promise.all([
        getSettings(),
        recoverInterruptedRecordings(),
      ]);
      if (!live) return;
      setSettings(storedSettings);
      setSettingsLoaded(true);
      setSetupRequired(!storedSettings.profile.setupComplete);
      await refresh();
      if (interrupted.length)
        setNotice({
          text: `После перезапуска найден${interrupted.length === 1 ? "а незавершённая запись" : "ы незавершённые записи"}. Сохранённые фрагменты восстановлены — их можно прослушать или скачать.`,
          tone: "warning",
        });
      if (navigator.storage?.persisted)
        setPersistent(await navigator.storage.persisted());
    })().catch((error) =>
      setNotice({
        text:
          error instanceof Error
            ? error.message
            : "Не удалось открыть локальную базу.",
        tone: "error",
      }),
    );
    return () => {
      live = false;
    };
  }, [refresh]);

  useEffect(() => {
    selectedNightRef.current = selectedNight;
  }, [selectedNight]);

  const totalRecordedHours = useMemo(
    () =>
      recordings
        .filter((row) => row.status === "ready" && row.duration > 0)
        .reduce((sum, row) => sum + row.duration, 0) / 3600,
    [recordings],
  );
  const averageDuration = useMemo(() => {
    const done = recordings.filter(
      (row) => row.status === "ready" && row.duration > 0,
    );
    return done.length
      ? done.reduce((sum, row) => sum + row.duration, 0) / done.length
      : 0;
  }, [recordings]);
  const filteredRecordings = useMemo(() => {
    const query = historySearch.trim().toLocaleLowerCase("ru-RU");
    const rangeDays = historyRange === "all" ? null : Number(historyRange);
    const cutoff = rangeDays === null ? 0 : now - rangeDays * 86_400_000;
    return recordings.filter((recording) => {
      if (historyStatus !== "all" && recording.status !== historyStatus)
        return false;
      if (cutoff && recording.startedAt < cutoff) return false;
      if (!query) return true;
      const journalNote = journals[recording.id]?.note ?? "";
      return [
        dateLong(recording.startedAt),
        dateShort(recording.startedAt),
        journalNote,
      ]
        .join(" ")
        .toLocaleLowerCase("ru-RU")
        .includes(query);
    });
  }, [historyRange, historySearch, historyStatus, journals, now, recordings]);
  const filteredRecordedSeconds = filteredRecordings.reduce(
    (sum, item) => sum + (item.status === "ready" ? item.duration : 0),
    0,
  );

  const currentHour = new Date(now).getHours();
  const profileAge = ageInYears(settings.profile.birthDate, new Date(now));
  const profileBmi =
    profileAge !== null && profileAge >= 18
      ? calculateBmi(settings.profile.weightKg, settings.profile.heightCm)
      : null;
  const greeting =
    currentHour < 12
      ? "Доброе утро"
      : currentHour < 18
        ? "Добрый день"
        : "Добрый вечер";

  const ensureWakeLock = useCallback(async () => {
    if (!settings.keepAwake || document.visibilityState !== "visible") return;
    if (isTauri()) {
      if (!sleepLockRef.current) {
        try {
          await invoke("prevent_system_sleep");
          sleepLockRef.current = true;
        } catch {
          setNotice({
            text: "Не удалось запретить сон Mac. Подключите питание и проверьте настройки энергосбережения.",
            tone: "warning",
          });
        }
      }
      return;
    }
    if ("wakeLock" in navigator && !wakeLockRef.current) {
      try {
        wakeLockRef.current = await navigator.wakeLock.request("screen");
        wakeLockRef.current.addEventListener("release", () => {
          wakeLockRef.current = null;
        });
      } catch {
        setNotice({
          text: "Браузер не смог удержать экран включённым. Во время записи не закрывайте вкладку и подключите устройство к питанию.",
          tone: "warning",
        });
      }
    }
  }, [settings.keepAwake]);

  useEffect(() => {
    const onVisibility = () => {
      if (document.visibilityState !== "visible" || mode !== "recording")
        return;
      if (settings.keepAwake) void ensureWakeLock();
      if (audioContextRef.current?.state === "suspended")
        void audioContextRef.current.resume().catch(() => undefined);
      if (!paused && recorderRef.current?.state === "recording") {
        cancelAnimationFrame(rafRef.current);
        samplerRef.current();
      }
    };
    document.addEventListener("visibilitychange", onVisibility);
    return () => document.removeEventListener("visibilitychange", onVisibility);
  }, [ensureWakeLock, mode, paused, settings.keepAwake]);

  const refreshDevices = async () => {
    if (!navigator.mediaDevices?.enumerateDevices) return;
    const found = (await navigator.mediaDevices.enumerateDevices())
      .filter((device) => device.kind === "audioinput")
      .map((device, index) => ({
        deviceId: device.deviceId,
        label: device.label || `Микрофон ${index + 1}`,
      }));
    setDevices(found);
  };

  const persistSettings = async (next: AppSettings) => {
    settingsRef.current = next;
    setSettings(next);
    setSettingsSaveState("saving");
    if (!next.keepAwake) releaseAwake();
    else if (mode === "recording" && !paused) void ensureWakeLock();
    try {
      await saveSettings(next);
      setSettingsSaveState("saved");
      setNotice({
        text: "Настройки сохранены на этом устройстве.",
        tone: "success",
      });
      window.setTimeout(() => setSettingsSaveState("idle"), 2_500);
      return true;
    } catch (error) {
      setSettingsSaveState("error");
      setNotice({
        text:
          error instanceof Error
            ? `Не удалось сохранить настройки: ${error.message}`
            : "Не удалось сохранить настройки.",
        tone: "error",
      });
      return false;
    }
  };

  const saveProfile = async (profile: UserProfile) => {
    const saved = await persistSettings({
      ...settings,
      profile: { ...profile, setupComplete: true },
    });
    if (saved) setSetupRequired(false);
  };

  const skipProfileSetup = async () => {
    const saved = await persistSettings({
      ...settings,
      profile: { ...settings.profile, setupComplete: true },
    });
    if (saved) setSetupRequired(false);
  };

  const startRecording = async () => {
    if (mode !== "idle") return;
    keepMotionSensorRef.current = true;
    setAudioMeterAvailable(false);
    setMotionSensorStatus("unavailable");
    setMotionEvents([]);
    let pendingMeta: Recording | null = null;
    setNotice(null);
    if (
      !navigator.mediaDevices?.getUserMedia ||
      typeof MediaRecorder === "undefined"
    ) {
      setNotice({
        text: isEmbeddedPreview
          ? "Встроенное окно preview может блокировать микрофон. Откройте приложение в отдельной вкладке."
          : "Запись через микрофон недоступна. Откройте сайт по HTTPS или используйте актуальный Safari/Chrome.",
        tone: "error",
      });
      return;
    }
    setMode("preparing");
    setNotice({
      text: "Проверяем хранилище и готовим локальную модель. Аудио останется на этом устройстве.",
      tone: "info",
    });
    try {
      let storageTimeout: number | undefined;
      const estimate = await Promise.race([
        getStorageEstimate().catch(() => null),
        new Promise<null>((resolve) => {
          storageTimeout = window.setTimeout(() => resolve(null), 2_500);
        }),
      ]);
      if (storageTimeout !== undefined) window.clearTimeout(storageTimeout);
      if (estimate === null) {
        setNotice({
          text: "Не удалось быстро проверить свободное место; пробуем начать запись. Следите за предупреждениями хранилища.",
          tone: "warning",
        });
      }
      if (
        estimate &&
        estimate.quota &&
        estimate.quota - estimate.used < 80 * 1024 * 1024
      ) {
        setMode("idle");
        setNotice({
          text: "На устройстве мало свободного места для ночной записи. Освободите место или удалите старые записи.",
          tone: "error",
        });
        return;
      }
      const audioConstraints: MediaTrackConstraints = {
        channelCount: 1,
        echoCancellation: false,
        noiseSuppression: false,
        autoGainControl: false,
      };
      if (settings.deviceId)
        audioConstraints.deviceId = { exact: settings.deviceId };
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: audioConstraints,
      });
      streamRef.current = stream;
      stream.getAudioTracks().forEach((track) =>
        track.addEventListener(
          "ended",
          () => {
            if (
              recorderRef.current?.state === "recording" ||
              recorderRef.current?.state === "paused"
            ) {
              writeFailedRef.current = true;
              setNotice({
                text: "Микрофон отключился. Сохраняем уже записанную часть ночи.",
                tone: "warning",
              });
              stopRecordingRef.current();
            }
          },
          { once: true },
        ),
      );
      const mimeType = [
        "audio/webm;codecs=opus",
        "audio/ogg;codecs=opus",
        "audio/mp4",
      ].find((type) => MediaRecorder.isTypeSupported(type));
      const recorder = new MediaRecorder(stream, {
        ...(mimeType ? { mimeType } : {}),
        audioBitsPerSecond: settings.bitrate,
      });
      setAudioFormat(
        (recorder.mimeType || mimeType || "audio/webm").includes("opus")
          ? "ОПУС"
          : (recorder.mimeType || mimeType || "").includes("mp4")
            ? "AAC"
            : "WEBM",
      );
      const id = crypto.randomUUID();
      const startedAt = Date.now();
      const meta: Recording = {
        id,
        startedAt,
        duration: 0,
        size: 0,
        mimeType: recorder.mimeType || mimeType || "audio/webm",
        status: "recording",
        samples: [],
        snoreEvents: [],
        snoreAnalysisStatus: "incomplete",
      };
      await createRecording(meta);
      await saveJournal({
        ...blankJournal(id),
        ...eveningContext,
        updatedAt: startedAt,
      }).catch(() =>
        setNotice({
          text: "Запись началась, но не удалось сохранить вечерние отметки.",
          tone: "warning",
        }),
      );
      pendingMeta = meta;
      startAtRef.current = Date.now();
      elapsedRef.current = 0;
      savedBytesRef.current = 0;
      chunkNoRef.current = 0;
      writeChainRef.current = Promise.resolve();
      writeFailedRef.current = false;
      finalSamplesRef.current = [];
      snoreEventsRef.current = [];
      setSnoreEventCount(0);
      snoreAnalysisStatusRef.current = "unavailable";
      snoreAnalysisCoverageRef.current = undefined;
      snoreDetectorRef.current = null;
      snoreStopRef.current = null;
      sampleBucketRef.current = { at: 0, sum: 0, peak: 0, count: 0 };
      recorder.ondataavailable = (event) => {
        if (!event.data.size) return;
        const index = chunkNoRef.current++;
        writeChainRef.current = writeChainRef.current
          .then(async () => {
            await savePart(id, index, event.data);
            savedBytesRef.current += event.data.size;
          })
          .catch((error) => {
            const firstFailure = !writeFailedRef.current;
            writeFailedRef.current = true;
            if (firstFailure) {
              setNotice({
                text:
                  error instanceof DOMException &&
                  error.name === "QuotaExceededError"
                    ? "Хранилище заполнено. Запись будет остановлена, уже сохранённые фрагменты останутся."
                    : "Не удалось сохранить аудио. Запись будет остановлена, чтобы не терять следующие фрагменты.",
                tone: "error",
              });
              window.setTimeout(() => stopRecordingRef.current(), 0);
            }
          });
      };
      recorder.onerror = () => {
        writeFailedRef.current = true;
        setNotice({
          text: "Ошибка записи микрофона. Сохраняем уже записанные фрагменты.",
          tone: "error",
        });
        window.setTimeout(() => stopRecordingRef.current(), 0);
      };
      recorder.onstop = async () => {
        try {
          await snoreStopRef.current?.catch(() => undefined);
          const detector = snoreDetectorRef.current;
          if (detector) {
            snoreAnalysisCoverageRef.current = detector.coverage;
            if (detector.coverage < 0.95) {
              snoreAnalysisStatusRef.current = "incomplete";
              await updateSnoreAnalysisStatus(id, "incomplete").catch(
                () => undefined,
              );
            }
          }
          snoreDetectorRef.current = null;
          await writeChainRef.current;
          const bucket = sampleBucketRef.current;
          if (bucket.count)
            finalSamplesRef.current.push({
              second: Math.floor(elapsedRef.current),
              rms: bucket.sum / bucket.count,
              peak: bucket.peak,
            });
          await appendSamples(id, finalSamplesRef.current);
          const finalRecord: Recording = {
            ...meta,
            endedAt: Date.now(),
            duration: Math.floor(elapsedRef.current),
            size: savedBytesRef.current,
            status: "ready",
            samples: finalSamplesRef.current,
            snoreEvents: snoreEventsRef.current,
            snoreAnalysisStatus: snoreAnalysisStatusRef.current,
            snoreAnalysisCoverage: snoreAnalysisCoverageRef.current,
          };
          await finishRecording(finalRecord);
          await refresh();
          const analysisSummary =
            snoreAnalysisStatusRef.current === "ready"
              ? snoreEventsRef.current.length
                ? ` Отмечено предполагаемых звуков храпа: ${snoreEventsRef.current.length}; прослушайте фрагменты для проверки.`
                : " Модель не отметила звуков, похожих на храп; это не подтверждает их отсутствие."
              : snoreAnalysisStatusRef.current === "unavailable"
                ? " Детектор не запустился, поэтому звуки храпа не анализировались."
                : " Анализ завершился не полностью; метки могут быть неполными.";
          setNotice({
            text: writeFailedRef.current
              ? "Запись сохранена не полностью — проверьте её перед использованием."
              : `Ночь сохранена на этом устройстве.${analysisSummary}`,
            tone:
              writeFailedRef.current ||
              snoreAnalysisStatusRef.current !== "ready"
                ? "warning"
                : "success",
          });
        } catch {
          await finishRecording({
            ...meta,
            endedAt: Date.now(),
            duration: Math.floor(elapsedRef.current),
            size: savedBytesRef.current,
            status: "interrupted",
            samples: finalSamplesRef.current,
            snoreEvents: snoreEventsRef.current,
            snoreAnalysisStatus: "incomplete",
            snoreAnalysisCoverage: snoreAnalysisCoverageRef.current,
          }).catch(() => undefined);
          await refresh();
          setNotice({
            text: "Запись прервана при сохранении. Все записанные аудиофрагменты сохранены, где это было возможно.",
            tone: "error",
          });
        }
        setMode("idle");
        setPaused(false);
        setLevel(0);
        setAudioMeterAvailable(false);
        keepMotionSensorRef.current = false;
        acousticMotionRef.current?.stop();
        acousticMotionRef.current = null;
        setMotionSensorStatus("unavailable");
        setMotionEvents([]);
      };
      recorderRef.current = recorder;
      let analyser: AnalyserNode | null = null;
      try {
        const context = new AudioContext();
        audioContextRef.current = context;
        analyser = context.createAnalyser();
        analyser.fftSize = 512;
        context.createMediaStreamSource(stream).connect(analyser);
        if (context.state === "suspended") await context.resume();
        setAudioMeterAvailable(true);
        const alarmSettings = settingsRef.current.alarm;
        const smartWakeRequested =
          (alarmSettings.enabled && alarmSettings.wakeWindowMinutes > 0) ||
          (alarmSettings.extraSchedules ?? []).some(
            (schedule) => schedule.enabled && schedule.wakeWindowMinutes > 0,
          );
        if (smartWakeRequested) {
          void attachAcousticMotionSensor(
            context,
            stream,
            () => {
              const now = Date.now();
              setMotionEvents((events) => [
                ...events.filter((time) => now - time < 120_000),
                now,
              ]);
            },
            setMotionSensorStatus,
          )
            .then((session) => {
              if (keepMotionSensorRef.current)
                acousticMotionRef.current = session;
              else session.stop();
            })
            .catch(() => setMotionSensorStatus("unavailable"));
        }
      } catch {
        analyser = null;
        if (audioContextRef.current)
          void audioContextRef.current.close().catch(() => undefined);
        audioContextRef.current = null;
        setNotice({
          text: "Запись продолжится, но анализ аудиосигнала недоступен в этом браузере.",
          tone: "warning",
        });
      }
      if (audioContextRef.current) {
        try {
          snoreDetectorRef.current = await attachSnoreDetection(
            audioContextRef.current,
            stream,
            (event) => {
              const existing = snoreEventsRef.current.findIndex(
                (item) => item.id === event.id,
              );
              if (existing < 0) snoreEventsRef.current.push(event);
              else snoreEventsRef.current[existing] = event;
              snoreEventsRef.current.sort(
                (a, b) => a.startSecond - b.startSecond,
              );
              setSnoreEventCount(snoreEventsRef.current.length);
              writeChainRef.current = writeChainRef.current
                .then(async () => {
                  await saveSnoreEvent(id, event);
                })
                .catch(() => {
                  snoreAnalysisStatusRef.current = "incomplete";
                  setNotice({
                    text: "Не удалось сохранить метки анализа. Аудиозапись продолжится локально.",
                    tone: "warning",
                  });
                });
            },
            (error) => {
              snoreAnalysisStatusRef.current = "incomplete";
              setNotice({
                text: `Анализ звука прервался: ${error.message}. Запись продолжится; отметки будут неполными.`,
                tone: "warning",
              });
              void updateSnoreAnalysisStatus(id, "incomplete").catch(
                () => undefined,
              );
            },
          );
          snoreAnalysisStatusRef.current = "ready";
          meta.snoreAnalysisStatus = "ready";
          void updateSnoreAnalysisStatus(id, "ready").catch(() => undefined);
          setNotice({
            text: "Локальный анализ включён. Предполагаемые звуки храпа будут отмечены на записи.",
            tone: "success",
          });
        } catch (error) {
          snoreAnalysisStatusRef.current = "unavailable";
          meta.snoreAnalysisStatus = "unavailable";
          void updateSnoreAnalysisStatus(id, "unavailable").catch(
            () => undefined,
          );
          setNotice({
            text: `Ночь будет записана, но детектор храпа недоступен: ${error instanceof Error ? error.message : "ошибка загрузки модели"}`,
            tone: "warning",
          });
        }
      } else {
        snoreAnalysisStatusRef.current = "unavailable";
        meta.snoreAnalysisStatus = "unavailable";
        void updateSnoreAnalysisStatus(id, "unavailable").catch(
          () => undefined,
        );
      }
      startAtRef.current = Date.now();
      recorder.start(10_000);
      setMode("recording");
      setElapsed(0);
      setPaused(false);
      await ensureWakeLock();
      void requestPersistentStorage()
        .then(setPersistent)
        .catch(() => undefined);
      void refreshDevices().catch(() => undefined);
      if (!analyser) {
        samplerRef.current = () => undefined;
        return;
      }
      const values = new Uint8Array(analyser.frequencyBinCount);
      const tick = () => {
        if (recorderRef.current?.state !== "recording") return;
        analyser.getByteTimeDomainData(values);
        let sum = 0,
          peak = 0;
        for (const value of values) {
          const normalized = (value - 128) / 128;
          const squared = normalized * normalized;
          sum += squared;
          if (squared > peak) peak = squared;
        }
        const rms = Math.sqrt(sum / values.length);
        const meterNow = Date.now();
        if (meterNow - lastMeterAtRef.current >= 120) {
          const liveLevel = Math.min(1, rms * 6);
          liveLevelRef.current = liveLevel;
          setLevel(liveLevel);
          lastMeterAtRef.current = meterNow;
        }
        const activeSeconds =
          elapsedRef.current + (Date.now() - startAtRef.current) / 1000;
        const bucket = sampleBucketRef.current;
        bucket.sum += rms;
        bucket.count += 1;
        bucket.peak = Math.max(bucket.peak, Math.sqrt(peak));
        if (!bucket.at) bucket.at = Math.floor(activeSeconds / 10) * 10;
        if (activeSeconds - bucket.at >= 10) {
          finalSamplesRef.current.push({
            second: Math.floor(activeSeconds),
            rms: bucket.sum / Math.max(1, bucket.count),
            peak: bucket.peak,
          });
          sampleBucketRef.current = {
            at: Math.floor(activeSeconds / 10) * 10,
            sum: 0,
            peak: 0,
            count: 0,
          };
          const pending = finalSamplesRef.current.splice(0, 12);
          if (pending.length)
            writeChainRef.current = writeChainRef.current
              .then(() => appendSamples(id, pending))
              .catch(() => {
                writeFailedRef.current = true;
                window.setTimeout(() => stopRecordingRef.current(), 0);
              });
        }
        rafRef.current = requestAnimationFrame(tick);
      };
      samplerRef.current = tick;
      tick();
    } catch (error) {
      keepMotionSensorRef.current = false;
      acousticMotionRef.current?.stop();
      acousticMotionRef.current = null;
      await snoreDetectorRef.current?.stop().catch(() => undefined);
      snoreDetectorRef.current = null;
      streamRef.current?.getTracks().forEach((track) => track.stop());
      if (recorderRef.current && recorderRef.current.state !== "inactive")
        recorderRef.current.stop();
      if (audioContextRef.current)
        void audioContextRef.current.close().catch(() => undefined);
      if (pendingMeta)
        void finishRecording({
          ...pendingMeta,
          status: "interrupted",
          endedAt: Date.now(),
          duration: Math.floor(elapsedRef.current),
          snoreEvents: snoreEventsRef.current,
          snoreAnalysisStatus: "incomplete",
        })
          .then(refresh)
          .catch(() => undefined);
      setMode("idle");
      if (sleepLockRef.current) {
        sleepLockRef.current = false;
        void invoke("allow_system_sleep").catch(() => undefined);
      }
      const errorName = error instanceof DOMException ? error.name : "";
      const messages: Record<string, string> = {
        NotAllowedError: isEmbeddedPreview
          ? "Встроенное окно не получило разрешение на микрофон. Откройте preview в отдельной вкладке и разрешите доступ."
          : "Нет доступа к микрофону. Разрешите запись в настройках системы или браузера.",
        NotFoundError:
          "Микрофон не найден. Подключите его и попробуйте ещё раз.",
        NotReadableError:
          "Микрофон занят другим приложением. Закройте его и повторите попытку.",
        OverconstrainedError:
          "Выбранный микрофон недоступен. Выберите другое устройство в настройках.",
      };
      setNotice({
        text:
          messages[errorName] ||
          (error instanceof Error
            ? error.message
            : "Не удалось начать запись. Проверьте микрофон."),
        tone: "error",
      });
    }
  };

  const releaseAwake = useCallback(() => {
    if (wakeLockRef.current) {
      void wakeLockRef.current.release().catch(() => undefined);
      wakeLockRef.current = null;
    }
    if (sleepLockRef.current) {
      sleepLockRef.current = false;
      void invoke("allow_system_sleep").catch(() => undefined);
    }
  }, []);

  const stopRecording = useCallback(() => {
    const recorder = recorderRef.current;
    if (!recorder || recorder.state === "inactive") return;
    if (!paused)
      elapsedRef.current += Math.max(0, Date.now() - startAtRef.current) / 1000;
    setElapsed(elapsedRef.current);
    setMode("saving");
    setPaused(false);
    setLevel(0);
    cancelAnimationFrame(rafRef.current);
    if (!snoreStopRef.current)
      snoreStopRef.current =
        snoreDetectorRef.current
          ?.stop(elapsedRef.current)
          .catch(() => undefined) ?? Promise.resolve();
    recorder.stop();
    streamRef.current?.getTracks().forEach((track) => track.stop());
    void audioContextRef.current?.close().catch(() => undefined);
    releaseAwake();
  }, [paused, releaseAwake]);
  useEffect(() => {
    stopRecordingRef.current = stopRecording;
  }, [stopRecording]);

  const togglePause = () => {
    const recorder = recorderRef.current;
    if (!recorder) return;
    if (!paused && recorder.state === "recording") {
      elapsedRef.current += (Date.now() - startAtRef.current) / 1000;
      recorder.pause();
      setPaused(true);
      setElapsed(elapsedRef.current);
      setLevel(0);
      cancelAnimationFrame(rafRef.current);
      void audioContextRef.current?.suspend().catch(() => undefined);
      releaseAwake();
    } else if (paused && recorder.state === "paused") {
      startAtRef.current = Date.now();
      recorder.resume();
      setPaused(false);
      void ensureWakeLock();
      void audioContextRef.current?.resume().catch(() => undefined);
      cancelAnimationFrame(rafRef.current);
      requestAnimationFrame(() => samplerRef.current());
    }
  };

  useEffect(() => {
    if (mode !== "recording" || paused) return;
    const timer = window.setInterval(() => {
      const now = Date.now();
      elapsedRef.current += Math.max(0, now - startAtRef.current) / 1000;
      startAtRef.current = now;
      setElapsed(elapsedRef.current);
    }, 500);
    return () => window.clearInterval(timer);
  }, [mode, paused]);

  useEffect(
    () => () => {
      cancelAnimationFrame(rafRef.current);
      void snoreDetectorRef.current?.stop().catch(() => undefined);
      snoreDetectorRef.current = null;
      streamRef.current?.getTracks().forEach((track) => track.stop());
      if (recorderRef.current && recorderRef.current.state !== "inactive")
        recorderRef.current.stop();
      void audioContextRef.current?.close().catch(() => undefined);
      if (wakeLockRef.current)
        void wakeLockRef.current.release().catch(() => undefined);
      if (sleepLockRef.current && isTauri())
        void invoke("allow_system_sleep").catch(() => undefined);
      if (previousUrlRef.current) URL.revokeObjectURL(previousUrlRef.current);
    },
    [],
  );

  const pauseAudioPlayback = () => {
    if (audioRef.current) {
      audioRef.current.pause();
      audioRef.current.removeAttribute("src");
      audioRef.current.load();
    }
    if (previousUrlRef.current) URL.revokeObjectURL(previousUrlRef.current);
    previousUrlRef.current = null;
    setPlayerUrl(null);
    setSelectedNight(null);
  };

  const openNight = async (night: Recording) => {
    if (selectedNightRef.current) pauseAudioPlayback();
    setSelectedNight(night);
    try {
      const result = await exportRecording(night.id);
      const url = URL.createObjectURL(result.blob);
      previousUrlRef.current = url;
      setPlayerUrl(url);
    } catch {
      setNotice({
        text: "Аудиозапись не удалось открыть. Возможно, она была удалена из хранилища браузера.",
        tone: "error",
      });
    }
  };

  const downloadNight = async (night: Recording) => {
    try {
      const result = await exportRecording(night.id);
      if (!result.blob.size) {
        setNotice({
          text: "В этой записи нет сохранённых аудиофрагментов.",
          tone: "warning",
        });
        return;
      }
      const ext = result.blob.type.includes("ogg")
        ? "ogg"
        : result.blob.type.includes("mp4")
          ? "m4a"
          : "webm";
      const url = URL.createObjectURL(result.blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = `xrapa-net-${new Date(night.startedAt).toISOString().slice(0, 10)}.${ext}`;
      link.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
      setNotice({
        text: "Аудиофайл скачан в папку загрузок.",
        tone: "success",
      });
    } catch {
      setNotice({ text: "Не получилось скачать запись.", tone: "error" });
    }
  };

  const exportJournalBackup = () => {
    const backup = {
      format: "xrapa.net-local-backup",
      version: 2,
      exportedAt: new Date().toISOString(),
      profile: settings.profile,
      alarm: settings.alarm,
      recordings: recordings.map((recording) => ({
        recording,
        journal: journals[recording.id] ?? null,
      })),
      audioFiles:
        "Audio files are separate; download them individually from the night history.",
    };
    const blob = new Blob([JSON.stringify(backup, null, 2)], {
      type: "application/json",
    });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `xrapa-net-diary-${new Date().toISOString().slice(0, 10)}.json`;
    link.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
    setNotice({
      text: "Файл профиля и дневника скачан. Он может содержать личные и медицинские сведения; храните его безопасно. Аудиозаписи скачиваются отдельно из истории ночей.",
      tone: "success",
    });
  };

  const exportNightReport = () => {
    if (!filteredRecordings.length) return;
    const csv = buildNightReportCsv(filteredRecordings, journals);
    const url = URL.createObjectURL(
      new Blob([csv], { type: "text/csv;charset=utf-8" }),
    );
    const link = document.createElement("a");
    link.href = url;
    link.download = `xrapa-net-night-report-${new Date().toISOString().slice(0, 10)}.csv`;
    link.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
    setNotice({
      text: `CSV-отчёт скачан (${filteredRecordings.length} записей). В нём нет аудио и текста личных заметок.`,
      tone: "success",
    });
  };

  const deleteNight = async (night: Recording) => {
    if (
      !window.confirm(
        `Безвозвратно удалить запись за ${dateLong(night.startedAt)} и заметку к ней?`,
      )
    )
      return;
    await removeRecording(night.id);
    await refresh();
    if (selectedNight?.id === night.id) pauseAudioPlayback();
    setNotice({
      text: "Запись и заметка удалены с этого устройства.",
      tone: "success",
    });
  };

  const saveNightJournal = async (journal: NightJournal) => {
    await saveJournal({ ...journal, updatedAt: Date.now() });
    await refresh();
    setJournalNight(null);
    setNotice({
      text: "Заметка сохранена только на этом устройстве.",
      tone: "success",
    });
  };

  const storagePercent = storage.quota
    ? Math.min(100, (storage.used / storage.quota) * 100)
    : 0;
  const todayLabel = new Intl.DateTimeFormat("ru-RU", {
    weekday: "long",
    day: "numeric",
    month: "long",
  }).format(now);

  const renderSidebar = () => (
    <>
      <a
        className="brand"
        href="#home"
        onClick={(event) => {
          event.preventDefault();
          setPage("overview");
        }}
      >
        <span className="brand-mark">
          <Moon size={19} fill="currentColor" />
        </span>
        <span className="brand-text">
          храпа<span>нет</span>
          <small>xrapa.net</small>
        </span>
      </a>
      <div className="workspace">
        <span className="workspace-label">МОЁ ПРОСТРАНСТВО</span>
        <span className="workspace-tag">
          <span className="online-dot" /> Локальный профиль{" "}
          <ChevronDown size={13} />
        </span>
      </div>
      <nav className="side-nav" aria-label="Основная навигация">
        {navItems.map((item, index) => {
          const previous = navItems[index - 1];
          const Icon = item.icon;
          return (
            <div key={item.id}>
              {(!previous || previous.group !== item.group) && (
                <div className="nav-section-label">{item.group}</div>
              )}
              <button
                className={`nav-link ${page === item.id ? "active" : ""} ${item.id === "record" ? "record-nav" : ""}`}
                onClick={() => {
                  setPage(item.id);
                  setMobileMenu(false);
                }}
              >
                <Icon size={17} strokeWidth={1.8} />
                <span>{item.label}</span>
                {item.id === "nights" && (
                  <span className="nav-count">{recordings.length}</span>
                )}
                {item.id === "record" && mode === "recording" && (
                  <span className="nav-live" />
                )}
              </button>
            </div>
          );
        })}
      </nav>
      <div className="sidebar-bottom">
        <div className="privacy-card">
          <div className="privacy-icon">
            <ShieldCheck size={16} />
          </div>
          <div>
            <b>Ваши записи — ваши</b>
            <p>Аудио хранится локально. Без аккаунта и облака.</p>
          </div>
        </div>
        <button className="profile-row" onClick={() => setPage("settings")}>
          <div className="avatar">Я</div>
          <span>
            <b>Личный профиль</b>
            <small>Только на этом устройстве</small>
          </span>
          <MoreHorizontal size={17} className="profile-more" />
        </button>
        <div className="sidebar-foot">
          ХрапаНет <span>·</span> 0.1.0 beta
        </div>
      </div>
    </>
  );

  const renderRecordCard = (compact = false) => (
    <section
      className={`record-card ${mode === "recording" ? "is-recording" : ""} ${compact ? "compact" : ""}`}
    >
      <div className="record-card-top">
        <div className="record-title">
          <span
            className={`record-status ${mode === "recording" ? "is-live" : ""}`}
          />
          {mode === "recording"
            ? paused
              ? "ЗАПИСЬ НА ПАУЗЕ"
              : "ИДЁТ ЗАПИСЬ"
            : mode === "saving"
              ? "СОХРАНЯЕМ"
              : mode === "preparing"
                ? "ГОТОВИМ ЗАПИСЬ"
                : "ЗАПИСЬ НОЧИ"}
        </div>
        <div className="local-pill">
          <LockKeyhole size={12} /> НА ЭТОМ УСТРОЙСТВЕ
        </div>
      </div>
      <div className="record-main">
        <div
          className={`record-visual ${mode === "recording" ? "active" : ""}`}
        >
          <div className="visual-orbit orbit-one" />
          <div className="visual-orbit orbit-two" />
          <div className="visual-core">
            <Moon size={34} fill="currentColor" strokeWidth={1.4} />
          </div>
          {mode === "recording" && (
            <div
              className="sound-ripple"
              style={{
                transform: `scale(${1 + level * 0.18})`,
                opacity: 0.25 + level * 0.65,
              }}
            />
          )}
        </div>
        <div className="record-state">
          {mode === "saving"
            ? "Бережно сохраняем фрагменты"
            : mode === "preparing"
              ? "Проверяем микрофон и готовим локальный анализ"
              : mode === "recording"
                ? paused
                  ? "Запись приостановлена"
                  : "Ночь под наблюдением"
                : "Готовы ко сну?"}
        </div>
        <div
          className={`record-clock ${mode === "recording" ? "clock-live" : ""}`}
        >
          {elapsedLabel(elapsed)}
        </div>
        <div className="record-support">
          {mode === "recording"
            ? paused
              ? "Время паузы не попадёт в длительность"
              : "Запись и анализ звука идут локально"
            : mode === "saving"
              ? "Подождите завершения сохранения"
              : mode === "preparing"
                ? "Подготовка занимает несколько секунд; аудио не отправляется"
                : "Положите устройство рядом с кроватью"}
        </div>
        {mode === "recording" && (
          <>
            <div className="record-meter">
              <span>ЗВУК КОМНАТЫ</span>
              <div className="meter-line">
                <i style={{ width: `${Math.max(2, level * 100)}%` }} />
              </div>
              <b>{level > 0.04 ? "ЕСТЬ ЗВУК" : "ТИШИНА"}</b>
            </div>
            <p className="snore-live-count" aria-live="polite">
              Отмечено предполагаемых эпизодов: {snoreEventCount}
            </p>
          </>
        )}
        <div className="record-buttons">
          {mode === "recording" ? (
            <>
              <button className="button-pause" onClick={togglePause}>
                {paused ? (
                  <Play size={16} fill="currentColor" />
                ) : (
                  <Pause size={16} fill="currentColor" />
                )}
                {paused ? "Продолжить" : "Пауза"}
              </button>
              <button className="button-stop" onClick={stopRecording}>
                <Square size={14} fill="currentColor" /> Завершить ночь
              </button>
            </>
          ) : (
            <button
              className="button-primary"
              onClick={() => {
                setAlarmStartIntent(true);
                setShowAlarmPanel(true);
              }}
              disabled={mode === "saving" || mode === "preparing"}
            >
              <AudioLines size={18} />
              {mode === "saving"
                ? "Сохраняем…"
                : mode === "preparing"
                  ? "Подготовка…"
                  : "Начать запись"}
              <span>↗</span>
            </button>
          )}
        </div>
        <button
          type="button"
          className="record-alarm-shortcut"
          onClick={() => setShowAlarmPanel(true)}
        >
          <Clock3 size={15} />
          <span>
            <b>
              {settings.alarm.enabled
                ? `Будильник включён · ${settings.alarm.time}`
                : firstEnabledExtraAlarm
                  ? `${firstEnabledExtraAlarm.label} включён · ${firstEnabledExtraAlarm.time}`
                  : "Выбрать будильник"}
            </b>
            <small>Время подъёма, отхода ко сну и дни повтора</small>
          </span>
          <ChevronRight size={15} />
        </button>
        {mode === "idle" && !isTauri() && !secureContext && (
          <p className="secure-hint">
            <TriangleAlert size={13} /> Для доступа к микрофону нужен HTTPS или
            localhost.
          </p>
        )}
      </div>
      <div className="record-foot">
        <span>
          <ShieldCheck size={14} /> Звук не отправляется в интернет
        </span>
        <span className="encoding-note">
          {mode === "recording"
            ? "ЗАПИСЬ АКТИВНА"
            : `${audioFormat} · ~${Math.round(settings.bitrate / 1000)} КБИТ/С`}
        </span>
      </div>
    </section>
  );

  const renderOverview = () => (
    <>
      <div className="welcome-row">
        <div>
          <div className="eyebrow">
            <span /> ВАША ЛИЧНАЯ СТУДИЯ СНА
          </div>
          <h1>
            {greeting}
            <i>.</i>
          </h1>
          <p className="welcome-sub">
            {todayLabel}. Маленький шаг к спокойной ночи начинается здесь.
          </p>
        </div>
        <div className="welcome-actions">
          <div className="today-date">
            <small>СЕГОДНЯ</small>
            <b>
              {new Intl.DateTimeFormat("ru-RU", { day: "2-digit" }).format(now)}
            </b>
            <span>
              {new Intl.DateTimeFormat("ru-RU", { month: "short" }).format(now)}
            </span>
          </div>
        </div>
      </div>
      <div className="overview-grid">
        <div className="overview-primary">
          {renderRecordCard()}
          <button
            type="button"
            className="overview-alarm-card"
            onClick={() => setShowAlarmPanel(true)}
          >
            <span className="overview-alarm-icon">
              <BellRing size={20} />
            </span>
            <span className="overview-alarm-copy">
              <b>
                {settings.alarm.enabled
                  ? `Подъём в ${settings.alarm.time}`
                  : firstEnabledExtraAlarm
                    ? `${firstEnabledExtraAlarm.label}: ${firstEnabledExtraAlarm.time}`
                    : "Настроить будильник"}
              </b>
              <small>
                {settings.alarm.enabled
                  ? `Отбой в ${settings.alarm.bedtime || "23:00"} · дни повтора настроены`
                  : firstEnabledExtraAlarm
                    ? `Отбой в ${firstEnabledExtraAlarm.bedtime} · ${settings.alarm.extraSchedules?.filter((schedule) => schedule.enabled).length ?? 0} расписаний активно`
                    : "Время, дни повтора, звук и режим засыпания"}
              </small>
            </span>
            <ChevronRight size={18} />
          </button>
          <div className="week-card">
            <div className="card-heading">
              <div>
                <h2>Ваш ритм</h2>
                <p>Записанные ночи за последние 7 дней</p>
              </div>
              <button className="link-button" onClick={() => setPage("trends")}>
                Вся динамика <ChevronRight size={14} />
              </button>
            </div>
            <WeekBars recordings={recordings} now={now} />
          </div>
        </div>
        <div className="overview-aside">
          <div className="stat-card featured-stat">
            <div className="stat-icon">
              <Moon size={17} />
            </div>
            <span>ЗАПИСЕЙ</span>
            <b>
              {recordings.length}
              <small>
                {" "}
                {plural(recordings.length, "ночь", "ночи", "ночей")}
              </small>
            </b>
            <div className="stat-foot">
              {recordings.length
                ? "Ваша история сна растёт"
                : "Первая ночь начнёт вашу историю"}
            </div>
          </div>
          <div className="stat-card">
            <div className="stat-icon sage">
              <Clock3 size={16} />
            </div>
            <span>СРЕДНЯЯ ДЛИТЕЛЬНОСТЬ</span>
            <b>
              {averageDuration ? (
                <>
                  {(averageDuration / 3600).toFixed(1)}
                  <small> ч</small>
                </>
              ) : (
                "—"
              )}
            </b>
            <div className="stat-foot">По завершённым записям</div>
          </div>
          <div className="aside-tip">
            <div className="tip-head">
              <Sparkles size={15} /> МЯГКАЯ ПОДСКАЗКА
            </div>
            <p>
              {recordings.length
                ? "Заполняйте дневник привычек: так со временем будет легче замечать личные закономерности."
                : "Поставьте Mac или телефон на тумбочку, подключите к питанию и начните запись перед сном."}
            </p>
            <button
              onClick={() =>
                setPage(recordings.length ? "journal" : "settings")
              }
            >
              {recordings.length ? "Открыть дневник" : "Настроить микрофон"}
              <ArrowLeft size={13} />
            </button>
          </div>
          <div className="privacy-mini">
            <ShieldCheck size={15} />
            <span>
              <b>Приватность — по умолчанию</b>
              <small>Никакой передачи аудио в облако</small>
            </span>
          </div>
        </div>
      </div>
      <section className="recent-section">
        <div className="section-heading">
          <div>
            <h2>Последние ночи</h2>
            <p>История записей на этом устройстве</p>
          </div>
          {recordings.length > 0 && (
            <button
              className="outline-button"
              onClick={() => setPage("nights")}
            >
              Вся история <ChevronRight size={14} />
            </button>
          )}
        </div>
        {recordings.length ? (
          <NightList
            recordings={recordings.slice(0, 3)}
            journals={journals}
            onOpen={openNight}
            onJournal={(night) => setJournalNight(night)}
            onDelete={deleteNight}
          />
        ) : (
          <EmptyNights onStart={() => setPage("record")} />
        )}
      </section>
      <AppFooter persistent={persistent} />{" "}
    </>
  );

  const renderRecordPage = () => (
    <>
      <PageHeading
        eyebrow="ТИШИНА. МЫ СЛУШАЕМ."
        title="Запись ночи"
        subtitle="Вся ночь сохраняется на вашем устройстве. Её можно прослушать утром."
      />
      {isEmbeddedPreview && (
        <div className="notice-disclaimer" role="note">
          <TriangleAlert size={16} />
          <p>
            Preview открыт внутри Arena. Встроенное окно может блокировать
            микрофон.
            <button
              type="button"
              className="text-action"
              onClick={() =>
                window.open(
                  window.location.href,
                  "_blank",
                  "noopener,noreferrer",
                )
              }
            >
              Открыть приложение в отдельной вкладке
            </button>
          </p>
        </div>
      )}
      {renderRecordCard()}
      <section
        className="settings-card evening-checklist"
        aria-labelledby="evening-title"
      >
        <div className="settings-heading">
          <div className="settings-icon">
            <Moon size={18} />
          </div>
          <div>
            <h2 id="evening-title">Перед сном</h2>
            <p>
              Отметьте вечерние факторы — они сохранятся вместе с этой ночью и
              помогут сравнивать наблюдения.
            </p>
          </div>
        </div>
        <div className="evening-factor-list">
          {(
            [
              ["alcohol", "Алкоголь"],
              ["nicotine", "Никотин / курение"],
              ["caffeine", "Кофеин"],
              ["lateMeal", "Поздний ужин"],
              ["eveningExercise", "Интенсивный спорт вечером"],
              ["congestion", "Заложенность носа"],
            ] as const
          ).map(([key, label]) => (
            <button
              key={key}
              type="button"
              className={`journal-flag ${eveningContext[key] ? "checked" : ""}`}
              aria-pressed={eveningContext[key]}
              onClick={() =>
                setEveningContext((current) => ({
                  ...current,
                  [key]: !current[key],
                }))
              }
            >
              {eveningContext[key] ? <Check size={14} /> : <Plus size={14} />}
              {label}
            </button>
          ))}
        </div>
        <p className="journal-privacy">
          Это личные отметки, не медицинские рекомендации. Не меняйте
          назначенные лекарства по подсказкам приложения.
        </p>
        <button
          className="outline-button"
          onClick={() => setShowBedtimeScene(true)}
        >
          <Sparkles size={14} /> Открыть спокойный экран
        </button>
      </section>
      <div className="before-record-grid">
        <div className="surface-card">
          <div className="surface-icon">
            <ShieldCheck size={18} />
          </div>
          <h3>Приватно и без интернета</h3>
          <p>
            Аудио сохраняется на этом устройстве частями по 10 секунд. Мы не
            отправляем звук в облако.
          </p>
        </div>
        <div className="surface-card">
          <div className="surface-icon gold">
            <Sun size={18} />
          </div>
          <h3>Подготовьте устройство</h3>
          <p>
            Положите его на тумбочку и подключите к питанию. Mac не уснёт во
            время записи.
          </p>
        </div>
      </div>
      <div className="notice-disclaimer">
        <Info size={16} />
        <p>
          <b>Важно</b> — пока приложение открыто, не закрывайте вкладку браузера
          и не выключайте компьютер. Веб-браузер не может гарантировать запись
          при закрытой вкладке.
        </p>
      </div>
      <AppFooter persistent={persistent} />
    </>
  );

  const renderNights = () => (
    <>
      <PageHeading
        eyebrow="ВАША ИСТОРИЯ"
        title="Ночи"
        subtitle="Ищите записи и выгружайте локальный отчёт — без передачи аудио."
        actions={
          <button
            className="button-primary small"
            onClick={() => setPage("record")}
          >
            <Plus size={16} /> Новая запись
          </button>
        }
      />
      {recordings.length ? (
        <>
          <section className="history-tools" aria-label="Фильтры истории">
            <label className="history-filter history-search">
              <span>Поиск по дате или заметке</span>
              <div className="history-search-field">
                <Search size={16} aria-hidden="true" />
                <input
                  type="search"
                  value={historySearch}
                  onChange={(event) => setHistorySearch(event.target.value)}
                  placeholder="Например, «понедельник»"
                />
              </div>
            </label>
            <label className="history-filter">
              <span>Период</span>
              <select
                value={historyRange}
                onChange={(event) => setHistoryRange(event.target.value)}
              >
                <option value="all">За всё время</option>
                <option value="7">Последние 7 дней</option>
                <option value="30">Последние 30 дней</option>
                <option value="90">Последние 90 дней</option>
              </select>
            </label>
            <label className="history-filter">
              <span>Состояние записи</span>
              <select
                value={historyStatus}
                onChange={(event) =>
                  setHistoryStatus(event.target.value as HistoryStatus)
                }
              >
                <option value="all">Любое состояние</option>
                <option value="ready">Аудио сохранено</option>
                <option value="interrupted">Восстановленные</option>
                <option value="recording">В процессе</option>
              </select>
            </label>
            <button
              className="button-primary small history-export"
              onClick={exportNightReport}
              disabled={!filteredRecordings.length}
              title="Экспорт метаданных и агрегированного уровня сигнала, без аудио и текста заметок"
            >
              <Download size={15} /> CSV · {filteredRecordings.length}
            </button>
            <button
              className="outline-button history-reset"
              onClick={() => {
                setHistorySearch("");
                setHistoryRange("all");
                setHistoryStatus("all");
              }}
              disabled={
                !historySearch &&
                historyRange === "all" &&
                historyStatus === "all"
              }
            >
              Сбросить
            </button>
          </section>
          <p className="history-count" aria-live="polite">
            Показано {filteredRecordings.length} из {recordings.length}. Отчёт
            включает только метаданные, флаги дневника и уровень сигнала — не
            аудио или текст заметок.
          </p>
          {filteredRecordings.length ? (
            <>
              <div className="history-summary">
                <div>
                  <span>НАЙДЕНО НОЧЕЙ</span>
                  <b>{filteredRecordings.length}</b>
                </div>
                <div>
                  <span>РАЗМЕР АУДИО</span>
                  <b>
                    {audioSize(
                      filteredRecordings.reduce(
                        (sum, item) => sum + item.size,
                        0,
                      ),
                    )}
                  </b>
                </div>
                <div>
                  <span>ВРЕМЯ СОХРАНЁННЫХ ЗАПИСЕЙ</span>
                  <b>
                    {filteredRecordedSeconds
                      ? `${(filteredRecordedSeconds / 3600).toFixed(1)} ч`
                      : "—"}
                  </b>
                </div>
              </div>
              <NightList
                recordings={filteredRecordings}
                journals={journals}
                onOpen={openNight}
                onJournal={(night) => setJournalNight(night)}
                onDelete={deleteNight}
              />
            </>
          ) : (
            <div className="history-no-results">
              <b>По этим фильтрам записей нет</b>
              <span>Измените запрос или вернитесь ко всей истории.</span>
              <button
                className="outline-button"
                onClick={() => {
                  setHistorySearch("");
                  setHistoryRange("all");
                  setHistoryStatus("all");
                }}
              >
                Показать все ночи
              </button>
            </div>
          )}
          <div className="analysis-note">
            <Info size={15} />
            <span>
              <b>Храп не распознаётся.</b> Приложение показывает только
              длительность записи и акустический уровень микрофона. Эти данные
              не подтверждают храп или апноэ.
            </span>
          </div>
        </>
      ) : (
        <EmptyNights onStart={() => setPage("record")} />
      )}
      <AppFooter persistent={persistent} />
    </>
  );

  const renderTrends = () => (
    <>
      <PageHeading
        eyebrow="ВАШИ ДАННЫЕ"
        title="Динамика"
        subtitle="Прозрачная картина записей — без выдуманных диагнозов."
      />
      {recordings.length ? (
        <>
          <div className="trend-stats">
            <StatCard
              icon={<Moon size={17} />}
              label="Ночей записано"
              value={String(recordings.length)}
              hint="Все ночи в этом профиле"
            />
            <StatCard
              icon={<Clock3 size={17} />}
              label="Средняя длина"
              value={
                averageDuration
                  ? `${(averageDuration / 3600).toFixed(1)} ч`
                  : "—"
              }
              hint="Только завершённые записи"
            />
            <StatCard
              icon={<Activity size={17} />}
              label="Время в записи"
              value={`${totalRecordedHours.toFixed(1)} ч`}
              hint="Это не оценка качества сна"
            />
          </div>
          <div className="trend-card">
            <div className="card-heading">
              <div>
                <h2>Последние 14 дней</h2>
                <p>Продолжительность записи по ночам</p>
              </div>
              <span className="legend-label">
                <i /> ЧАСЫ ЗАПИСИ
              </span>
            </div>
            <WeekBars recordings={recordings} now={now} days={14} />
          </div>
          <div className="trend-card sound-trend">
            <div className="card-heading">
              <div>
                <h2>Активность звука</h2>
                <p>Средний уровень сигнала микрофона во время записи</p>
              </div>
              <span className="signal-legend">
                <i /> УРОВЕНЬ СИГНАЛА
              </span>
            </div>
            <SoundTrend recordings={recordings.slice(0, 7)} />
          </div>
          <div className="analysis-note">
            <Info size={15} />
            <span>
              Графики отражают наличие и длительность записей, а не стадии сна.
              Уровень сигнала зависит от микрофона и расстояния до него — он не
              подтверждает храп.
            </span>
          </div>
        </>
      ) : (
        <EmptyNights onStart={() => setPage("record")} />
      )}
      <AppFooter persistent={persistent} />
    </>
  );

  const renderJournal = () => (
    <>
      <PageHeading
        eyebrow="КОНТЕКСТ ДЛЯ СЕБЯ"
        title="Дневник привычек"
        subtitle="Отмечайте детали вечера, чтобы со временем замечать возможные закономерности."
      />
      {recordings.length ? (
        <>
          <div className="journal-intro">
            <div className="journal-intro-icon">
              <BookOpen size={20} />
            </div>
            <div>
              <b>Наблюдения — не медицинские выводы</b>
              <p>
                Дневник помогает вспомнить контекст. Сам по себе он не
                доказывает, что привычка влияет на храп.
              </p>
            </div>
          </div>
          <div className="journal-list">
            {recordings.map((night) => (
              <article className="journal-row" key={night.id}>
                <div className="night-date-icon">
                  <Moon size={18} />
                </div>
                <div className="journal-night-label">
                  <b>{dateLong(night.startedAt)}</b>
                  <span>
                    {elapsedLabel(night.duration)}{" "}
                    {night.status === "interrupted"
                      ? "· восстановленная запись"
                      : "· запись сохранена"}
                  </span>
                </div>
                <div className="journal-summary">
                  {journals[night.id] ? (
                    <JournalTags journal={journals[night.id]} />
                  ) : (
                    <span className="journal-empty">Ещё нет заметок</span>
                  )}
                </div>
                <button
                  className="outline-button journal-edit"
                  onClick={() => setJournalNight(night)}
                >
                  {journals[night.id] ? "Изменить" : "Добавить заметку"}
                  <ChevronRight size={14} />
                </button>
              </article>
            ))}
          </div>
        </>
      ) : (
        <EmptyNights onStart={() => setPage("record")} />
      )}
      <AppFooter persistent={persistent} />
    </>
  );

  const renderSettings = () => (
    <>
      <PageHeading
        eyebrow="ВАШЕ УСТРОЙСТВО"
        title="Настройки"
        subtitle="Управляйте микрофоном, хранением и своими данными."
      />
      <div className="settings-layout">
        <div className="settings-main">
          <section className="settings-card profile-settings">
            <div className="settings-heading">
              <div className="settings-icon">
                <Activity size={18} />
              </div>
              <div>
                <h2>Локальный профиль</h2>
                <p>
                  Необязательные сведения для личного контекста. Они не
                  устанавливают диагноз.
                </p>
              </div>
            </div>
            <div className="settings-control">
              <label htmlFor="profile-name">Имя или обращение</label>
              <input
                id="profile-name"
                placeholder="Например, Алексей"
                value={settings.profile.name}
                maxLength={80}
                autoComplete="name"
                onChange={(event) =>
                  setSettings({
                    ...settings,
                    profile: { ...settings.profile, name: event.target.value },
                  })
                }
              />
            </div>
            <div className="profile-grid">
              <label className="settings-control" htmlFor="profile-birth">
                Дата рождения
                <input
                  id="profile-birth"
                  type="date"
                  value={settings.profile.birthDate}
                  onChange={(event) =>
                    setSettings({
                      ...settings,
                      profile: {
                        ...settings.profile,
                        birthDate: event.target.value,
                      },
                    })
                  }
                />
              </label>
              <label className="settings-control" htmlFor="profile-sex">
                Пол (необязательно)
                <select
                  id="profile-sex"
                  value={settings.profile.sex}
                  onChange={(event) =>
                    setSettings({
                      ...settings,
                      profile: {
                        ...settings.profile,
                        sex: event.target.value as UserProfile["sex"],
                      },
                    })
                  }
                >
                  <option value="unspecified">Не указывать</option>
                  <option value="female">Женский</option>
                  <option value="male">Мужской</option>
                </select>
              </label>
              <label className="settings-control" htmlFor="profile-weight">
                Вес, кг (необязательно)
                <input
                  id="profile-weight"
                  type="number"
                  min="1"
                  max="500"
                  step="0.1"
                  placeholder="Например, 70"
                  value={settings.profile.weightKg ?? ""}
                  onChange={(event) =>
                    setSettings({
                      ...settings,
                      profile: {
                        ...settings.profile,
                        weightKg: event.target.value
                          ? Number(event.target.value)
                          : null,
                      },
                    })
                  }
                />
              </label>
              <label className="settings-control" htmlFor="profile-height">
                Рост, см (необязательно)
                <input
                  id="profile-height"
                  type="number"
                  min="50"
                  max="250"
                  step="0.5"
                  placeholder="Например, 175"
                  value={settings.profile.heightCm ?? ""}
                  onChange={(event) =>
                    setSettings({
                      ...settings,
                      profile: {
                        ...settings.profile,
                        heightCm: event.target.value
                          ? Number(event.target.value)
                          : null,
                      },
                    })
                  }
                />
              </label>
            </div>
            <div className="settings-control">
              <label htmlFor="profile-conditions">
                Диагнозы, уже поставленные врачом (необязательно)
              </label>
              <textarea
                id="profile-conditions"
                rows={3}
                maxLength={1000}
                value={settings.profile.knownConditions}
                placeholder="Только то, чем вы хотите поделиться для личной справки. Приложение не определяет заболевания и не подбирает лечение."
                onChange={(event) =>
                  setSettings({
                    ...settings,
                    profile: {
                      ...settings.profile,
                      knownConditions: event.target.value,
                    },
                  })
                }
              />
            </div>
            <p className="profile-metric">
              {profileAge === null
                ? "Для расчёта взрослого ИМТ укажите дату рождения. Расчёт не является диагнозом и не оценивает риск апноэ."
                : profileAge < 18
                  ? "ИМТ для взрослых здесь не рассчитывается. Для детей и подростков используют возрастные медицинские нормативы."
                  : profileBmi === null
                    ? "ИМТ появится после заполнения роста и веса. Это ориентировочный расчёт, не диагноз и не оценка апноэ."
                    : `Расчётный взрослый ИМТ: ${profileBmi.toFixed(1)}. Это ориентир, не диагноз и не оценка апноэ.`}
            </p>
            <button
              className={`button-primary small save-settings ${settingsSaveState === "saved" ? "is-saved" : ""}`}
              disabled={settingsSaveState === "saving"}
              onClick={() => void saveProfile(settings.profile)}
            >
              <Check size={15} />
              {settingsSaveState === "saved"
                ? "Профиль сохранён"
                : "Сохранить профиль"}
            </button>
          </section>
          <section className="settings-card">
            <div className="settings-heading">
              <div className="settings-icon">
                <Mic size={18} />
              </div>
              <div>
                <h2>Микрофон</h2>
                <p>Выберите источник записи и проверьте разрешения.</p>
              </div>
            </div>
            <div className="settings-control">
              <label htmlFor="mic-choice">Устройство ввода</label>
              <div className="select-wrap">
                <select
                  id="mic-choice"
                  value={settings.deviceId}
                  onChange={(event) =>
                    setSettings({ ...settings, deviceId: event.target.value })
                  }
                >
                  <option value="">Микрофон по умолчанию</option>
                  {devices.map((device) => (
                    <option key={device.deviceId} value={device.deviceId}>
                      {device.label}
                    </option>
                  ))}
                </select>
                <ChevronDown size={14} />
              </div>
            </div>
            <MicrophoneTest
              deviceId={settings.deviceId}
              disabled={mode !== "idle"}
              onNotice={setNotice}
            />
            <div className="settings-control quality-control">
              <label htmlFor="bitrate">Качество аудио</label>
              <div className="select-wrap">
                <select
                  id="bitrate"
                  value={settings.bitrate}
                  onChange={(event) =>
                    setSettings({
                      ...settings,
                      bitrate: Number(event.target.value),
                    })
                  }
                >
                  <option value={16000}>Экономное · 16 кбит/с</option>
                  <option value={20000}>Сбалансированное · 20 кбит/с</option>
                  <option value={32000}>Высокое · 32 кбит/с</option>
                </select>
                <ChevronDown size={14} />
              </div>
              <small>
                Ориентировочно{" "}
                {((settings.bitrate * 3600) / 8 / 1_000_000).toFixed(1)} МБ за 1
                час. Реальный размер зависит от браузера и кодека.
              </small>
            </div>
            <button
              className={`button-primary small save-settings ${settingsSaveState === "saved" ? "is-saved" : ""}`}
              disabled={settingsSaveState === "saving"}
              onClick={() => void persistSettings(settings)}
              aria-live="polite"
            >
              {settingsSaveState === "saving" ? (
                <Activity size={15} />
              ) : settingsSaveState === "error" ? (
                <TriangleAlert size={15} />
              ) : (
                <Check size={15} />
              )}
              {settingsSaveState === "saving"
                ? "Сохраняем…"
                : settingsSaveState === "saved"
                  ? "Настройки сохранены"
                  : settingsSaveState === "error"
                    ? "Повторить сохранение"
                    : "Сохранить настройки"}
            </button>
          </section>
          <section className="settings-card">
            <div className="settings-heading">
              <div className="settings-icon">
                <Sun size={18} />
              </div>
              <div>
                <h2>Во время записи</h2>
                <p>ХрапаНет старается не дать устройству уснуть.</p>
              </div>
            </div>
            <ToggleRow
              title="Не давать устройству уснуть"
              detail={
                isTauri()
                  ? "Приложение Mac предотвращает системный сон"
                  : "Браузер использует Screen Wake Lock, если он доступен"
              }
              checked={settings.keepAwake}
              onChange={(value) =>
                void persistSettings({ ...settings, keepAwake: value })
              }
            />
          </section>
          <section className="settings-card storage-settings">
            <div className="settings-heading">
              <div className="settings-icon">
                <LockKeyhole size={18} />
              </div>
              <div>
                <h2>Хранилище устройства</h2>
                <p>Звук хранится локально в профиле браузера.</p>
              </div>
            </div>
            <div className="storage-meter">
              <div>
                <b>{audioSize(storage.used)}</b>
                <span>
                  {storage.quota
                    ? `из ${audioSize(storage.quota)}`
                    : "использовано браузером"}
                </span>
              </div>
              <i>
                <span style={{ width: `${storagePercent}%` }} />
              </i>
              <small>
                {persistent === true
                  ? "Браузер старается не удалять это хранилище автоматически."
                  : persistent === false
                    ? "Браузер может очистить локальные данные. Регулярно скачивайте важные записи."
                    : "Статус резервирования браузером неизвестен."}
              </small>
            </div>
            <button
              className={`outline-button ${persistent === true ? "is-saved" : ""}`}
              disabled={persistentRequesting}
              aria-live="polite"
              onClick={async () => {
                setPersistentRequesting(true);
                try {
                  if (isTauri()) {
                    setNotice({
                      text: "Записи хранятся в локальном профиле приложения Mac, но само приложение их не шифрует. Для защиты включите FileVault в настройках macOS и храните резервную копию отдельно.",
                      tone: "info",
                    });
                    return;
                  }
                  const value = await requestPersistentStorage();
                  setPersistent(value);
                  setNotice({
                    text: value
                      ? "Браузер будет стараться сохранять локальные данные. Это не шифрование: скачивайте резервные копии."
                      : "Браузер не поддержал постоянное хранение. Скачивайте важные записи и резервные копии.",
                    tone: value ? "success" : "warning",
                  });
                } catch {
                  setNotice({
                    text: "Не удалось проверить защиту хранилища. Записи всё равно остаются локальными.",
                    tone: "warning",
                  });
                } finally {
                  setPersistentRequesting(false);
                }
              }}
            >
              <ShieldCheck size={14} />{" "}
              {persistentRequesting
                ? "Проверяем…"
                : persistent === true
                  ? "Постоянное хранение включено"
                  : isTauri()
                    ? "Как защитить данные на Mac"
                    : "Защитить локальные данные"}
            </button>
          </section>
          <section className="settings-card data-settings">
            <div className="settings-heading">
              <div className="settings-icon">
                <ArrowDownToLine size={18} />
              </div>
              <div>
                <h2>Экспорт и удаление</h2>
                <p>Заберите данные или очистите локальное хранилище.</p>
              </div>
            </div>
            <div className="data-actions">
              <button
                className="outline-button"
                onClick={() => setPage("nights")}
              >
                <Download size={14} /> Скачать аудиозапись
              </button>
              <button className="outline-button" onClick={exportJournalBackup}>
                <FileText size={14} /> Скачать дневник (.json)
              </button>
              <button
                className="danger-button"
                disabled={mode !== "idle"}
                title={
                  mode !== "idle"
                    ? "Сначала завершите текущую запись"
                    : undefined
                }
                onClick={async () => {
                  if (
                    mode !== "idle" ||
                    !window.confirm(
                      "Удалить все аудиозаписи, дневник и настройки микрофона с этого устройства без возможности восстановления? Сначала скачайте нужные данные.",
                    )
                  )
                    return;
                  try {
                    pauseAudioPlayback();
                    await clearAllData();
                    setSettings(DEFAULT_SETTINGS);
                    setSetupRequired(true);
                    setPage("overview");
                    setHistorySearch("");
                    setHistoryRange("all");
                    setHistoryStatus("all");
                    await refresh();
                    setNotice({
                      text: "Все записи, заметки и настройки удалены с этого устройства.",
                      tone: "success",
                    });
                  } catch {
                    setNotice({
                      text: "Не удалось полностью очистить хранилище. Попробуйте ещё раз.",
                      tone: "error",
                    });
                  }
                }}
              >
                <Trash2 size={14} /> Удалить все данные
              </button>
            </div>
          </section>
        </div>
        <aside className="settings-aside">
          <div className="security-card">
            <div className="security-visual">
              <ShieldCheck size={30} />
            </div>
            <span>ЛОКАЛЬНАЯ ПРИВАТНОСТЬ</span>
            <h3>Ваш сон остаётся вашим</h3>
            <p>
              Аудио, заметки и настройки не отправляются на сервер. У приложения
              нет аккаунта и облака.
            </p>
            <ul>
              <li>
                <CheckCircle2 size={14} /> Без регистрации
              </li>
              <li>
                <CheckCircle2 size={14} /> Без аналитических трекеров
              </li>
              <li>
                <CheckCircle2 size={14} /> Удаление в любой момент
              </li>
            </ul>
          </div>
          <div className="warning-card">
            <TriangleAlert size={16} />
            <p>
              <b>Сделайте резервную копию.</b> Очистка данных браузера или смена
              устройства может безвозвратно удалить записи.
            </p>
          </div>
        </aside>
      </div>
    </>
  );

  const titles: Record<Page, string> = {
    overview: "Сегодня",
    record: "Запись ночи",
    nights: "История",
    trends: "Динамика",
    journal: "Дневник",
    settings: "Настройки",
  };
  return (
    <main className="app-shell" id="home">
      <aside className={`sidebar ${mobileMenu ? "sidebar-open" : ""}`}>
        {renderSidebar()}
      </aside>
      <div className="main-area">
        <header className="topbar">
          <button
            className="mobile-menu"
            onClick={() => setMobileMenu(!mobileMenu)}
            aria-label="Открыть меню"
          >
            <Menu size={19} />
          </button>
          <div className="breadcrumb">
            Моё пространство <span>/</span> <b>{titles[page]}</b>
          </div>
          <div className="topbar-right">
            <span className="privacy-chip">
              <span /> ЛОКАЛЬНОЕ ХРАНЕНИЕ
            </span>
            <span className="top-date">
              <Sun size={14} />
              {todayLabel}
            </span>
            <button
              className="icon-button"
              aria-label="О справке"
              onClick={() =>
                setNotice({
                  text: "ХрапаНет записывает звук и запускает экспериментальный локальный детектор похожих на храп событий. Он может ошибаться, не определяет апноэ и не заменяет консультацию врача.",
                  tone: "info",
                })
              }
            >
              <CircleHelp size={17} />
            </button>
          </div>
        </header>
        <div className="page-content">
          {notice && (
            <div className={`notice notice-${notice.tone}`} role="status">
              <span>
                {notice.tone === "error" ? (
                  <TriangleAlert size={16} />
                ) : notice.tone === "success" ? (
                  <CheckCircle2 size={16} />
                ) : (
                  <Info size={16} />
                )}
                {notice.text}
              </span>
              <button
                aria-label="Закрыть уведомление"
                onClick={() => setNotice(null)}
              >
                <X size={16} />
              </button>
            </div>
          )}
          {page === "overview" && renderOverview()}
          {page === "record" && renderRecordPage()}
          {page === "nights" && renderNights()}
          {page === "trends" && renderTrends()}
          {page === "journal" && renderJournal()}
          {page === "settings" && renderSettings()}
          {settingsLoaded && (
            <AlarmPanel
              key={JSON.stringify(settings.alarm)}
              settings={settings.alarm}
              recordingActive={mode === "recording" && !paused}
              currentLevel={level}
              audioMeterAvailable={audioMeterAvailable}
              motionSensorStatus={motionSensorStatus}
              motionEvents={motionEvents}
              open={showAlarmPanel}
              startAfterSave={alarmStartIntent}
              onClose={() => {
                setShowAlarmPanel(false);
                setAlarmStartIntent(false);
              }}
              onStartRecording={() => {
                setShowAlarmPanel(false);
                setAlarmStartIntent(false);
                void startRecording();
              }}
              onAlarmStart={() => {
                if (mode === "recording") void stopRecording();
              }}
              onSave={(alarm) => persistSettings({ ...settings, alarm })}
            />
          )}
          {page === "settings" && <AppFooter persistent={persistent} />}
        </div>
      </div>
      {setupRequired && (
        <ProfileSetupDialog
          initial={settings.profile}
          onSave={saveProfile}
          onSkip={skipProfileSetup}
        />
      )}
      {showBedtimeScene && (
        <BedtimeScene
          onClose={() => setShowBedtimeScene(false)}
          onStartRecording={startRecording}
        />
      )}
      {mobileMenu && (
        <button
          aria-label="Закрыть меню"
          className="mobile-backdrop"
          onClick={() => setMobileMenu(false)}
        />
      )}
      {selectedNight && (
        <NightDetail
          night={selectedNight}
          url={playerUrl}
          audioRef={audioRef}
          onClose={pauseAudioPlayback}
          onDownload={() => downloadNight(selectedNight)}
          onJournal={() => {
            setJournalNight(selectedNight);
            pauseAudioPlayback();
          }}
        />
      )}
      {journalNight && (
        <JournalEditor
          night={journalNight}
          initial={journals[journalNight.id] ?? blankJournal(journalNight.id)}
          onClose={() => setJournalNight(null)}
          onSave={saveNightJournal}
        />
      )}
    </main>
  );
}

function ProfileSetupDialog({
  initial,
  onSave,
  onSkip,
}: {
  initial: UserProfile;
  onSave: (profile: UserProfile) => void;
  onSkip: () => void;
}) {
  const [profile, setProfile] = useState(initial);
  const update = <K extends keyof UserProfile>(key: K, value: UserProfile[K]) =>
    setProfile((current) => ({ ...current, [key]: value }));
  return (
    <div className="modal-backdrop profile-onboarding-backdrop">
      <section
        className="journal-modal profile-onboarding"
        role="dialog"
        aria-modal="true"
        aria-labelledby="profile-onboarding-title"
      >
        <div className="modal-top">
          <div>
            <span className="modal-kicker">ТОЛЬКО НА ЭТОМ УСТРОЙСТВЕ</span>
            <h2 id="profile-onboarding-title">Настроить профиль</h2>
            <p>
              Заполните только те поля, которыми хотите поделиться с
              приложением.
            </p>
          </div>
        </div>
        <div className="journal-fields">
          <label>
            Имя или обращение
            <input
              autoComplete="name"
              maxLength={80}
              placeholder="Например, Алексей"
              value={profile.name}
              onChange={(event) => update("name", event.target.value)}
            />
          </label>
          <label>
            Дата рождения
            <input
              type="date"
              value={profile.birthDate}
              onChange={(event) => update("birthDate", event.target.value)}
            />
          </label>
          <label>
            Пол (необязательно)
            <select
              value={profile.sex}
              onChange={(event) =>
                update("sex", event.target.value as UserProfile["sex"])
              }
            >
              <option value="unspecified">Не указывать</option>
              <option value="female">Женский</option>
              <option value="male">Мужской</option>
            </select>
          </label>
          <div className="profile-grid">
            <label>
              Вес, кг
              <input
                type="number"
                min="1"
                max="500"
                step="0.1"
                placeholder="Например, 70"
                value={profile.weightKg ?? ""}
                onChange={(event) =>
                  update(
                    "weightKg",
                    event.target.value ? Number(event.target.value) : null,
                  )
                }
              />
            </label>
            <label>
              Рост, см
              <input
                type="number"
                min="50"
                max="250"
                step="0.5"
                placeholder="Например, 175"
                value={profile.heightCm ?? ""}
                onChange={(event) =>
                  update(
                    "heightCm",
                    event.target.value ? Number(event.target.value) : null,
                  )
                }
              />
            </label>
          </div>
          <label>
            Диагнозы, уже поставленные врачом (необязательно)
            <textarea
              rows={2}
              maxLength={1000}
              value={profile.knownConditions}
              placeholder="Можно оставить пустым. Приложение не выводит диагнозы из профиля."
              onChange={(event) =>
                update("knownConditions", event.target.value)
              }
            />
          </label>
        </div>
        <p className="journal-privacy">
          ХрапаНет не определяет заболевания и не назначает лечение. Вес, рост и
          дата рождения остаются в локальном профиле; профиль можно пропустить
          или удалить.
        </p>
        <div className="modal-actions">
          <button className="outline-button" onClick={onSkip}>
            Пропустить
          </button>
          <button
            className="button-primary small"
            onClick={() => onSave(profile)}
          >
            <Check size={14} /> Сохранить профиль
          </button>
        </div>
      </section>
    </div>
  );
}

function PageHeading({
  eyebrow,
  title,
  subtitle,
  actions,
}: {
  eyebrow: string;
  title: string;
  subtitle: string;
  actions?: React.ReactNode;
}) {
  return (
    <div className="page-heading">
      <div>
        <div className="eyebrow">
          <span />
          {eyebrow}
        </div>
        <h1>
          {title}
          <i>.</i>
        </h1>
        <p>{subtitle}</p>
      </div>
      {actions && <div className="heading-actions">{actions}</div>}
    </div>
  );
}
function AppFooter({ persistent }: { persistent: boolean | null }) {
  return (
    <footer className="page-footer">
      <span>
        <b>храпанет</b> <i>·</i> xrapa.net <i>·</i> Забота о сне без лишнего
        шума
      </span>
      <span>
        <ShieldCheck size={13} />
        {persistent
          ? "Локальное хранилище защищено"
          : "Приватность — прежде всего"}
      </span>
    </footer>
  );
}
function StatCard({
  icon,
  label,
  value,
  hint,
}: {
  icon: React.ReactNode;
  label: string;
  value: string;
  hint: string;
}) {
  return (
    <div className="trend-stat">
      <div className="trend-stat-icon">{icon}</div>
      <span>{label}</span>
      <b>{value}</b>
      <small>{hint}</small>
    </div>
  );
}
function ToggleRow({
  title,
  detail,
  checked,
  onChange,
}: {
  title: string;
  detail: string;
  checked: boolean;
  onChange: (value: boolean) => void;
}) {
  return (
    <div className="toggle-row">
      <div>
        <b>{title}</b>
        <small>{detail}</small>
      </div>
      <button
        role="switch"
        aria-checked={checked}
        className={`toggle ${checked ? "on" : ""}`}
        onClick={() => onChange(!checked)}
      >
        <i />
      </button>
    </div>
  );
}
function MicrophoneTest({
  deviceId,
  disabled,
  onNotice,
}: {
  deviceId: string;
  disabled: boolean;
  onNotice: (notice: {
    text: string;
    tone: "info" | "success" | "warning" | "error";
  }) => void;
}) {
  const [phase, setPhase] = useState<
    "idle" | "requesting" | "testing" | "done"
  >("idle");
  const [level, setLevel] = useState(0);
  const [message, setMessage] = useState("");
  const streamRef = useRef<MediaStream | null>(null);
  const contextRef = useRef<AudioContext | null>(null);
  const frameRef = useRef(0);
  const timeoutRef = useRef<number | null>(null);
  const generationRef = useRef(0);
  const activeRef = useRef(false);
  const peakRef = useRef(0);

  const cleanup = useCallback(() => {
    cancelAnimationFrame(frameRef.current);
    if (timeoutRef.current !== null) window.clearTimeout(timeoutRef.current);
    timeoutRef.current = null;
    streamRef.current?.getTracks().forEach((track) => track.stop());
    streamRef.current = null;
    void contextRef.current?.close().catch(() => undefined);
    contextRef.current = null;
  }, []);

  const stopTest = useCallback(
    (result?: string) => {
      generationRef.current += 1;
      activeRef.current = false;
      cleanup();
      setLevel(0);
      if (result) {
        setPhase("done");
        setMessage(result);
        onNotice({
          text: result,
          tone: peakRef.current >= 0.02 ? "success" : "warning",
        });
      } else {
        setPhase("idle");
        setMessage("Тест остановлен. Аудио не сохранялось.");
      }
    },
    [cleanup, onNotice],
  );

  useEffect(
    () => () => {
      generationRef.current += 1;
      activeRef.current = false;
      cleanup();
    },
    [cleanup],
  );

  const startTest = async () => {
    if (disabled || activeRef.current) return;
    activeRef.current = true;
    const generation = ++generationRef.current;
    peakRef.current = 0;
    setLevel(0);
    setMessage("");
    setPhase("requesting");
    try {
      if (!navigator.mediaDevices?.getUserMedia)
        throw new Error("Микрофон доступен только на HTTPS или localhost.");
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          ...(deviceId ? { deviceId: { exact: deviceId } } : {}),
          channelCount: 1,
          echoCancellation: false,
          noiseSuppression: false,
          autoGainControl: false,
        },
      });
      if (generationRef.current !== generation) {
        stream.getTracks().forEach((track) => track.stop());
        return;
      }
      streamRef.current = stream;
      const context = new AudioContext();
      contextRef.current = context;
      const analyser = context.createAnalyser();
      analyser.fftSize = 512;
      context.createMediaStreamSource(stream).connect(analyser);
      if (context.state === "suspended") await context.resume();
      if (generationRef.current !== generation) return;

      setPhase("testing");
      const values = new Uint8Array(analyser.frequencyBinCount);
      let lastUiUpdate = 0;
      const tick = () => {
        if (generationRef.current !== generation) return;
        analyser.getByteTimeDomainData(values);
        let sum = 0;
        for (const value of values) {
          const normalized = (value - 128) / 128;
          sum += normalized * normalized;
        }
        const rms = Math.sqrt(sum / values.length);
        peakRef.current = Math.max(peakRef.current, rms);
        const now = performance.now();
        if (now - lastUiUpdate >= 120) {
          setLevel(Math.min(1, rms * 8));
          lastUiUpdate = now;
        }
        frameRef.current = requestAnimationFrame(tick);
      };
      tick();
      timeoutRef.current = window.setTimeout(() => {
        if (generationRef.current !== generation) return;
        const result =
          peakRef.current >= 0.02
            ? "Сигнал микрофона заметен. Это только проверка входа, не анализ храпа."
            : "Сигнал очень тихий. Попробуйте приблизить устройство и проверить уровень снова.";
        stopTest(result);
      }, 5_000);
    } catch (error) {
      if (generationRef.current !== generation) return;
      activeRef.current = false;
      cleanup();
      setPhase("done");
      const text =
        error instanceof DOMException && error.name === "NotAllowedError"
          ? "Нет разрешения на микрофон. Разрешите доступ в настройках браузера или macOS."
          : error instanceof Error
            ? error.message
            : "Не удалось проверить микрофон.";
      setMessage(text);
      onNotice({ text, tone: "error" });
    }
  };

  return (
    <div className="mic-test">
      <button
        className="outline-button"
        onClick={() => (activeRef.current ? stopTest() : void startTest())}
        disabled={disabled}
        aria-label={
          phase === "testing" || phase === "requesting"
            ? "Остановить тест микрофона"
            : "Проверить микрофон без сохранения звука"
        }
        aria-pressed={phase === "testing" || phase === "requesting"}
      >
        <Mic size={15} />
        {phase === "testing"
          ? "Остановить тест"
          : phase === "requesting"
            ? "Отменить запрос"
            : "Проверить микрофон · 5 сек"}
      </button>
      {phase === "testing" && (
        <div
          className="mic-test-meter"
          role="meter"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={Math.round(level * 100)}
          aria-label="Текущий уровень входного сигнала"
        >
          <div className="meter-line">
            <i style={{ width: `${Math.max(2, level * 100)}%` }} />
          </div>
          <span>Проверяем уровень сигнала…</span>
        </div>
      )}
      {message && (
        <p className="mic-test-message" role="status">
          {message}
        </p>
      )}
      <small className="mic-test-privacy">
        Звук используется только для теста и сразу отбрасывается.
      </small>
    </div>
  );
}

function EmptyNights({ onStart }: { onStart: () => void }) {
  return (
    <div className="empty-state">
      <div className="empty-moon">
        <Moon size={27} fill="currentColor" />
      </div>
      <div>
        <b>Ваша история начнётся с первой ночи</b>
        <span>
          Нажмите запись перед сном. Утром здесь будет ваша аудиозапись.
        </span>
      </div>
      <button className="text-action" onClick={onStart}>
        Записать ночь <ChevronRight size={14} />
      </button>
    </div>
  );
}

function NightList({
  recordings,
  journals,
  onOpen,
  onJournal,
  onDelete,
  emptyText,
}: {
  recordings: Recording[];
  journals: Record<string, NightJournal>;
  onOpen: (night: Recording) => void;
  onJournal: (night: Recording) => void;
  onDelete: (night: Recording) => void;
  emptyText?: string;
}) {
  if (!recordings.length)
    return <div className="empty-list">{emptyText ?? "Пока нет записей."}</div>;
  return (
    <div className="night-list">
      {recordings.map((night, index) => (
        <article className="night-row" key={night.id}>
          <button
            className="night-date-icon"
            aria-label="Открыть запись"
            onClick={() => onOpen(night)}
          >
            <Moon size={18} />
          </button>
          <button className="night-info" onClick={() => onOpen(night)}>
            <b>{dateLong(night.startedAt)}</b>
            <span>
              {clock(night.startedAt)} · {elapsedLabel(night.duration)} ·{" "}
              {audioSize(night.size)}
            </span>
          </button>
          <span
            className={`night-status ${night.status === "interrupted" ? "interrupted" : ""}`}
          >
            <i />
            {night.status === "interrupted"
              ? "Восстановлена"
              : night.status === "recording"
                ? "В процессе"
                : "Аудио готово"}
          </span>
          <button
            className="journal-icon-button"
            title="Заметка к ночи"
            onClick={() => onJournal(night)}
          >
            <BookOpen size={15} />
            {journals[night.id] && <i />}
          </button>
          <button
            className="play-button"
            title="Прослушать"
            onClick={() => onOpen(night)}
          >
            <Play size={14} fill="currentColor" />
          </button>
          <button
            className="delete-button"
            title="Удалить запись"
            onClick={() => onDelete(night)}
          >
            <Trash2 size={15} />
          </button>
          <span className="night-index">
            {String(index + 1).padStart(2, "0")}
          </span>
        </article>
      ))}
    </div>
  );
}

function WeekBars({
  recordings,
  now,
  days = 7,
}: {
  recordings: Recording[];
  now: number;
  days?: number;
}) {
  const items = Array.from({ length: days }, (_, index) => {
    const date = new Date(now);
    date.setHours(12, 0, 0, 0);
    date.setDate(date.getDate() - (days - index - 1));
    const start = new Date(date);
    start.setHours(0, 0, 0, 0);
    const end = new Date(start);
    end.setDate(end.getDate() + 1);
    const nights = recordings.filter(
      (night) =>
        night.startedAt >= start.getTime() && night.startedAt < end.getTime(),
    );
    return {
      date,
      duration: nights.reduce((sum, night) => sum + night.duration, 0) / 3600,
      count: nights.length,
    };
  });
  const max = Math.max(8, ...items.map((item) => item.duration));
  return (
    <div
      className={`week-bars ${days > 7 ? "fortnight-bars" : ""}`}
      role="img"
      aria-label={`Записи за последние ${days} дней`}
    >
      <div className="bar-guides">
        <span>8 ч</span>
        <span>4 ч</span>
        <span>0 ч</span>
      </div>
      <div className="bar-columns">
        {items.map((item, index) => (
          <div
            className="bar-column"
            key={index}
            title={`${dateShort(item.date.getTime())}: ${item.duration.toFixed(1)} ч`}
          >
            <div className="bar-track">
              <i
                className={item.count ? "has-recording" : ""}
                style={{
                  height: item.duration
                    ? `${Math.max(4, (item.duration / max) * 100)}%`
                    : "3px",
                }}
              />
            </div>
            <span>
              {days > 7
                ? item.date.getDate()
                : new Intl.DateTimeFormat("ru-RU", { weekday: "short" })
                    .format(item.date)
                    .replace(".", "")}
            </span>
          </div>
        ))}
      </div>
    </div>
  );
}
function SoundTrend({ recordings }: { recordings: Recording[] }) {
  const data = [...recordings].reverse();
  if (!data.some((row) => row.samples.length))
    return (
      <div className="sound-empty">
        <Activity size={18} /> Уровень сигнала начнёт отображаться после первых
        записей.
      </div>
    );
  return (
    <div className="sound-bars">
      {data.map((night) => {
        const avg = night.samples.length
          ? night.samples.reduce((sum, sample) => sum + sample.rms, 0) /
            night.samples.length
          : 0;
        const peak = night.samples.length
          ? Math.max(...night.samples.map((sample) => sample.peak))
          : 0;
        return (
          <div
            key={night.id}
            title={`${dateShort(night.startedAt)}: активность сигнала ${(avg * 100).toFixed(0)}%`}
          >
            <span>
              <i style={{ height: `${Math.max(3, avg * 100)}%` }} />
              <i style={{ height: `${Math.max(3, peak * 60)}%` }} />
            </span>
            <small>{dateShort(night.startedAt)}</small>
          </div>
        );
      })}
    </div>
  );
}
function JournalTags({ journal }: { journal: NightJournal }) {
  const tags = [
    [journal.alcohol, "Алкоголь"],
    [journal.caffeine, "Кофеин"],
    [journal.lateMeal, "Поздний ужин"],
    [journal.congestion, "Насморк"],
    [journal.nicotine, "Никотин"],
    [journal.eveningExercise, "Спорт вечером"],
  ]
    .filter(([active]) => active)
    .map(([, label]) => label);
  return (
    <div className="journal-tags">
      {tags.length ? (
        tags.slice(0, 3).map((tag) => <span key={String(tag)}>{tag}</span>)
      ) : (
        <span className="neutral-tag">Без отметок</span>
      )}
      {journal.note && (
        <span className="note-indicator">
          <FileText size={11} /> Заметка
        </span>
      )}
    </div>
  );
}

function NightDetail({
  night,
  url,
  audioRef,
  onClose,
  onDownload,
  onJournal,
}: {
  night: Recording;
  url: string | null;
  audioRef: React.RefObject<HTMLAudioElement | null>;
  onClose: () => void;
  onDownload: () => void;
  onJournal: () => void;
}) {
  const [playing, setPlaying] = useState(false);
  const [current, setCurrent] = useState(0);
  const [length, setLength] = useState(night.duration);
  const [clipEnd, setClipEnd] = useState<number | null>(null);
  const [playbackError, setPlaybackError] = useState("");
  const [playbackLoading, setPlaybackLoading] = useState(false);
  const metrics = getNightAudioMetrics(night);
  useEffect(() => {
    const audio = audioRef.current;
    if (!url || !audio) return;
    audio.pause();
    audio.src = url;
    audio.load();
  }, [url, audioRef]);

  const waitForAudioMetadata = (audio: HTMLAudioElement) => {
    if (audio.readyState >= 1) return Promise.resolve();
    return new Promise<void>((resolve, reject) => {
      const timeout = window.setTimeout(() => {
        cleanup();
        reject(
          new Error("Не удалось подготовить аудиофайл к воспроизведению."),
        );
      }, 12_000);
      const cleanup = () => {
        window.clearTimeout(timeout);
        audio.removeEventListener("loadedmetadata", ready);
        audio.removeEventListener("error", failed);
      };
      const ready = () => {
        cleanup();
        resolve();
      };
      const failed = () => {
        cleanup();
        reject(new Error("Браузер не смог прочитать аудиофайл этой записи."));
      };
      audio.addEventListener("loadedmetadata", ready, { once: true });
      audio.addEventListener("error", failed, { once: true });
      audio.load();
    });
  };
  const seek = (value: number) => {
    if (audioRef.current) audioRef.current.currentTime = value;
    setCurrent(value);
  };
  const toggle = async () => {
    const audio = audioRef.current;
    if (!audio || !url) return;
    setClipEnd(null);
    setPlaybackError("");
    if (playing) {
      audio.pause();
      return;
    }
    setPlaybackLoading(true);
    try {
      await waitForAudioMetadata(audio);
      await audio.play();
      setPlaying(true);
    } catch (error) {
      setPlaying(false);
      setPlaybackError(
        error instanceof Error
          ? error.message
          : "Не удалось воспроизвести запись. Проверьте звук устройства.",
      );
    } finally {
      setPlaybackLoading(false);
    }
  };
  const playEvent = async (event: SnoreEvent) => {
    const audio = audioRef.current;
    if (!audio || !url) return;
    setPlaybackError("");
    setPlaybackLoading(true);
    try {
      await waitForAudioMetadata(audio);
      const from = Math.max(0, event.startSecond - 2);
      const to = Math.min(audio.duration || length, event.endSecond + 2);
      audio.currentTime = from;
      setCurrent(from);
      setClipEnd(to);
      await audio.play();
      setPlaying(true);
    } catch (error) {
      setPlaying(false);
      setPlaybackError(
        error instanceof Error
          ? error.message
          : "Не удалось воспроизвести фрагмент.",
      );
    } finally {
      setPlaybackLoading(false);
    }
  };
  const fmt = (sec: number) =>
    `${pad(Math.floor(sec / 60))}:${pad(Math.floor(sec % 60))}`;
  return (
    <div
      className="modal-backdrop"
      role="presentation"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <section
        className="night-detail-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="detail-title"
      >
        <div className="modal-top">
          <div>
            <span className="modal-kicker">АУДИОЗАПИСЬ</span>
            <h2 id="detail-title">{dateLong(night.startedAt)}</h2>
          </div>
          <button
            className="modal-close"
            onClick={onClose}
            aria-label="Закрыть"
          >
            <X size={18} />
          </button>
        </div>
        <div className="detail-meta">
          <span>
            <Clock3 size={14} /> {elapsedLabel(night.duration)}
          </span>
          <span>
            <FileAudio2 size={14} /> {audioSize(night.size)}
          </span>
          <span>
            <LockKeyhole size={13} /> Только локально
          </span>
        </div>
        <div
          className="night-metric-grid"
          aria-label="Акустические показатели ночи"
        >
          <div>
            <span>Индекс отмеченного времени (0–100%)</span>
            <b>
              {metrics.candidateSnoreSharePercent === null
                ? "—"
                : `${metrics.candidateSnoreSharePercent.toFixed(2)}%`}
            </b>
          </div>
          <div>
            <span>Метки предполагаемого храпа</span>
            <b>{metrics.eventCount}</b>
          </div>
          <div>
            <span>Метки в час записи</span>
            <b>{metrics.eventsPerHour?.toFixed(1) ?? "—"}</b>
          </div>
          <div>
            <span>Средний уровень входа</span>
            <b>
              {metrics.averageSignalDbfs === null
                ? "—"
                : `${metrics.averageSignalDbfs.toFixed(1)} dBFS`}
            </b>
          </div>
          <div>
            <span>Пиковый уровень входа</span>
            <b>
              {metrics.peakSignalDbfs === null
                ? "—"
                : `${metrics.peakSignalDbfs.toFixed(1)} dBFS`}
            </b>
          </div>
          <div>
            <span>Средний уровень рядом с метками</span>
            <b>
              {metrics.averageCandidateEventDbfs === null
                ? "—"
                : `${metrics.averageCandidateEventDbfs.toFixed(1)} dBFS`}
            </b>
          </div>
          <div>
            <span>Пик рядом с метками</span>
            <b>
              {metrics.peakCandidateEventDbfs === null
                ? "—"
                : `${metrics.peakCandidateEventDbfs.toFixed(1)} dBFS`}
            </b>
          </div>
          <div>
            <span>Суммарная длительность меток</span>
            <b>{metrics.estimatedEventMinutes.toFixed(1)} мин</b>
          </div>
        </div>
        <p className="snore-disclaimer">
          Индекс 0–100% — только доля времени записи, отмеченная моделью как
          предполагаемый храп; это не клиническая шкала и не сопоставимо со
          SnoreLab Score. dBFS — относительный цифровой уровень микрофона, не
          громкость в dB SPL. На него влияют микрофон, расстояние и
          автоматическая регулировка; эти данные не оценивают тяжесть
          заболевания.
        </p>
        <div className="waveform-box">
          <div
            className="waveform"
            role="img"
            aria-label="График уровня сигнала микрофона"
          >
            {Array.from({ length: 76 }, (_, index) => {
              const sample =
                night.samples[Math.floor((index / 76) * night.samples.length)];
              const height = sample
                ? Math.max(
                    4,
                    Math.min(100, sample.rms * 900 + sample.peak * 35),
                  )
                : index % 7 === 0
                  ? 19
                  : 7;
              return (
                <i
                  key={index}
                  className={sample ? "wave-has-data" : "wave-no-data"}
                  style={{ height: `${height}%` }}
                />
              );
            })}
          </div>
          <div className="wave-axis">
            <span>{fmt(current)}</span>
            <span>УРОВЕНЬ СИГНАЛА И ОТМЕТКИ МОДЕЛИ</span>
            <span>{fmt(length)}</span>
          </div>
        </div>
        <section
          className="snore-results"
          aria-label="Предполагаемые звуки храпа"
        >
          <div className="snore-results-heading">
            <div>
              <span className="modal-kicker">ЛОКАЛЬНАЯ МОДЕЛЬ · YAMNET</span>
              <h3>Предполагаемый храп</h3>
            </div>
            <span className="snore-result-count">
              {night.snoreEvents?.length ?? 0}
            </span>
          </div>
          {night.snoreAnalysisCoverage !== undefined && (
            <p className="snore-coverage">
              Обработано окон анализа:{" "}
              {Math.round(night.snoreAnalysisCoverage * 100)}%
            </p>
          )}
          {night.snoreAnalysisStatus === "incomplete" && (
            <p>
              Анализ был неполным. Отметки ниже — только частичные; часть звука
              могла быть пропущена.
            </p>
          )}
          {night.snoreEvents?.length ? (
            <>
              <div
                className="snore-timeline"
                aria-label="Временная шкала предполагаемого храпа"
              >
                {night.snoreEvents.map((event) => {
                  const total = Math.max(length, night.duration, 1);
                  const left = (event.startSecond / total) * 100;
                  const width = Math.max(
                    ((event.endSecond - event.startSecond) / total) * 100,
                    0.2,
                  );
                  return (
                    <button
                      type="button"
                      key={event.id}
                      className="snore-timeline-marker"
                      style={{ left: `${left}%`, width: `${width}%` }}
                      aria-label={`Прослушать предполагаемый эпизод около ${fmt(event.startSecond)}`}
                      title={`Оценка модели ${event.score.toFixed(2)} · ${fmt(event.startSecond)}`}
                      onClick={() => playEvent(event)}
                    />
                  );
                })}
              </div>
              <ol className="snore-event-list">
                {night.snoreEvents.map((event) => (
                  <li key={event.id}>
                    <span>
                      <b>{fmt(event.startSecond)}</b>
                      <small>Оценка модели {event.score.toFixed(2)}</small>
                    </span>
                    <button
                      type="button"
                      disabled={!url || playbackLoading}
                      onClick={() => playEvent(event)}
                      aria-label={`Прослушать фрагмент предполагаемого храпа около ${fmt(event.startSecond)}`}
                    >
                      <Play size={13} fill="currentColor" />
                      {playbackLoading ? "Загрузка…" : "Фрагмент"}
                    </button>
                  </li>
                ))}
              </ol>
            </>
          ) : (
            <p>
              {night.snoreAnalysisStatus === "ready"
                ? "Модель не отметила звуков, похожих на храп. Это не подтверждает их отсутствие."
                : night.snoreAnalysisStatus === "unavailable"
                  ? "Детектор не запустился; эта запись не анализировалась."
                  : night.snoreAnalysisStatus === "incomplete"
                    ? "Анализ был неполным. Метки могут отсутствовать или быть пропущены."
                    : "Для этой записи анализ звуков не выполнялся."}
            </p>
          )}
          <p className="snore-disclaimer">
            YAMNet by Google (Apache 2.0); названия классов AudioSet (CC BY-SA
            4.0). Отметки могут ошибаться: оценка модели — не вероятность и не
            медицинский вывод.
          </p>
          <p className="sleep-safety-note">
            Запись звука не измеряет воздушный поток, движение грудной клетки,
            кислород или REM. Она не может подтвердить или исключить апноэ и не
            подсказывает лечение. При наблюдаемых паузах дыхания, удушье во сне
            или выраженной дневной сонливости обратитесь к врачу/специалисту по
            сну; для диагностики может потребоваться исследование сна.
          </p>
        </section>
        <audio
          ref={audioRef}
          preload="metadata"
          onTimeUpdate={(event) => {
            const time = event.currentTarget.currentTime;
            setCurrent(time);
            if (clipEnd !== null && time >= clipEnd) {
              event.currentTarget.pause();
              setClipEnd(null);
            }
          }}
          onLoadedMetadata={(event) => {
            if (Number.isFinite(event.currentTarget.duration))
              setLength(event.currentTarget.duration);
          }}
          onEnded={() => setPlaying(false)}
          onPlay={() => {
            setPlaybackError("");
            setPlaying(true);
          }}
          onPause={() => setPlaying(false)}
          onError={() => {
            if (url) {
              setPlaying(false);
              setPlaybackError(
                "Не удалось загрузить аудио. Проверьте, что запись полностью сохранена и формат поддерживается браузером.",
              );
            }
          }}
        />
        {playbackLoading && (
          <p className="audio-loading" role="status" aria-live="polite">
            Подготавливаем аудио…
          </p>
        )}
        {playbackError && (
          <p className="audio-playback-error" role="status" aria-live="polite">
            {playbackError}
          </p>
        )}
        {url && (
          <div className="audio-controls">
            <button
              className="audio-toggle"
              onClick={toggle}
              aria-label={playing ? "Пауза" : "Воспроизвести"}
            >
              {playing ? (
                <Pause size={17} fill="currentColor" />
              ) : (
                <Play size={17} fill="currentColor" />
              )}
            </button>
            <input
              aria-label="Позиция воспроизведения"
              type="range"
              min="0"
              max={length || 1}
              step="1"
              value={Math.min(current, length)}
              onChange={(event) => seek(Number(event.target.value))}
              style={
                {
                  "--range-progress": `${length ? (current / length) * 100 : 0}%`,
                } as React.CSSProperties
              }
            />
            <span className="player-time">
              {fmt(current)} / {fmt(length)}
            </span>
          </div>
        )}
        <div className="detail-note">
          <Info size={15} />
          <span>
            Детектор отмечает похожие звуки на основе общей акустической модели.
            Он не определяет апноэ, качество сна или диагноз.
          </span>
        </div>
        <div className="modal-actions">
          <button className="outline-button" onClick={onJournal}>
            <BookOpen size={14} /> Дневник
          </button>
          <button className="button-primary small" onClick={onDownload}>
            <Download size={14} /> Скачать аудио
          </button>
        </div>
      </section>
    </div>
  );
}

function JournalEditor({
  night,
  initial,
  onClose,
  onSave,
}: {
  night: Recording;
  initial: NightJournal;
  onClose: () => void;
  onSave: (journal: NightJournal) => void;
}) {
  const [journal, setJournal] = useState(initial);
  const flag = (
    key:
      | "alcohol"
      | "caffeine"
      | "lateMeal"
      | "congestion"
      | "nicotine"
      | "eveningExercise"
      | "witnessedBreathingPause"
      | "daytimeSleepiness"
      | "morningHeadache",
    label: string,
  ) => (
    <button
      key={key}
      className={`journal-flag ${journal[key] ? "checked" : ""}`}
      onClick={() => setJournal({ ...journal, [key]: !journal[key] })}
    >
      {journal[key] ? <Check size={14} /> : <Plus size={14} />}
      {label}
    </button>
  );
  return (
    <div
      className="modal-backdrop"
      role="presentation"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <section
        className="journal-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="journal-title"
      >
        <div className="modal-top">
          <div>
            <span className="modal-kicker">КОНТЕКСТ ДНЯ</span>
            <h2 id="journal-title">Дневник ночи</h2>
            <p>{dateLong(night.startedAt)}</p>
          </div>
          <button
            className="modal-close"
            onClick={onClose}
            aria-label="Закрыть"
          >
            <X size={18} />
          </button>
        </div>
        <div className="journal-fields">
          <label>
            Что было вечером?
            <span className="journal-flags">
              {flag("alcohol", "Алкоголь")}
              {flag("caffeine", "Кофеин")}
              {flag("lateMeal", "Поздний ужин")}
              {flag("congestion", "Заложенность носа")}
              {flag("nicotine", "Никотин / курение")}
              {flag("eveningExercise", "Интенсивный спорт вечером")}
            </span>
          </label>
          <label>
            Наблюдения для личной заметки / обсуждения с врачом
            <span className="journal-flags">
              {flag("witnessedBreathingPause", "Кто-то замечал паузы дыхания")}
              {flag("daytimeSleepiness", "Сильная дневная сонливость")}
              {flag("morningHeadache", "Головная боль утром")}
            </span>
          </label>
          <p className="sleep-safety-note">
            Эти отметки не подтверждают апноэ и не заменяют обследование. При
            наблюдаемых остановках дыхания, удушье во сне или выраженной дневной
            сонливости обсудите это со специалистом по сну.
          </p>
          <label>
            В какой позе чаще спали?
            <select
              value={journal.position}
              onChange={(event) =>
                setJournal({
                  ...journal,
                  position: event.target.value as NightJournal["position"],
                })
              }
            >
              <option value="unknown">Не знаю</option>
              <option value="side">На боку</option>
              <option value="back">На спине</option>
              <option value="stomach">На животе</option>
            </select>
          </label>
          <label>
            Что пробовали в эту ночь? (необязательно)
            <textarea
              aria-label="Что пробовали в эту ночь"
              value={journal.remedies ?? ""}
              onChange={(event) =>
                setJournal({ ...journal, remedies: event.target.value })
              }
              placeholder="Например: спал на боку, использовал увлажнитель или устройство, назначенное врачом. Это дневник, не рекомендация."
              maxLength={1000}
              rows={2}
            />
          </label>
          <label>
            Насколько отдохнули?{" "}
            <span className="rating-value">
              {
                ["Совсем нет", "Немного", "Средне", "Хорошо", "Отлично"][
                  journal.rested - 1
                ]
              }
            </span>
            <input
              type="range"
              min="1"
              max="5"
              step="1"
              value={journal.rested}
              onChange={(event) =>
                setJournal({ ...journal, rested: Number(event.target.value) })
              }
            />
          </label>
          <label>
            Заметка для себя
            <textarea
              value={journal.note}
              onChange={(event) =>
                setJournal({ ...journal, note: event.target.value })
              }
              placeholder="Как прошёл день? Что хочется запомнить?"
              maxLength={1000}
              rows={3}
            />
          </label>
        </div>
        <p className="journal-privacy">
          <LockKeyhole size={13} /> Заметки хранятся локально и доступны только
          в этом профиле.
        </p>
        <div className="modal-actions">
          <button className="outline-button" onClick={onClose}>
            Отмена
          </button>
          <button
            className="button-primary small"
            onClick={() => onSave(journal)}
          >
            <Check size={14} /> Сохранить заметку
          </button>
        </div>
      </section>
    </div>
  );
}
