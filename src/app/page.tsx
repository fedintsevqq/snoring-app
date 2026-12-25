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
import { listen } from "@tauri-apps/api/event";
import { createAsyncLock } from "@/lib/async-lock";
import { createBoundedWriteQueue } from "@/lib/bounded-write-queue";
import { getDailyMotivationalQuote } from "@/lib/daily-quote";
import { ProfileSetupDialog } from "@/app/profile-setup-dialog";
import { JournalEditor } from "@/app/journal-editor";
import { usesMacNativeServices } from "@/lib/desktop-platform";
import { summarizeAlarmForMcp } from "@/lib/mcp-status";
import { createSingleFlight } from "@/lib/single-flight";
import {
  getClockSnapshot,
  refreshClockSnapshot,
  subscribeClock,
} from "@/lib/clock-store";
import {
  reconcileSettingsAfterSave,
  reconcileStartupSnapshot,
  settingsPatchBetween,
} from "@/lib/settings-sync";
import {
  elapsedAtStop,
  elapsedSegmentSeconds,
  hasLiveAudioTrack,
  requestMicrophoneStream,
  sampleSecondForBucket,
  signalBucketStart,
  shouldRefreshRecordingLease,
  shouldRetryWakeLockRequest,
} from "@/lib/recording-lifecycle";
import {
  appendSamples,
  clearAllData,
  createRecording,
  exportRecording,
  finishRecording,
  getJournal,
  getLocalBackupSnapshot,
  getPersistentStorageStatus,
  getRecording,
  getRecordingAudioPart,
  getRecordingHistory,
  hasRecordingAudio,
  getSettings,
  getStorageEstimate,
  DEFAULT_SETTINGS,
  recoverInterruptedRecordings,
  removeRecording,
  requestPersistentStorage,
  saveJournal,
  savePart,
  saveSettings,
  saveSnoreEvent,
  saveSnoreEventReview,
  saveRespiratoryAcousticEvent,
  saveRecordingBiometrics,
  touchRecording,
  updateSnoreAnalysisStatus,
  type AppSettings,
  type NightAutomationSettings,
  type MorningCheckIn,
  type NightJournal,
  type RemedyUse,
  type SnoreAnalysisInterval,
  SLEEP_DEVICE_OPTIONS,
  type Recording,
  type RespiratoryAcousticEvent,
  type SleepDeviceId,
  type SnoreAnalysisStatus,
  type SnoreEvent,
  type SnoreEventReview,
  type SnoreReviewCandidate,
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
  getPersonalExamples,
  getPersonalLayer,
  resetPersonalExamples,
  savePersonalExample,
  PERSONAL_EMBEDDING_DIMENSIONS,
} from "@/lib/personalization";
import {
  buildMorningSleepReport,
  importBiometricsIntoSession,
} from "@/lib/chronosense";
import {
  ageInYears,
  calculateBmi,
  getNightAudioMetrics,
  getValidSnoreEvents,
  getValidRespiratoryAcousticEvents,
  getValidSoundSamples,
} from "@/lib/sleep-insights";
import {
  journalBackupFileName,
  nightReportFileName,
  recordingAudioFileName,
} from "@/lib/export-names";
import { AlarmPanel, BedtimeScene } from "./sleep-tools";
import { CandidateSoundTrend, SleepDiaryAnalyticsPanel } from "./trend-tools";
import { TrendAnalytics } from "./trend-analytics";
import { PersonalInsightsPanel } from "./personal-insights-panel";
import { RemedyUsePicker } from "./remedy-use-picker";
import { ExperimentsPanel } from "./experiments-panel";
import {
  getExperimentPreferences,
  saveExperimentPreferences,
  type ExperimentPreferences,
} from "@/lib/experiments";
import { PdfReportPanel } from "./pdf-report-panel";
import { BackupPanel } from "./backup-panel";
import { StoragePanel } from "./storage-panel";
import { NightAutomationPanel } from "./night-automation-panel";
import {
  evaluateAutoStop,
  localDayKey,
  nextReminderOccurrence,
  resolveNextAutoStopTarget,
} from "@/lib/auto-stop";
import {
  filterAnalyticsPeriod,
  getPeriodBounds,
  localDateKey as analyticsLocalDateKey,
  type AnalyticsPeriod,
} from "@/lib/analytics-stage9";
import { FeedbackDialog } from "./feedback-tools";
import { MorningReport } from "./morning-report";
import { isTopmostModalEscape, useModalFocus } from "./modal-focus";
import {
  filterRecordingHistory,
  type HistoryRange,
  type HistoryStatus,
} from "@/lib/history-filter";
import { getLatestFinishedRecording } from "@/lib/morning-report";

type Page =
  | "overview"
  | "record"
  | "nights"
  | "trends"
  | "journal"
  | "experiments"
  | "reports"
  | "settings";
type RecordMode = "idle" | "preparing" | "recording" | "saving";
type MicDevice = { deviceId: string; label: string };
const MAX_PENDING_AUDIO_BYTES = 16 * 1024 * 1024;
const MAX_PENDING_MIRROR_BYTES = 16 * 1024 * 1024;
const MAX_PENDING_ANALYSIS_BYTES = 4 * 1024 * 1024;
const MAX_SESSION_SNORE_EVENTS = 2_000;
const MAX_SESSION_RESPIRATORY_EVENTS = 500;
const pad = (value: number) => String(value).padStart(2, "0");
const elapsedLabel = (value: number) =>
  `${pad(Math.floor(Math.max(0, value) / 3600))}:${pad(Math.floor((Math.max(0, value) % 3600) / 60))}:${pad(Math.floor(Math.max(0, value) % 60))}`;
const validDate = (time: number) => {
  const date = new Date(time);
  return Number.isFinite(time) && !Number.isNaN(date.getTime()) ? date : null;
};
const dateLong = (time: number) => {
  const date = validDate(time);
  return date
    ? new Intl.DateTimeFormat("ru-RU", {
        weekday: "long",
        day: "numeric",
        month: "long",
        year: "numeric",
      }).format(date)
    : "Дата неизвестна";
};
const dateShort = (time: number) => {
  const date = validDate(time);
  return date
    ? new Intl.DateTimeFormat("ru-RU", {
        day: "numeric",
        month: "short",
      }).format(date)
    : "—";
};
const localDateKey = (time: number) => {
  const date = validDate(time);
  if (!date) return "undated";
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
};
const clock = (time: number) => {
  const date = validDate(time);
  return date
    ? new Intl.DateTimeFormat("ru-RU", {
        hour: "2-digit",
        minute: "2-digit",
      }).format(date)
    : "—";
};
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
const blankJournal = (recordingId: string): NightJournal => ({
  recordingId,
  factorDataVersion: 1,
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
  {
    id: "experiments",
    label: "Мои эксперименты",
    icon: Sparkles,
    group: "АНАЛИЗ",
  },
  { id: "reports", label: "Отчёт PDF", icon: FileText, group: "АНАЛИЗ" },
  { id: "settings", label: "Настройки", icon: Settings2, group: "ПРИЛОЖЕНИЕ" },
];

function profileHasInvalidValues(profile: UserProfile) {
  return (
    (!!profile.birthDate && ageInYears(profile.birthDate) === null) ||
    (profile.weightKg !== null &&
      (!Number.isFinite(profile.weightKg) ||
        profile.weightKg < 1 ||
        profile.weightKg > 500)) ||
    (profile.heightCm !== null &&
      (!Number.isFinite(profile.heightCm) ||
        profile.heightCm < 50 ||
        profile.heightCm > 250))
  );
}

export default function Home() {
  const macNativeServices = usesMacNativeServices(
    isTauri(),
    typeof navigator === "undefined" ? undefined : navigator.platform,
  );
  const [page, setPage] = useState<Page>("overview");
  const [mobileMenu, setMobileMenu] = useState(false);
  const mobileMenuButtonRef = useRef<HTMLButtonElement>(null);
  const mobileSidebarRef = useRef<HTMLElement>(null);
  const [historySearch, setHistorySearch] = useState("");
  const [historyRange, setHistoryRange] = useState<HistoryRange>("all");
  const [historyStatus, setHistoryStatus] = useState<HistoryStatus>("all");
  const [trendRangeDays, setTrendRangeDays] = useState<7 | 14 | 30 | 90>(14);
  const [trendAnalyticsPeriod, setTrendAnalyticsPeriod] =
    useState<AnalyticsPeriod>({ kind: "days", value: 14 });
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
  const [morningReportRecording, setMorningReportRecording] =
    useState<Recording | null>(null);
  const [morningReportAudioAvailable, setMorningReportAudioAvailable] =
    useState<boolean | null>(null);
  const [settings, setSettings] = useState<AppSettings>(DEFAULT_SETTINGS);
  const [setupRequired, setSetupRequired] = useState(false);
  const [settingsLoaded, setSettingsLoaded] = useState(false);
  const [settingsSaveState, setSettingsSaveState] = useState<
    "idle" | "saving" | "saved" | "error"
  >("idle");
  const [nightAutomationSaveState, setNightAutomationSaveState] = useState<
    "idle" | "saving" | "saved" | "error"
  >("idle");
  const [persistentRequesting, setPersistentRequesting] = useState(false);
  const [recordingMirrorSyncing, setRecordingMirrorSyncing] = useState(false);
  const [eveningDevices, setEveningDevices] = useState<
    SleepDeviceId[] | undefined
  >();
  const [remedyUse, setRemedyUse] = useState<RemedyUse>({
    state: "unknown",
    items: [],
  });
  const [experimentPreferences, setExperimentPreferencesState] =
    useState<ExperimentPreferences>({ remedies: [], lastUsed: [] });
  const [eveningContext, setEveningContext] = useState<
    Pick<
      NightJournal,
      | "alcohol"
      | "caffeine"
      | "lateMeal"
      | "congestion"
      | "nicotine"
      | "eveningExercise"
    >
  >({});
  const [showBedtimeScene, setShowBedtimeScene] = useState(false);
  const [showAlarmPanel, setShowAlarmPanel] = useState(false);
  const [showMacSecurityHelp, setShowMacSecurityHelp] = useState(false);
  const [showFeedback, setShowFeedback] = useState(false);
  const [securitySettingsError, setSecuritySettingsError] = useState("");
  const [alarmStartIntent, setAlarmStartIntent] = useState(false);
  const [devices, setDevices] = useState<MicDevice[]>([]);
  const deviceRefreshRequestRef = useRef(0);
  const [microphoneTestActive, setMicrophoneTestActive] = useState(false);
  const [storage, setStorage] = useState<{
    used: number | null;
    quota: number | null;
  }>({ used: null, quota: null });
  const [persistent, setPersistent] = useState<boolean | null>(null);
  const [notice, setNotice] = useState<{
    text: string;
    tone: "info" | "success" | "warning" | "error";
    download?: { href: string; fileName: string };
  } | null>(null);
  const [selectedNight, setSelectedNight] = useState<Recording | null>(null);
  const [selectedEventTarget, setSelectedEventTarget] = useState<{
    recordingId: string;
    eventId: string;
    mode: "play" | "jump";
  } | null>(null);
  const [playerUrl, setPlayerUrl] = useState<string | null>(null);
  const [journalNight, setJournalNight] = useState<Recording | null>(null);
  const now = useSyncExternalStore(subscribeClock, getClockSnapshot, () => 0);
  useEffect(() => {
    void getExperimentPreferences()
      .then(setExperimentPreferencesState)
      .catch(() => undefined);
  }, []);
  const firstEnabledExtraAlarm = settings.alarm.extraSchedules?.find(
    (schedule) => schedule.enabled,
  );
  const enabledAlarmSchedules = [
    ...(settings.alarm.enabled
      ? [{ label: "Будильник", time: settings.alarm.time }]
      : []),
    ...(settings.alarm.extraSchedules ?? [])
      .filter((schedule) => schedule.enabled)
      .map((schedule) => ({ label: schedule.label, time: schedule.time })),
  ];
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
  const pausedRef = useRef(paused);
  const persistedSettingsRef = useRef(settings);
  const settingsSyncRequestRef = useRef(0);
  const settingsSaveTimerRef = useRef<number | undefined>(undefined);
  const nightAutomationSaveTimerRef = useRef<number | undefined>(undefined);
  const nightAutomationSaveVersionRef = useRef(0);
  const macSecurityDialogRef = useModalFocus<HTMLElement>(showMacSecurityHelp);
  const sleepAssertionLock = useMemo(
    () =>
      createAsyncLock(
        () => invoke("prevent_system_sleep"),
        () => invoke("allow_system_sleep"),
      ),
    [],
  );
  const recorderRef = useRef<MediaRecorder | null>(null);
  const activeRecordingIdRef = useRef<string | null>(null);
  const autoStopTargetRef = useRef<number | null>(null);
  const startRecordingGateRef = useRef(createSingleFlight(false));
  const streamRef = useRef<MediaStream | null>(null);
  const audioContextRef = useRef<AudioContext | null>(null);
  const snoreDetectorRef = useRef<SnoreDetectionSession | null>(null);
  const acousticMotionRef = useRef<AcousticMotionSession | null>(null);
  const keepMotionSensorRef = useRef(false);
  const snoreStopRef = useRef<Promise<void> | null>(null);
  const snoreEventsRef = useRef<SnoreEvent[]>([]);
  const snoreAnalysisIntervalsRef = useRef<SnoreAnalysisInterval[]>([]);
  const snoreReviewCandidatesRef = useRef<SnoreReviewCandidate[]>([]);
  const respiratoryAcousticEventsRef = useRef<RespiratoryAcousticEvent[]>([]);
  const snoreAnalysisStatusRef = useRef<SnoreAnalysisStatus>("unavailable");
  const snoreAnalysisCoverageRef = useRef<number | undefined>(undefined);
  const wakeLockRef = useRef<WakeLockSentinel | null>(null);
  const wakeLockRequestVersionRef = useRef(0);
  const wakeLockPendingRef = useRef<Promise<void> | null>(null);
  const liveLevelRef = useRef(0);
  const rafRef = useRef(0);
  const startAtRef = useRef(0);
  const elapsedRef = useRef(0);
  const chunkNoRef = useRef(0);
  const savedBytesRef = useRef(0);
  const savedDurationRef = useRef(0);
  const writeQueueRef = useRef(
    createBoundedWriteQueue(MAX_PENDING_AUDIO_BYTES),
  );
  const analysisWriteQueueRef = useRef(
    createBoundedWriteQueue(MAX_PENDING_ANALYSIS_BYTES),
  );
  const nativeMirrorSessionRef = useRef<string | null>(null);
  const nativeMirrorWriteQueueRef = useRef(
    createBoundedWriteQueue(MAX_PENDING_MIRROR_BYTES),
  );
  const nativeMirrorFailedRef = useRef(false);
  const audioTrackEndedRef = useRef(false);
  const trackSilenceTimerRef = useRef<number | undefined>(undefined);
  const analysisEventOverflowRef = useRef(false);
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
  const browserDownloadUrlRef = useRef<string | null>(null);
  const browserDownloadCleanupRef = useRef<number | undefined>(undefined);
  const selectedNightRef = useRef<Recording | null>(null);
  const openNightRequestRef = useRef(0);
  const refreshRequestRef = useRef(0);
  const mcpActionRef = useRef<
    (method: string, params: Record<string, unknown>) => Promise<unknown>
  >(async () => ({ error: "App MCP handler is not ready." }));

  useEffect(() => {
    settingsRef.current = settings;
  }, [settings]);

  useEffect(() => {
    pausedRef.current = paused;
  }, [paused]);

  useEffect(() => {
    if (!showMacSecurityHelp) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (isTopmostModalEscape(event, macSecurityDialogRef.current))
        setShowMacSecurityHelp(false);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [macSecurityDialogRef, showMacSecurityHelp]);

  const closeMobileMenu = useCallback(() => {
    if (mobileMenu) mobileMenuButtonRef.current?.focus();
    setMobileMenu(false);
  }, [mobileMenu]);

  useEffect(() => {
    if (!mobileMenu) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") closeMobileMenu();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [closeMobileMenu, mobileMenu]);

  useEffect(() => {
    if (!mobileMenu) return;
    const sidebar = mobileSidebarRef.current;
    if (!sidebar) return;
    const focusables = () =>
      Array.from(
        sidebar.querySelectorAll<HTMLElement>(
          'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
        ),
      ).filter(
        (element) =>
          !element.matches(":disabled") &&
          !element.closest('[hidden], [inert], [aria-hidden="true"]'),
      );
    const elements = focusables();
    (elements[0] ?? sidebar).focus();
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Tab") return;
      const current = focusables();
      if (!current.length) {
        event.preventDefault();
        sidebar.focus();
        return;
      }
      const first = current[0];
      const last = current[current.length - 1];
      const focusIsOutside = !sidebar.contains(document.activeElement);
      if (
        event.shiftKey &&
        (focusIsOutside || document.activeElement === first)
      ) {
        event.preventDefault();
        last.focus();
      } else if (
        !event.shiftKey &&
        (focusIsOutside || document.activeElement === last)
      ) {
        event.preventDefault();
        first.focus();
      }
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [mobileMenu]);

  const refresh = useCallback(async () => {
    const requestId = ++refreshRequestRef.current;
    try {
      const [history, estimate] = await Promise.all([
        getRecordingHistory(),
        getStorageEstimate().catch(() => ({ used: null, quota: null })),
      ]);
      const rows = history.recordings;
      const nextJournals = history.journals;
      if (requestId !== refreshRequestRef.current) return;
      const openNight = selectedNightRef.current;
      if (openNight && !rows.some((row) => row.id === openNight.id)) {
        openNightRequestRef.current += 1;
        selectedNightRef.current = null;
        if (audioRef.current) {
          audioRef.current.pause();
          audioRef.current.removeAttribute("src");
          audioRef.current.load();
        }
        if (previousUrlRef.current) URL.revokeObjectURL(previousUrlRef.current);
        previousUrlRef.current = null;
        setPlayerUrl(null);
        setSelectedNight(null);
        setNotice({
          text: "Эта запись была удалена в другой вкладке. Окно прослушивания закрыто.",
          tone: "info",
        });
      }
      setRecordings(rows);
      setStorage(estimate);
      setJournals(nextJournals);
    } catch (error) {
      if (requestId !== refreshRequestRef.current) return;
      setNotice({
        text:
          error instanceof Error
            ? error.message
            : "Не удалось прочитать локальное хранилище.",
        tone: "error",
      });
    }
  }, []);

  const latestReportCandidate = useMemo(
    () => getLatestFinishedRecording(recordings),
    [recordings],
  );
  useEffect(() => {
    if (!latestReportCandidate) return;
    let active = true;
    void Promise.all([
      getRecording(latestReportCandidate.id),
      hasRecordingAudio(latestReportCandidate.id),
    ]).then(
      ([recording, audioAvailable]) => {
        if (!active) return;
        setMorningReportRecording(recording ?? latestReportCandidate);
        setMorningReportAudioAvailable(audioAvailable);
      },
      () => {
        if (!active) return;
        setMorningReportRecording(latestReportCandidate);
        setMorningReportAudioAvailable(null);
      },
    );
    return () => {
      active = false;
    };
  }, [latestReportCandidate]);

  const refreshSettingsWhenForegrounded = useCallback(async () => {
    if (document.visibilityState !== "visible") return;
    const hasLocalChanges = () =>
      Object.keys(
        settingsPatchBetween(persistedSettingsRef.current, settingsRef.current),
      ).length > 0;
    if (hasLocalChanges()) return;
    const requestId = ++settingsSyncRequestRef.current;
    try {
      const latest = await getSettings();
      if (requestId !== settingsSyncRequestRef.current || hasLocalChanges())
        return;
      persistedSettingsRef.current = latest;
      settingsRef.current = latest;
      setSettings(latest);
      setSetupRequired(!latest.profile.setupComplete);
    } catch {
      // Keep the last valid local settings if another tab is temporarily writing.
    }
  }, []);

  useEffect(() => {
    const refreshWhenForegrounded = () => {
      if (document.visibilityState === "visible") {
        refreshClockSnapshot();
        void refresh();
        void refreshSettingsWhenForegrounded();
      }
    };
    window.addEventListener("focus", refreshWhenForegrounded);
    document.addEventListener("visibilitychange", refreshWhenForegrounded);
    return () => {
      window.removeEventListener("focus", refreshWhenForegrounded);
      document.removeEventListener("visibilitychange", refreshWhenForegrounded);
    };
  }, [refresh, refreshSettingsWhenForegrounded]);

  const refreshDevices = useCallback(async () => {
    const mediaDevices = navigator.mediaDevices;
    if (!mediaDevices?.enumerateDevices) return;
    const requestId = ++deviceRefreshRequestRef.current;
    const found = (await mediaDevices.enumerateDevices())
      .filter((device) => device.kind === "audioinput")
      .map((device, index) => ({
        deviceId: device.deviceId,
        label: device.label || `Микрофон ${index + 1}`,
      }));
    if (requestId !== deviceRefreshRequestRef.current) return;
    setDevices(found);
  }, []);

  useEffect(() => {
    const mediaDevices = navigator.mediaDevices;
    if (!mediaDevices?.addEventListener) return;
    const onDeviceChange = () => {
      void refreshDevices().catch(() => undefined);
    };
    mediaDevices.addEventListener("devicechange", onDeviceChange);
    return () =>
      mediaDevices.removeEventListener("devicechange", onDeviceChange);
  }, [refreshDevices]);

  useEffect(() => {
    let live = true;
    void (async () => {
      const startupSettingsRevision = settingsSyncRequestRef.current;
      const [storedSettings, interrupted] = await Promise.all([
        getSettings(),
        recoverInterruptedRecordings(),
      ]);
      const currentSettings = await reconcileStartupSnapshot(
        storedSettings,
        startupSettingsRevision,
        () => settingsSyncRequestRef.current,
        getSettings,
      );
      if (!live) return;
      settingsRef.current = currentSettings;
      persistedSettingsRef.current = currentSettings;
      setSettings(currentSettings);
      setSettingsLoaded(true);
      setSetupRequired(!currentSettings.profile.setupComplete);
      void refreshDevices().catch(() => undefined);
      await refresh();
      if (interrupted.length)
        setNotice({
          text: `После перезапуска найден${interrupted.length === 1 ? "а незавершённая запись" : "ы незавершённые записи"}. Сохранённые фрагменты восстановлены — их можно прослушать или скачать.`,
          tone: "warning",
        });
      setPersistent(isTauri() ? null : await getPersistentStorageStatus());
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
  }, [refresh, refreshDevices]);

  useEffect(() => {
    let live = true;
    let recoveryRunning = false;
    const timer = window.setInterval(() => {
      const activeId = activeRecordingIdRef.current;
      const recorderState = recorderRef.current?.state;
      if (activeId && shouldRefreshRecordingLease(mode, recorderState)) {
        void touchRecording(activeId).catch(() => undefined);
        return;
      }
      if (recoveryRunning) return;
      recoveryRunning = true;
      void recoverInterruptedRecordings()
        .then((recovered) => {
          if (!live || !recovered.length) return;
          void refresh();
          setNotice({
            text: `После перезапуска найден${recovered.length === 1 ? "а незавершённая запись" : "ы незавершённые записи"}. Сохранённые фрагменты восстановлены — их можно прослушать или скачать.`,
            tone: "warning",
          });
        })
        .catch(() => undefined)
        .finally(() => {
          recoveryRunning = false;
        });
    }, 15_000);
    return () => {
      live = false;
      window.clearInterval(timer);
    };
  }, [mode, refresh]);

  useEffect(() => {
    selectedNightRef.current = selectedNight;
  }, [selectedNight]);

  const totalRecordedHours = useMemo(
    () =>
      recordings
        .filter((row) => row.status !== "recording" && row.duration > 0)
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
  const filteredRecordings = useMemo(
    () =>
      filterRecordingHistory(recordings, journals, {
        search: historySearch,
        range: historyRange,
        status: historyStatus,
        now,
      }),
    [historyRange, historySearch, historyStatus, journals, now, recordings],
  );
  const filteredRecordedSeconds = filteredRecordings.reduce(
    (sum, item) => sum + (item.status !== "recording" ? item.duration : 0),
    0,
  );

  const currentHour = new Date(now).getHours();
  const profileAge = ageInYears(settings.profile.birthDate, new Date(now));
  const invalidSettingsProfile = profileHasInvalidValues(settings.profile);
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
  const dailyQuote = getDailyMotivationalQuote(
    localDateKey(now),
    settings.profile,
  );

  const ensureWakeLock = useCallback(async () => {
    if (
      !settings.keepAwake ||
      pausedRef.current ||
      document.visibilityState !== "visible" ||
      !activeRecordingIdRef.current ||
      recorderRef.current?.state === "inactive"
    )
      return;
    if (macNativeServices) {
      try {
        await sleepAssertionLock.setWanted(true);
        return;
      } catch {
        setNotice({
          text: "Не удалось удержать компьютер бодрствующим. Подключите питание и проверьте настройки энергосбережения.",
          tone: "warning",
        });
      }
    }
    if (
      !("wakeLock" in navigator) ||
      wakeLockRef.current ||
      wakeLockPendingRef.current
    )
      return;

    const requestVersion = ++wakeLockRequestVersionRef.current;
    const pending = (async () => {
      try {
        const sentinel = await navigator.wakeLock.request("screen");
        const stillNeeded =
          requestVersion === wakeLockRequestVersionRef.current &&
          settingsRef.current.keepAwake &&
          !pausedRef.current &&
          document.visibilityState === "visible" &&
          Boolean(activeRecordingIdRef.current) &&
          recorderRef.current?.state !== "inactive";
        if (!stillNeeded) {
          await sentinel.release().catch(() => undefined);
          return;
        }
        wakeLockRef.current = sentinel;
        sentinel.addEventListener("release", () => {
          if (wakeLockRef.current === sentinel) wakeLockRef.current = null;
        });
      } catch {
        if (
          requestVersion === wakeLockRequestVersionRef.current &&
          settingsRef.current.keepAwake
        )
          setNotice({
            text: "Браузер не смог удержать экран включённым. Во время записи не закрывайте вкладку и подключите устройство к питанию.",
            tone: "warning",
          });
      }
    })();
    wakeLockPendingRef.current = pending;
    try {
      await pending;
    } finally {
      if (wakeLockPendingRef.current === pending)
        wakeLockPendingRef.current = null;
      if (
        shouldRetryWakeLockRequest(
          requestVersion,
          wakeLockRequestVersionRef.current,
          settingsRef.current.keepAwake,
          pausedRef.current,
          document.visibilityState === "visible",
          Boolean(activeRecordingIdRef.current),
          recorderRef.current?.state,
        )
      )
        window.setTimeout(() => void ensureWakeLock(), 0);
    }
  }, [macNativeServices, settings.keepAwake, sleepAssertionLock]);

  useEffect(() => {
    if (mode === "recording" && !paused && settings.keepAwake)
      void ensureWakeLock();
  }, [ensureWakeLock, mode, paused, settings.keepAwake]);

  useEffect(() => {
    const onVisibility = () => {
      if (document.visibilityState !== "visible" || mode !== "recording")
        return;
      if (settings.keepAwake) void ensureWakeLock();
      if (!paused && audioContextRef.current?.state === "suspended")
        void audioContextRef.current.resume().catch(() => undefined);
      if (!paused && recorderRef.current?.state === "recording") {
        window.clearTimeout(rafRef.current);
        samplerRef.current();
      }
    };
    document.addEventListener("visibilitychange", onVisibility);
    return () => document.removeEventListener("visibilitychange", onVisibility);
  }, [ensureWakeLock, mode, paused, settings.keepAwake]);

  const persistSettings = async (
    next: AppSettings,
    includeProfile = false,
    showNotice = true,
  ) => {
    if (!settingsLoaded) {
      if (showNotice)
        setNotice({
          text: "Подождите, пока загрузятся настройки перед сохранением.",
          tone: "info",
        });
      return false;
    }
    if (includeProfile && profileHasInvalidValues(next.profile)) {
      if (showNotice)
        setNotice({
          text: "Исправьте ошибки профиля перед сохранением.",
          tone: "error",
        });
      return false;
    }
    if (settingsSaveTimerRef.current !== undefined) {
      window.clearTimeout(settingsSaveTimerRef.current);
      settingsSaveTimerRef.current = undefined;
    }
    setSettingsSaveState("saving");
    const persistedBeforeSave = persistedSettingsRef.current;
    try {
      const patch = settingsPatchBetween(persistedBeforeSave, next);
      if (!includeProfile) delete patch.profile;
      const savedSettings = await saveSettings(patch);
      persistedSettingsRef.current = savedSettings;
      const visibleSettings = reconcileSettingsAfterSave(
        savedSettings,
        next,
        settingsRef.current,
        includeProfile,
        persistedBeforeSave,
      );
      settingsRef.current = visibleSettings;
      setSettings(visibleSettings);
      if (savedSettings.keepAwake && mode === "recording" && !paused)
        void ensureWakeLock();
      const hasUnsavedDraft =
        Object.keys(settingsPatchBetween(savedSettings, visibleSettings))
          .length > 0;
      setSettingsSaveState(hasUnsavedDraft ? "idle" : "saved");
      if (showNotice)
        setNotice({
          text: hasUnsavedDraft
            ? "Сохранённые настройки записаны. Новые изменения остались в черновике — сохраните их отдельно."
            : "Настройки сохранены на этом устройстве.",
          tone: hasUnsavedDraft ? "info" : "success",
        });
      if (!hasUnsavedDraft)
        settingsSaveTimerRef.current = window.setTimeout(() => {
          settingsSaveTimerRef.current = undefined;
          setSettingsSaveState("idle");
        }, 2_500);
      return true;
    } catch (error) {
      setSettingsSaveState("error");
      if (showNotice)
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

  const updateSettingsDraft = (
    update: (current: AppSettings) => AppSettings,
  ) => {
    const next = update(settingsRef.current);
    settingsRef.current = next;
    setSettings(next);
    setSettingsSaveState("idle");
  };

  const persistNightAutomation = async (version: number) => {
    // Keep this background save scoped to its own section. Other settings may
    // have uncommitted drafts in the shared settings object and must not be
    // persisted merely because night automation changed.
    const persisted = persistedSettingsRef.current;
    const next = {
      ...persisted,
      nightAutomation: settingsRef.current.nightAutomation,
    };
    const saved = await persistSettings(next, false, false);
    if (version === nightAutomationSaveVersionRef.current)
      setNightAutomationSaveState(saved ? "saved" : "error");
  };

  const updateNightAutomation = (value: NightAutomationSettings) => {
    const next = { ...settingsRef.current, nightAutomation: value };
    updateSettingsDraft(() => next);
    setNightAutomationSaveState("saving");
    if (nightAutomationSaveTimerRef.current !== undefined)
      window.clearTimeout(nightAutomationSaveTimerRef.current);
    const version = ++nightAutomationSaveVersionRef.current;
    nightAutomationSaveTimerRef.current = window.setTimeout(() => {
      nightAutomationSaveTimerRef.current = undefined;
      void persistNightAutomation(version);
    }, 450);
  };

  const retryNightAutomationSave = () => {
    if (nightAutomationSaveTimerRef.current !== undefined) {
      window.clearTimeout(nightAutomationSaveTimerRef.current);
      nightAutomationSaveTimerRef.current = undefined;
    }
    const version = ++nightAutomationSaveVersionRef.current;
    setNightAutomationSaveState("saving");
    void persistNightAutomation(version);
  };

  const saveProfile = async (profile: UserProfile) => {
    const saved = await persistSettings(
      {
        ...settings,
        profile: { ...profile, setupComplete: true },
      },
      true,
    );
    if (saved) setSetupRequired(false);
  };

  const skipProfileSetup = async () => {
    const profile = { ...settings.profile, setupComplete: true };
    if (profile.birthDate && ageInYears(profile.birthDate) === null)
      profile.birthDate = "";
    if (
      profile.weightKg !== null &&
      (!Number.isFinite(profile.weightKg) ||
        profile.weightKg < 1 ||
        profile.weightKg > 500)
    )
      profile.weightKg = null;
    if (
      profile.heightCm !== null &&
      (!Number.isFinite(profile.heightCm) ||
        profile.heightCm < 50 ||
        profile.heightCm > 250)
    )
      profile.heightCm = null;
    const saved = await persistSettings({ ...settings, profile }, true);
    if (saved) setSetupRequired(false);
  };

  const startRecordingImpl = async (): Promise<boolean> => {
    if (!settingsLoaded) {
      setNotice({
        text: "Подождите, пока загрузятся настройки и локальные записи.",
        tone: "info",
      });
      return false;
    }
    if (mode !== "idle" || activeRecordingIdRef.current !== null) return false;
    keepMotionSensorRef.current = true;
    setAudioMeterAvailable(false);
    setMotionSensorStatus("unavailable");
    setMotionEvents([]);
    let pendingMeta: Recording | null = null;
    let recorderStartSucceeded = false;
    let usedDefaultMicrophone = false;
    let audioTrackEnded = false;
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
      keepMotionSensorRef.current = false;
      return false;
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
        estimate.quota !== null &&
        estimate.used !== null &&
        estimate.quota - estimate.used < 80 * 1024 * 1024
      ) {
        setMode("idle");
        setNotice({
          text: "На устройстве мало свободного места для ночной записи. Освободите место или удалите старые записи.",
          tone: "error",
        });
        keepMotionSensorRef.current = false;
        return false;
      }
      const audioConstraints: MediaTrackConstraints = {
        channelCount: 1,
        echoCancellation: false,
        noiseSuppression: false,
        autoGainControl: false,
      };
      if (settings.deviceId)
        audioConstraints.deviceId = { exact: settings.deviceId };
      const microphone = await requestMicrophoneStream(
        navigator.mediaDevices,
        settings.deviceId,
        audioConstraints,
      );
      const stream = microphone.stream;
      usedDefaultMicrophone = microphone.usedDefaultMicrophone;
      if (usedDefaultMicrophone) {
        settingsRef.current = { ...settingsRef.current, deviceId: "" };
        setSettings((current) => ({ ...current, deviceId: "" }));
        void saveSettings({ deviceId: "" })
          .then((savedSettings) => {
            if (settingsRef.current.deviceId === "")
              persistedSettingsRef.current = {
                ...persistedSettingsRef.current,
                deviceId: savedSettings.deviceId,
              };
          })
          .catch(() => undefined);
      }
      streamRef.current = stream;
      stream.getAudioTracks().forEach((track) => {
        const stopForUnavailableTrack = () => {
          audioTrackEnded = true;
          audioTrackEndedRef.current = true;
          if (
            recorderRef.current?.state === "recording" ||
            recorderRef.current?.state === "paused"
          ) {
            setNotice({
              text: "Микрофон отключился или перестал передавать звук. Сохраняем уже записанную часть ночи.",
              tone: "warning",
            });
            window.setTimeout(() => stopRecordingRef.current(), 0);
          }
        };
        track.addEventListener("ended", stopForUnavailableTrack, {
          once: true,
        });
        track.addEventListener("mute", () => {
          if (trackSilenceTimerRef.current !== undefined)
            window.clearTimeout(trackSilenceTimerRef.current);
          trackSilenceTimerRef.current = window.setTimeout(() => {
            trackSilenceTimerRef.current = undefined;
            if (track.muted) stopForUnavailableTrack();
          }, 5_000);
        });
        track.addEventListener("unmute", () => {
          if (trackSilenceTimerRef.current !== undefined)
            window.clearTimeout(trackSilenceTimerRef.current);
          trackSilenceTimerRef.current = undefined;
        });
      });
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
      // eslint-disable-next-line react-hooks/purity -- this runs only after an explicit start action.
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
        snoreReviewCandidates: [],
        respiratoryAcousticEvents: [],
      };
      await createRecording(meta);
      activeRecordingIdRef.current = id;
      nativeMirrorSessionRef.current = null;
      nativeMirrorWriteQueueRef.current = createBoundedWriteQueue(
        MAX_PENDING_MIRROR_BYTES,
      );
      nativeMirrorFailedRef.current = false;
      if (macNativeServices) {
        try {
          nativeMirrorSessionRef.current = await invoke<string>(
            "begin_recording_mirror",
            { recordingId: id, mimeType: meta.mimeType },
          );
        } catch {
          setNotice({
            text: "Запись идёт в защищённом хранилище приложения; не удалось создать дополнительную копию в папке Записи.",
            tone: "warning",
          });
        }
      }
      await saveJournal({
        ...blankJournal(id),
        ...eveningContext,
        ...(eveningDevices !== undefined
          ? { devicesUsed: [...eveningDevices] }
          : {}),
        remedyUse,
        updatedAt: startedAt,
      }).catch(() =>
        setNotice({
          text: "Запись началась, но не удалось сохранить вечерние отметки.",
          tone: "warning",
        }),
      );
      if (remedyUse.state === "some" && remedyUse.items.length) {
        void saveExperimentPreferences({
          ...experimentPreferences,
          lastUsed: remedyUse.items,
        })
          .then(setExperimentPreferencesState)
          .catch(() => undefined);
      }
      pendingMeta = meta;
      // eslint-disable-next-line react-hooks/purity -- this runs only after microphone permission and DB setup.
      startAtRef.current = performance.now();
      elapsedRef.current = 0;
      savedBytesRef.current = 0;
      savedDurationRef.current = 0;
      chunkNoRef.current = 0;
      writeQueueRef.current = createBoundedWriteQueue(MAX_PENDING_AUDIO_BYTES);
      analysisWriteQueueRef.current = createBoundedWriteQueue(
        MAX_PENDING_ANALYSIS_BYTES,
      );
      audioTrackEndedRef.current = false;
      analysisEventOverflowRef.current = false;
      writeFailedRef.current = false;
      finalSamplesRef.current = [];
      snoreEventsRef.current = [];
      snoreAnalysisIntervalsRef.current = [];
      snoreReviewCandidatesRef.current = [];
      respiratoryAcousticEventsRef.current = [];
      setSnoreEventCount(0);
      snoreAnalysisStatusRef.current = "unavailable";
      snoreAnalysisCoverageRef.current = undefined;
      snoreDetectorRef.current = null;
      snoreStopRef.current = null;
      sampleBucketRef.current = { at: 0, sum: 0, peak: 0, count: 0 };
      recorder.ondataavailable = (event) => {
        if (!event.data.size || writeFailedRef.current) return;
        const index = chunkNoRef.current++;
        const chunkEndSecond = Math.floor(
          elapsedRef.current +
            (recorder.state === "recording"
              ? elapsedSegmentSeconds(startAtRef.current, performance.now())
              : 0),
        );
        void writeQueueRef.current
          .enqueue(async () => {
            await savePart(id, index, event.data, chunkEndSecond);
            savedBytesRef.current += event.data.size;
            savedDurationRef.current = Math.max(
              savedDurationRef.current,
              chunkEndSecond,
            );
          }, event.data.size)
          .catch((error) => {
            const firstFailure = !writeFailedRef.current;
            writeFailedRef.current = true;
            if (firstFailure) {
              setNotice({
                text:
                  error instanceof DOMException &&
                  error.name === "QuotaExceededError"
                    ? "Хранилище заполнено. Запись будет остановлена, уже сохранённые фрагменты останутся."
                    : error?.name === "WriteQueueCapacityError"
                      ? "Хранилище не успевает сохранять аудио. Запись остановлена до переполнения памяти; уже сохранённые фрагменты останутся."
                      : "Не удалось сохранить аудио. Запись будет остановлена, чтобы не терять следующие фрагменты.",
                tone: "error",
              });
              window.setTimeout(() => stopRecordingRef.current(), 0);
            }
          });
        const mirrorSession = nativeMirrorSessionRef.current;
        if (mirrorSession && !nativeMirrorFailedRef.current) {
          void nativeMirrorWriteQueueRef.current
            .enqueue(async () => {
              if (nativeMirrorFailedRef.current) return;
              const bytes = Array.from(
                new Uint8Array(await event.data.arrayBuffer()),
              );
              await invoke("write_export_chunk", {
                sessionId: mirrorSession,
                bytes,
              });
            }, event.data.size)
            .catch(async () => {
              if (nativeMirrorFailedRef.current) return;
              nativeMirrorFailedRef.current = true;
              nativeMirrorSessionRef.current = null;
              await nativeMirrorWriteQueueRef.current
                .drain()
                .catch(() => undefined);
              await invoke("cancel_export_file", {
                sessionId: mirrorSession,
              }).catch(() => undefined);
              setNotice({
                text: "Файловая копия не успевает записываться или завершилась с ошибкой, поэтому она отменена; основное аудио продолжает сохраняться в приложении.",
                tone: "warning",
              });
            });
        }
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
        if (trackSilenceTimerRef.current !== undefined) {
          window.clearTimeout(trackSilenceTimerRef.current);
          trackSilenceTimerRef.current = undefined;
        }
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
          await writeQueueRef.current.drain();
          await analysisWriteQueueRef.current.drain();
          await nativeMirrorWriteQueueRef.current
            .drain()
            .catch(() => undefined);
          if (analysisEventOverflowRef.current)
            snoreAnalysisStatusRef.current = "incomplete";
          const mirrorSession = nativeMirrorSessionRef.current;
          if (mirrorSession) {
            nativeMirrorSessionRef.current = null;
            if (nativeMirrorFailedRef.current) {
              await invoke("cancel_export_file", {
                sessionId: mirrorSession,
              }).catch(() => undefined);
            } else {
              try {
                await invoke("finish_export_file", {
                  sessionId: mirrorSession,
                });
              } catch {
                await invoke("cancel_export_file", {
                  sessionId: mirrorSession,
                }).catch(() => undefined);
                setNotice({
                  text: "Основная запись сохранена, но файловая копия не завершилась. Её можно экспортировать позже.",
                  tone: "warning",
                });
              }
            }
          }
          const bucket = sampleBucketRef.current;
          const bucketSecond = sampleSecondForBucket(
            bucket.at,
            elapsedRef.current,
          );
          if (bucket.count && bucketSecond !== null)
            finalSamplesRef.current.push({
              second: bucketSecond,
              rms: bucket.sum / bucket.count,
              peak: bucket.peak,
            });
          const audioIncomplete =
            writeFailedRef.current || audioTrackEndedRef.current;
          const finalDuration = audioIncomplete
            ? Math.min(Math.floor(elapsedRef.current), savedDurationRef.current)
            : Math.floor(elapsedRef.current);
          const persistedSamples = finalSamplesRef.current.filter(
            (sample) => sample.second < finalDuration,
          );
          const persistedEvents = snoreEventsRef.current
            .filter((event) => event.startSecond < finalDuration)
            .map((event) => ({
              ...event,
              endSecond: Math.min(event.endSecond, finalDuration),
            }));
          if (audioIncomplete) snoreAnalysisStatusRef.current = "incomplete";
          try {
            await appendSamples(id, persistedSamples);
          } catch {
            snoreAnalysisStatusRef.current = "incomplete";
            setNotice({
              text: "Не удалось сохранить часть анализа. Основное аудио сохранено.",
              tone: "warning",
            });
          }
          const finalRecord: Recording = {
            ...meta,
            endedAt: Date.now(),
            duration: finalDuration,
            size: savedBytesRef.current,
            status: audioIncomplete ? "interrupted" : "ready",
            samples: persistedSamples,
            snoreEvents: persistedEvents,
            respiratoryAcousticEvents: respiratoryAcousticEventsRef.current
              .filter((event) => event.startSecond < finalDuration)
              .map((event) => ({
                ...event,
                endSecond: Math.min(event.endSecond, finalDuration),
              })),
            snoreReviewCandidates: snoreReviewCandidatesRef.current
              .filter((item) => item.startSecond < finalDuration)
              .map((item) => ({
                ...item,
                endSecond: Math.min(item.endSecond, finalDuration),
              })),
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
            text: audioIncomplete
              ? "Запись сохранена не полностью — проверьте её перед использованием."
              : `Ночь сохранена на этом устройстве.${analysisSummary}`,
            tone:
              audioIncomplete || snoreAnalysisStatusRef.current !== "ready"
                ? "warning"
                : "success",
          });
        } catch {
          const fallbackDuration = writeFailedRef.current
            ? Math.min(Math.floor(elapsedRef.current), savedDurationRef.current)
            : Math.floor(elapsedRef.current);
          const fallbackSamples = finalSamplesRef.current.filter(
            (sample) => sample.second < fallbackDuration,
          );
          const fallbackEvents = snoreEventsRef.current
            .filter((event) => event.startSecond < fallbackDuration)
            .map((event) => ({
              ...event,
              endSecond: Math.min(event.endSecond, fallbackDuration),
            }));
          await finishRecording({
            ...meta,
            endedAt: Date.now(),
            duration: fallbackDuration,
            size: savedBytesRef.current,
            status: "interrupted",
            samples: fallbackSamples,
            snoreEvents: fallbackEvents,
            snoreAnalysisStatus: "incomplete",
            snoreAnalysisCoverage: snoreAnalysisCoverageRef.current,
          }).catch(() => undefined);
          await refresh();
          setNotice({
            text: "Запись прервана при сохранении. Все записанные аудиофрагменты сохранены, где это было возможно.",
            tone: "error",
          });
        }
        activeRecordingIdRef.current = null;
        setMode("idle");
        pausedRef.current = false;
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
              if (existing < 0) {
                if (snoreEventsRef.current.length >= MAX_SESSION_SNORE_EVENTS) {
                  analysisEventOverflowRef.current = true;
                  snoreAnalysisStatusRef.current = "incomplete";
                  return;
                }
                snoreEventsRef.current.push(event);
              } else snoreEventsRef.current[existing] = event;
              snoreEventsRef.current.sort(
                (a, b) => a.startSecond - b.startSecond,
              );
              setSnoreEventCount(snoreEventsRef.current.length);
              void analysisWriteQueueRef.current
                .enqueue(
                  () => saveSnoreEvent(id, event),
                  256 + (event.personalizationEmbedding?.length ?? 0) * 8,
                )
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
            settings.snoreThreshold,
            {
              onReviewCandidate: (candidate) => {
                const candidates = snoreReviewCandidatesRef.current;
                const spaced = candidates.filter(
                  (item) =>
                    Math.abs(item.startSecond - candidate.startSecond) >= 5,
                );
                spaced.push(candidate);
                spaced.sort(
                  (a, b) =>
                    Math.abs(a.score - 0.625) - Math.abs(b.score - 0.625),
                );
                snoreReviewCandidatesRef.current = spaced
                  .slice(0, 5)
                  .sort((a, b) => a.startSecond - b.startSecond);
              },
              onRespiratoryPattern: (event) => {
                const existing = respiratoryAcousticEventsRef.current.findIndex(
                  (item) => item.id === event.id,
                );
                if (existing < 0) {
                  if (
                    respiratoryAcousticEventsRef.current.length >=
                    MAX_SESSION_RESPIRATORY_EVENTS
                  ) {
                    analysisEventOverflowRef.current = true;
                    snoreAnalysisStatusRef.current = "incomplete";
                    return;
                  }
                  respiratoryAcousticEventsRef.current.push(event);
                } else respiratoryAcousticEventsRef.current[existing] = event;
                respiratoryAcousticEventsRef.current.sort(
                  (a, b) => a.startSecond - b.startSecond,
                );
                void analysisWriteQueueRef.current
                  .enqueue(() => saveRespiratoryAcousticEvent(id, event), 256)
                  .catch(() => {
                    snoreAnalysisStatusRef.current = "incomplete";
                    setNotice({
                      text: "Не удалось сохранить некоторые акустические паттерны; анализ может быть неполным.",
                      tone: "warning",
                    });
                  });
              },
              onAnalyzedWindow: (startSecond, endSecond) => {
                const windows = snoreAnalysisIntervalsRef.current;
                const previous = windows.at(-1);
                if (previous && startSecond <= previous.endSecond + 0.01)
                  previous.endSecond = Math.max(previous.endSecond, endSecond);
                else windows.push({ startSecond, endSecond });
                meta.snoreAnalysisIntervals = windows;
              },
            },
          );
          meta.snoreModelVersion = snoreDetectorRef.current.modelVersion;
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
      if (
        audioTrackEnded ||
        !hasLiveAudioTrack(
          stream.getAudioTracks().map((track) => track.readyState),
        )
      )
        throw new DOMException(
          "Микрофон отключился во время подготовки.",
          "NotReadableError",
        );
      // eslint-disable-next-line react-hooks/purity -- this is the recorder-start event path.
      startAtRef.current = performance.now();
      recorder.start(10_000);
      recorderStartSucceeded = true;
      autoStopTargetRef.current = resolveNextAutoStopTarget({
        mode: settingsRef.current.nightAutomation.autoStopMode,
        now,
        clock: settingsRef.current.nightAutomation.autoStopAt,
        primaryAlarm: settingsRef.current.alarm,
        extraAlarms: settingsRef.current.alarm.extraSchedules,
      });
      setMode("recording");
      if (settingsRef.current.nightAutomation.nightModeEnabled)
        setPage("record");
      if (usedDefaultMicrophone)
        setNotice({
          text: "Выбранный микрофон недоступен. Запись продолжится через микрофон по умолчанию.",
          tone: "warning",
        });
      setElapsed(0);
      pausedRef.current = false;
      setPaused(false);
      void ensureWakeLock();
      if (!isTauri())
        void requestPersistentStorage()
          .then(setPersistent)
          .catch(() => undefined);
      void refreshDevices().catch(() => undefined);
      if (!analyser) {
        samplerRef.current = () => undefined;
        return true;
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
          elapsedRef.current +
          elapsedSegmentSeconds(startAtRef.current, performance.now());
        const bucket = sampleBucketRef.current;
        bucket.at = signalBucketStart(bucket.at, bucket.count, activeSeconds);
        bucket.sum += rms;
        bucket.count += 1;
        bucket.peak = Math.max(bucket.peak, Math.sqrt(peak));
        if (activeSeconds - bucket.at >= 10) {
          const bucketSecond = sampleSecondForBucket(bucket.at, activeSeconds);
          if (bucketSecond !== null)
            finalSamplesRef.current.push({
              second: bucketSecond,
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
            void analysisWriteQueueRef.current
              .enqueue(() => appendSamples(id, pending), pending.length * 32)
              .catch(() => {
                snoreAnalysisStatusRef.current = "incomplete";
                setNotice({
                  text: "Не удалось сохранить часть данных анализа; аудиозапись продолжится.",
                  tone: "warning",
                });
              });
        }
        rafRef.current = window.setTimeout(tick, 100);
      };
      samplerRef.current = tick;
      tick();
      return true;
    } catch (error) {
      const mirrorSession = nativeMirrorSessionRef.current;
      nativeMirrorSessionRef.current = null;
      if (mirrorSession)
        await invoke("cancel_export_file", { sessionId: mirrorSession }).catch(
          () => undefined,
        );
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
      if (pendingMeta) {
        if (
          !recorderStartSucceeded &&
          recorderRef.current?.state === "inactive" &&
          chunkNoRef.current === 0
        ) {
          await finishRecording({
            ...pendingMeta,
            // eslint-disable-next-line react-hooks/purity -- failure cleanup is an explicit user-triggered start action.
            endedAt: Date.now(),
            duration: 0,
            size: savedBytesRef.current,
            status: "interrupted",
            snoreAnalysisStatus: "unavailable",
          }).catch(() => undefined);
          await removeRecording(pendingMeta.id).catch(() => undefined);
          await refresh();
        } else {
          void finishRecording({
            ...pendingMeta,
            status: "interrupted",
            // eslint-disable-next-line react-hooks/purity -- this executes after recorder startup fails.
            endedAt: Date.now(),
            duration: Math.floor(elapsedRef.current),
            snoreEvents: snoreEventsRef.current,
            respiratoryAcousticEvents: respiratoryAcousticEventsRef.current,
            snoreReviewCandidates: snoreReviewCandidatesRef.current,
            snoreAnalysisStatus: "incomplete",
          })
            .then(refresh)
            .catch(() => undefined);
        }
      }
      activeRecordingIdRef.current = null;
      setMode("idle");
      void sleepAssertionLock.setWanted(false).catch(() => undefined);
      const errorName = error instanceof DOMException ? error.name : "";
      const messages: Record<string, string> = {
        NotAllowedError: isEmbeddedPreview
          ? "Встроенное окно не получило разрешение на микрофон. Откройте preview в отдельной вкладке и разрешите доступ."
          : "Нет доступа к микрофону. Разрешите запись в настройках системы или браузера.",
        TimeoutError:
          "Запрос разрешения на микрофон не завершился. Проверьте системный диалог и попробуйте начать запись снова.",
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
      return false;
    }
  };

  const startRecording = (): Promise<boolean> =>
    startRecordingGateRef.current(startRecordingImpl);

  const releaseAwake = useCallback(() => {
    wakeLockRequestVersionRef.current += 1;
    if (wakeLockRef.current) {
      void wakeLockRef.current.release().catch(() => undefined);
      wakeLockRef.current = null;
    }
    void sleepAssertionLock.setWanted(false).catch(() => undefined);
  }, [sleepAssertionLock]);

  const releaseAwakeRef = useRef(releaseAwake);
  useEffect(() => {
    releaseAwakeRef.current = releaseAwake;
  }, [releaseAwake]);

  useEffect(() => {
    if (settingsLoaded && !settings.keepAwake) releaseAwake();
  }, [releaseAwake, settings.keepAwake, settingsLoaded]);

  const stopRecording = useCallback(() => {
    const recorder = recorderRef.current;
    if (!recorder || recorder.state === "inactive") return;
    autoStopTargetRef.current = null;
    elapsedRef.current = elapsedAtStop(
      elapsedRef.current,
      startAtRef.current,
      // eslint-disable-next-line react-hooks/purity -- handler runs only on stop action.
      performance.now(),
      pausedRef.current,
    );
    setElapsed(elapsedRef.current);
    setMode("saving");
    pausedRef.current = false;
    setPaused(false);
    setLevel(0);
    window.clearTimeout(rafRef.current);
    if (!snoreStopRef.current)
      snoreStopRef.current =
        snoreDetectorRef.current
          ?.stop(elapsedRef.current)
          .catch(() => undefined) ?? Promise.resolve();
    recorder.stop();
    streamRef.current?.getTracks().forEach((track) => track.stop());
    void audioContextRef.current?.close().catch(() => undefined);
    releaseAwakeRef.current();
  }, []);
  useEffect(() => {
    stopRecordingRef.current = stopRecording;
  }, [stopRecording]);

  useEffect(() => {
    if (mode !== "recording") return;
    autoStopTargetRef.current = resolveNextAutoStopTarget({
      mode: settings.nightAutomation.autoStopMode,
      now: Date.now(),
      clock: settings.nightAutomation.autoStopAt,
      primaryAlarm: settings.alarm,
      extraAlarms: settings.alarm.extraSchedules,
    });
  }, [mode, settings.alarm, settings.nightAutomation]);

  useEffect(() => {
    if (mode !== "recording") return;
    let stopped = false;
    const check = () => {
      if (stopped || recorderRef.current?.state === "inactive") return;
      const activeSeconds =
        elapsedRef.current +
        (pausedRef.current
          ? 0
          : elapsedSegmentSeconds(startAtRef.current, performance.now()));
      const reason = evaluateAutoStop({
        mode: settingsRef.current.nightAutomation.autoStopMode,
        elapsedSeconds: activeSeconds,
        durationHours: settingsRef.current.nightAutomation.autoStopHours,
        now: Date.now(),
        targetTimestamp: autoStopTargetRef.current,
      });
      if (!reason) return;
      stopped = true;
      autoStopTargetRef.current = null;
      setNotice({
        text:
          reason === "duration"
            ? "Достигнута заданная длительность. Завершаем и сохраняем ночь."
            : "Наступило заданное местное время. Завершаем и сохраняем ночь.",
        tone: "info",
      });
      stopRecordingRef.current();
    };
    const timer = window.setInterval(check, 1_000);
    const onVisibility = () => {
      if (document.visibilityState === "visible") check();
    };
    document.addEventListener("visibilitychange", onVisibility);
    check();
    return () => {
      stopped = true;
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [mode, paused]);

  const togglePause = () => {
    const recorder = recorderRef.current;
    if (!recorder) return;
    if (!paused && recorder.state === "recording") {
      elapsedRef.current += elapsedSegmentSeconds(
        startAtRef.current,
        performance.now(),
      );
      recorder.pause();
      pausedRef.current = true;
      setPaused(true);
      setElapsed(elapsedRef.current);
      setLevel(0);
      window.clearTimeout(rafRef.current);
      void audioContextRef.current?.suspend().catch(() => undefined);
      releaseAwake();
    } else if (paused && recorder.state === "paused") {
      startAtRef.current = performance.now();
      recorder.resume();
      pausedRef.current = false;
      setPaused(false);
      void ensureWakeLock();
      void audioContextRef.current?.resume().catch(() => undefined);
      window.clearTimeout(rafRef.current);
      requestAnimationFrame(() => samplerRef.current());
    }
  };

  useEffect(() => {
    if (mode !== "recording" || paused) return;
    const timer = window.setInterval(() => {
      const now = performance.now();
      elapsedRef.current += elapsedSegmentSeconds(startAtRef.current, now);
      startAtRef.current = now;
      setElapsed(elapsedRef.current);
    }, 500);
    return () => window.clearInterval(timer);
  }, [mode, paused]);

  useEffect(
    () => () => {
      if (settingsSaveTimerRef.current !== undefined)
        window.clearTimeout(settingsSaveTimerRef.current);
      if (nightAutomationSaveTimerRef.current !== undefined)
        window.clearTimeout(nightAutomationSaveTimerRef.current);
      refreshRequestRef.current += 1;
      openNightRequestRef.current += 1;
      window.clearTimeout(rafRef.current);
      void snoreDetectorRef.current?.stop().catch(() => undefined);
      snoreDetectorRef.current = null;
      streamRef.current?.getTracks().forEach((track) => track.stop());
      if (recorderRef.current && recorderRef.current.state !== "inactive")
        recorderRef.current.stop();
      void audioContextRef.current?.close().catch(() => undefined);
      wakeLockRequestVersionRef.current += 1;
      if (wakeLockRef.current)
        void wakeLockRef.current.release().catch(() => undefined);
      wakeLockRef.current = null;
      void sleepAssertionLock.setWanted(false).catch(() => undefined);
      if (previousUrlRef.current) URL.revokeObjectURL(previousUrlRef.current);
      if (browserDownloadCleanupRef.current !== undefined)
        window.clearTimeout(browserDownloadCleanupRef.current);
      if (browserDownloadUrlRef.current)
        URL.revokeObjectURL(browserDownloadUrlRef.current);
    },
    [sleepAssertionLock],
  );

  const pauseAudioPlayback = () => {
    openNightRequestRef.current += 1;
    selectedNightRef.current = null;
    setSelectedEventTarget(null);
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
    const requestId = ++openNightRequestRef.current;
    selectedNightRef.current = night;
    setSelectedNight(night);
    try {
      const result = await exportRecording(night.id);
      if (requestId !== openNightRequestRef.current) return;
      selectedNightRef.current = result.recording;
      setSelectedNight(result.recording);
      const url = URL.createObjectURL(result.blob);
      previousUrlRef.current = url;
      setPlayerUrl(url);
      if (result.audioIntegrity.isIncomplete)
        setNotice({
          text:
            result.audioIntegrity.missingPartCount > 0
              ? `Запись неполная: доступно ${result.audioIntegrity.partCount} фрагментов, пропущено ${result.audioIntegrity.missingPartCount}. Доступные фрагменты можно прослушать; проверьте их перед использованием.`
              : "Размер или длительность аудио отличаются от метаданных записи. Доступное аудио можно прослушать; проверьте его перед использованием.",
          tone: "warning",
        });
    } catch (error) {
      if (requestId !== openNightRequestRef.current) return;
      selectedNightRef.current = null;
      setSelectedEventTarget(null);
      setSelectedNight(null);
      setPlayerUrl(null);
      setNotice({
        text:
          error instanceof Error
            ? `Аудиозапись не удалось открыть: ${error.message} Нажмите на ночь, чтобы повторить попытку.`
            : "Аудиозапись не удалось открыть. Нажмите на ночь, чтобы повторить попытку.",
        tone: "error",
      });
    }
  };

  const saveBlob = async (
    blob: Blob,
    fileName: string,
    nativeSuccessText: string,
    browserSuccessText: string,
  ) => {
    if (macNativeServices) {
      setNotice({
        text: "Выберите папку для сохранения файла…",
        tone: "info",
      });
      const sessionId = await invoke<string | null>("begin_export_file", {
        defaultName: fileName,
      });
      if (!sessionId) {
        setNotice({ text: "Сохранение отменено.", tone: "info" });
        return false;
      }
      try {
        const chunkSize = 256 * 1024;
        let lastProgress = -10;
        for (let offset = 0; offset < blob.size; offset += chunkSize) {
          const data = new Uint8Array(
            await blob.slice(offset, offset + chunkSize).arrayBuffer(),
          );
          await invoke("write_export_chunk", {
            sessionId,
            bytes: Array.from(data),
          });
          const progress = Math.floor(
            ((offset + data.length) / Math.max(1, blob.size)) * 100,
          );
          if (progress >= lastProgress + 10 || progress === 100) {
            lastProgress = progress;
            setNotice({
              text: `Сохраняем файл… ${progress}%`,
              tone: "info",
            });
          }
        }
        await invoke("finish_export_file", { sessionId });
        setNotice({ text: nativeSuccessText, tone: "success" });
        return true;
      } catch (error) {
        await invoke("cancel_export_file", { sessionId }).catch(
          () => undefined,
        );
        throw error;
      }
    }

    const url = URL.createObjectURL(blob);
    if (browserDownloadCleanupRef.current !== undefined)
      window.clearTimeout(browserDownloadCleanupRef.current);
    if (browserDownloadUrlRef.current)
      URL.revokeObjectURL(browserDownloadUrlRef.current);
    browserDownloadUrlRef.current = url;
    browserDownloadCleanupRef.current = window.setTimeout(() => {
      if (browserDownloadUrlRef.current === url) {
        URL.revokeObjectURL(url);
        browserDownloadUrlRef.current = null;
        browserDownloadCleanupRef.current = undefined;
      }
    }, 5 * 60_000);
    const link = document.createElement("a");
    link.href = url;
    link.download = fileName;
    link.hidden = true;
    document.body.append(link);
    link.click();
    link.remove();
    setNotice({
      text: browserSuccessText,
      tone: "success",
      download: { href: url, fileName },
    });
    return true;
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
      const fileName = recordingAudioFileName(night, result.blob.type);
      const saved = await saveBlob(
        result.blob,
        fileName,
        "Аудиофайл сохранён в выбранную папку.",
        "Скачивание аудиофайла начато; папку сохранения определяет браузер.",
      );
      if (saved && result.audioIntegrity.isIncomplete)
        setNotice({
          text:
            result.audioIntegrity.missingPartCount > 0
              ? `Экспортирована доступная часть записи. Не хватает ${result.audioIntegrity.missingPartCount} фрагментов; размер или длительность также могут отличаться от сохранённых метаданных.`
              : "Аудио экспортировано, но размер или длительность отличаются от сохранённых метаданных.",
          tone: "warning",
        });
    } catch (error) {
      setNotice({
        text:
          error instanceof Error
            ? `Не получилось скачать запись: ${error.message}`
            : "Не получилось скачать запись.",
        tone: "error",
      });
    }
  };

  const exportJournalBackup = async () => {
    try {
      const snapshot = await getLocalBackupSnapshot();
      const backup = {
        format: "xrapa.net-local-backup",
        version: 2,
        exportedAt: new Date().toISOString(),
        profile: snapshot.settings.profile,
        alarm: snapshot.settings.alarm,
        recordings: snapshot.recordings,
        audioFiles:
          "Audio files are separate; download them individually from the night history.",
      };
      const blob = new Blob([JSON.stringify(backup, null, 2)], {
        type: "application/json",
      });
      const fileName = journalBackupFileName();
      await saveBlob(
        blob,
        fileName,
        "Резервная копия сохранена. Она может содержать личные и медицинские сведения — храните её безопасно.",
        "Скачивание резервной копии начато. Файл может содержать личные и медицинские сведения — храните его безопасно.",
      );
    } catch (error) {
      setNotice({
        text:
          error instanceof Error
            ? `Не удалось сохранить резервную копию: ${error.message}`
            : "Не удалось сохранить резервную копию.",
        tone: "error",
      });
    }
  };

  const exportNightReport = async () => {
    if (!filteredRecordings.length) return;
    const csv = buildNightReportCsv(filteredRecordings, journals);
    const fileName = nightReportFileName();
    try {
      await saveBlob(
        new Blob([csv], { type: "text/csv;charset=utf-8" }),
        fileName,
        `CSV-отчёт сохранён (${filteredRecordings.length} записей). В нём нет аудио и текста личных заметок.`,
        `Скачивание CSV-отчёта начато (${filteredRecordings.length} записей). В нём нет аудио и текста личных заметок.`,
      );
    } catch (error) {
      setNotice({
        text:
          error instanceof Error
            ? `Не удалось сохранить CSV-отчёт: ${error.message}`
            : "Не удалось сохранить CSV-отчёт.",
        tone: "error",
      });
    }
  };

  const deleteNight = async (night: Recording) => {
    if (
      night.status === "recording" ||
      activeRecordingIdRef.current === night.id
    ) {
      setNotice({
        text: "Сначала завершите активную запись. Удаление незавершённой записи отключено, чтобы не потерять её аудио.",
        tone: "warning",
      });
      return;
    }
    if (
      !window.confirm(
        `Безвозвратно удалить запись за ${dateLong(night.startedAt)} и заметку к ней?`,
      )
    )
      return;
    try {
      const currentRecording = await getRecording(night.id);
      if (currentRecording?.status === "recording")
        throw new Error(
          "Запись всё ещё активна. Завершите её перед удалением.",
        );
      await removeRecording(night.id);
      let mirrorCleanupFailed = false;
      if (macNativeServices)
        try {
          await invoke("delete_recording_mirror", { recordingId: night.id });
        } catch {
          mirrorCleanupFailed = true;
        }
      await refresh();
      if (selectedNight?.id === night.id) pauseAudioPlayback();
      setNotice({
        text: mirrorCleanupFailed
          ? "Запись и заметка удалены из приложения, но файловая копия не очищена. Повторите очистку папки через настройки хранилища."
          : "Запись и заметка удалены с этого устройства.",
        tone: mirrorCleanupFailed ? "warning" : "success",
      });
    } catch (error) {
      setNotice({
        text:
          error instanceof Error
            ? `Не удалось удалить запись: ${error.message}`
            : "Не удалось удалить запись. Попробуйте ещё раз.",
        tone: "error",
      });
    }
  };

  const saveMorningCheckIn = async (
    recordingId: string,
    morningCheckIn: MorningCheckIn,
  ) => {
    const current = journals[recordingId] ?? blankJournal(recordingId);
    const updatedAt = Math.max(Date.now(), current.updatedAt + 1);
    await saveJournal(
      { ...current, morningCheckIn, updatedAt },
      current.updatedAt,
    );
    await refresh();
  };

  const saveNightJournal = async (journal: NightJournal) => {
    try {
      await saveJournal(
        { ...journal, updatedAt: Math.max(Date.now(), journal.updatedAt + 1) },
        journal.updatedAt,
      );
      await refresh();
      setJournalNight(null);
      setNotice({
        text: "Заметка сохранена только на этом устройстве.",
        tone: "success",
      });
    } catch (error) {
      setNotice({
        text:
          error instanceof Error
            ? `Не удалось сохранить заметку: ${error.message}`
            : "Не удалось сохранить заметку. Попробуйте ещё раз.",
        tone: "error",
      });
      throw error;
    }
  };

  const storagePercent =
    storage.quota !== null && storage.used !== null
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
          closeMobileMenu();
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
      <nav
        id="primary-navigation"
        className="side-nav"
        aria-label="Основная навигация"
      >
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
                aria-current={page === item.id ? "page" : undefined}
                onClick={() => {
                  setPage(item.id);
                  closeMobileMenu();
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
        <button
          className="profile-row"
          onClick={() => {
            setPage("settings");
            closeMobileMenu();
          }}
        >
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
        {mode === "recording" ? (
          <div className="record-visual active">
            <div className="visual-orbit orbit-one" />
            <div className="visual-orbit orbit-two" />
            <div className="visual-core">
              <Moon size={34} fill="currentColor" strokeWidth={1.4} />
            </div>
            <div
              className="sound-ripple"
              style={{
                transform: `scale(${1 + level * 0.18})`,
                opacity: 0.25 + level * 0.65,
              }}
            />
          </div>
        ) : (
          <button
            type="button"
            className="record-visual record-moon-cta"
            aria-label={
              mode === "saving"
                ? "Сохраняем запись"
                : mode === "preparing"
                  ? "Подготовка…"
                  : settingsLoaded
                    ? "Начать запись"
                    : "Загружаем настройки…"
            }
            onClick={() => {
              setAlarmStartIntent(true);
              setShowAlarmPanel(true);
            }}
            disabled={
              !settingsLoaded || mode === "saving" || mode === "preparing"
            }
          >
            <span className="visual-orbit orbit-one" />
            <span className="visual-orbit orbit-two" />
            <span className="visual-core">
              <Moon size={34} fill="currentColor" strokeWidth={1.4} />
            </span>
            <span className="record-moon-prompt" aria-hidden="true">
              {mode === "saving" || mode === "preparing"
                ? "Подождите…"
                : settingsLoaded
                  ? "Начать запись"
                  : "Загружаем…"}
            </span>
          </button>
        )}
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
          {mode === "recording" && (
            <>
              <button
                className="button-pause"
                onClick={togglePause}
                disabled={settings.nightAutomation.lockControls}
              >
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
          )}
        </div>
        <button
          type="button"
          className="record-alarm-shortcut"
          hidden={mode === "recording" && settings.nightAutomation.lockControls}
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
      <aside className="daily-quote-card" aria-label="Мотивация на сегодня">
        <Sparkles size={17} aria-hidden="true" />
        <div>
          <span>МЫСЛЬ НА СЕГОДНЯ</span>
          <p>«{dailyQuote.quote}»</p>
          <small>
            {dailyQuote.personalized
              ? `${dailyQuote.greeting}, сегодняшняя мысль подобрана для вас.`
              : "Добавьте имя в профиле, чтобы видеть персональное обращение."}
          </small>
        </div>
      </aside>
      <div className="overview-grid">
        <div className="overview-primary">
          {renderRecordCard()}
          <MorningReport
            recordings={recordings}
            latest={
              morningReportRecording?.id === latestReportCandidate?.id
                ? morningReportRecording
                : null
            }
            audioAvailable={
              morningReportRecording?.id === latestReportCandidate?.id
                ? morningReportAudioAvailable
                : null
            }
            loading={Boolean(
              latestReportCandidate &&
              morningReportRecording?.id !== latestReportCandidate.id,
            )}
            journal={
              morningReportRecording
                ? journals[morningReportRecording.id]
                : undefined
            }
            onRecord={() => void startRecording()}
            onOpen={(recording, eventId, mode) => {
              void openNight(recording);
              setSelectedEventTarget(
                eventId && mode
                  ? { recordingId: recording.id, eventId, mode }
                  : null,
              );
            }}
            onJournal={(recording) => setJournalNight(recording)}
            onSaveCheckIn={saveMorningCheckIn}
            onTrends={() => setPage("trends")}
            onExport={(recording) => void downloadNight(recording)}
          />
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
                {enabledAlarmSchedules.length > 1
                  ? `Расписания: ${enabledAlarmSchedules.map((schedule) => schedule.time).join(" · ")}`
                  : settings.alarm.enabled
                    ? `Подъём в ${settings.alarm.time}`
                    : firstEnabledExtraAlarm
                      ? `${firstEnabledExtraAlarm.label}: ${firstEnabledExtraAlarm.time}`
                      : "Настроить будильник"}
              </b>
              <small>
                {enabledAlarmSchedules.length > 1
                  ? `${enabledAlarmSchedules.length} активных расписания · ближайший запуск зависит от выбранного дня`
                  : settings.alarm.enabled
                    ? `Отбой в ${settings.alarm.bedtime || "23:00"} · дни повтора настроены`
                    : firstEnabledExtraAlarm
                      ? `Отбой в ${firstEnabledExtraAlarm.bedtime} · расписание активно`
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
              className={`journal-flag ${eveningContext[key] === true ? "checked" : ""}`}
              aria-pressed={eveningContext[key] === true}
              aria-label={`${label}: ${eveningContext[key] === undefined ? "не указано" : eveningContext[key] ? "да" : "нет"}. Нажмите, чтобы изменить`}
              onClick={() =>
                setEveningContext((current) => ({
                  ...current,
                  [key]:
                    current[key] === undefined
                      ? true
                      : current[key]
                        ? false
                        : undefined,
                }))
              }
            >
              {eveningContext[key] === true ? (
                <Check size={14} />
              ) : eveningContext[key] === false ? (
                <X size={14} />
              ) : (
                <Plus size={14} />
              )}
              {label}:{" "}
              {eveningContext[key] === undefined
                ? "Не указано"
                : eveningContext[key]
                  ? "Да"
                  : "Нет"}
            </button>
          ))}
        </div>
        <div className="journal-flag-group bedtime-devices">
          <span className="journal-flag-group-title">
            Средства и устройства этой ночью
          </span>
          <p className="device-use-hint">
            Не указано, явное «не использовал» и выбранные средства — разные
            состояния. Расчёты учитывают только явно отмеченное.
          </p>
          <div className="journal-flags">
            <button
              type="button"
              className={`journal-flag ${eveningDevices !== undefined && eveningDevices.length === 0 ? "checked" : ""}`}
              aria-pressed={
                eveningDevices !== undefined && eveningDevices.length === 0
              }
              onClick={() => setEveningDevices([])}
            >
              Не использовал средства
            </button>
            <button
              type="button"
              className={`journal-flag ${eveningDevices === undefined ? "checked" : ""}`}
              aria-pressed={eveningDevices === undefined}
              onClick={() => setEveningDevices(undefined)}
            >
              Не указано
            </button>
            {SLEEP_DEVICE_OPTIONS.map(({ id, label }) => {
              const selected = eveningDevices?.includes(id) ?? false;
              return (
                <button
                  key={id}
                  type="button"
                  className={`journal-flag ${selected ? "checked" : ""}`}
                  aria-pressed={selected}
                  onClick={() =>
                    setEveningDevices((current) => {
                      const devices = current ?? [];
                      return devices.includes(id)
                        ? devices.filter((device) => device !== id)
                        : [...devices, id];
                    })
                  }
                >
                  {selected ? <Check size={14} /> : <Plus size={14} />}
                  {label}
                </button>
              );
            })}
          </div>
        </div>
        <RemedyUsePicker
          value={remedyUse}
          options={experimentPreferences.remedies}
          lastUsed={experimentPreferences.lastUsed}
          disabled={mode !== "idle"}
          onChange={setRemedyUse}
          onPreferencesChange={async (next) =>
            setExperimentPreferencesState(await saveExperimentPreferences(next))
          }
        />
        <p className="journal-privacy">
          Отметки нужны для личной аналитики, а не для выбора лечения. Не
          начинайте и не прекращайте назначенное лечение по данным приложения.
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
                onChange={(event) =>
                  setHistoryRange(
                    event.target.value === "all"
                      ? "all"
                      : (Number(event.target.value) as 7 | 30 | 90),
                  )
                }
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
              Экспериментальная модель может отмечать звуки, похожие на храп, но
              может ошибаться. Ни модельные метки, ни акустический уровень не
              подтверждают храп или апноэ и не заменяют медицинскую оценку.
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
                <h2>Продолжительность за выбранный период</h2>
                <p>
                  Записи сгруппированы по локальным датам; длинные диапазоны
                  объединены в интервалы до 90 столбцов.
                </p>
              </div>
              <span className="legend-label">
                <i /> ЧАСЫ ЗАПИСИ
              </span>
            </div>
            <WeekBars
              recordings={recordings}
              now={now}
              period={trendAnalyticsPeriod}
            />
          </div>
          <CandidateSoundTrend
            recordings={recordings}
            now={now}
            rangeDays={trendRangeDays}
            onRangeChange={setTrendRangeDays}
            analyticsPeriod={trendAnalyticsPeriod}
            onAnalyticsPeriodChange={setTrendAnalyticsPeriod}
            onOpenNight={(recordingId) => {
              const night = recordings.find(
                (recording) => recording.id === recordingId,
              );
              if (night) void openNight(night);
            }}
          />
          <TrendAnalytics
            recordings={recordings}
            journals={journals}
            now={now}
            period={trendAnalyticsPeriod}
            onPeriodChange={setTrendAnalyticsPeriod}
            onOpenNight={(recordingId) => {
              const night = recordings.find(
                (recording) => recording.id === recordingId,
              );
              if (night) void openNight(night);
            }}
          />
          <PersonalInsightsPanel
            recordings={recordings}
            journals={journals}
            now={now}
            onOpenNight={(recordingId) => {
              const night = recordings.find(
                (recording) => recording.id === recordingId,
              );
              if (night) void openNight(night);
            }}
          />
          <SleepDiaryAnalyticsPanel
            recordings={recordings}
            journals={journals}
            now={now}
            rangeDays={trendRangeDays}
            analyticsPeriod={trendAnalyticsPeriod}
          />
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
        <>
          <EmptyNights onStart={() => setPage("record")} />
          <PersonalInsightsPanel
            recordings={recordings}
            journals={journals}
            now={now}
            onOpenNight={() => undefined}
          />
          <SleepDiaryAnalyticsPanel
            recordings={recordings}
            journals={journals}
            now={now}
            rangeDays={trendRangeDays}
          />
        </>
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

  const handleBedtimeReminder = useCallback(() => {
    setNotice({
      text: "Напоминание о подготовке ко сну. Микрофон не запускается автоматически.",
      tone: "info",
    });
  }, []);
  const { reminderEnabled, reminderTime, reminderDays, skippedReminderDate } =
    settings.nightAutomation;

  useEffect(() => {
    if (!settingsLoaded || !reminderEnabled) return;
    let timer: number | undefined;
    let active = true;
    let target: number | null = null;
    const schedule = () => {
      if (!active) return;
      target = nextReminderOccurrence(
        Date.now(),
        reminderTime,
        reminderDays,
        skippedReminderDate,
      );
      if (target !== null)
        timer = window.setTimeout(
          deliver,
          Math.min(Math.max(0, target - Date.now()) + 20, 2_147_000_000),
        );
    };
    const deliver = () => {
      if (!active || target === null) return;
      if (Date.now() < target) {
        schedule();
        return;
      }
      const date = localDayKey(target);
      if (date !== skippedReminderDate) {
        let already = false;
        try {
          already =
            localStorage.getItem("hrapanet-night-reminder-fired") === date;
        } catch {}
        if (!already) {
          try {
            localStorage.setItem("hrapanet-night-reminder-fired", date);
          } catch {}
          if (
            typeof Notification !== "undefined" &&
            Notification.permission === "granted"
          ) {
            try {
              new Notification("ХрапаНет", {
                body: "Пора подготовиться ко сну. Микрофон не запускается автоматически.",
              });
            } catch {
              // Keep the in-app reminder working if the OS notification fails.
            }
          }
          handleBedtimeReminder();
        }
      }
      schedule();
    };
    const onVisible = () => {
      if (document.visibilityState !== "visible") return;
      if (timer !== undefined) window.clearTimeout(timer);
      if (target !== null && Date.now() >= target) deliver();
      else schedule();
    };
    schedule();
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      active = false;
      if (timer !== undefined) window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [
    handleBedtimeReminder,
    reminderEnabled,
    reminderTime,
    reminderDays,
    skippedReminderDate,
    settingsLoaded,
  ]);

  const renderSettings = () => (
    <>
      <PageHeading
        eyebrow="ВАШЕ УСТРОЙСТВО"
        title="Настройки"
        subtitle="Управляйте микрофоном, хранением и своими данными."
      />
      {!settingsLoaded && (
        <p className="settings-loading" role="status" aria-live="polite">
          Загружаем сохранённые настройки с этого устройства…
        </p>
      )}
      <div
        className="settings-layout"
        aria-busy={!settingsLoaded || settingsSaveState === "saving"}
        inert={!settingsLoaded || settingsSaveState === "saving"}
      >
        <div className="settings-main">
          <NightAutomationPanel
            settings={settings.nightAutomation}
            alarm={settings.alarm}
            saveState={nightAutomationSaveState}
            onChange={updateNightAutomation}
            onRetrySave={retryNightAutomationSave}
            recordings={recordings}
            now={now}
          />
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
                  updateSettingsDraft((current) => ({
                    ...current,
                    profile: {
                      ...current.profile,
                      name: event.target.value,
                    },
                  }))
                }
              />
            </div>
            <div className="profile-grid">
              <label className="settings-control" htmlFor="profile-birth">
                Дата рождения
                <input
                  id="profile-birth"
                  type="date"
                  max={localDateKey(now)}
                  aria-invalid={
                    !!settings.profile.birthDate && profileAge === null
                  }
                  value={settings.profile.birthDate}
                  onChange={(event) =>
                    updateSettingsDraft((current) => ({
                      ...current,
                      profile: {
                        ...current.profile,
                        birthDate: event.target.value,
                      },
                    }))
                  }
                />
              </label>
              <label className="settings-control" htmlFor="profile-sex">
                Пол (необязательно)
                <select
                  id="profile-sex"
                  value={settings.profile.sex}
                  onChange={(event) =>
                    updateSettingsDraft((current) => ({
                      ...current,
                      profile: {
                        ...current.profile,
                        sex: event.target.value as UserProfile["sex"],
                      },
                    }))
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
                  aria-invalid={
                    settings.profile.weightKg !== null &&
                    (!Number.isFinite(settings.profile.weightKg) ||
                      settings.profile.weightKg < 1 ||
                      settings.profile.weightKg > 500)
                  }
                  placeholder="Например, 70"
                  value={settings.profile.weightKg ?? ""}
                  onChange={(event) =>
                    updateSettingsDraft((current) => ({
                      ...current,
                      profile: {
                        ...current.profile,
                        weightKg: event.target.value
                          ? Number(event.target.value)
                          : null,
                      },
                    }))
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
                  aria-invalid={
                    settings.profile.heightCm !== null &&
                    (!Number.isFinite(settings.profile.heightCm) ||
                      settings.profile.heightCm < 50 ||
                      settings.profile.heightCm > 250)
                  }
                  placeholder="Например, 175"
                  value={settings.profile.heightCm ?? ""}
                  onChange={(event) =>
                    updateSettingsDraft((current) => ({
                      ...current,
                      profile: {
                        ...current.profile,
                        heightCm: event.target.value
                          ? Number(event.target.value)
                          : null,
                      },
                    }))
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
                  updateSettingsDraft((current) => ({
                    ...current,
                    profile: {
                      ...current.profile,
                      knownConditions: event.target.value,
                    },
                  }))
                }
              />
            </div>
            {invalidSettingsProfile && (
              <p className="feedback-status" role="alert">
                Проверьте дату рождения и диапазоны веса (1–500 кг) и роста
                (50–250 см).
              </p>
            )}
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
              disabled={
                settingsSaveState === "saving" || invalidSettingsProfile
              }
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
                  disabled={mode !== "idle" || microphoneTestActive}
                  value={settings.deviceId}
                  onChange={(event) =>
                    updateSettingsDraft((current) => ({
                      ...current,
                      deviceId: event.target.value,
                    }))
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
              onDevicesChange={() =>
                void refreshDevices().catch(() => undefined)
              }
              onTestingChange={setMicrophoneTestActive}
              onNotice={setNotice}
            />
            <div className="settings-control quality-control">
              <label htmlFor="bitrate">Качество аудио</label>
              <div className="select-wrap">
                <select
                  id="bitrate"
                  value={settings.bitrate}
                  onChange={(event) =>
                    updateSettingsDraft((current) => ({
                      ...current,
                      bitrate: Number(event.target.value),
                    }))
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
            <div className="settings-control quality-control">
              <label htmlFor="snore-threshold">
                Чувствительность детектора храпа
              </label>
              <input
                id="snore-threshold"
                type="range"
                min="0.5"
                max="0.95"
                step="0.01"
                value={settings.snoreThreshold}
                aria-valuetext={settings.snoreThreshold.toFixed(2)}
                onChange={(event) =>
                  updateSettingsDraft((current) => ({
                    ...current,
                    snoreThreshold: Number(event.target.value),
                  }))
                }
              />
              <small>
                Порог {settings.snoreThreshold.toFixed(2)}. Ниже —
                чувствительнее, но возможны лишние отметки. Начальное значение
                0.84; при настройке по умолчанию применяется калиброванный порог
                из файла модели.
              </small>
            </div>
            <PersonalizationSettings />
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
                macNativeServices
                  ? "Приложение Mac предотвращает системный сон"
                  : "Используется Screen Wake Lock, если он доступен в этой среде"
              }
              checked={settings.keepAwake}
              onChange={(value) => {
                const next = { ...settingsRef.current, keepAwake: value };
                settingsRef.current = next;
                setSettings(next);
                void persistSettings(next);
              }}
            />
          </section>
          <section className="settings-card storage-settings">
            <div className="settings-heading">
              <div className="settings-icon">
                <LockKeyhole size={18} />
              </div>
              <div>
                <h2>Хранилище устройства</h2>
                <p>
                  Оригиналы и записи приложения остаются на этом Mac; файловые
                  копии доступны в Finder.
                </p>
              </div>
            </div>
            {macNativeServices && (
              <div className="storage-folder-actions">
                <p>
                  На Mac каждая новая ночь дополнительно сохраняется отдельным
                  аудиофайлом в папке приложения. Эти копии можно открыть,
                  переименовать, редактировать или удалить в Finder; удаление
                  файла-копии не удаляет оригинал из списка ночей.
                </p>
                <button
                  type="button"
                  className="outline-button"
                  disabled={recordingMirrorSyncing}
                  onClick={async () => {
                    setRecordingMirrorSyncing(true);
                    try {
                      const mirrored = new Set(
                        await invoke<string[]>("list_recording_mirrors"),
                      );
                      const recordingIds = new Set(
                        recordings.map((recording) => recording.id),
                      );
                      const orphanedMirrorIds = [...mirrored].filter(
                        (id) => !recordingIds.has(id),
                      );
                      for (const id of orphanedMirrorIds)
                        await invoke("delete_recording_mirror", {
                          recordingId: id,
                        });
                      const missing = recordings.filter(
                        (recording) =>
                          recording.status !== "recording" &&
                          !mirrored.has(recording.id),
                      );
                      for (const [index, recording] of missing.entries()) {
                        const exported = await exportRecording(recording.id);
                        if (!exported.blob.size) continue;
                        const sessionId = await invoke<string>(
                          "begin_recording_mirror",
                          {
                            recordingId: recording.id,
                            mimeType: exported.blob.type || recording.mimeType,
                          },
                        );
                        try {
                          const chunkSize = 512 * 1024;
                          for (
                            let offset = 0;
                            offset < exported.blob.size;
                            offset += chunkSize
                          ) {
                            const bytes = new Uint8Array(
                              await exported.blob
                                .slice(offset, offset + chunkSize)
                                .arrayBuffer(),
                            );
                            await invoke("write_export_chunk", {
                              sessionId,
                              bytes: Array.from(bytes),
                            });
                          }
                          await invoke("finish_export_file", { sessionId });
                        } catch (error) {
                          await invoke("cancel_export_file", {
                            sessionId,
                          }).catch(() => undefined);
                          throw error;
                        }
                        setNotice({
                          text: `Подготовлены копии: ${index + 1} из ${missing.length}.`,
                          tone: "info",
                        });
                      }
                      await invoke("open_recordings_folder");
                      setNotice({
                        text:
                          missing.length > 0 || orphanedMirrorIds.length > 0
                            ? `Папка открыта. Создано копий: ${missing.length}; очищено лишних копий: ${orphanedMirrorIds.length}.`
                            : "Папка записей открыта в Finder.",
                        tone: "success",
                      });
                    } catch (error) {
                      setNotice({
                        text:
                          error instanceof Error
                            ? `Не удалось открыть папку Записи: ${error.message}`
                            : "Не удалось открыть папку Записи.",
                        tone: "error",
                      });
                    } finally {
                      setRecordingMirrorSyncing(false);
                    }
                  }}
                >
                  <FileAudio2 size={14} />
                  {recordingMirrorSyncing
                    ? "Готовим файлы для Finder…"
                    : "Открыть папку записей в Finder"}
                </button>
              </div>
            )}
            <div className="storage-meter">
              <div>
                <b>{storage.used === null ? "—" : audioSize(storage.used)}</b>
                <span>
                  {storage.quota !== null
                    ? `из ${audioSize(storage.quota)}`
                    : storage.used === null
                      ? "оценка хранилища недоступна"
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
                  if (macNativeServices) {
                    setShowMacSecurityHelp(true);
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
                  : macNativeServices
                    ? "Как защитить данные на Mac"
                    : "Защитить локальные данные"}
            </button>
          </section>
          <section className="settings-card data-settings">
            <StoragePanel
              bitrate={settings.bitrate}
              now={now}
              recordingActive={mode !== "idle"}
              openRecordingId={selectedNight?.id ?? null}
              onOpenRecording={(id) => {
                const recording = recordings.find((item) => item.id === id);
                if (recording) {
                  setPage("nights");
                  void openNight(recording);
                }
              }}
              onDataChanged={refresh}
            />
            <div className="settings-heading">
              <div className="settings-icon">
                <ArrowDownToLine size={18} />
              </div>
              <div>
                <h2>Экспорт и удаление</h2>
                <p>Заберите данные или очистите локальное хранилище.</p>
              </div>
            </div>
            <BackupPanel recordingActive={mode === "recording"} />
            <div className="data-actions">
              <button
                className="outline-button"
                onClick={() => {
                  setPage("nights");
                  setNotice({
                    text: "Выберите ночь, откройте запись и нажмите «Скачать аудио», чтобы выбрать папку сохранения.",
                    tone: "info",
                  });
                }}
              >
                <Download size={14} /> Выбрать аудиозапись для скачивания
              </button>
              <button className="outline-button" onClick={exportJournalBackup}>
                <FileText size={14} /> Скачать дневник (.json)
              </button>
              <button
                className="danger-button"
                disabled={
                  !settingsLoaded ||
                  mode !== "idle" ||
                  recordings.some(
                    (recording) => recording.status === "recording",
                  )
                }
                title={
                  !settingsLoaded
                    ? "Дождитесь загрузки локальных данных"
                    : mode !== "idle"
                      ? "Сначала завершите текущую запись"
                      : recordings.some(
                            (recording) => recording.status === "recording",
                          )
                        ? "Завершите запись, которая выполняется в другой вкладке"
                        : undefined
                }
                onClick={async () => {
                  if (
                    !settingsLoaded ||
                    mode !== "idle" ||
                    recordings.some(
                      (recording) => recording.status === "recording",
                    ) ||
                    !window.confirm(
                      "Удалить все аудиозаписи, дневник и настройки микрофона с этого устройства без возможности восстановления? Сначала скачайте нужные данные.",
                    )
                  )
                    return;
                  let localStoreCleared = false;
                  try {
                    pauseAudioPlayback();
                    await clearAllData();
                    localStoreCleared = true;
                    settingsRef.current = DEFAULT_SETTINGS;
                    persistedSettingsRef.current = DEFAULT_SETTINGS;
                    setSettings(DEFAULT_SETTINGS);
                    setSetupRequired(true);
                    await resetPersonalExamples();
                    if (macNativeServices)
                      await invoke("clear_recording_mirrors");
                    setPage("overview");
                    setHistorySearch("");
                    setHistoryRange("all");
                    setHistoryStatus("all");
                    await refresh();
                    setNotice({
                      text: "Все записи, заметки и настройки удалены с этого устройства.",
                      tone: "success",
                    });
                  } catch (error) {
                    setNotice({
                      text: localStoreCleared
                        ? `Основные записи удалены, но очистка дополнительных данных завершилась ошибкой: ${error instanceof Error ? error.message : "неизвестная ошибка"}. Повторите очистку, чтобы завершить её.`
                        : error instanceof Error
                          ? error.message
                          : "Не удалось полностью очистить хранилище. Попробуйте ещё раз.",
                      tone: localStoreCleared ? "warning" : "error",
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
      {showMacSecurityHelp && (
        <div
          className="mac-security-backdrop"
          role="presentation"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget)
              setShowMacSecurityHelp(false);
          }}
        >
          <section
            ref={macSecurityDialogRef}
            className="mac-security-dialog"
            role="dialog"
            aria-modal="true"
            aria-labelledby="mac-security-title"
          >
            <button
              className="mac-security-close"
              aria-label="Закрыть инструкцию по защите данных"
              onClick={() => setShowMacSecurityHelp(false)}
            >
              <X size={18} />
            </button>
            <span className="modal-kicker">ЗАЩИТА ДАННЫХ НА MAC</span>
            <h2 id="mac-security-title">Включите FileVault</h2>
            <p>
              Приложение хранит записи локально и не шифрует их отдельно.
              FileVault шифрует диск Mac, когда компьютер выключен или
              заблокирован.
            </p>
            <ol>
              <li>
                Включите FileVault в «Системные настройки → Конфиденциальность и
                безопасность → FileVault».
              </li>
              <li>
                Сохраните ключ восстановления отдельно от Mac. Без пароля и
                ключа восстановить доступ к диску может быть невозможно.
              </li>
              <li>
                Экспортированные файлы и резервные копии храните в защищённом
                месте; FileVault сам по себе не защищает копию после переноса на
                другой диск.
              </li>
            </ol>
            {securitySettingsError && (
              <p className="mac-security-error" role="alert">
                {securitySettingsError}
              </p>
            )}
            <div className="mac-security-actions">
              <button
                className="button-primary small"
                onClick={async () => {
                  setSecuritySettingsError("");
                  try {
                    await invoke("open_filevault_settings");
                    setShowMacSecurityHelp(false);
                    setNotice({
                      text: "Открыли панель FileVault. Следуйте инструкциям macOS и сохраните способ восстановления.",
                      tone: "info",
                    });
                  } catch {
                    setSecuritySettingsError(
                      "Не удалось открыть панель автоматически. Откройте  → Системные настройки → Конфиденциальность и безопасность → FileVault.",
                    );
                  }
                }}
              >
                <ShieldCheck size={15} /> Открыть FileVault
              </button>
              <button
                className="outline-button"
                onClick={() => setShowMacSecurityHelp(false)}
              >
                Понятно
              </button>
            </div>
          </section>
        </div>
      )}
    </>
  );

  useEffect(() => {
    mcpActionRef.current = async (method, params) => {
      switch (method) {
        case "app.status":
          return {
            platform: "macOS",
            desktop: isTauri(),
            loaded: settingsLoaded,
            page,
            mode,
            paused,
            elapsedSeconds: elapsedRef.current,
            microphoneMeterAvailable: audioMeterAvailable,
            alarm: summarizeAlarmForMcp(settingsRef.current.alarm),
            recordingCount: recordings.length,
            hasActiveRecording: Boolean(activeRecordingIdRef.current),
          };
        case "recordings.list":
          return recordings.map((recording) => ({
            ...recording,
            journal: journals[recording.id] ?? null,
          }));
        case "recordings.get": {
          const id = typeof params.id === "string" ? params.id : "";
          const [recording, journal] = await Promise.all([
            getRecording(id),
            getJournal(id),
          ]);
          if (!recording) throw new Error("Запись не найдена.");
          return { recording, journal: journal ?? null };
        }
        case "recordings.audio_part": {
          const id = typeof params.id === "string" ? params.id : "";
          const index = Number(params.index);
          const blob = await getRecordingAudioPart(id, index);
          const bytes = new Uint8Array(await blob.arrayBuffer());
          let binary = "";
          for (let offset = 0; offset < bytes.length; offset += 0x8000)
            binary += String.fromCharCode(
              ...bytes.subarray(offset, offset + 0x8000),
            );
          return {
            recordingId: id,
            index,
            mimeType: blob.type || "application/octet-stream",
            byteLength: bytes.byteLength,
            base64: btoa(binary),
          };
        }
        case "settings.get":
          return settingsRef.current;
        case "settings.update": {
          const update = params.settings;
          if (!update || typeof update !== "object" || Array.isArray(update))
            throw new Error("Передайте объект settings.");
          const patch = update as Partial<AppSettings>;
          const current = settingsRef.current;
          const next: AppSettings = {
            ...current,
            ...patch,
            profile: patch.profile
              ? { ...current.profile, ...patch.profile }
              : current.profile,
            alarm: patch.alarm
              ? { ...current.alarm, ...patch.alarm }
              : current.alarm,
          };
          const saved = await persistSettings(next, Boolean(patch.profile));
          return { saved, settings: settingsRef.current };
        }
        case "recording.start":
          void startRecording().catch(() => undefined);
          return { starting: true, status: mode };
        case "recording.stop":
          stopRecording();
          return { stopping: true };
        case "navigation.go": {
          const destination = params.page;
          if (
            destination !== "overview" &&
            destination !== "record" &&
            destination !== "nights" &&
            destination !== "trends" &&
            destination !== "journal" &&
            destination !== "settings"
          )
            throw new Error("Неизвестный раздел приложения.");
          setPage(destination);
          return { page: destination };
        }
        case "recordings.delete": {
          const id = typeof params.id === "string" ? params.id : "";
          if (activeRecordingIdRef.current === id)
            throw new Error("Сначала завершите активную запись.");
          const currentRecording = await getRecording(id);
          if (!currentRecording) throw new Error("Запись не найдена.");
          if (currentRecording.status === "recording")
            throw new Error("Сначала завершите активную запись.");
          await removeRecording(id);
          let mirrorCleanupPending = false;
          if (macNativeServices)
            try {
              await invoke("delete_recording_mirror", { recordingId: id });
            } catch {
              mirrorCleanupPending = true;
            }
          if (selectedNightRef.current?.id === id) pauseAudioPlayback();
          await refresh();
          return { deleted: id, mirrorCleanupPending };
        }
        case "data.clear": {
          if (
            mode !== "idle" ||
            recordings.some((item) => item.status === "recording")
          )
            throw new Error("Завершите запись перед очисткой данных.");
          pauseAudioPlayback();
          let primaryStoreCleared = false;
          try {
            await clearAllData();
            primaryStoreCleared = true;
            settingsRef.current = DEFAULT_SETTINGS;
            persistedSettingsRef.current = DEFAULT_SETTINGS;
            setSettings(DEFAULT_SETTINGS);
            setSetupRequired(true);
            await resetPersonalExamples();
            if (macNativeServices) await invoke("clear_recording_mirrors");
            setPage("overview");
            await refresh();
            return { cleared: true };
          } catch (error) {
            if (primaryStoreCleared)
              return {
                cleared: true,
                partial: true,
                retryable: true,
                error:
                  error instanceof Error
                    ? error.message
                    : "Не удалось очистить дополнительные данные.",
              };
            throw error;
          }
        }
        default:
          throw new Error(`Неизвестная команда приложения: ${method}`);
      }
    };
  });

  useEffect(() => {
    const hasTauriRuntime =
      typeof window !== "undefined" &&
      (isTauri() || "__TAURI_INTERNALS__" in window);
    if (!hasTauriRuntime) return;
    let active = true;
    let unlisten: (() => void) | undefined;
    const registerMcpListener = async () => {
      const cleanup = await listen<{
        id: string;
        method: string;
        params: Record<string, unknown>;
      }>("xrapa://mcp-request", async ({ payload }) => {
        if (!active) return;
        let result: unknown;
        try {
          result = await mcpActionRef.current(
            payload.method,
            payload.params ?? {},
          );
        } catch (error) {
          result = {
            error:
              error instanceof Error
                ? error.message
                : "Ошибка команды приложения.",
          };
        }
        await invoke("mcp_respond", {
          requestId: payload.id,
          result,
        }).catch((error: unknown) => {
          console.error("Не удалось вернуть ответ MCP в приложение:", error);
        });
      });
      if (!active) {
        cleanup();
        return;
      }
      unlisten = cleanup;
      await invoke("mcp_frontend_ready");
    };
    void registerMcpListener().catch((error: unknown) => {
      const message = error instanceof Error ? error.message : String(error);
      console.error("Не удалось зарегистрировать MCP-обработчик:", error);
      void invoke("mcp_frontend_failed", { error: message }).catch(
        (reportError: unknown) => {
          console.error(
            "Не удалось передать ошибку MCP в нативную часть:",
            reportError,
          );
        },
      );
    });
    return () => {
      active = false;
      unlisten?.();
    };
  }, []);

  const titles: Record<Page, string> = {
    overview: "Сегодня",
    record: "Запись ночи",
    nights: "История",
    trends: "Динамика",
    journal: "Дневник",
    experiments: "Мои эксперименты",
    reports: "Отчёт PDF",
    settings: "Настройки",
  };
  return (
    <main
      className={`app-shell ${mode === "recording" && settings.nightAutomation.nightModeEnabled ? "night-mode-active" : ""} ${mode === "recording" && settings.nightAutomation.hideSecondary ? "night-mode-minimal" : ""} ${mode === "recording" && settings.nightAutomation.lockControls ? "night-controls-locked" : ""}`}
      id="home"
    >
      <aside
        ref={mobileSidebarRef}
        tabIndex={-1}
        className={`sidebar ${mobileMenu ? "sidebar-open" : ""}`}
        inert={mode === "recording" && settings.nightAutomation.lockControls}
        aria-label="Боковая панель"
      >
        {renderSidebar()}
      </aside>
      <div className="main-area">
        <header
          className="topbar"
          inert={mode === "recording" && settings.nightAutomation.lockControls}
        >
          <button
            ref={mobileMenuButtonRef}
            className="mobile-menu"
            onClick={() =>
              mobileMenu ? closeMobileMenu() : setMobileMenu(true)
            }
            aria-label={mobileMenu ? "Закрыть меню" : "Открыть меню"}
            aria-expanded={mobileMenu}
            aria-controls="primary-navigation"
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
              aria-label="Справка и обратная связь"
              onClick={() => setShowFeedback(true)}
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
                {notice.download && (
                  <a
                    className="notice-download-link"
                    href={notice.download.href}
                    download={notice.download.fileName}
                    onClick={() => {
                      const downloadUrl = notice.download?.href;
                      if (browserDownloadCleanupRef.current !== undefined)
                        window.clearTimeout(browserDownloadCleanupRef.current);
                      browserDownloadCleanupRef.current = window.setTimeout(
                        () => {
                          if (
                            downloadUrl &&
                            browserDownloadUrlRef.current === downloadUrl
                          ) {
                            URL.revokeObjectURL(downloadUrl);
                            browserDownloadUrlRef.current = null;
                          }
                          browserDownloadCleanupRef.current = undefined;
                        },
                        60_000,
                      );
                    }}
                  >
                    Скачать файл: {notice.download.fileName}
                  </a>
                )}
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
          {page === "experiments" && (
            <>
              <PageHeading
                eyebrow="ЛИЧНЫЕ НАБЛЮДЕНИЯ"
                title="Мои эксперименты"
                subtitle="Фиксируйте выбранные изменения и сравнивайте только то, что отметили фактически."
              />
              <ExperimentsPanel
                recordings={recordings}
                journals={journals}
                now={now}
                onOpenNight={(id) => {
                  const night = recordings.find((row) => row.id === id);
                  if (night) void openNight(night);
                }}
              />
            </>
          )}
          {page === "reports" && (
            <>
              <PageHeading
                eyebrow="ДЛЯ ЛИЧНОГО ПРОСМОТРА"
                title="Отчёт о наблюдениях"
                subtitle="Предварительный просмотр локального документа для печати или сохранения в PDF."
              />
              <PdfReportPanel
                recordings={recordings}
                journals={journals}
                now={now}
                settings={settings}
              />
            </>
          )}
          {page === "settings" && renderSettings()}
          {settingsLoaded && (
            <AlarmPanel
              settings={settings.alarm}
              recordingActive={mode === "recording" && !paused}
              recordingInProgress={mode === "recording"}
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
              onRinging={() => setShowAlarmPanel(true)}
              onSave={(alarm) => persistSettings({ ...settings, alarm })}
            />
          )}
          {page === "settings" && <AppFooter persistent={persistent} />}
        </div>
      </div>
      {setupRequired && (
        <ProfileSetupDialog
          initial={settings.profile}
          today={localDateKey(now)}
          ready={settingsLoaded}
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
          onClick={closeMobileMenu}
        />
      )}
      {showFeedback && (
        <FeedbackDialog onClose={() => setShowFeedback(false)} />
      )}
      {selectedNight && (
        <NightDetail
          night={selectedNight}
          journal={journals[selectedNight.id]}
          url={playerUrl}
          audioRef={audioRef}
          eventTarget={selectedEventTarget}
          onEventTargetHandled={() => setSelectedEventTarget(null)}
          onClose={pauseAudioPlayback}
          onDownload={() => downloadNight(selectedNight)}
          onJournal={() => {
            setJournalNight(selectedNight);
            pauseAudioPlayback();
          }}
          onImportBiometrics={async (json) => {
            const currentNight = selectedNightRef.current;
            if (!currentNight)
              throw new Error("Ночная запись больше не открыта.");
            const imported = importBiometricsIntoSession(currentNight, json);
            const samples = imported.biometrics ?? [];
            if (!samples.length)
              throw new Error(
                "В файле нет измерений, попадающих по времени в эту ночную запись.",
              );
            await saveRecordingBiometrics(currentNight.id, samples);
            const updated = await getRecording(currentNight.id);
            if (updated && selectedNightRef.current?.id === currentNight.id)
              setSelectedNight(updated);
            await refresh();
            return samples.length;
          }}
          onClearBiometrics={async () => {
            const currentNight = selectedNightRef.current;
            if (!currentNight)
              throw new Error("Ночная запись больше не открыта.");
            await saveRecordingBiometrics(currentNight.id, []);
            const updated = await getRecording(currentNight.id);
            if (updated && selectedNightRef.current?.id === currentNight.id)
              setSelectedNight(updated);
            await refresh();
          }}
          onSaveReview={async (event, review, note) => {
            const recordingId = selectedNight.id;
            await saveSnoreEventReview(recordingId, event.id, review, note, {
              userReview: event.userReview,
              userNote: event.userNote,
            });
            if (
              review &&
              event.personalizationEmbedding &&
              event.personalizationEmbedding.length ===
                PERSONAL_EMBEDDING_DIMENSIONS &&
              event.score >= 0.45 &&
              event.score <= 0.8
            ) {
              await savePersonalExample({
                id: `${recordingId}:${event.id}`,
                recordingId,
                createdAt: Date.now(),
                label: review,
                score: event.score,
                embedding: event.personalizationEmbedding,
              });
            }
            const updated = await getRecording(recordingId);
            if (updated && selectedNightRef.current?.id === recordingId)
              setSelectedNight(updated);
            await refresh();
          }}
        />
      )}
      {journalNight && (
        <JournalEditor
          night={journalNight}
          initial={journals[journalNight.id] ?? blankJournal(journalNight.id)}
          remedyOptions={experimentPreferences}
          onPreferencesChange={async (next) =>
            setExperimentPreferencesState(await saveExperimentPreferences(next))
          }
          onClose={() => setJournalNight(null)}
          onSave={saveNightJournal}
        />
      )}
    </main>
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
        <b>храпанет</b> <i>·</i>{" "}
        <a href="https://xrapa.net" target="_blank" rel="noopener noreferrer">
          xrapa.net
        </a>{" "}
        <i>·</i> Забота о сне без лишнего шума
      </span>
      <span>
        <ShieldCheck size={13} />
        {persistent === true
          ? "Браузер пометил хранилище как постоянное"
          : persistent === false
            ? "Браузер может очистить хранилище автоматически"
            : "Статус хранилища неизвестен"}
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
        aria-label={title}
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
  onDevicesChange,
  onTestingChange,
  onNotice,
}: {
  deviceId: string;
  disabled: boolean;
  onDevicesChange: () => void;
  onTestingChange: (active: boolean) => void;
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
      onTestingChange(false);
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
    [cleanup, onNotice, onTestingChange],
  );

  useEffect(
    () => () => {
      generationRef.current += 1;
      activeRef.current = false;
      onTestingChange(false);
      cleanup();
    },
    [cleanup, onTestingChange],
  );

  const startTest = async () => {
    if (disabled || activeRef.current) return;
    activeRef.current = true;
    onTestingChange(true);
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
      onDevicesChange();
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
      onTestingChange(false);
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
            title={
              night.status === "recording"
                ? "Сначала завершите запись"
                : "Удалить запись"
            }
            aria-label={`Удалить запись ${dateLong(night.startedAt)}`}
            disabled={night.status === "recording"}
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
  period,
}: {
  recordings: Recording[];
  now: number;
  days?: number;
  period?: AnalyticsPeriod;
}) {
  const items = period
    ? (() => {
        const bounds = getPeriodBounds(period, now);
        if (!bounds) return [];
        const first = new Date(bounds.start);
        const last = new Date(bounds.end - 1);
        const firstUtc = Date.UTC(
          first.getFullYear(),
          first.getMonth(),
          first.getDate(),
        );
        const lastUtc = Date.UTC(
          last.getFullYear(),
          last.getMonth(),
          last.getDate(),
        );
        const calendarDays = Math.max(
          1,
          Math.floor((lastUtc - firstUtc) / 86_400_000) + 1,
        );
        const daysPerBucket = Math.max(1, Math.ceil(calendarDays / 90));
        const bucketCount = Math.ceil(calendarDays / daysPerBucket);
        const buckets = Array.from({ length: bucketCount }, (_, index) => {
          const dayOffset = index * daysPerBucket;
          const startDate = new Date(
            first.getFullYear(),
            first.getMonth(),
            first.getDate() + dayOffset,
            12,
          );
          const bucketDayCount = Math.min(
            daysPerBucket,
            calendarDays - dayOffset,
          );
          const endDate = new Date(
            first.getFullYear(),
            first.getMonth(),
            first.getDate() + dayOffset + bucketDayCount - 1,
            12,
          );
          return {
            date: startDate,
            endDate,
            bucketDayCount,
            duration: 0,
            count: 0,
          };
        });
        const included = filterAnalyticsPeriod(recordings, period, now);
        for (const night of included) {
          const key = analyticsLocalDateKey(night.startedAt);
          const [year, month, day] = key.split("-").map(Number);
          const offset = Math.floor(
            (Date.UTC(year, month - 1, day) - firstUtc) / 86_400_000,
          );
          const bucketIndex = Math.floor(offset / daysPerBucket);
          const bucket = buckets[bucketIndex];
          if (!bucket) continue;
          bucket.duration += night.duration / 3_600;
          bucket.count += 1;
        }
        return buckets;
      })()
    : Array.from({ length: days }, (_, index) => {
        const date = new Date(now);
        date.setHours(12, 0, 0, 0);
        date.setDate(date.getDate() - (days - index - 1));
        const start = new Date(date);
        start.setHours(0, 0, 0, 0);
        const end = new Date(start);
        end.setDate(end.getDate() + 1);
        const nights = recordings.filter(
          (night) =>
            night.startedAt >= start.getTime() &&
            night.startedAt < end.getTime(),
        );
        return {
          date,
          endDate: date,
          bucketDayCount: 1,
          duration:
            nights.reduce((sum, night) => sum + night.duration, 0) / 3_600,
          count: nights.length,
        };
      });
  const max = Math.max(8, ...items.map((item) => item.duration));
  const scaleMax = Math.ceil(max / 4) * 4;
  return (
    <div
      className={`week-bars ${items.length > 7 ? "fortnight-bars" : ""}`}
      role="img"
      aria-label={
        period
          ? `Продолжительность записей по ${items.length} локальным временным группам выбранного периода`
          : `Записи за последние ${days} дней`
      }
    >
      <div className="bar-guides">
        <span>{scaleMax} ч</span>
        <span>{scaleMax / 2} ч</span>
        <span>0 ч</span>
      </div>
      <div className="bar-columns">
        {items.map((item, index) => (
          <div
            className="bar-column"
            key={index}
            title={`${dateShort(item.date.getTime())}${period && item.bucketDayCount > 1 ? ` — до ${dateShort(item.endDate.getTime())}` : ""}: ${item.duration.toFixed(1)} ч · ${item.count} записей`}
          >
            <div className="bar-track">
              <i
                className={item.count ? "has-recording" : ""}
                style={{
                  height: item.duration
                    ? `${Math.max(4, (item.duration / scaleMax) * 100)}%`
                    : "3px",
                }}
              />
            </div>
            <span>
              {items.length > 7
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
  const data = [...recordings].reverse().map((night) => {
    const samples = getValidSoundSamples(night);
    if (samples.length)
      return {
        night,
        meanRms:
          samples.reduce((sum, sample) => sum + sample.rms, 0) / samples.length,
        peak: samples.reduce(
          (value, sample) => Math.max(value, sample.peak),
          0,
        ),
      };
    const summary = night.soundSignalSummary;
    return {
      night,
      meanRms:
        summary &&
        Number.isFinite(summary.meanRms) &&
        summary.meanRms >= 0 &&
        summary.meanRms <= 1
          ? summary.meanRms
          : null,
      peak:
        summary &&
        Number.isFinite(summary.peak) &&
        summary.peak >= 0 &&
        summary.peak <= 1
          ? summary.peak
          : null,
    };
  });
  if (!data.some(({ meanRms }) => meanRms !== null))
    return (
      <div className="sound-empty">
        <Activity size={18} /> Для этих записей нет сохранённых измерений уровня
        сигнала.
      </div>
    );
  return (
    <div className="sound-bars">
      {data.map(({ night, meanRms, peak }) =>
        meanRms === null || peak === null ? (
          <div
            className="sound-bar-no-data"
            key={night.id}
            title={`${dateShort(night.startedAt)}: измерения уровня сигнала не сохранены`}
          >
            <span aria-hidden="true">—</span>
            <small>{dateShort(night.startedAt)}</small>
          </div>
        ) : (
          <div
            key={night.id}
            title={`${dateShort(night.startedAt)}: активность сигнала ${(meanRms * 100).toFixed(0)}%`}
          >
            <span>
              <i style={{ height: `${Math.max(3, meanRms * 100)}%` }} />
              <i style={{ height: `${Math.max(3, peak * 60)}%` }} />
            </span>
            <small>{dateShort(night.startedAt)}</small>
          </div>
        ),
      )}
    </div>
  );
}
function JournalTags({ journal }: { journal: NightJournal }) {
  const boolLabels: [keyof NightJournal, string][] = [
    ["alcohol", "Алкоголь"],
    ["caffeine", "Кофеин"],
    ["lateMeal", "Поздний ужин"],
    ["congestion", "Заложенность"],
    ["nicotine", "Курение"],
    ["eveningExercise", "Активность вечером"],
    ["cold", "Простуда"],
    ["openWindow", "Открытое окно"],
    ["humidifier", "Увлажнитель"],
    ["highPillow", "Высокая подушка"],
    ["witnessedBreathingPause", "Паузы дыхания"],
    ["gaspingOrChoking", "Удушье во сне"],
    ["daytimeSleepiness", "Дневная сонливость"],
    ["morningHeadache", "Головная боль утром"],
  ];
  const facts = boolLabels.flatMap(([key, label]) => {
    const value = journal[key];
    return typeof value === "boolean"
      ? [`${label}: ${value ? "да" : "нет"}`]
      : [];
  });
  const devices =
    journal.devicesUsed === undefined
      ? []
      : SLEEP_DEVICE_OPTIONS.filter((device) =>
          journal.devicesUsed!.includes(device.id),
        );
  const hasAny =
    facts.length > 0 ||
    journal.position !== undefined ||
    journal.stressLevel !== undefined ||
    journal.fatigueBeforeBed !== undefined ||
    journal.bedroomTemperatureC !== undefined ||
    journal.devicesUsed !== undefined ||
    journal.rested !== undefined ||
    journal.morningCheckIn?.rested !== undefined ||
    Boolean(
      journal.note.trim() ||
      journal.additionalNotes?.trim() ||
      journal.morningCheckIn?.comment?.trim(),
    );
  return (
    <div className="journal-tags">
      {hasAny ? (
        facts.map((tag) => <span key={tag}>{tag}</span>)
      ) : (
        <span className="neutral-tag">Дневник не заполнен</span>
      )}
      {journal.position !== undefined && (
        <span>
          Положение:{" "}
          {
            {
              back: "спина",
              side: "бок, сторона неизвестна",
              "left-side": "левый бок",
              "right-side": "правый бок",
              stomach: "живот",
              mixed: "смешанное",
              unknown: "не знаю",
            }[journal.position]
          }
        </span>
      )}
      {journal.stressLevel !== undefined && (
        <span>Стресс: {journal.stressLevel}/5</span>
      )}
      {journal.fatigueBeforeBed !== undefined && (
        <span>Усталость: {journal.fatigueBeforeBed}/5</span>
      )}
      {journal.bedroomTemperatureC !== undefined && (
        <span>Температура: {journal.bedroomTemperatureC} °C</span>
      )}
      {journal.devicesUsed !== undefined && !devices.length && (
        <span className="neutral-tag">Средства: не использовал</span>
      )}
      {devices.map((device) => (
        <span className="device-tag" key={device.id}>
          {device.label}
        </span>
      ))}
      {(journal.note || journal.additionalNotes) && (
        <span className="note-indicator">
          <FileText size={11} /> Заметка
        </span>
      )}
    </div>
  );
}

function PersonalizationSettings() {
  const [count, setCount] = useState<number | null>(null);
  const [calibratedThreshold, setCalibratedThreshold] = useState<number | null>(
    null,
  );
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  useEffect(() => {
    let active = true;
    void getPersonalExamples().then(
      (examples) => {
        if (active) setCount(examples.length);
      },
      () => {
        if (active) setCount(null);
      },
    );
    void getPersonalLayer().then((layer) => {
      if (active) setCalibratedThreshold(layer?.threshold ?? null);
    });
    return () => {
      active = false;
    };
  }, []);
  const reset = async () => {
    setBusy(true);
    setMessage("");
    try {
      await resetPersonalExamples();
      setCount(0);
      setCalibratedThreshold(null);
      setMessage(
        "Личные примеры и адаптер удалены. Используется заводская модель.",
      );
    } catch (error) {
      setMessage(
        error instanceof Error
          ? error.message
          : "Не удалось сбросить личные данные.",
      );
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="settings-control personal-layer-settings">
      <b>Локальная персонализация</b>
      <small>
        {count === null
          ? "Данные доступны только в локальном хранилище браузера."
          : `${count} из максимум 100 явно размеченных пограничных окон.`}{" "}
        Для обучения нужно не менее двух примеров каждого класса. После явных
        оценок минимум из двух ночных записей персонально калибруется и порог
        {calibratedThreshold === null
          ? " (пока используется общий порог)."
          : ` (сейчас ${calibratedThreshold.toFixed(2)}).`}{" "}
        Заводские веса не меняются.
      </small>
      <button
        type="button"
        disabled={busy || count === 0}
        onClick={() => void reset()}
      >
        {busy ? "Сбрасываем…" : "Сбросить персональный слой"}
      </button>
      {message && (
        <span role="status" aria-live="polite">
          {message}
        </span>
      )}
    </div>
  );
}

function BorderlineReviewButtons({
  event,
  onSave,
}: {
  event: SnoreEvent;
  onSave: (
    event: SnoreEvent,
    review: SnoreEventReview | undefined,
    note: string,
  ) => Promise<void>;
}) {
  const [saving, setSaving] = useState(false);
  const [status, setStatus] = useState("");
  const choose = async (review: SnoreEventReview) => {
    setSaving(true);
    setStatus("");
    try {
      await onSave(event, review, "");
      setStatus(
        review === "sounds_like_snore"
          ? "Отмечено: мой храп. Адаптер включится после минимум двух примеров каждого класса."
          : "Отмечено: не храп (шум/речь). Адаптер включится после минимум двух примеров каждого класса.",
      );
    } catch (error) {
      setStatus(
        error instanceof Error
          ? `Не удалось сохранить: ${error.message}`
          : "Не удалось сохранить оценку.",
      );
    } finally {
      setSaving(false);
    }
  };
  return (
    <div className="snore-review-form">
      <div className="review-actions">
        <button
          type="button"
          disabled={saving || event.userReview === "sounds_like_snore"}
          onClick={() => void choose("sounds_like_snore")}
        >
          Мой храп
        </button>
        <button
          type="button"
          disabled={saving || event.userReview === "other_sound"}
          onClick={() => void choose("other_sound")}
        >
          Не храп (шум/речь)
        </button>
      </div>
      {status && (
        <span role="status" aria-live="polite">
          {status}
        </span>
      )}
    </div>
  );
}

function SnoreEventReviewForm({
  event,
  onSave,
}: {
  event: SnoreEvent;
  onSave: (
    event: SnoreEvent,
    review: SnoreEventReview | undefined,
    note: string,
  ) => Promise<void>;
}) {
  const [review, setReview] = useState<SnoreEventReview | "">(
    event.userReview ?? "",
  );
  const [note, setNote] = useState(event.userNote ?? "");
  const [savedReview, setSavedReview] = useState<SnoreEventReview | "">(
    event.userReview ?? "",
  );
  const [savedNote, setSavedNote] = useState(event.userNote ?? "");
  const [status, setStatus] = useState("");
  const [saving, setSaving] = useState(false);
  const dirty = review !== savedReview || note.trim() !== savedNote;

  const submit = async () => {
    setSaving(true);
    setStatus("");
    try {
      const normalizedNote = note.trim().slice(0, 500);
      const normalizedReview = review || undefined;
      await onSave(event, normalizedReview, normalizedNote);
      setSavedReview(review);
      setSavedNote(normalizedNote);
      setNote(normalizedNote);
      setStatus("Ваша оценка сохранена на этом устройстве.");
    } catch (error) {
      setStatus(
        error instanceof Error
          ? `Не удалось сохранить оценку: ${error.message}`
          : "Не удалось сохранить оценку.",
      );
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="snore-review-form">
      <label>
        Ваша оценка
        <select
          value={review}
          disabled={saving}
          onChange={(event) => {
            setReview(event.target.value as typeof review);
            setStatus("");
          }}
        >
          <option value="">Не проверено</option>
          <option value="sounds_like_snore">Похоже на храп</option>
          <option value="other_sound">Другой звук</option>
        </select>
      </label>
      <label>
        Личная заметка к фрагменту
        <textarea
          value={note}
          disabled={saving}
          maxLength={500}
          rows={2}
          placeholder="Необязательно"
          onChange={(event) => {
            setNote(event.target.value);
            setStatus("");
          }}
        />
      </label>
      <button type="button" disabled={!dirty || saving} onClick={submit}>
        {saving ? "Сохраняем…" : "Сохранить оценку"}
      </button>
      {status && (
        <span role="status" aria-live="polite">
          {status}
        </span>
      )}
    </div>
  );
}

function NightDetail({
  night,
  journal,
  url,
  audioRef,
  eventTarget,
  onEventTargetHandled,
  onClose,
  onDownload,
  onJournal,
  onSaveReview,
  onImportBiometrics,
  onClearBiometrics,
}: {
  night: Recording;
  journal?: NightJournal;
  url: string | null;
  audioRef: React.RefObject<HTMLAudioElement | null>;
  eventTarget: {
    recordingId: string;
    eventId: string;
    mode: "play" | "jump";
  } | null;
  onEventTargetHandled: () => void;
  onClose: () => void;
  onDownload: () => void;
  onJournal: () => void;
  onSaveReview: (
    event: SnoreEvent,
    review: SnoreEventReview | undefined,
    note: string,
  ) => Promise<void>;
  onImportBiometrics: (json: string) => Promise<number>;
  onClearBiometrics: () => Promise<void>;
}) {
  const dialogRef = useModalFocus<HTMLElement>();
  const [playing, setPlaying] = useState(false);
  const [current, setCurrent] = useState(0);
  const [length, setLength] = useState(night.duration);
  const [clipEnd, setClipEnd] = useState<number | null>(null);
  const [playbackError, setPlaybackError] = useState("");
  const [playbackLoading, setPlaybackLoading] = useState(false);
  const [biometricBusy, setBiometricBusy] = useState(false);
  const [biometricStatus, setBiometricStatus] = useState("");
  const biometricFileRef = useRef<HTMLInputElement>(null);
  const playbackRequestRef = useRef(0);
  const cancelMetadataWaitRef = useRef<(() => void) | null>(null);
  const metrics = getNightAudioMetrics(night);
  const morningReport = buildMorningSleepReport(night, journal);
  const visibleEvents = getValidSnoreEvents(night);
  const reviewCandidates = (night.snoreReviewCandidates ?? []).slice(0, 5);
  const respiratoryEvents = getValidRespiratoryAcousticEvents(night);
  const waveformBuckets = Array.from({ length: 76 }, () => ({
    sum: 0,
    peak: 0,
    timeSum: 0,
    count: 0,
  }));
  const waveformDuration = Math.max(1, night.duration);
  for (const sample of getValidSoundSamples(night)) {
    const index = Math.min(
      waveformBuckets.length - 1,
      Math.floor((sample.second / waveformDuration) * waveformBuckets.length),
    );
    const bucket = waveformBuckets[index];
    bucket.sum += sample.rms;
    bucket.peak = Math.max(bucket.peak, sample.peak);
    bucket.timeSum += sample.second;
    bucket.count += 1;
  }
  useEffect(
    () => () => {
      playbackRequestRef.current += 1;
      cancelMetadataWaitRef.current?.();
      cancelMetadataWaitRef.current = null;
    },
    [],
  );
  useEffect(() => {
    playbackRequestRef.current += 1;
    cancelMetadataWaitRef.current?.();
    cancelMetadataWaitRef.current = null;
    const audio = audioRef.current;
    if (!audio) return;
    audio.pause();
    setPlaying(false);
    setPlaybackLoading(false);
    if (!url) {
      audio.removeAttribute("src");
      audio.load();
      return;
    }
    audio.src = url;
    audio.load();
  }, [url, audioRef]);
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (isTopmostModalEscape(event, dialogRef.current)) onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [dialogRef, onClose]);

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
        if (cancelMetadataWaitRef.current === cancel)
          cancelMetadataWaitRef.current = null;
      };
      const ready = () => {
        cleanup();
        resolve();
      };
      const failed = () => {
        cleanup();
        reject(new Error("Браузер не смог прочитать аудиофайл этой записи."));
      };
      const cancel = () => {
        cleanup();
        reject(new Error("Воспроизведение отменено."));
      };
      cancelMetadataWaitRef.current = cancel;
      audio.addEventListener("loadedmetadata", ready, { once: true });
      audio.addEventListener("error", failed, { once: true });
      audio.load();
    });
  };
  const seek = (value: number) => {
    setClipEnd(null);
    if (audioRef.current) audioRef.current.currentTime = value;
    setCurrent(value);
  };
  const toggle = async () => {
    if (playbackLoading) return;
    const audio = audioRef.current;
    if (!audio || !url) return;
    setPlaybackError("");
    if (playing) {
      audio.pause();
      return;
    }
    const requestId = ++playbackRequestRef.current;
    cancelMetadataWaitRef.current?.();
    setPlaybackLoading(true);
    try {
      await waitForAudioMetadata(audio);
      if (requestId !== playbackRequestRef.current) return;
      await audio.play();
      if (requestId !== playbackRequestRef.current) {
        audio.pause();
        return;
      }
      setPlaying(true);
    } catch (error) {
      if (requestId !== playbackRequestRef.current) return;
      setPlaying(false);
      setPlaybackError(
        error instanceof Error
          ? error.message
          : "Не удалось воспроизвести запись. Проверьте звук устройства.",
      );
    } finally {
      if (requestId === playbackRequestRef.current) setPlaybackLoading(false);
    }
  };
  const stopPlayback = () => {
    playbackRequestRef.current += 1;
    cancelMetadataWaitRef.current?.();
    cancelMetadataWaitRef.current = null;
    if (audioRef.current) {
      audioRef.current.pause();
      audioRef.current.currentTime = 0;
    }
    setCurrent(0);
    setClipEnd(null);
    setPlaying(false);
    setPlaybackLoading(false);
  };
  const playEvent = async (event: SnoreEvent) => {
    if (playbackLoading) return;
    const audio = audioRef.current;
    if (!audio || !url) return;
    const requestId = ++playbackRequestRef.current;
    cancelMetadataWaitRef.current?.();
    setPlaybackError("");
    setPlaybackLoading(true);
    try {
      await waitForAudioMetadata(audio);
      if (requestId !== playbackRequestRef.current) return;
      const from = Math.max(0, event.startSecond - 2);
      const to = Math.min(audio.duration || length, event.endSecond + 2);
      audio.currentTime = from;
      setCurrent(from);
      setClipEnd(to);
      await audio.play();
      if (requestId !== playbackRequestRef.current) {
        audio.pause();
        return;
      }
      setPlaying(true);
    } catch (error) {
      if (requestId !== playbackRequestRef.current) return;
      setPlaying(false);
      setPlaybackError(
        error instanceof Error
          ? error.message
          : "Не удалось воспроизвести фрагмент.",
      );
    } finally {
      if (requestId === playbackRequestRef.current) setPlaybackLoading(false);
    }
  };
  useEffect(() => {
    if (!eventTarget || eventTarget.recordingId !== night.id || !url) return;
    const target = eventTarget;
    const timer = window.setTimeout(() => {
      const event = visibleEvents.find((item) => item.id === target.eventId);
      if (event) {
        if (target.mode === "play") void playEvent(event);
        else seek(event.startSecond);
      }
      onEventTargetHandled();
    }, 0);
    return () => window.clearTimeout(timer);
    // The request is consumed after the dialog/audio DOM is mounted; refs/functions
    // are intentionally read from this render only for this one-shot user action.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    eventTarget?.eventId,
    eventTarget?.mode,
    eventTarget?.recordingId,
    night.id,
    url,
  ]);

  const playSample = async (second: number) => {
    if (playbackLoading) return;
    const audio = audioRef.current;
    if (!audio || !url) return;
    const requestId = ++playbackRequestRef.current;
    cancelMetadataWaitRef.current?.();
    setPlaybackError("");
    setPlaybackLoading(true);
    try {
      await waitForAudioMetadata(audio);
      if (requestId !== playbackRequestRef.current) return;
      const from = Math.max(0, second - 1);
      const to = Math.min(audio.duration || length, from + 6);
      audio.currentTime = from;
      setCurrent(from);
      setClipEnd(to);
      await audio.play();
      if (requestId !== playbackRequestRef.current) {
        audio.pause();
        return;
      }
      setPlaying(true);
    } catch (error) {
      if (requestId !== playbackRequestRef.current) return;
      setPlaying(false);
      setPlaybackError(
        error instanceof Error
          ? error.message
          : "Не удалось воспроизвести этот фрагмент.",
      );
    } finally {
      if (requestId === playbackRequestRef.current) setPlaybackLoading(false);
    }
  };
  const fmt = (sec: number) =>
    `${pad(Math.floor(sec / 60))}:${pad(Math.floor(sec % 60))}`;
  const importBiometricFile = async (file: File) => {
    setBiometricBusy(true);
    setBiometricStatus("");
    try {
      if (!file.name.toLowerCase().endsWith(".json"))
        throw new Error("Выберите файл с расширением .json.");
      if (file.size > 50 * 1024 * 1024)
        throw new Error("JSON-файл слишком большой (лимит 50 МБ).");
      const count = await onImportBiometrics(await file.text());
      setBiometricStatus(
        `Импортировано измерений: ${count}. Они привязаны к этой ночи; некорректные и выходящие за время записи точки отброшены.`,
      );
    } catch (error) {
      setBiometricStatus(
        error instanceof Error
          ? `Импорт не выполнен: ${error.message}`
          : "Не удалось прочитать файл.",
      );
    } finally {
      setBiometricBusy(false);
      if (biometricFileRef.current) biometricFileRef.current.value = "";
    }
  };
  const clearBiometrics = async () => {
    setBiometricBusy(true);
    setBiometricStatus("");
    try {
      await onClearBiometrics();
      setBiometricStatus("Биометрия удалена из этой ночной сессии.");
    } catch (error) {
      setBiometricStatus(
        error instanceof Error
          ? `Не удалось удалить данные: ${error.message}`
          : "Не удалось удалить биометрию.",
      );
    } finally {
      setBiometricBusy(false);
    }
  };
  return (
    <div
      className="modal-backdrop"
      role="presentation"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <section
        ref={dialogRef}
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
        <section
          className="wearable-correlation wearable-import"
          aria-labelledby="wearable-import-title"
        >
          <h3 id="wearable-import-title">Биометрия с часов</h3>
          <p>
            {night.biometrics?.length
              ? `К этой ночи привязано измерений: ${night.biometrics.length}.`
              : "Данные с часов не загружены."}{" "}
            Импорт остаётся локально в этой ночной сессии.
          </p>
          <div className="wearable-import-actions">
            <input
              ref={biometricFileRef}
              type="file"
              accept=".json,application/json"
              hidden
              aria-label="Выбрать JSON-файл с данными часов"
              onChange={(event) => {
                const file = event.currentTarget.files?.[0];
                if (file) void importBiometricFile(file);
              }}
            />
            <button
              type="button"
              disabled={biometricBusy}
              onClick={() => biometricFileRef.current?.click()}
            >
              {biometricBusy
                ? "Обрабатываем…"
                : "Загрузить данные с часов (JSON)"}
            </button>
            <button
              type="button"
              disabled={biometricBusy || !night.biometrics?.length}
              onClick={() => void clearBiometrics()}
            >
              Удалить данные часов
            </button>
          </div>
          <small>
            Поддерживаются Health Auto Export и массив BiometricSample.
            Например:{" "}
            <code>
              {
                '[{"timestamp":1767225600000,"heartRate":62,"spo2":97,"motion":0.1,"sleepStage":"REM"}]'
              }
            </code>
            . timestamp — Unix-время в миллисекундах; измерения вне интервала
            этой записи не импортируются.
          </small>
          {biometricStatus && (
            <p role="status" aria-live="polite">
              {biometricStatus}
            </p>
          )}
        </section>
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
        {morningReport.biometrics.alignedEventCount > 0 && (
          <section
            className="wearable-correlation"
            aria-label="Сопоставление с данными часов"
          >
            <h3>Синхронизация с данными часов</h3>
            <p>
              Для {morningReport.biometrics.alignedEventCount} из{" "}
              {morningReport.biometrics.eventCount} модельных звуковых меток
              найдены близкие по времени измерения.
              {morningReport.biometrics.heartRateChangeBpm !== null &&
                ` Среднее изменение пульса: ${morningReport.biometrics.heartRateChangeBpm >= 0 ? "+" : ""}${morningReport.biometrics.heartRateChangeBpm.toFixed(1)} уд/мин.`}
              {morningReport.biometrics.spo2ChangePercentagePoints !== null &&
                ` Среднее изменение SpO₂: ${morningReport.biometrics.spo2ChangePercentagePoints >= 0 ? "+" : ""}${morningReport.biometrics.spo2ChangePercentagePoints.toFixed(1)} п.п.`}
            </p>
            <ol
              className="wearable-event-timeline"
              aria-label="Совпадения биометрии с акустическими эпизодами"
            >
              {morningReport.biometrics.eventAssociations
                .filter(
                  (association) =>
                    association.heartRateChange !== null ||
                    association.spo2Change !== null,
                )
                .slice(0, 20)
                .map((association) => (
                  <li key={association.eventId}>
                    <b>
                      {fmt((association.timestamp - night.startedAt) / 1_000)}
                    </b>
                    <span>
                      {association.eventKind === "snore-marker"
                        ? "Метка храпа"
                        : "Акустический паттерн"}
                    </span>
                    {association.heartRateChange !== null && (
                      <span>
                        Пульс {association.baselineHeartRate!.toFixed(0)} →{" "}
                        {association.nearbyHeartRate!.toFixed(0)} уд/мин (
                        {association.heartRateChange >= 0 ? "+" : ""}
                        {association.heartRateChange.toFixed(1)})
                      </span>
                    )}
                    {association.spo2Change !== null && (
                      <span>
                        SpO₂ {association.baselineSpo2!.toFixed(1)} →{" "}
                        {association.nearbySpo2!.toFixed(1)}% (
                        {association.spo2Change >= 0 ? "+" : ""}
                        {association.spo2Change.toFixed(1)} п.п.)
                      </span>
                    )}
                  </li>
                ))}
            </ol>
            <ul>
              {morningReport.recommendations.map((recommendation, index) => (
                <li key={index}>{recommendation}</li>
              ))}
            </ul>
            <small>
              Только временное совпадение измерений; не диагноз и не оценка
              риска апноэ. Точность и периодичность датчика зависят от
              устройства.
            </small>
          </section>
        )}
        <div className="waveform-box">
          <div
            className="waveform"
            role="group"
            aria-label="Уровень сигнала по времени. Наведите для подсветки; нажмите участок, чтобы прослушать фрагмент."
          >
            {waveformBuckets.map((bucket, index) => {
              const rms = bucket.count ? bucket.sum / bucket.count : null;
              const height =
                rms === null
                  ? index % 7 === 0
                    ? 19
                    : 7
                  : Math.max(4, Math.min(100, rms * 900 + bucket.peak * 35));
              const second = Math.floor(
                bucket.count
                  ? bucket.timeSum / bucket.count
                  : ((index + 0.5) / waveformBuckets.length) * waveformDuration,
              );
              const peak = rms !== null && (rms >= 0.08 || bucket.peak >= 0.24);
              return (
                <button
                  key={index}
                  type="button"
                  className={`waveform-segment ${bucket.count ? (peak ? "wave-peak" : "wave-calm") : "wave-no-data"}`}
                  style={{ height: `${height}%` }}
                  title={`${fmt(second)} · ${bucket.count ? (peak ? "повышенный уровень сигнала" : "спокойный уровень сигнала") : "нет данных"}. Нажмите, чтобы прослушать.`}
                  aria-label={`${fmt(second)}: ${bucket.count ? (peak ? "повышенный" : "спокойный") : "нет"} уровень сигнала. Нажмите, чтобы прослушать фрагмент.`}
                  onClick={() => {
                    if (bucket.count) void playSample(second);
                  }}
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
              <span className="modal-kicker">
                ЛОКАЛЬНЫЙ АНАЛИЗ · AST / YAMNET
              </span>
              <h3>Предполагаемый храп</h3>
            </div>
            <span className="snore-result-count">{visibleEvents.length}</span>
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
          {visibleEvents.length ? (
            <>
              <div
                className="snore-timeline"
                aria-label="Временная шкала предполагаемого храпа"
              >
                {visibleEvents.map((event) => {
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
                      disabled={!url || playbackLoading}
                      style={{ left: `${left}%`, width: `${width}%` }}
                      aria-label={`Прослушать предполагаемый эпизод около ${fmt(event.startSecond)}`}
                      title={`Оценка модели ${event.score.toFixed(2)} · ${fmt(event.startSecond)}`}
                      onClick={() => playEvent(event)}
                    />
                  );
                })}
              </div>
              <ol className="snore-event-list">
                {visibleEvents.map((event) => (
                  <li key={event.id}>
                    <div className="snore-event-playback">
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
                    </div>
                    <SnoreEventReviewForm event={event} onSave={onSaveReview} />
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
          {reviewCandidates.length > 0 && (
            <section
              className="borderline-review"
              aria-labelledby="borderline-review-title"
            >
              <h3 id="borderline-review-title">
                Проверьте пограничные фрагменты
              </h3>
              <p>
                Выберите до пяти окон с оценкой модели 0,45–0,80. Ваша явная
                оценка сохранится только на этом устройстве и может уточнить
                личный слой; заводская модель не изменяется.
              </p>
              <ol className="snore-event-list">
                {reviewCandidates.map((candidate) => (
                  <li key={candidate.id}>
                    <div className="snore-event-playback">
                      <span>
                        <b>{fmt(candidate.startSecond)}</b>
                        <small>
                          Пограничная оценка {candidate.score.toFixed(2)}
                        </small>
                      </span>
                      <button
                        type="button"
                        disabled={!url || playbackLoading}
                        onClick={() => playEvent(candidate)}
                      >
                        <Play size={13} fill="currentColor" /> Фрагмент
                      </button>
                    </div>
                    <BorderlineReviewButtons
                      event={candidate}
                      onSave={onSaveReview}
                    />
                  </li>
                ))}
              </ol>
            </section>
          )}
          {respiratoryEvents.length > 0 && (
            <section
              className="respiratory-pattern-results"
              aria-labelledby="respiratory-pattern-title"
            >
              <h3 id="respiratory-pattern-title">
                Кандидатные респираторные акустические паттерны
              </h3>
              <p>
                Экспериментальный дополнительный выход YAMNet. Это акустические
                совпадения с обучающими аннотациями, а не распознавание апноэ,
                гипопноэ или клинических пауз дыхания.
              </p>
              <ol className="snore-event-list">
                {respiratoryEvents.map((event) => (
                  <li key={event.id}>
                    <div className="snore-event-playback">
                      <span>
                        <b>{fmt(event.startSecond)}</b>
                        <small>
                          Оценка акустического паттерна {event.score.toFixed(2)}
                        </small>
                      </span>
                      <button
                        type="button"
                        disabled={!url || playbackLoading}
                        onClick={() =>
                          void playEvent({
                            id: event.id,
                            startSecond: event.startSecond,
                            endSecond: event.endSecond,
                            score: event.score,
                            model: event.model,
                          })
                        }
                      >
                        <Play size={13} fill="currentColor" /> Фрагмент
                      </button>
                    </div>
                  </li>
                ))}
              </ol>
            </section>
          )}
          {morningReport.biometrics.pauseLikePatternCount >= 3 && (
            <p className="sleep-safety-note">
              Модель отметила повторяющиеся переходы, похожие на паузы, но звук
              не подтверждает остановку дыхания. Обсудите эти наблюдения со
              специалистом по сну, особенно если есть дневная сонливость, удушье
              во сне или замечания близких.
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
              type="button"
              onClick={toggle}
              disabled={playbackLoading}
              aria-label={playing ? "Пауза" : "Воспроизвести"}
            >
              {playing ? (
                <Pause size={17} fill="currentColor" />
              ) : (
                <Play size={17} fill="currentColor" />
              )}
            </button>
            <button
              className="audio-toggle audio-stop"
              type="button"
              onClick={stopPlayback}
              aria-label="Остановить воспроизведение"
              title="Остановить воспроизведение"
            >
              <Square size={14} fill="currentColor" />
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
