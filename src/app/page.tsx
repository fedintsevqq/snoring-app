"use client";

import {
  useCallback,
  useEffect,
  useEffectEvent,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import {
  Activity,
  ArrowDownToLine,
  ArrowLeft,
  BellRing,
  BookOpen,
  Check,
  CheckCircle2,
  CalendarDays,
  ChevronDown,
  ChevronRight,
  CircleHelp,
  Clock3,
  Download,
  FileAudio2,
  FileText,
  Info,
  LockKeyhole,
  Menu,
  Mic,
  Moon,
  MoreHorizontal,
  Pause,
  Play,
  Plus,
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
import { saveMobileBlob } from "@/lib/mobile-file-export";
import {
  SupportCapsulePanel,
  SUPPORT_CAPSULE_SAVE_FAILURE,
} from "@/components/SupportCapsulePanel";
import {
  MorningCheckInPanel,
  MorningCheckInQuestionSettings,
  type MorningCheckInPatch,
} from "@/components/MorningCheckInPanel";
import { PeriodClinicalReportWithLocalHealth } from "@/components/PeriodClinicalReportWithLocalHealth";
import {
  applyCheckInPatch,
  normalizeCheckInQuestions,
  CHECK_IN_QUESTIONS,
  observedCheckIn,
  type CheckInKey,
} from "@/lib/morning-check-in";
import { VoxAssistantPanel } from "@/components/VoxAssistantPanel";
import {
  acquireCaptureAudioLease,
  cancelVoxSpeech,
  createPendingCaptureGuard,
} from "@/lib/vox-check-in-voice";
import {
  releaseVoxCaptureLeaseIfEnded,
  stopVoxCaptureTracks,
  stopVoxRecordingCapture,
} from "@/lib/vox-capture-terminal";
import { PersonalTrendEvidencePanel } from "@/components/PersonalTrendEvidencePanel";
import { confirmedDiaryFromObservationsV1 } from "@/lib/personal-trends";
import { AudioPeakTimeline } from "@/components/AudioPeakTimeline";
import { UnifiedVitalsTimeline } from "@/components/UnifiedVitalsTimeline";
import { nightClockLabel, nightTimelineTime } from "@/lib/audio-timeline";
import { recordingDurationMetric } from "@/lib/recording-duration-display";
import { MobileTabBar } from "@/components/MobileTabBar";
import { bindNativeAndroidIme } from "./native-android-ime";
import { JournalFactorIcon } from "@/components/JournalFactorIcon";
import { AuroraBrandMark, AuroraIcon } from "@/components/AuroraIcon";
import { MobileNightRecorder } from "@/components/MobileNightRecorder";
import { MobileNightAnalysisPanel } from "@/components/MobileNightAnalysisPanel";
import {
  isNativeMobile,
  acquireNativeNightOperation,
  nativeNightBridge,
  fillNativeSoundSamples,
} from "@/lib/mobile-night-recorder";
import { createAsyncLock } from "@/lib/async-lock";
import { usesMacNativeServices } from "@/lib/desktop-platform";
import {
  platformCopy,
  resolveCopyPlatform,
  type CopyPlatform,
} from "@/lib/platform-copy";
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
  getSpeakerProfile,
  confirmSpeakerProfile,
  resetSpeakerProfile,
  getJournal,
  getHealthDeviceImports,
  getLocalBackupSnapshot,
  getPersistentStorageStatus,
  getRecording,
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
  saveSnoreEventReview,
  saveRespiratoryAcousticEvent,
  saveRecordingBiometrics,
  saveRecordingAbpm,
  touchRecording,
  updateSnoreAnalysisStatus,
  type AppSettings,
  type NightJournal,
  SLEEP_DEVICE_OPTIONS,
  hasContinuousAudioClock,
  type Recording,
  type RecordingStatus,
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
  rhythmAnalysisDescription,
  snoreAnalysisAttribution,
} from "@/lib/snore-analysis-attribution";
import {
  attachAcousticMotionSensor,
  type AcousticMotionSession,
  type MotionSensorStatus,
} from "@/lib/acoustic-motion";
import {
  buildNightReportCsv,
  speakerLabelText,
  filterSpeakerEvents,
} from "@/lib/reports";
import { diarizeBedPartner } from "@/lib/bed-partner-diarization";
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
import { FeedbackDialog } from "./feedback-tools";
import { VitalsFields } from "@/components/VitalsFields";
import { AbpmPanel } from "@/components/AbpmPanel";
import { EventResponse } from "@/components/EventResponse";
import { ClinicalScreeningPanel } from "@/components/ClinicalScreeningPanel";
import { NightQualityPassportPanel } from "@/components/NightQualityPassportPanel";
import { PrivateBetaContributionPanel } from "@/components/PrivateBetaContributionPanel";
import { HealthDeviceSync } from "@/components/HealthDeviceSync";
import { HealthMeasurementPassportPanel } from "@/components/HealthMeasurementPassportPanel";
import {
  normalizeImportedObservation,
  type Observation,
} from "@/lib/health-measurement-provenance";
import { NightStorageBudgetPanel } from "@/components/NightStorageBudgetPanel";
import { RetentionReviewPanel } from "@/components/RetentionReviewPanel";
import {
  summarizeHealthDeviceImport,
  type HealthDeviceImport,
  type HealthDeviceSummary,
} from "@/lib/health-device-sync";
import type { ClinicalScreeningAnswers } from "@/lib/clinical-screening";
import { Disclosure } from "@/components/Disclosure";
import type { AbpmSession } from "@/lib/abpm";
import {
  CardioReport,
  NightCardio,
  vitalsSummary,
} from "@/components/CardioReport";
import { isValidVitals, type Vitals } from "@/lib/bp-correlation";
import { buildCardioHistory, type CardioRow } from "@/lib/cardio-history";
import { PrintNightReportButton } from "./night-print-report";
import { isTopmostModalEscape, useModalFocus } from "./modal-focus";

const unknownPartnerEvents = (events: SnoreEvent[]): SnoreEvent[] =>
  events.map((event) => ({
    ...event,
    speakerLabel: "unknown",
    speakerClusterId: undefined,
  }));

type HistoryStatus = RecordingStatus | "all";
type Page =
  "overview" | "record" | "nights" | "trends" | "journal" | "settings";
type RecordMode = "idle" | "preparing" | "recording" | "saving";
type MicDevice = { deviceId: string; label: string };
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
  alcohol: false,
  caffeine: false,
  lateMeal: false,
  congestion: false,
  nicotine: false,
  eveningExercise: false,
  witnessedBreathingPause: false,
  gaspingOrChoking: false,
  daytimeSleepiness: false,
  morningHeadache: false,
  position: "unknown",
  devicesUsed: [],
  rested: 3,
  note: "",
  updatedAt: Date.now(),
});

const navItems: {
  id: Page;
  label: string;
  group: string;
}[] = [
  { id: "overview", label: "Обзор", group: "СОН" },
  { id: "record", label: "Записать ночь", group: "СОН" },
  { id: "nights", label: "История ночей", group: "АНАЛИЗ" },
  { id: "trends", label: "Динамика", group: "АНАЛИЗ" },
  { id: "journal", label: "Дневник", group: "АНАЛИЗ" },
  { id: "settings", label: "Настройки", group: "ПРИЛОЖЕНИЕ" },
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

// Read capture timestamps only when a recording event reaches the corresponding
// asynchronous phase; do not snapshot the clock during render or before permissions.
const recordingEventClock = {
  wallTime: () => Date.now(),
  monotonicTime: () => performance.now(),
};

export default function Home() {
  // Static HTML must not flash desktop controls before the native WebView is detected.
  const hydrated = useSyncExternalStore(
    () => () => {},
    () => true,
    () => false,
  );
  const nativeMobile = useSyncExternalStore(
    () => () => {},
    isNativeMobile,
    () => false,
  );
  // Native Android WebView needs a conservative compositing path; do not
  // change iOS Liquid Glass or ordinary Android browser rendering.
  const nativeAndroid = nativeMobile && /Android/i.test(navigator.userAgent);
  useEffect(() => {
    if (!nativeAndroid) return;
    const root = document.getElementById("home");
    if (root) return bindNativeAndroidIme(root);
  }, [nativeAndroid]);
  const desktopNativeServices = isTauri() && !nativeMobile;
  const macNativeServices = usesMacNativeServices(
    isTauri() && !nativeMobile,
    typeof navigator === "undefined" ? undefined : navigator.platform,
  );
  const copyPlatform = hydrated
    ? resolveCopyPlatform({
        nativeApp: isTauri(),
        nativeMobile,
        platform: navigator.platform,
        userAgent: navigator.userAgent,
      })
    : "unknown";
  const copy = platformCopy(copyPlatform);
  const [page, setPage] = useState<Page>("overview");
  useEffect(() => {
    if (nativeMobile)
      document
        .getElementById("home")
        ?.scrollTo({ top: 0, behavior: "instant" });
  }, [page, nativeMobile]);
  const [mobileMenu, setMobileMenu] = useState(false);
  const mobileMenuButtonRef = useRef<HTMLButtonElement>(null);
  const mobileSidebarRef = useRef<HTMLElement>(null);
  const [historySearch, setHistorySearch] = useState("");
  const [historyRange, setHistoryRange] = useState("all");
  const [historyStatus, setHistoryStatus] = useState<HistoryStatus>("all");
  const [trendRangeDays, setTrendRangeDays] = useState<7 | 14 | 30 | 90>(14);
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
  const [journalDrafts, setJournalDrafts] = useState<
    Record<string, NightJournal>
  >({});
  const [eveningVitals, setEveningVitals] = useState<Vitals>({});
  const [eveningDevices, setEveningDevices] = useState<SleepDeviceId[]>([]);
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
  const [showMacSecurityHelp, setShowMacSecurityHelp] = useState(false);
  const [showFeedback, setShowFeedback] = useState(false);
  const [voxReportOpen, setVoxReportOpen] = useState(false);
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
  } | null>(null);
  const [selectedNight, setSelectedNight] = useState<Recording | null>(null);
  const [playerUrl, setPlayerUrl] = useState<string | null>(null);
  const [audioReadStatus, setAudioReadStatus] = useState<
    "idle" | "loading" | "available" | "unreadable" | "empty" | "partial"
  >("idle");
  const [journalNight, setJournalNight] = useState<Recording | null>(null);
  const [skippedCheckInNight, setSkippedCheckInNight] = useState<string | null>(
    null,
  );
  const now = useSyncExternalStore(subscribeClock, getClockSnapshot, () => 0);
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
  const audioClockDiscontinuousRef = useRef(false);
  const persistedSettingsRef = useRef(settings);
  const settingsSyncRequestRef = useRef(0);
  const settingsSaveTimerRef = useRef<number | undefined>(undefined);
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
  const startRecordingGateRef = useRef(createSingleFlight(false));
  const captureAudioLeaseRef = useRef<(() => void | Promise<void>) | null>(
    null,
  );
  const captureMountedRef = useRef(true);
  const captureStartingRef = useRef(false);
  const captureUnsafeRef = useRef(false);
  const captureReleasePendingRef = useRef(false);
  const terminalCaptureRecorderRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  // Idle is UI state, not evidence that capture has stopped. Retain the lease
  // until every track is confirmed ended and the release itself succeeds.
  const releaseCaptureWhenEnded = useCallback(() => {
    if (
      captureStartingRef.current ||
      captureUnsafeRef.current ||
      captureReleasePendingRef.current
    )
      return;
    const release = captureAudioLeaseRef.current;
    if (!release) return;
    captureReleasePendingRef.current = true;
    void releaseVoxCaptureLeaseIfEnded(streamRef.current, release)
      .then((released) => {
        if (!released) captureUnsafeRef.current = true;
        else if (captureAudioLeaseRef.current === release) {
          captureAudioLeaseRef.current = null;
          streamRef.current = null;
        }
      })
      .finally(() => {
        captureReleasePendingRef.current = false;
      });
  }, []);
  const voiceBlockedRef = useRef(true);
  const voiceRecordingSnapshotRef = useRef<{ known: boolean; busy: boolean }>({
    known: false,
    busy: true,
  });
  useEffect(() => {
    voiceBlockedRef.current =
      nativeMobile ||
      !settingsLoaded ||
      mode !== "idle" ||
      microphoneTestActive;
    if (voiceBlockedRef.current) void cancelVoxSpeech();
  }, [nativeMobile, settingsLoaded, mode, microphoneTestActive]);
  useEffect(() => {
    if (mode === "idle") releaseCaptureWhenEnded();
  }, [mode, releaseCaptureWhenEnded]);
  const audioContextRef = useRef<AudioContext | null>(null);
  const snoreDetectorRef = useRef<SnoreDetectionSession | null>(null);
  const acousticMotionRef = useRef<AcousticMotionSession | null>(null);
  const keepMotionSensorRef = useRef(false);
  const snoreStopRef = useRef<Promise<void> | null>(null);
  const snoreEventsRef = useRef<SnoreEvent[]>([]);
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
  const openNightRequestRef = useRef(0);
  const audioPreparationRef = useRef<number | null>(null);
  const refreshRequestRef = useRef(0);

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
    voiceRecordingSnapshotRef.current = { known: false, busy: true };
    void cancelVoxSpeech();
    try {
      const [rows, estimate] = await Promise.all([
        listRecordings(),
        getStorageEstimate().catch(() => ({ used: null, quota: null })),
      ]);
      const nextJournals: Record<string, NightJournal> = {};
      await Promise.all(
        rows.map(async (row) => {
          const journal = await getJournal(row.id);
          if (journal) nextJournals[row.id] = journal;
        }),
      );
      if (requestId !== refreshRequestRef.current) return;
      voiceRecordingSnapshotRef.current = {
        known: true,
        busy: rows.some(
          (row) => row.status === "recording" || row.recoveryPending === true,
        ),
      };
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

  const latestReady = recordings.find((r) => r.status === "ready");
  const selectedCardio = useMemo(() => {
    if (!selectedNight) return;
    const history = buildCardioHistory(
      recordings.map((r) => (r.id === selectedNight.id ? selectedNight : r)),
      journals,
    );
    return {
      row: history.rows.find((row) => row.recording.id === selectedNight.id),
      insights: history.insights,
    };
  }, [recordings, journals, selectedNight]);
  const totalRecordedSeconds = useMemo(
    () =>
      recordings
        .filter((row) => row.status !== "recording" && row.duration > 0)
        .reduce((sum, row) => sum + row.duration, 0),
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

  const ensureWakeLock = useCallback(async () => {
    if (
      !settings.keepAwake ||
      pausedRef.current ||
      document.visibilityState !== "visible" ||
      !activeRecordingIdRef.current ||
      recorderRef.current?.state === "inactive"
    )
      return;
    if (desktopNativeServices) {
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
            text: desktopNativeServices
              ? "Не удалось удержать экран включённым. Во время записи не закрывайте приложение и подключите устройство к питанию."
              : "Браузер не смог удержать экран включённым. Во время записи не закрывайте вкладку и подключите устройство к питанию.",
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
  }, [desktopNativeServices, settings.keepAwake, sleepAssertionLock]);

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
        cancelAnimationFrame(rafRef.current);
        samplerRef.current();
      }
    };
    document.addEventListener("visibilitychange", onVisibility);
    return () => document.removeEventListener("visibilitychange", onVisibility);
  }, [ensureWakeLock, mode, paused, settings.keepAwake]);

  const persistSettings = async (next: AppSettings, includeProfile = false) => {
    if (!settingsLoaded) {
      setNotice({
        text: "Подождите, пока загрузятся настройки перед сохранением.",
        tone: "info",
      });
      return false;
    }
    if (includeProfile && profileHasInvalidValues(next.profile)) {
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
    settingsSyncRequestRef.current += 1;
    const persistedBeforeSave = persistedSettingsRef.current;
    const draftAtSubmit = settingsRef.current;
    try {
      const patch = settingsPatchBetween(persistedBeforeSave, next);
      if (!includeProfile) delete patch.profile;
      const savedSettings = await saveSettings(patch);
      settingsSyncRequestRef.current += 1;
      persistedSettingsRef.current = savedSettings;
      const visibleSettings = reconcileSettingsAfterSave(
        savedSettings,
        next,
        settingsRef.current,
        includeProfile,
        persistedBeforeSave,
        draftAtSubmit,
      );
      settingsRef.current = visibleSettings;
      setSettings(visibleSettings);
      if (savedSettings.keepAwake && mode === "recording" && !paused)
        void ensureWakeLock();
      const hasUnsavedDraft =
        Object.keys(settingsPatchBetween(savedSettings, visibleSettings))
          .length > 0;
      setSettingsSaveState(hasUnsavedDraft ? "idle" : "saved");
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

  const saveProfile = async (profile: UserProfile) => {
    const saved = await persistSettings(
      {
        ...settingsRef.current,
        profile: { ...profile, setupComplete: true },
      },
      true,
    );
    if (saved) setSetupRequired(false);
    return saved;
  };

  const skipProfileSetup = async () => {
    const profile = { ...settingsRef.current.profile, setupComplete: true };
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
    const saved = await persistSettings(
      { ...settingsRef.current, profile },
      true,
    );
    if (saved) setSetupRequired(false);
    return saved;
  };

  const startRecordingImpl = async (
    eventClock: typeof recordingEventClock,
  ): Promise<boolean> => {
    if (nativeMobile || isNativeMobile()) {
      setShowBedtimeScene(false);
      setPage("record");
      return false;
    }
    if (!settingsLoaded) {
      setNotice({
        text: "Подождите, пока загрузятся настройки и локальные записи.",
        tone: "info",
      });
      return false;
    }
    if (mode !== "idle" || activeRecordingIdRef.current !== null) return false;
    if (!isValidVitals(eveningVitals)) {
      setPage("record");
      setNotice({
        text: "Проверьте вечерние показатели в разделе «Перед сном» или очистите поля.",
        tone: "warning",
      });
      return false;
    }
    keepMotionSensorRef.current = true;
    setAudioMeterAvailable(false);
    setMotionSensorStatus("unavailable");
    setMotionEvents([]);
    let pendingMeta: Recording | null = null;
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
          : copy.microphoneUnavailable,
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
      // Adopt synchronously before any later callback or failure can hide it.
      streamRef.current = stream;
      if (!captureMountedRef.current) {
        if (!stopVoxCaptureTracks(stream)) captureUnsafeRef.current = true;
        return false;
      }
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
      stream.getAudioTracks().forEach((track) =>
        track.addEventListener(
          "ended",
          () => {
            audioTrackEnded = true;
            if (
              recorderRef.current?.state === "recording" ||
              recorderRef.current?.state === "paused"
            ) {
              writeFailedRef.current = true;
              setNotice({
                text: "Микрофон отключился. Сохраняем уже записанную часть ночи.",
                tone: "warning",
              });
              window.setTimeout(() => stopRecordingRef.current(), 0);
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
      const startedAt = eventClock.wallTime();
      const meta: Recording = {
        id,
        startedAt,
        duration: 0,
        size: 0,
        mimeType: recorder.mimeType || mimeType || "audio/webm",
        status: "recording",
        bedroomMode: settings.bedroomMode ?? "solo",
        samples: [],
        snoreEvents: [],
        snoreReviewCandidates: [],
        respiratoryAcousticEvents: [],
      };
      await createRecording(meta);
      activeRecordingIdRef.current = id;
      const eveningEntry: NightJournal = {
        ...blankJournal(id),
        ...eveningContext,
        ...(Object.keys(eveningVitals).length ? { eveningVitals } : {}),
        devicesUsed: [...eveningDevices],
        updatedAt: startedAt,
      };
      const savedEvening = await saveJournal(eveningEntry).then(
        () => true,
        () => false,
      );
      pendingMeta = meta;
      startAtRef.current = eventClock.monotonicTime();
      elapsedRef.current = 0;
      savedBytesRef.current = 0;
      savedDurationRef.current = 0;
      chunkNoRef.current = 0;
      writeChainRef.current = Promise.resolve();
      writeFailedRef.current = false;
      finalSamplesRef.current = [];
      snoreEventsRef.current = [];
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
        writeChainRef.current = writeChainRef.current
          .then(async () => {
            if (writeFailedRef.current) return;
            await savePart(id, index, event.data, chunkEndSecond);
            savedBytesRef.current += event.data.size;
            savedDurationRef.current = Math.max(
              savedDurationRef.current,
              chunkEndSecond,
            );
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
        if (recorderRef.current !== recorder) {
          if (!stopVoxCaptureTracks(stream)) captureUnsafeRef.current = true;
          return;
        }
        writeFailedRef.current = true;
        setNotice({
          text: "Ошибка записи микрофона. Сохраняем уже записанные фрагменты.",
          tone: "error",
        });
        finishCaptureTerminal(recorder);
      };
      let finalizationStarted = false;
      recorder.onstop = async () => {
        if (recorderRef.current !== recorder) {
          if (!stopVoxCaptureTracks(stream)) captureUnsafeRef.current = true;
          return;
        }
        if (finalizationStarted) return;
        finalizationStarted = true;
        const stoppedAt = Date.now();
        // Browser-driven stop can arrive with an inactive recorder but live tracks.
        finishCaptureTerminal(recorder);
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
          // Some MediaRecorder implementations stop without producing a chunk.
          // Do not announce a completed audio recording when no bytes committed.
          if (savedBytesRef.current === 0) writeFailedRef.current = true;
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
          const finalDuration = writeFailedRef.current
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
          if (writeFailedRef.current)
            snoreAnalysisStatusRef.current = "incomplete";
          let bedroomDiarizationStatus: Recording["bedroomDiarizationStatus"] =
            "solo";
          let attributedEvents = persistedEvents;
          if (meta.bedroomMode === "partner") {
            attributedEvents = unknownPartnerEvents(persistedEvents);
            bedroomDiarizationStatus = "insufficient";
            if (
              !writeFailedRef.current &&
              snoreAnalysisStatusRef.current === "ready" &&
              persistedEvents.length >= 6
            ) {
              try {
                const result = diarizeBedPartner(
                  persistedEvents,
                  "partner",
                  (await getSpeakerProfile()) ?? undefined,
                );
                attributedEvents = result.events;
                bedroomDiarizationStatus = result.status;
              } catch {
                bedroomDiarizationStatus = "ambiguous";
              }
            }
          }
          await appendSamples(id, persistedSamples);
          const finalRecord: Recording = {
            ...meta,
            endedAt: stoppedAt,
            audioClockDiscontinuous:
              audioClockDiscontinuousRef.current || undefined,
            duration: finalDuration,
            size: savedBytesRef.current,
            status: writeFailedRef.current ? "interrupted" : "ready",
            samples: persistedSamples,
            ...(persistedEvents.length >= 1 && detector?.cardioRms?.length
              ? { cardioRms: detector.cardioRms.slice(0, finalDuration) }
              : {}),
            snoreEvents: attributedEvents,
            bedroomDiarizationStatus,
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
            text: writeFailedRef.current
              ? savedBytesRef.current === 0
                ? "Запись сохранена не полностью: аудиофрагменты не получены."
                : "Запись сохранена не полностью — проверьте её перед использованием."
              : `Ночь сохранена на этом устройстве.${analysisSummary}`,
            tone:
              writeFailedRef.current ||
              snoreAnalysisStatusRef.current !== "ready"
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
            snoreEvents:
              meta.bedroomMode === "partner"
                ? unknownPartnerEvents(fallbackEvents)
                : fallbackEvents,
            bedroomDiarizationStatus:
              meta.bedroomMode === "partner" ? "insufficient" : "solo",
            snoreAnalysisStatus: "incomplete",
            snoreAnalysisCoverage: snoreAnalysisCoverageRef.current,
          }).catch(() => undefined);
          await refresh();
          setNotice({
            text: "Запись прервана при сохранении. Все записанные аудиофрагменты сохранены, где это было возможно.",
            tone: "error",
          });
        }
        if (!savedEvening) {
          try {
            await saveJournal(eveningEntry);
            await refresh();
          } catch {
            setJournalDrafts((current) => ({ ...current, [id]: eveningEntry }));
            setNotice({
              text: "Не удалось сохранить вечерние отметки. Откройте дневник этой ночи и сохраните черновик до закрытия приложения.",
              tone: "warning",
            });
          }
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
          text: copy.analysisUnavailable,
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
            settings.snoreThreshold,
            {
              bedroomMode: meta.bedroomMode,
              onRhythmAvailability: (available) => {
                meta.rhythmModelAvailable = available;
              },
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
                if (existing < 0)
                  respiratoryAcousticEventsRef.current.push(event);
                else respiratoryAcousticEventsRef.current[existing] = event;
                respiratoryAcousticEventsRef.current.sort(
                  (a, b) => a.startSecond - b.startSecond,
                );
                writeChainRef.current = writeChainRef.current
                  .then(() => saveRespiratoryAcousticEvent(id, event))
                  .catch(() => {
                    snoreAnalysisStatusRef.current = "incomplete";
                    setNotice({
                      text: "Не удалось сохранить некоторые акустические паттерны; анализ может быть неполным.",
                      tone: "warning",
                    });
                  });
              },
            },
          );
          snoreAnalysisStatusRef.current = "ready";
          meta.snoreAnalysisStatus = "ready";
          // Persist the backend actually loaded even if it emits no events.
          meta.snoreAnalysisModelVersion =
            snoreDetectorRef.current.modelVersion;
          void updateSnoreAnalysisStatus(
            id,
            "ready",
            meta.snoreAnalysisModelVersion,
          ).catch(() => undefined);
          setNotice({
            text: "Локальный анализ включён. Предполагаемые звуки храпа будут отмечены на записи.",
            tone: "success",
          });
          if (
            snoreAnalysisAttribution(meta.snoreAnalysisModelVersion, true)
              .family === "yamnet"
          ) {
            setNotice({
              text: "Работает локальный YAMNet; разделение спальни, контекстный ритм v7.2 и AST-кардиоакустика недоступны.",
              tone: "warning",
            });
          }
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
        !captureMountedRef.current ||
        audioTrackEnded ||
        !hasLiveAudioTrack(
          stream.getAudioTracks().map((track) => track.readyState),
        )
      )
        throw new DOMException(
          "Микрофон отключился во время подготовки.",
          "NotReadableError",
        );
      startAtRef.current = eventClock.monotonicTime();
      meta.startedAt = eventClock.wallTime();
      audioClockDiscontinuousRef.current = false;
      recorder.start(10_000);
      setEveningVitals({});
      setMode("recording");
      if (!savedEvening)
        setNotice({
          text: "Не удалось сохранить вечерние отметки. Повторим попытку после записи.",
          tone: "warning",
        });
      else if (usedDefaultMicrophone)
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
      return true;
    } catch (error) {
      if (!stopVoxRecordingCapture(recorderRef.current, streamRef.current))
        captureUnsafeRef.current = true;
      keepMotionSensorRef.current = false;
      acousticMotionRef.current?.stop();
      acousticMotionRef.current = null;
      await snoreDetectorRef.current?.stop().catch(() => undefined);
      snoreDetectorRef.current = null;
      if (audioContextRef.current)
        void audioContextRef.current.close().catch(() => undefined);
      if (pendingMeta)
        void finishRecording({
          ...pendingMeta,
          status: "interrupted",
          endedAt: eventClock.wallTime(),
          duration: Math.floor(elapsedRef.current),
          snoreEvents:
            pendingMeta.bedroomMode === "partner"
              ? unknownPartnerEvents(snoreEventsRef.current)
              : snoreEventsRef.current,
          bedroomDiarizationStatus:
            pendingMeta.bedroomMode === "partner" ? "insufficient" : "solo",
          respiratoryAcousticEvents: respiratoryAcousticEventsRef.current,
          snoreReviewCandidates: snoreReviewCandidatesRef.current,
          snoreAnalysisStatus: "incomplete",
        })
          .then(refresh)
          .catch(() => undefined);
      activeRecordingIdRef.current = null;
      setMode("idle");
      void sleepAssertionLock.setWanted(false).catch(() => undefined);
      const errorName = error instanceof DOMException ? error.name : "";
      const messages: Record<string, string> = {
        NotAllowedError: isEmbeddedPreview
          ? "Встроенное окно не получило разрешение на микрофон. Откройте preview в отдельной вкладке и разрешите доступ."
          : copy.microphoneDenied,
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
    startRecordingGateRef.current(async () => {
      if (nativeMobile || isNativeMobile())
        return startRecordingImpl(recordingEventClock);
      if (
        mode !== "idle" ||
        captureAudioLeaseRef.current ||
        captureUnsafeRef.current
      )
        return false;
      if (!(await cancelVoxSpeech())) {
        setNotice({
          text: "Остановка озвучивания не подтверждена. Завершите звук перед записью.",
          tone: "warning",
        });
        return false;
      }
      const release = await acquireCaptureAudioLease();
      if (!release) {
        setNotice({
          text: "Аудио занято в другой вкладке. Завершите озвучивание или запись и попробуйте снова.",
          tone: "warning",
        });
        return false;
      }
      if (!captureMountedRef.current) {
        void release();
        return false;
      }
      captureAudioLeaseRef.current = release;
      captureStartingRef.current = true;
      let started = false;
      try {
        started = await startRecordingImpl(recordingEventClock);
        return started;
      } finally {
        captureStartingRef.current = false;
        if (!started && captureAudioLeaseRef.current === release)
          releaseCaptureWhenEnded();
      }
    });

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

  const finishCaptureTerminal = useCallback(
    (recorder: MediaRecorder | null) => {
      if (recorder && recorder !== recorderRef.current) return;
      // Stop bookkeeping once; track cleanup must still run if bookkeeping fails.
      try {
        if (recorder && terminalCaptureRecorderRef.current !== recorder) {
          terminalCaptureRecorderRef.current = recorder;
          elapsedRef.current = elapsedAtStop(
            elapsedRef.current,
            startAtRef.current,
            performance.now(),
            pausedRef.current,
          );
          setElapsed(elapsedRef.current);
          setMode("saving");
          pausedRef.current = false;
          setPaused(false);
          setLevel(0);
          cancelAnimationFrame(rafRef.current);
          if (!snoreStopRef.current)
            snoreStopRef.current =
              snoreDetectorRef.current
                ?.stop(elapsedRef.current)
                .catch(() => undefined) ?? Promise.resolve();
        }
      } catch {
        snoreAnalysisStatusRef.current = "incomplete";
        snoreStopRef.current ??= Promise.resolve();
      } finally {
        if (!stopVoxRecordingCapture(recorder, streamRef.current))
          captureUnsafeRef.current = true;
      }
      void audioContextRef.current?.close().catch(() => undefined);
      releaseAwakeRef.current();
    },
    [],
  );
  const stopRecording = useCallback(() => {
    finishCaptureTerminal(recorderRef.current);
  }, [finishCaptureTerminal]);
  useEffect(() => {
    stopRecordingRef.current = stopRecording;
  }, [stopRecording]);

  const togglePause = () => {
    const recorder = recorderRef.current;
    if (!recorder) return;
    if (!paused && recorder.state === "recording") {
      elapsedRef.current += elapsedSegmentSeconds(
        startAtRef.current,
        performance.now(),
      );
      recorder.pause();
      audioClockDiscontinuousRef.current = true;
      pausedRef.current = true;
      setPaused(true);
      setElapsed(elapsedRef.current);
      setLevel(0);
      cancelAnimationFrame(rafRef.current);
      void audioContextRef.current?.suspend().catch(() => undefined);
      releaseAwake();
    } else if (paused && recorder.state === "paused") {
      startAtRef.current = performance.now();
      recorder.resume();
      pausedRef.current = false;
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
      const now = performance.now();
      elapsedRef.current += elapsedSegmentSeconds(startAtRef.current, now);
      startAtRef.current = now;
      setElapsed(elapsedRef.current);
    }, 500);
    return () => window.clearInterval(timer);
  }, [mode, paused]);

  useEffect(() => {
    captureMountedRef.current = true;
    return () => {
      captureMountedRef.current = false;
      if (settingsSaveTimerRef.current !== undefined)
        window.clearTimeout(settingsSaveTimerRef.current);
      refreshRequestRef.current += 1;
      openNightRequestRef.current += 1;
      cancelAnimationFrame(rafRef.current);
      if (!stopVoxRecordingCapture(recorderRef.current, streamRef.current))
        captureUnsafeRef.current = true;
      void snoreDetectorRef.current?.stop().catch(() => undefined);
      snoreDetectorRef.current = null;
      void audioContextRef.current?.close().catch(() => undefined);
      releaseCaptureWhenEnded();
      wakeLockRequestVersionRef.current += 1;
      if (wakeLockRef.current)
        void wakeLockRef.current.release().catch(() => undefined);
      wakeLockRef.current = null;
      void sleepAssertionLock.setWanted(false).catch(() => undefined);
      if (previousUrlRef.current) URL.revokeObjectURL(previousUrlRef.current);
    };
  }, [releaseCaptureWhenEnded, sleepAssertionLock]);

  const pauseAudioPlayback = () => {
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
  };

  const openNight = (night: Recording) => {
    if (selectedNightRef.current) pauseAudioPlayback();
    ++openNightRequestRef.current;
    selectedNightRef.current = night;
    setSelectedNight(night);
    // Opening the timeline, diary or contribution preview needs metadata only.
    // Whole-night playback remains an explicit, potentially large allocation.
    setAudioReadStatus("idle");
  };

  const loadNightAudio = async () => {
    const night = selectedNightRef.current;
    if (!night || audioReadStatus === "loading" || previousUrlRef.current)
      return;
    if (audioPreparationRef.current !== null) {
      // Closing a modal invalidates publication, not the underlying IDB read.
      // Keep that allocation exclusive until it settles, including a reopen.
      if (audioPreparationRef.current !== openNightRequestRef.current) {
        setNotice({
          text: "Предыдущая подготовка аудио ещё завершается. Повторите запрос чуть позже.",
          tone: "info",
        });
      }
      return;
    }
    const requestId = ++openNightRequestRef.current;
    audioPreparationRef.current = requestId;
    setAudioReadStatus("loading");
    try {
      const result = await exportRecording(night.id);
      if (requestId !== openNightRequestRef.current) return;
      if (!result.blob.size) {
        setAudioReadStatus("empty");
        return;
      }
      if (result.audioIntegrity !== "matches-metadata") {
        setAudioReadStatus("partial");
        return;
      }
      setAudioReadStatus("available");
      const url = URL.createObjectURL(result.blob);
      previousUrlRef.current = url;
      setPlayerUrl(url);
    } catch {
      if (requestId !== openNightRequestRef.current) return;
      setAudioReadStatus("unreadable");
      setNotice({
        text: "Не удалось прочитать сохранённые аудиофрагменты. Метаданные сохранены; запись можно оставить в истории.",
        tone: "error",
      });
    } finally {
      if (audioPreparationRef.current === requestId)
        audioPreparationRef.current = null;
    }
  };

  const saveBlob = async (
    blob: Blob,
    fileName: string,
    nativeSuccessText: string,
    browserSuccessText: string,
  ) => {
    if (nativeMobile) {
      setNotice({ text: "Выберите файл для сохранения…", tone: "info" });
      const saved = await saveMobileBlob(
        blob,
        fileName,
        undefined,
        (progress) => {
          setNotice({ text: `Сохраняем файл… ${progress}%`, tone: "info" });
        },
      );
      setNotice({
        text: saved ? nativeSuccessText : "Сохранение отменено.",
        tone: saved ? "success" : "info",
      });
      return saved;
    }
    if (desktopNativeServices) {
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
    const link = document.createElement("a");
    link.href = url;
    link.download = fileName;
    link.hidden = true;
    document.body.append(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
    setNotice({ text: browserSuccessText, tone: "success" });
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
      const partial = result.audioIntegrity === "size-or-parts-mismatch";
      if (
        partial &&
        !window.confirm(
          "Размер или последовательность аудиофрагментов не совпадает с метаданными. Скачать доступные фрагменты без гарантии полноты и точной временной шкалы?",
        )
      )
        return;
      const standardName = recordingAudioFileName(night, result.blob.type);
      const fileName = partial
        ? standardName.replace(/(\.[^.]+)$/, "-доступные-фрагменты$1")
        : standardName;
      await saveBlob(
        result.blob,
        fileName,
        "Аудиофайл сохранён в выбранную папку.",
        "Скачивание аудиофайла начато; папку сохранения определяет браузер.",
      );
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

  const clearJournalDraft = (id: string) =>
    setJournalDrafts((current) => {
      if (!current[id]) return current;
      const drafts = { ...current };
      delete drafts[id];
      return drafts;
    });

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
      await removeRecording(night.id);
      clearJournalDraft(night.id);
      await refresh();
      if (selectedNight?.id === night.id) pauseAudioPlayback();
      setNotice({
        text: "Запись и заметка удалены с этого устройства.",
        tone: "success",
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

  const saveNightJournal = async (journal: NightJournal) => {
    try {
      await saveJournal(
        { ...journal, updatedAt: Math.max(Date.now(), journal.updatedAt + 1) },
        journal.updatedAt,
      );
      await refresh();
      clearJournalDraft(journal.recordingId);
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

  const saveMorningCheckIn = async (patch: MorningCheckInPatch) => {
    try {
      if (mode !== "idle" || !settingsLoaded) return false;
      const row = await getRecording(patch.recordingId);
      if (!row || row.status !== "ready" || row.recoveryPending) return false;
      const prior = (await getJournal(row.id)) ?? blankJournal(row.id);
      const configured = normalizeCheckInQuestions(
        settingsRef.current.morningCheckInQuestions,
      );
      const configuredKeys = patch.configuredKeys.filter((key) =>
        configured.includes(key),
      );
      const updatedAt = Math.max(
        Date.now(),
        prior.updatedAt + 1,
        (prior.observationsV1?.updatedAt ?? 0) + 1,
      );
      const observationsV1 = applyCheckInPatch({
        recordingId: row.id,
        prior: prior.observationsV1,
        configuredKeys,
        touched: patch.touched,
        nowMs: updatedAt,
      });
      if (!observationsV1 || observationsV1.updatedAt !== updatedAt)
        return false;
      const compat: Partial<NightJournal> = {};
      for (const { key } of CHECK_IN_QUESTIONS) {
        if (!configuredKeys.includes(key) || !Object.hasOwn(patch.touched, key))
          continue;
        const answer = observationsV1.answers[key];
        if (key === "rested") {
          if (typeof answer === "number") compat.rested = answer;
        } else if (typeof answer === "boolean" || answer === null)
          compat[key] = answer === true;
      }
      await saveJournal(
        { ...prior, ...compat, observationsV1, updatedAt },
        prior.updatedAt,
      );
      await refresh();
      return true;
    } catch (error) {
      setNotice({
        text:
          error instanceof Error
            ? error.message
            : "Не удалось сохранить ответы.",
        tone: "error",
      });
      return false;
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
          <AuroraBrandMark />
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
                <AuroraIcon glyph={item.id} />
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

  const renderRecordCard = (compact = false) =>
    nativeMobile ? (
      <MobileNightRecorder
        onImported={refresh}
        threshold={settings.snoreThreshold}
      />
    ) : (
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
            {elapsedLabel(mode === "idle" ? 0 : elapsed)}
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
              <TriangleAlert size={13} /> Для доступа к микрофону нужен HTTPS
              или localhost.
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

  const personalTrendNights = useMemo(
    () =>
      recordings.map((recording) => ({
        recording,
        diary: confirmedDiaryFromObservationsV1(
          recording.id,
          journals[recording.id]?.observationsV1,
        ),
      })),
    [recordings, journals],
  );
  const localTrendTimeZone =
    Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
  const openEvidenceNight = (recordingId: string) => {
    const night = recordings.find((item) => item.id === recordingId);
    if (night) void openNight(night);
  };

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
          {settingsLoaded &&
            mode === "idle" &&
            latestReady &&
            skippedCheckInNight !== latestReady.id &&
            !latestReady.recoveryPending && (
              <MorningCheckInPanel
                recordingId={latestReady.id}
                nightLabel={dateShort(latestReady.startedAt)}
                configuredKeys={settings.morningCheckInQuestions}
                initial={journals[latestReady.id]?.observationsV1}
                onSave={saveMorningCheckIn}
                onSkip={() => setSkippedCheckInNight(latestReady.id)}
                onOpenDiary={() => setJournalNight(latestReady)}
                voiceAllowed={!nativeMobile && !microphoneTestActive}
                canSpeak={async () => {
                  const snapshot = voiceRecordingSnapshotRef.current;
                  return (
                    !voiceBlockedRef.current &&
                    !isNativeMobile() &&
                    activeRecordingIdRef.current === null &&
                    !captureAudioLeaseRef.current &&
                    !captureStartingRef.current &&
                    !captureUnsafeRef.current &&
                    snapshot.known &&
                    !snapshot.busy
                  );
                }}
              />
            )}
          <VoxAssistantPanel
            recordings={recordings}
            journals={journals}
            asOf={now || undefined}
            timeZone={localTrendTimeZone}
            onOpenNight={(night) => void openNight(night)}
            onAction={(action) => {
              if (action.id === "doctor") {
                setVoxReportOpen(true);
                setPage("trends");
              } else if (action.id === "diary") {
                const target = action.nightId
                  ? recordings.find((item) => item.id === action.nightId)
                  : latestReady;
                if (target && target.status !== "recording")
                  setJournalNight(target);
                else setPage("journal");
              } else if (
                action.id === "record" ||
                action.id === "settings" ||
                action.id === "trends"
              ) {
                setVoxReportOpen(false);
                setPage(action.id);
              }
            }}
          />
          {recordings.length > 0 && (
            <Disclosure title="Что изменилось · личная динамика">
              <PersonalTrendEvidencePanel
                nights={personalTrendNights}
                timeZone={localTrendTimeZone}
                asOf={now}
                onOpenNight={openEvidenceNight}
                variant="today"
              />
            </Disclosure>
          )}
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
                {nativeMobile
                  ? `План сна · ${settings.alarm.bedtime}–${settings.alarm.time}`
                  : enabledAlarmSchedules.length > 1
                    ? `Расписания: ${enabledAlarmSchedules.map((schedule) => schedule.time).join(" · ")}`
                    : settings.alarm.enabled
                      ? `Подъём в ${settings.alarm.time}`
                      : firstEnabledExtraAlarm
                        ? `${firstEnabledExtraAlarm.label}: ${firstEnabledExtraAlarm.time}`
                        : "Настроить будильник"}
              </b>
              <small>
                {nativeMobile
                  ? "Планирование и мелодии · системный будильник отдельно"
                  : enabledAlarmSchedules.length > 1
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
              {averageDuration ? recordingDurationMetric(averageDuration) : "—"}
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
                : copy.firstNightTip}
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
      <AppFooter persistent={persistent} platform={copyPlatform} />{" "}
    </>
  );

  const renderRecordPage = () =>
    nativeMobile ? (
      <>
        <PageHeading
          eyebrow="Локальная запись (alpha)"
          title="Запись сна"
          subtitle="Аудио остаётся на устройстве. Локальный анализ запускается после сохранения."
        />
        {renderRecordCard()}
        <button
          type="button"
          className="record-alarm-shortcut"
          onClick={() => setShowAlarmPanel(true)}
        >
          <Clock3 size={15} />
          <span>
            <b>
              План сна · {settings.alarm.bedtime}–{settings.alarm.time}
            </b>
            <small>Планирование; используйте системный будильник</small>
          </span>
          <ChevronRight size={15} />
        </button>
        <button
          type="button"
          className="outline-button"
          onClick={() => setPage("nights")}
        >
          История записей
        </button>
      </>
    ) : (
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
          {!isValidVitals(eveningVitals) && (
            <p className="sleep-safety-note" role="alert">
              Проверьте вечерние измерения в раскрытом разделе или очистите их
              перед записью.
            </p>
          )}
          <Disclosure
            title={
              "Вечерние АД и пульс (необязательно)" +
              (Object.keys(eveningVitals).length ? " · введены данные" : "")
            }
            defaultOpen={Object.keys(eveningVitals).length > 0}
            forceOpen={!isValidVitals(eveningVitals)}
          >
            <VitalsFields
              period="evening"
              value={eveningVitals}
              disabled={mode !== "idle"}
              onChange={setEveningVitals}
            />
          </Disclosure>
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
                <JournalFactorIcon factor={key} /> <span>{label}</span>
                {eveningContext[key] && (
                  <Check
                    size={14}
                    className="journal-factor-check"
                    aria-hidden="true"
                  />
                )}
              </button>
            ))}
          </div>
          <div className="journal-flag-group bedtime-devices">
            <span className="journal-flag-group-title">
              Средства и устройства этой ночью
            </span>
            <p className="device-use-hint">
              Отметьте всё, что планируете использовать во время сна. Ничего не
              выбрано — приложение запишет «без отмеченного устройства».
            </p>
            <div className="journal-flags">
              {SLEEP_DEVICE_OPTIONS.map(({ id, label }) => {
                const selected = eveningDevices.includes(id);
                return (
                  <button
                    key={id}
                    type="button"
                    className={`journal-flag ${selected ? "checked" : ""}`}
                    aria-pressed={selected}
                    onClick={() =>
                      setEveningDevices((current) =>
                        current.includes(id)
                          ? current.filter((device) => device !== id)
                          : [...current, id],
                      )
                    }
                  >
                    <JournalFactorIcon factor={id} /> <span>{label}</span>
                    {selected && (
                      <Check
                        size={14}
                        className="journal-factor-check"
                        aria-hidden="true"
                      />
                    )}
                  </button>
                );
              })}
            </div>
          </div>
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
            <p>{copy.prepareDevice}</p>
          </div>
        </div>
        <div className="notice-disclaimer">
          <Info size={16} />
          <p>
            <b>Важно</b> — {copy.recordingWarning}
          </p>
        </div>
        <AppFooter persistent={persistent} platform={copyPlatform} />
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
                  onKeyDown={(event) => {
                    if (
                      event.key === "Enter" &&
                      !event.nativeEvent.isComposing
                    ) {
                      event.preventDefault();
                      event.currentTarget.blur();
                    }
                  }}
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
                <option value="7">7 дней</option>
                <option value="30">30 дней</option>
                <option value="90">90 дней</option>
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
                <option value="all">Любое</option>
                <option value="ready">Сохранены</option>
                <option value="interrupted">Восстановлены</option>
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
                      ? recordingDurationMetric(filteredRecordedSeconds)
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
      <AppFooter persistent={persistent} platform={copyPlatform} />
    </>
  );

  const renderTrends = () => (
    <>
      <PageHeading
        eyebrow="ВАШИ ДАННЫЕ"
        title="Динамика"
        subtitle="Акустические наблюдения, не диагноз."
      />
      <Disclosure title="Отчёт за период для врача" defaultOpen={voxReportOpen}>
        <PeriodClinicalReportWithLocalHealth
          recordings={recordings}
          journals={journals}
          nowMs={now || undefined}
          timeZone={localTrendTimeZone}
        />
      </Disclosure>
      <Disclosure title="Личная база и сравнение привычек">
        <PersonalTrendEvidencePanel
          nights={personalTrendNights}
          timeZone={localTrendTimeZone}
          asOf={now}
          onOpenNight={openEvidenceNight}
          variant="trends"
        />
      </Disclosure>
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
                averageDuration ? recordingDurationMetric(averageDuration) : "—"
              }
              hint="Только завершённые записи"
            />
            <StatCard
              icon={<Activity size={17} />}
              label="Время в записи"
              value={recordingDurationMetric(totalRecordedSeconds)}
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
          <CandidateSoundTrend
            recordings={recordings}
            now={now}
            rangeDays={trendRangeDays}
            onRangeChange={setTrendRangeDays}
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
          <SleepDiaryAnalyticsPanel
            recordings={recordings}
            journals={journals}
            now={now}
            rangeDays={trendRangeDays}
          />
        </>
      )}
      <CardioReport recordings={recordings} journals={journals} now={now} />
      <AppFooter persistent={persistent} platform={copyPlatform} />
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
                    {clock(night.startedAt)} · {elapsedLabel(night.duration)}{" "}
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
      <AppFooter persistent={persistent} platform={copyPlatform} />
    </>
  );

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
              <OptionalBirthDate
                id="profile-birth"
                value={settings.profile.birthDate}
                max={localDateKey(now)}
                invalid={!!settings.profile.birthDate && profileAge === null}
                onChange={(birthDate) =>
                  updateSettingsDraft((current) => ({
                    ...current,
                    profile: { ...current.profile, birthDate },
                  }))
                }
              />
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
                  name="weightKg"
                  autoComplete="off"
                  inputMode="decimal"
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
                  name="heightCm"
                  autoComplete="off"
                  inputMode="decimal"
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
                <p>
                  {nativeMobile
                    ? "Микрофон используется только после явного старта записи."
                    : "Выберите источник записи и проверьте разрешения."}
                </p>
              </div>
            </div>
            {nativeMobile ? (
              <p>
                Источник микрофона выбирает система устройства. Нативная запись:
                PCM16, моно, 16 кГц, около 115 МБ в час.
              </p>
            ) : (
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
            )}
            <div className="settings-control">
              <label htmlFor="bedroom-mode">Кто спит в комнате</label>
              <div className="select-wrap">
                <select
                  id="bedroom-mode"
                  disabled={mode !== "idle" || microphoneTestActive}
                  value={settings.bedroomMode ?? "solo"}
                  onChange={(event) =>
                    updateSettingsDraft((current) => ({
                      ...current,
                      bedroomMode:
                        event.target.value === "partner" ? "partner" : "solo",
                    }))
                  }
                >
                  <option value="solo">Сплю один / одна</option>
                  <option value="partner">
                    С партнёром (получено согласие на запись)
                  </option>
                </select>
                <ChevronDown size={14} />
              </div>
              <small>
                Перед записью убедитесь, что партнёр согласен.{" "}
                {nativeMobile
                  ? "В мобильной версии условие нужно подтвердить при запуске анализа; разделение источников пока недоступно."
                  : "Разделение источников экспериментальное; профиль хранится только локально и создаётся лишь при вашем подтверждении. Отсутствие второго кластера не означает, что партнёр не храпел."}
              </small>
              <button
                type="button"
                className="button-secondary small"
                disabled={mode !== "idle"}
                onClick={async () => {
                  try {
                    await resetSpeakerProfile();
                    await refresh();
                    setNotice({
                      text: "Локальный профиль удалён; прежние метки источников сброшены.",
                      tone: "success",
                    });
                  } catch {
                    setNotice({
                      text: "Не удалось удалить локальный профиль.",
                      tone: "error",
                    });
                  }
                }}
              >
                Удалить локальный профиль источника
              </button>
            </div>
            {!nativeMobile && (
              <>
                <MicrophoneTest
                  platform={copyPlatform}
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
                      <option value={20000}>
                        Сбалансированное · 20 кбит/с
                      </option>
                      <option value={32000}>Высокое · 32 кбит/с</option>
                    </select>
                    <ChevronDown size={14} />
                  </div>
                  <small>
                    Ориентировочно{" "}
                    {((settings.bitrate * 3600) / 8 / 1_000_000).toFixed(1)} МБ{" "}
                    {copy.audioSizeHint}
                  </small>
                </div>
              </>
            )}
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
            <Disclosure title="Настроить утренний чек-ин">
              <MorningCheckInQuestionSettings
                configuredKeys={settings.morningCheckInQuestions}
                onSave={(keys) =>
                  persistSettings({
                    ...settingsRef.current,
                    morningCheckInQuestions: [...keys],
                  })
                }
              />
            </Disclosure>
          </section>
          {!nativeMobile && (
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
                  desktopNativeServices
                    ? "Настольное приложение поддерживает удержание сна устройства, если доступно"
                    : "Используем Screen Wake Lock, если он доступен в этой среде"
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
          )}
          <section className="settings-card storage-settings">
            <div className="settings-heading">
              <div className="settings-icon">
                <LockKeyhole size={18} />
              </div>
              <div>
                <h2>Хранилище устройства</h2>
                <p>
                  {nativeMobile || desktopNativeServices
                    ? "Звук хранится локально в приложении на устройстве."
                    : "Звук хранится локально в профиле браузера."}
                </p>
              </div>
            </div>
            <div className="storage-meter">
              <div>
                <b>{storage.used === null ? "—" : audioSize(storage.used)}</b>
                <span>
                  {storage.quota !== null
                    ? `из ${audioSize(storage.quota)}`
                    : storage.used === null
                      ? "оценка хранилища недоступна"
                      : nativeMobile || desktopNativeServices
                        ? "использовано локальным хранилищем"
                        : "использовано браузером"}
                </span>
              </div>
              <i>
                <span style={{ width: `${storagePercent}%` }} />
              </i>
              <small>
                {nativeMobile || desktopNativeServices
                  ? "Защита локальных данных зависит от устройства и настроек системы. Регулярно сохраняйте резервные копии важных записей."
                  : persistent === true
                    ? "Браузер старается не удалять это хранилище автоматически."
                    : persistent === false
                      ? "Браузер может очистить локальные данные. Регулярно скачивайте важные записи."
                      : "Статус резервирования браузером неизвестен."}
              </small>
            </div>
            {nativeMobile && (
              <NightStorageBudgetPanel storageEstimate={storage} />
            )}
            <RetentionReviewPanel
              rows={recordings.map((row) => ({
                id: row.id,
                endedAt:
                  typeof row.endedAt === "number" &&
                  Number.isFinite(row.endedAt)
                    ? row.endedAt
                    : null,
                status:
                  row.status === "ready" ||
                  row.status === "recording" ||
                  row.status === "interrupted"
                    ? row.status
                    : null,
                audioBytes:
                  Number.isSafeInteger(row.size) && row.size >= 0
                    ? row.size
                    : null,
                active: row.status === "recording" ? true : undefined,
                recoveryPending:
                  row.recoveryPending === true ? true : undefined,
                mlDisposition: "unknown",
              }))}
              policy={{
                now,
                keepRecent: 2,
                desiredBytes: null,
                volumeFreeBytes: null,
                originUsedBytes: storage.used,
                originQuotaBytes: storage.quota,
                days: 30,
              }}
            />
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
                    text:
                      nativeMobile || desktopNativeServices
                        ? value
                          ? "Для локального хранилища доступен режим постоянного хранения. Это не шифрование: сохраняйте резервные копии."
                          : "Режим постоянного хранения недоступен. Сохраняйте важные записи и резервные копии."
                        : value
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
              <SupportCapsulePanel
                platform={copyPlatform}
                onSave={async (blob, fileName) => {
                  try {
                    return await saveBlob(
                      blob,
                      fileName,
                      "Паспорт версии сохранён в выбранную папку.",
                      "Скачивание паспорта версии начато; папку сохранения определяет браузер.",
                    );
                  } catch {
                    setNotice({
                      text: SUPPORT_CAPSULE_SAVE_FAILURE,
                      tone: "error",
                    });
                    return false;
                  }
                }}
              />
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
                  const release = nativeMobile
                    ? acquireNativeNightOperation()
                    : () => {};
                  if (!release) {
                    setNotice({
                      text: "Дождитесь завершения операции мобильной записи.",
                      tone: "warning",
                    });
                    return;
                  }
                  try {
                    if (nativeMobile) {
                      try {
                        const state = await nativeNightBridge.status();
                        if (state.state === "recording" || state.sessionId) {
                          setNotice({
                            text: "Сначала остановите запись и сохраните или освободите локальные фрагменты на экране записи.",
                            tone: "warning",
                          });
                          setPage("record");
                          return;
                        }
                      } catch {
                        setNotice({
                          text: "Не удалось проверить состояние мобильной записи. Удаление пока недоступно.",
                          tone: "warning",
                        });
                        return;
                      }
                    }
                    if (
                      !settingsLoaded ||
                      mode !== "idle" ||
                      recordings.some(
                        (recording) => recording.status === "recording",
                      ) ||
                      !window.confirm(
                        "Удалить все аудиозаписи, дневник, данные здоровья, настройки и локальный псевдоним исследования с этого устройства без возможности восстановления? Сначала сохраните нужные данные. Уже переданные архивы останутся у получателя; сохраните их ID для отзыва. При повторном участии сообщите получателю о сбросе псевдонима.",
                      )
                    )
                      return;
                    try {
                      pauseAudioPlayback();
                      await clearAllData();
                      setEveningVitals({});
                      setJournalDrafts({});
                      await resetPersonalExamples();
                      settingsRef.current = DEFAULT_SETTINGS;
                      persistedSettingsRef.current = DEFAULT_SETTINGS;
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
                    } catch (error) {
                      setNotice({
                        text:
                          error instanceof Error
                            ? error.message
                            : "Не удалось полностью очистить хранилище. Попробуйте ещё раз.",
                        tone: "error",
                      });
                    }
                  } finally {
                    release();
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
              <b>Сделайте резервную копию.</b>{" "}
              {nativeMobile || desktopNativeServices
                ? "Удаление данных приложения или смена устройства может безвозвратно удалить записи."
                : "Очистка данных браузера или смена устройства может безвозвратно удалить записи."}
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

  const titles: Record<Page, string> = {
    overview: "Сегодня",
    record: "Запись ночи",
    nights: "История",
    trends: "Динамика",
    journal: "Дневник",
    settings: "Настройки",
  };
  if (!hydrated)
    return (
      <main className="startup-screen" role="status" aria-live="polite">
        <span className="startup-mark">
          <Moon aria-hidden="true" size={32} fill="currentColor" />
        </span>
        <strong>ХрапаНет</strong>
        <span>Загружаем локальные данные…</span>
      </main>
    );
  return (
    <main
      className={`app-shell ${nativeMobile ? "native-mobile" : ""}${nativeAndroid ? " native-android" : ""}`}
      id="home"
    >
      {!nativeMobile && (
        <aside
          ref={mobileSidebarRef}
          tabIndex={-1}
          className={`sidebar ${mobileMenu ? "sidebar-open" : ""}`}
          aria-label="Боковая панель"
        >
          {renderSidebar()}
        </aside>
      )}
      <div className="main-area">
        <header className="topbar">
          {!nativeMobile && (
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
          )}
          <div className="breadcrumb">
            <span className="breadcrumb-context">Моё пространство</span>{" "}
            <span className="breadcrumb-divider">/</span> <b>{titles[page]}</b>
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
              </span>
              <button
                aria-label="Закрыть уведомление"
                onClick={() => setNotice(null)}
              >
                <X size={16} />
              </button>
            </div>
          )}
          {(page === "overview" || page === "record") &&
            mode === "idle" &&
            latestReady &&
            !Object.keys(journals[latestReady.id]?.morningVitals ?? {})
              .length && (
              <button
                className="outline-button morning-check-in"
                type="button"
                onClick={() => setJournalNight(latestReady)}
              >
                <Sun size={16} aria-hidden="true" />
                <span>
                  Утренний чек-ин · {dateShort(latestReady.startedAt)} ·
                  добавить АД и пульс
                </span>
              </button>
            )}
          {page === "overview" && renderOverview()}
          {page === "record" && renderRecordPage()}
          {nativeMobile && (page === "nights" || page === "journal") && (
            <nav
              className="mobile-history-segment"
              aria-label="История и дневник"
            >
              <button
                type="button"
                aria-current={page === "nights" ? "page" : undefined}
                onClick={() => setPage("nights")}
              >
                Ночи
              </button>
              <button
                type="button"
                aria-current={page === "journal" ? "page" : undefined}
                onClick={() => setPage("journal")}
              >
                Дневник
              </button>
            </nav>
          )}
          {page === "nights" && renderNights()}
          {page === "trends" && renderTrends()}
          {page === "journal" && renderJournal()}
          {page === "settings" && renderSettings()}
          {settingsLoaded && (
            <AlarmPanel
              settings={settings.alarm}
              plannerOnly={nativeMobile}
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
          {page === "settings" && (
            <AppFooter persistent={persistent} platform={copyPlatform} />
          )}
        </div>
      </div>
      {nativeMobile && <MobileTabBar page={page} onNavigate={setPage} />}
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
      {!nativeMobile && mobileMenu && (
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
          key={selectedNight.id}
          night={selectedNight}
          nativeAnalysis={
            nativeMobile
              ? {
                  threshold: settings.snoreThreshold,
                  onUpdated: async (row) => {
                    if (selectedNightRef.current?.id === row.id) {
                      selectedNightRef.current = row;
                      setSelectedNight(row);
                    }
                    await refresh();
                  },
                }
              : undefined
          }
          journal={journals[selectedNight.id]}
          cardio={selectedCardio}
          url={playerUrl}
          audioReadStatus={audioReadStatus}
          audioRef={audioRef}
          onClose={pauseAudioPlayback}
          onLoadAudio={() => void loadNightAudio()}
          onDownload={() => downloadNight(selectedNight)}
          onJournal={() => {
            setJournalNight(selectedNight);
            pauseAudioPlayback();
          }}
          onConfirmSpeaker={async (clusterId) => {
            const recordingId = selectedNight.id;
            await confirmSpeakerProfile(recordingId, clusterId);
            const updated = await getRecording(recordingId);
            if (updated && selectedNightRef.current?.id === recordingId)
              setSelectedNight(updated);
            await refresh();
          }}
          onSaveAbpm={async (session) => {
            const id = selectedNight.id;
            if (selectedNightRef.current?.id !== id)
              throw new Error("Ночь уже закрыта.");
            await saveRecordingAbpm(id, session, selectedNight.abpm ?? null);
            const updated = await getRecording(id);
            if (updated && selectedNightRef.current?.id === id)
              setSelectedNight(updated);
            await refresh();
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
          initial={
            journals[journalNight.id] ??
            journalDrafts[journalNight.id] ??
            blankJournal(journalNight.id)
          }
          onClose={() => setJournalNight(null)}
          onSave={saveNightJournal}
        />
      )}
    </main>
  );
}

// An empty native date input can display (and announce) today's date even
// when its DOM value is empty in WebKit. Only mount the native picker when
// explicitly requested, or when there really is a stored/draft value.
function OptionalBirthDate({
  id,
  value,
  max,
  invalid = false,
  disabled = false,
  onChange,
}: {
  id: string;
  value: string;
  max: string;
  invalid?: boolean;
  disabled?: boolean;
  onChange: (value: string) => void;
}) {
  const [editing, setEditing] = useState(false);
  const emptyRef = useRef<HTMLButtonElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const focusRequested = useRef(false);
  const showPicker = !!value || editing;
  useEffect(() => {
    if (!focusRequested.current) return;
    focusRequested.current = false;
    (showPicker ? inputRef.current : emptyRef.current)?.focus();
  }, [showPicker]);
  const clear = () => {
    focusRequested.current = true;
    setEditing(false);
    onChange("");
  };
  return (
    <div className="settings-control profile-date-control">
      <label className="profile-date-label" htmlFor={id}>
        Дата рождения
      </label>
      {!showPicker ? (
        <button
          ref={emptyRef}
          id={id}
          type="button"
          className="profile-date-empty"
          aria-label="Дата рождения: не указана. Указать дату"
          disabled={disabled}
          onClick={() => {
            focusRequested.current = true;
            setEditing(true);
          }}
        >
          <span>Не указана</span>
          <CalendarDays size={17} aria-hidden="true" />
        </button>
      ) : (
        <>
          <input
            ref={inputRef}
            id={id}
            type="date"
            max={max}
            value={value}
            disabled={disabled}
            aria-invalid={invalid}
            aria-describedby={!value ? `${id}-hint` : undefined}
            onChange={(event) => {
              if (!event.currentTarget.value) clear();
              else {
                onChange(event.currentTarget.value);
                setEditing(false);
              }
            }}
          />
          {!value && (
            <small id={`${id}-hint`}>
              Дата ещё не указана. Выберите дату или отмените ввод.
            </small>
          )}
          <button
            type="button"
            className="profile-date-clear"
            disabled={disabled}
            onClick={clear}
            aria-label={
              value ? "Очистить дату рождения" : "Отменить ввод даты рождения"
            }
          >
            {value ? "Очистить" : "Отменить"}
          </button>
        </>
      )}
    </div>
  );
}

export function ProfileSetupDialog({
  initial,
  today,
  ready = true,
  onSave,
  onSkip,
}: {
  initial: UserProfile;
  today: string;
  ready?: boolean;
  onSave: (profile: UserProfile) => void | boolean | Promise<void | boolean>;
  onSkip: () => void | boolean | Promise<void | boolean>;
}) {
  const dialogRef = useModalFocus<HTMLElement>();
  const [profile, setProfile] = useState(initial);
  const [saving, setSaving] = useState<"save" | "skip" | null>(null);
  const savingRef = useRef(false);
  const [persistError, setPersistError] = useState(false);
  const invalidProfile = profileHasInvalidValues(profile);
  const update = <K extends keyof UserProfile>(key: K, value: UserProfile[K]) =>
    setProfile((current) => ({ ...current, [key]: value }));
  const persist = async (action: "save" | "skip") => {
    if (!ready || savingRef.current || (action === "save" && invalidProfile))
      return;
    savingRef.current = true;
    setSaving(action);
    setPersistError(false);
    try {
      const result = await (action === "save" ? onSave(profile) : onSkip());
      if (result === false) setPersistError(true);
    } catch {
      setPersistError(true);
    } finally {
      savingRef.current = false;
      setSaving(null);
    }
  };
  return (
    <div className="modal-backdrop profile-onboarding-backdrop">
      <section
        ref={dialogRef}
        className="journal-modal profile-onboarding"
        role="dialog"
        aria-modal="true"
        aria-labelledby="profile-onboarding-title"
      >
        <div className="modal-top">
          <div>
            <span className="modal-kicker">ТОЛЬКО НА ЭТОМ УСТРОЙСТВЕ</span>
            <h2 id="profile-onboarding-title" tabIndex={-1} data-initial-focus>
              Настроить профиль
            </h2>
            <p>
              Заполните только те поля, которыми хотите поделиться с
              приложением.
            </p>
          </div>
        </div>
        <div className="journal-fields" aria-busy={!ready || saving !== null}>
          <label>
            Имя или обращение
            <input
              disabled={saving !== null}
              autoComplete="name"
              maxLength={80}
              placeholder="Например, Алексей"
              value={profile.name}
              onChange={(event) => update("name", event.target.value)}
            />
          </label>
          <OptionalBirthDate
            id="profile-onboarding-birth"
            value={profile.birthDate}
            max={today}
            invalid={
              !!profile.birthDate && ageInYears(profile.birthDate) === null
            }
            disabled={saving !== null}
            onChange={(birthDate) => update("birthDate", birthDate)}
          />
          <label>
            Пол (необязательно)
            <select
              disabled={saving !== null}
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
                disabled={saving !== null}
                name="weightKg"
                autoComplete="off"
                inputMode="decimal"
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
                disabled={saving !== null}
                name="heightCm"
                autoComplete="off"
                inputMode="decimal"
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
              disabled={saving !== null}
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
        {!ready && (
          <p className="feedback-status" role="status">
            Загружаем сохранённые настройки этого устройства…
          </p>
        )}
        {invalidProfile && (
          <p className="feedback-status" role="alert">
            Проверьте дату рождения и диапазоны веса (1–500 кг) и роста (50–250
            см).
          </p>
        )}
        {persistError && (
          <p className="profile-persist-error" role="alert">
            Не удалось сохранить настройки. Попробуйте ещё раз.
          </p>
        )}
        <p className="journal-privacy">
          ХрапаНет не определяет заболевания и не назначает лечение. Вес, рост и
          дата рождения остаются в локальном профиле; профиль можно пропустить
          или удалить.
        </p>
        <div className="modal-actions">
          <button
            className="outline-button"
            onClick={() => void persist("skip")}
            disabled={!ready || saving !== null}
          >
            {saving === "skip" ? "Сохраняем пропуск…" : "Пропустить"}
          </button>
          <button
            className="button-primary small"
            disabled={!ready || invalidProfile || saving !== null}
            onClick={() => void persist("save")}
          >
            <Check size={14} />{" "}
            {saving === "save" ? "Сохраняем профиль…" : "Сохранить профиль"}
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
function AppFooter({
  persistent,
  platform,
}: {
  persistent: boolean | null;
  platform: CopyPlatform;
}) {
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
        {platformCopy(platform).storageStatus(persistent)}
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
  platform,
  deviceId,
  disabled,
  onDevicesChange,
  onTestingChange,
  onNotice,
}: {
  platform: CopyPlatform;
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
    "idle" | "requesting" | "testing" | "cancelling" | "done"
  >("idle");
  const [level, setLevel] = useState(0);
  const [message, setMessage] = useState("");
  const streamRef = useRef<MediaStream | null>(null);
  const contextRef = useRef<AudioContext | null>(null);
  const frameRef = useRef(0);
  const timeoutRef = useRef<number | null>(null);
  const generationRef = useRef(0);
  const activeRef = useRef(false);
  const captureGuardRef = useRef(createPendingCaptureGuard());
  const liveTestRef = useRef(true);
  const peakRef = useRef(0);

  const cleanup = useCallback(() => {
    cancelAnimationFrame(frameRef.current);
    if (timeoutRef.current !== null) window.clearTimeout(timeoutRef.current);
    timeoutRef.current = null;
    const stopped = stopVoxCaptureTracks(streamRef.current);
    streamRef.current = null;
    void contextRef.current?.close().catch(() => undefined);
    contextRef.current = null;
    void captureGuardRef.current.cancel(stopped);
  }, []);

  const stopTest = useCallback(
    (result?: string) => {
      generationRef.current += 1;
      activeRef.current = false;
      cleanup();
      const awaitingPermission = captureGuardRef.current.isPending();
      onTestingChange(awaitingPermission);
      setLevel(0);
      if (awaitingPermission) {
        setPhase("cancelling");
        setMessage(
          "Запрос остановки отправлен. Дождитесь завершения системного запроса; аудио остаётся заблокировано.",
        );
      } else if (result) {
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

  useEffect(() => {
    liveTestRef.current = true;
    return () => {
      liveTestRef.current = false;
      generationRef.current += 1;
      activeRef.current = false;
      onTestingChange(false);
      cleanup();
    };
  }, [cleanup, onTestingChange]);

  const finishCancelledTest = () => {
    if (!liveTestRef.current || captureGuardRef.current.isPending()) return;
    onTestingChange(false);
    setPhase("idle");
    setMessage(
      "Системный запрос завершён. Тест остановлен; аудио не сохранялось.",
    );
  };

  const startTest = async () => {
    if (disabled || activeRef.current || captureGuardRef.current.isPending())
      return;
    activeRef.current = true;
    onTestingChange(true);
    const generation = ++generationRef.current;
    peakRef.current = 0;
    setLevel(0);
    setMessage("");
    setPhase("requesting");
    try {
      if (!(await cancelVoxSpeech()))
        throw new Error("Остановка озвучивания не подтверждена.");
      const release = await acquireCaptureAudioLease();
      if (generationRef.current !== generation) {
        void release?.();
        return;
      }
      if (!release) throw new Error("Аудио занято в другой вкладке.");
      captureGuardRef.current.adopt(release);
      if (!navigator.mediaDevices?.getUserMedia)
        throw new Error("Микрофон доступен только на HTTPS или localhost.");
      const stream = await captureGuardRef.current.request(
        () =>
          navigator.mediaDevices.getUserMedia({
            audio: {
              ...(deviceId ? { deviceId: { exact: deviceId } } : {}),
              channelCount: 1,
              echoCancellation: false,
              noiseSuppression: false,
              autoGainControl: false,
            },
          }),
        stopVoxCaptureTracks,
        (accepted) => {
          streamRef.current = accepted;
        },
      );
      if (!stream || generationRef.current !== generation) {
        finishCancelledTest();
        return;
      }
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
            : "Сигнал очень тихий. Приблизьте микрофон к источнику звука и проверьте уровень снова.";
        stopTest(result);
      }, 5_000);
    } catch (error) {
      if (generationRef.current !== generation) {
        finishCancelledTest();
        return;
      }
      activeRef.current = false;
      onTestingChange(false);
      cleanup();
      setPhase("done");
      const text =
        error instanceof DOMException && error.name === "NotAllowedError"
          ? platformCopy(platform).microphoneDenied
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
        disabled={disabled || phase === "cancelling"}
        aria-label={
          phase === "cancelling"
            ? "Ожидаем завершения запроса микрофона"
            : phase === "testing" || phase === "requesting"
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
            : phase === "cancelling"
              ? "Ожидаем завершения запроса"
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
                : "Запись завершена"}
          </span>
          <button
            className="journal-icon-button"
            aria-label="Заметка к ночи"
            title="Заметка к ночи"
            onClick={() => onJournal(night)}
          >
            <BookOpen size={15} />
            {journals[night.id] && <i />}
          </button>
          <button
            className="play-button"
            aria-label="Прослушать"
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
  const scaleMax = Math.ceil(max / 4) * 4;
  return (
    <div
      className={`week-bars ${days > 7 ? "fortnight-bars" : ""}`}
      role="img"
      aria-label={`Записи за последние ${days} дней`}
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
            title={`${dateShort(item.date.getTime())}: ${item.duration.toFixed(1)} ч`}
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
  const data = [...recordings]
    .reverse()
    .map((night) => ({ night, samples: getValidSoundSamples(night) }));
  if (!data.some(({ samples }) => samples.length))
    return (
      <div className="sound-empty">
        <Activity size={18} /> Уровень сигнала начнёт отображаться после первых
        записей.
      </div>
    );
  return (
    <div className="sound-bars">
      {data.map(({ night, samples }) => {
        const avg = samples.length
          ? samples.reduce((sum, sample) => sum + sample.rms, 0) /
            samples.length
          : 0;
        const peak = samples.reduce(
          (value, sample) => Math.max(value, sample.peak),
          0,
        );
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
  const evening = vitalsSummary(journal.eveningVitals),
    morning = vitalsSummary(journal.morningVitals);
  const positive = (key: CheckInKey) =>
    observedCheckIn(journal.recordingId, key, journal, journal.observationsV1)
      .value === true;
  const tags = [
    [evening, "Вечер · " + evening, "vitals"],
    [morning, "Утро · " + morning, "vitals"],
    [positive("alcohol"), "Алкоголь", "alcohol"],
    [positive("caffeine"), "Кофеин", "caffeine"],
    [positive("lateMeal"), "Поздний ужин", "lateMeal"],
    [positive("congestion"), "Насморк", "congestion"],
    [positive("nicotine"), "Никотин", "nicotine"],
    [positive("eveningExercise"), "Спорт вечером", "eveningExercise"],
    [
      positive("witnessedBreathingPause"),
      "Паузы дыхания",
      "witnessedBreathingPause",
    ],
    [positive("gaspingOrChoking"), "Удушье во сне", "gaspingOrChoking"],
    [positive("daytimeSleepiness"), "Дневная сонливость", "daytimeSleepiness"],
    [positive("morningHeadache"), "Головная боль утром", "morningHeadache"],
  ]
    .filter(([active]) => active)
    .map(([, label, factor]) => ({
      label: String(label),
      factor: String(factor),
    }));
  const devices = SLEEP_DEVICE_OPTIONS.filter((device) =>
    (journal.devicesUsed ?? []).includes(device.id),
  );
  return (
    <div className="journal-tags">
      {tags.length || devices.length ? (
        tags.map(({ label, factor }, i) => (
          <span key={`${factor}-${i}`}>
            <JournalFactorIcon factor={factor} />
            {label}
          </span>
        ))
      ) : (
        <span className="neutral-tag">Без отметок</span>
      )}
      {devices.map((device) => (
        <span className="device-tag" key={device.id}>
          <JournalFactorIcon factor={device.id} />
          {device.label}
        </span>
      ))}
      {journal.note && (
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
          ? "Данные доступны только в локальном хранилище на этом устройстве."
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
  cardio,
  night,
  journal,
  url,
  audioReadStatus,
  audioRef,
  onClose,
  onLoadAudio,
  onDownload,
  onJournal,
  onSaveReview,
  onImportBiometrics,
  onSaveAbpm,
  onClearBiometrics,
  onConfirmSpeaker,
  nativeAnalysis,
}: {
  night: Recording;
  journal?: NightJournal;
  cardio?: { row?: CardioRow; insights: string[] };
  url: string | null;
  audioReadStatus:
    "idle" | "loading" | "available" | "unreadable" | "empty" | "partial";
  audioRef: React.RefObject<HTMLAudioElement | null>;
  onClose: () => void;
  onLoadAudio: () => void;
  onDownload: () => void;
  onJournal: () => void;
  onSaveReview: (
    event: SnoreEvent,
    review: SnoreEventReview | undefined,
    note: string,
  ) => Promise<void>;
  onImportBiometrics: (json: string) => Promise<number>;
  onSaveAbpm: (session: AbpmSession | null) => Promise<void>;
  onClearBiometrics: () => Promise<void>;
  onConfirmSpeaker: (clusterId: 0 | 1) => Promise<void>;
  nativeAnalysis?: {
    threshold: number;
    onUpdated: (row: Recording) => Promise<void>;
  };
}) {
  const dialogRef = useModalFocus<HTMLElement>();
  // Deliberately local to this keyed NightDetail instance. Never infer answers
  // from measurements, and never write them to the recording or diary.
  const [clinicalAnswers, setClinicalAnswers] =
    useState<ClinicalScreeningAnswers>({});
  const [healthSummaries, setHealthSummaries] = useState<HealthDeviceSummary[]>(
    [],
  );
  const [healthRevision, setHealthRevision] = useState(0);
  const [healthViewOpenedAt] = useState(() => Date.now());
  const healthReadKey = JSON.stringify([
    night.id,
    night.startedAt,
    night.endedAt,
    night.duration,
    night.status,
    healthRevision,
  ]);
  const [loadedHealth, setLoadedHealth] = useState<{
    key: string;
    imports: HealthDeviceImport[];
    asOfMs: number;
  } | null>(null);
  const selectedHealth =
    loadedHealth?.key === healthReadKey ? loadedHealth : null;
  const measurementObservations = useMemo(
    () =>
      selectedHealth?.imports.flatMap((item) =>
        item.samples
          .map(normalizeImportedObservation)
          .filter((value): value is Observation => value !== null),
      ) ?? [],
    [selectedHealth],
  );
  useEffect(() => {
    let active = true;
    void getHealthDeviceImports(night)
      .then((imports) => {
        if (active) {
          setHealthSummaries(imports.map(summarizeHealthDeviceImport));
          setLoadedHealth({ key: healthReadKey, imports, asOfMs: Date.now() });
        }
      })
      .catch(() => {
        if (active) {
          setHealthSummaries([]);
          setLoadedHealth(null);
        }
      });
    return () => {
      active = false;
    };
  }, [night, healthReadKey]);
  const [playing, setPlaying] = useState(false);
  const [current, setCurrent] = useState(0);
  const [length, setLength] = useState(night.duration);
  const [clipEnd, setClipEnd] = useState<number | null>(null);
  const [playbackError, setPlaybackError] = useState("");
  const [playbackLoading, setPlaybackLoading] = useState(false);
  const [playbackGain, setPlaybackGain] = useState(1);
  const playbackGraph = useRef<{
    context: AudioContext;
    gain: GainNode;
  } | null>(null);
  useEffect(
    () => () => {
      if (playbackGraph.current)
        void playbackGraph.current.context.close().catch(() => undefined);
      playbackGraph.current = null;
    },
    [],
  );
  const changePlaybackGain = async (value: number) => {
    if (![1, 2, 4].includes(value) || !audioRef.current) return;
    if (value === 1 && !playbackGraph.current) return;
    let context: AudioContext | undefined;
    try {
      if (!playbackGraph.current) {
        context = new AudioContext();
        await context.resume();
        const gain = context.createGain();
        const limiter = context.createDynamicsCompressor();
        limiter.threshold.value = -6;
        limiter.knee.value = 0;
        limiter.ratio.value = 20;
        limiter.attack.value = 0.003;
        limiter.release.value = 0.15;
        gain.connect(limiter);
        limiter.connect(context.destination);
        const source = context.createMediaElementSource(audioRef.current);
        source.connect(gain);
        playbackGraph.current = { context, gain };
      }
      playbackGraph.current.gain.gain.value = value;
      setPlaybackGain(value);
      setPlaybackError("");
    } catch {
      if (context && !playbackGraph.current)
        void context.close().catch(() => undefined);
      setPlaybackError(
        "Усиление недоступно на этом устройстве. Проверьте системную громкость.",
      );
    }
  };
  const [biometricBusy, setBiometricBusy] = useState(false);
  const [biometricStatus, setBiometricStatus] = useState("");
  const biometricFileRef = useRef<HTMLInputElement>(null);
  const playbackRequestRef = useRef(0);
  const cancelMetadataWaitRef = useRef<(() => void) | null>(null);
  const nativeEnvelopeEnabled = !!nativeAnalysis;
  const updateNativeNight = useEffectEvent((row: Recording) =>
    nativeAnalysis?.onUpdated(row),
  );
  useEffect(() => {
    if (
      !nativeEnvelopeEnabled ||
      night.samples.length ||
      !night.id.startsWith("native-night-")
    )
      return;
    const controller = new AbortController();
    void fillNativeSoundSamples(night, controller.signal)
      .then((row) => {
        if (row && !controller.signal.aborted) void updateNativeNight(row);
      })
      .catch(() => undefined);
    return () => controller.abort();
  }, [night, nativeEnvelopeEnabled]);
  const metrics = getNightAudioMetrics(night);
  const morningReport = buildMorningSleepReport(night, journal);
  const [speakerFilter, setSpeakerFilter] = useState<
    "all" | "mine" | "partner" | "unknown"
  >("all");
  const [speakerBusy, setSpeakerBusy] = useState(false);
  const [speakerNotice, setSpeakerNotice] = useState("");
  const allSnoreEvents = getValidSnoreEvents(night);
  const hasAudioAnalysis =
    night.snoreAnalysisStatus === "ready" ||
    (night.snoreAnalysisStatus === "incomplete" &&
      ((night.snoreAnalysisCoverage ?? 0) > 0 ||
        allSnoreEvents.length > 0 ||
        !!night.snoreAnalysisModelVersion)) ||
    (night.snoreAnalysisStatus === undefined && allSnoreEvents.length > 0);
  const modelAttribution = snoreAnalysisAttribution(
    night.snoreAnalysisModelVersion,
    hasAudioAnalysis,
  );
  const visibleEvents = filterSpeakerEvents(allSnoreEvents, speakerFilter);
  const speakerClusters = ([0, 1] as const).filter((clusterId) =>
    allSnoreEvents.some((event) => event.speakerClusterId === clusterId),
  );
  const reviewCandidates = (night.snoreReviewCandidates ?? []).slice(0, 5);
  const respiratoryEvents = getValidRespiratoryAcousticEvents(night);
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
        reject(new Error("Не удалось прочитать аудиофайл этой записи."));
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
    // A queued play/clip request still owns the position until metadata and
    // playback settle. Prevent delayed metadata from overwriting a manual seek.
    if (playbackLoading) return;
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
      if (playbackGraph.current?.context.state === "suspended")
        await playbackGraph.current.context.resume();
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
  const playEvent = async (
    event: Pick<SnoreEvent, "startSecond" | "endSecond"> | SnoreEvent,
    padding = 2,
  ) => {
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
      const from = Math.max(0, event.startSecond - padding);
      const to = Math.min(audio.duration || length, event.endSecond + padding);
      audio.currentTime = from;
      setCurrent(from);
      setClipEnd(to);
      if (playbackGraph.current?.context.state === "suspended")
        await playbackGraph.current.context.resume();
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
        tabIndex={-1}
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
        {nativeAnalysis && night.id.startsWith("native-night-") && (
          <MobileNightAnalysisPanel night={night} {...nativeAnalysis} />
        )}
        <div className="night-playback">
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
                  "Не удалось загрузить аудио. Проверьте, что запись полностью сохранена и формат поддерживается на этом устройстве.",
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
            <p
              className="audio-playback-error"
              role="status"
              aria-live="polite"
            >
              {playbackError}
            </p>
          )}
          {nightClockLabel(night, 0)?.startsWith("≈") && (
            <p className="timeline-clock-note">
              ≈ — расчётное местное время. Паузы записи и восстановление могут
              сдвигать его; это не точная привязка к медицинским измерениям.
            </p>
          )}
          <AudioPeakTimeline
            key={night.id}
            night={night}
            current={current}
            enabled={!!url && !playbackLoading}
            onPlay={(clip) => void playEvent(clip, 0)}
          >
            {url && (
              <div className="audio-controls">
                <button
                  type="button"
                  className="button-primary audio-toggle"
                  onClick={toggle}
                  disabled={playbackLoading}
                  aria-label={playing ? "Пауза" : "Воспроизвести"}
                >
                  {playing ? (
                    <Pause size={17} fill="currentColor" />
                  ) : (
                    <Play size={17} fill="currentColor" />
                  )}
                  <span>{playing ? "Пауза" : "Прослушать ночь"}</span>
                </button>
                <input
                  aria-label="Позиция воспроизведения"
                  type="range"
                  min="0"
                  max={length || 1}
                  step="1"
                  value={Math.min(current, length)}
                  disabled={playbackLoading}
                  onChange={(event) => seek(Number(event.target.value))}
                  style={
                    {
                      "--range-progress": `${length ? (current / length) * 100 : 0}%`,
                    } as React.CSSProperties
                  }
                />
                <span className="player-time">
                  {nightTimelineTime(night, current)} / {elapsedLabel(length)}
                </span>
              </div>
            )}
            {!!url && (
              <label className="playback-gain-control">
                Громкость прослушивания (не меняет аудио и анализ)
                <select
                  aria-label="Усиление прослушивания"
                  value={playbackGain}
                  onChange={(e) =>
                    void changePlaybackGain(Number(e.target.value))
                  }
                >
                  <option value={1}>Обычная · 1×</option>
                  <option value={2}>Усилить · 2×</option>
                  <option value={4}>Усилить · 4×</option>
                </select>
              </label>
            )}
          </AudioPeakTimeline>
          <UnifiedVitalsTimeline
            night={night}
            healthImports={selectedHealth?.imports ?? null}
            asOfMs={selectedHealth?.asOfMs ?? healthViewOpenedAt}
            displayZone={Intl.DateTimeFormat().resolvedOptions().timeZone}
          />
          {!url && (
            <div className="night-empty-audio">
              <p>
                {audioReadStatus === "unreadable"
                  ? "Не удалось прочитать сохранённые аудиофрагменты. Метаданные сохранены."
                  : audioReadStatus === "partial"
                    ? "Аудиофрагменты не совпадают с метаданными. Прослушивание по таймлайну отключено, чтобы не смещать время событий. Доступные фрагменты можно скачать отдельно."
                    : audioReadStatus === "loading"
                      ? "Проверяем доступность аудиофрагментов…"
                      : audioReadStatus === "idle"
                        ? "Аудио ещё не загружено. Подготовка всей записи может потребовать много памяти; показатели и дневник доступны без неё."
                        : "Аудиофайл этой ночи отсутствует. Сохранённые показатели и дневник остаются доступны."}
              </p>
              {audioReadStatus === "idle" && (
                <button
                  type="button"
                  className="button-primary small"
                  onClick={onLoadAudio}
                >
                  <Play size={16} /> Подготовить аудио
                </button>
              )}
              <button
                type="button"
                className="button-primary small"
                onClick={onJournal}
              >
                <BookOpen size={16} /> Дневник
              </button>
            </div>
          )}
        </div>
        <div
          className="night-metric-grid"
          aria-label="Акустические показатели ночи"
        >
          <div>
            <span>Индекс отмеченного времени (0–100%)</span>
            <b>
              {!hasAudioAnalysis || metrics.candidateSnoreSharePercent === null
                ? "—"
                : `${metrics.candidateSnoreSharePercent.toFixed(2)}%`}
            </b>
          </div>
          <div>
            <span>Метки предполагаемого храпа</span>
            <b>{hasAudioAnalysis ? metrics.eventCount : "—"}</b>
          </div>
          <div>
            <span>Метки в час записи</span>
            <b>
              {hasAudioAnalysis
                ? (metrics.eventsPerHour?.toFixed(1) ?? "—")
                : "—"}
            </b>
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
            <b>
              {hasAudioAnalysis
                ? `${metrics.estimatedEventMinutes.toFixed(1)} мин`
                : "—"}
            </b>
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
        <section
          className="snore-results"
          aria-label="Предполагаемые звуки храпа"
        >
          <div className="snore-results-heading">
            <PrintNightReportButton
              night={night}
              journal={journal}
              clinicalAnswers={clinicalAnswers}
              healthSummaries={healthSummaries}
            />
            <div>
              <span className="modal-kicker">
                ЛОКАЛЬНАЯ МОДЕЛЬ · {modelAttribution.label}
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
          {night.bedroomMode === "partner" && (
            <section className="borderline-review" aria-label="Источники звука">
              <h3>Источники звука</h3>
              <p>
                {night.bedroomDiarizationStatus === "separated"
                  ? "Возможные группы акустических событий."
                  : "Надёжно разделить источники не удалось."}{" "}
                Это не установление личности; совпадение с подтверждённым
                профилем также может быть ошибочным. «Вероятно мои» —
                предварительная гипотеза. Громкость зависит от положения и
                микрофона.
              </p>
              <label htmlFor="speaker-filter">Показать события</label>
              <select
                id="speaker-filter"
                value={speakerFilter}
                onChange={(event) =>
                  setSpeakerFilter(event.target.value as typeof speakerFilter)
                }
              >
                <option value="all">Все</option>
                <option value="mine">Мои (по профилю или вероятные)</option>
                <option value="partner">Партнёр</option>
                <option value="unknown">Не определено</option>
              </select>
              {night.status === "ready" &&
                night.bedroomDiarizationStatus === "separated" &&
                speakerClusters.length === 2 && (
                  <div>
                    <p>
                      Прослушайте фрагменты и выберите свою группу. Выбор
                      сохраняет локальный профиль, его можно исправить выбором
                      другой группы.
                    </p>
                    {speakerClusters.map((clusterId) => (
                      <button
                        key={clusterId}
                        type="button"
                        className="button-secondary small"
                        disabled={speakerBusy}
                        onClick={async () => {
                          setSpeakerBusy(true);
                          setSpeakerNotice("");
                          try {
                            await onConfirmSpeaker(clusterId);
                            setSpeakerNotice(
                              "Группа подтверждена; локальный профиль сохранён.",
                            );
                          } catch {
                            setSpeakerNotice("Не удалось подтвердить группу.");
                          } finally {
                            setSpeakerBusy(false);
                          }
                        }}
                      >
                        Группа {clusterId + 1} — это я
                      </button>
                    ))}
                  </div>
                )}
              <p aria-live="polite">{speakerNotice}</p>
            </section>
          )}
          {visibleEvents.length ? (
            <>
              <ol className="snore-event-list">
                {visibleEvents.map((event) => (
                  <li key={event.id}>
                    <div className="snore-event-playback">
                      <span>
                        <b>{nightTimelineTime(night, event.startSecond)}</b>
                        {night.bedroomMode === "partner" && (
                          <small>
                            {speakerLabelText(event.speakerLabel)}
                            {event.speakerClusterId !== undefined
                              ? ` · Группа ${event.speakerClusterId + 1}`
                              : ""}
                          </small>
                        )}
                        <small>Оценка модели {event.score.toFixed(2)}</small>
                      </span>
                      <button
                        type="button"
                        disabled={!url || playbackLoading}
                        onClick={() => playEvent(event)}
                        aria-label={`Прослушать фрагмент предполагаемого храпа около ${nightTimelineTime(night, event.startSecond)}`}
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
              {speakerFilter !== "all"
                ? "В выбранной группе нет сохранённых событий."
                : night.snoreAnalysisStatus === "ready"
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
                        <b>{nightTimelineTime(night, candidate.startSecond)}</b>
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
          <p className="sleep-safety-note">
            {rhythmAnalysisDescription(
              night.rhythmModelAvailable,
              night.duration,
            )}{" "}
            Это экспериментальные акустические признаки, не диагностика апноэ и
            не подтверждение остановки дыхания.
          </p>
          {respiratoryEvents.length > 0 && (
            <section
              className="respiratory-pattern-results"
              aria-labelledby="respiratory-pattern-title"
            >
              <h3 id="respiratory-pattern-title">
                Акустические особенности дыхательного ритма
              </h3>
              <p>
                Контекстные окна ритма v7.2 и дополнительные акустические
                отметки — только для последующего прослушивания. Они не
                подтверждают апноэ, остановку дыхания или изменение
                физиологических показателей.
              </p>
              <ol className="snore-event-list">
                {respiratoryEvents.map((event) => (
                  <li key={event.id}>
                    <div className="snore-event-playback">
                      <span>
                        <b>{nightTimelineTime(night, event.startSecond)}</b>
                        {event.kind === "rhythm-cycle" && (
                          <small>Контекст ритма (интервал)</small>
                        )}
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
            {modelAttribution.yamnetCredit && (
              <>
                YAMNet by Google (Apache 2.0); названия классов AudioSet (CC
                BY-SA 4.0).{" "}
              </>
            )}
            Отметки могут ошибаться: оценка модели — не вероятность и не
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
        <p className="night-cardio-notice">
          Акустические показатели и данные приборов — наблюдения, а не
          диагностика. Сопоставление по времени не устанавливает причину
          изменений. Данные остаются на устройстве.
        </p>
        {!hasContinuousAudioClock(night) && (
          <p className="sleep-safety-note" role="status">
            Временная шкала аудио и измерений различается; сравнение с
            биометрией недоступно.
          </p>
        )}
        {night.bedroomMode === "partner" && (
          <p className="night-cardio-notice">
            В режиме с партнёром персональные показатели доступны только для
            собственных подтверждённых эпизодов.
          </p>
        )}
        {morningReport.biometrics.alignedEventCount > 0 && (
          <ul className="night-cardio-notice">
            {morningReport.recommendations.map((recommendation, index) => (
              <li key={index}>{recommendation}</li>
            ))}
          </ul>
        )}
        <div className="night-cardio-groups">
          <NightQualityPassportPanel
            night={night}
            audioReadStatus={
              audioReadStatus === "idle" ? undefined : audioReadStatus
            }
          />
          <ClinicalScreeningPanel
            night={night}
            journal={journal}
            answers={clinicalAnswers}
            onChange={setClinicalAnswers}
          />
          <Disclosure title="Дневник и акустические признаки">
            <NightCardio
              row={cardio?.row}
              insights={cardio?.insights}
              onJournal={onJournal}
            />
          </Disclosure>
          <Disclosure
            title={
              "Данные часов и СМАД · " +
              (healthSummaries.length
                ? "есть импорт устройств"
                : night.biometrics?.length
                  ? night.biometrics.length + " измерений"
                  : "нет данных")
            }
          >
            <HealthDeviceSync
              night={night}
              onSaved={(summary) => {
                setHealthSummaries((previous) => [
                  ...previous.filter((item) => item.source !== summary.source),
                  summary,
                ]);
                setHealthRevision((revision) => revision + 1);
              }}
              onRemoved={(source) => {
                setHealthSummaries((previous) =>
                  previous.filter((item) => item.source !== source),
                );
                setHealthRevision((revision) => revision + 1);
              }}
            />
            {selectedHealth && (
              <HealthMeasurementPassportPanel
                observations={measurementObservations}
              />
            )}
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
                . timestamp — Unix-время в миллисекундах; измерения вне
                интервала этой записи не импортируются.
              </small>
              {biometricStatus && (
                <p role="status" aria-live="polite">
                  {biometricStatus}
                </p>
              )}
            </section>
            {night.status === "ready" && (
              <>
                <AbpmPanel
                  recording={night}
                  onSave={onSaveAbpm}
                  onPlay={
                    url && !playbackLoading
                      ? (startSecond, endSecond) =>
                          void playEvent({ startSecond, endSecond }, 0)
                      : undefined
                  }
                />
              </>
            )}
          </Disclosure>
          <Disclosure title="Сопоставление звука и показателей">
            {night.status === "ready" ? (
              <EventResponse recording={night} />
            ) : (
              <p>Сопоставление доступно после завершения ночной записи.</p>
            )}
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
                  {morningReport.biometrics.spo2ChangePercentagePoints !==
                    null &&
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
                          {nightTimelineTime(
                            night,
                            (association.timestamp - night.startedAt) / 1_000,
                          )}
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
                <small>
                  Только временное совпадение измерений; не диагноз и не оценка
                  риска апноэ. Точность и периодичность датчика зависят от
                  устройства.
                </small>
              </section>
            )}
          </Disclosure>
        </div>
        <div className="detail-note">
          <Info size={15} />
          <span>
            Детектор отмечает похожие звуки на основе общей акустической модели.
            Он не определяет апноэ, качество сна или диагноз.
          </span>
        </div>
        <PrivateBetaContributionPanel night={night} />
        <div className="modal-actions">
          {url && (
            <button
              type="button"
              className="outline-button"
              onClick={onJournal}
            >
              <BookOpen size={14} /> Дневник
            </button>
          )}
          <button
            type="button"
            className="outline-button"
            disabled={
              audioReadStatus === "loading" ||
              (!night.size && audioReadStatus !== "partial")
            }
            onClick={onDownload}
          >
            <Download size={14} />{" "}
            {audioReadStatus === "partial"
              ? "Скачать доступные фрагменты"
              : "Скачать аудио"}
          </button>
        </div>
      </section>
    </div>
  );
}

export function JournalEditor({
  night,
  initial,
  onClose,
  onSave,
}: {
  night: Recording;
  initial: NightJournal;
  onClose: () => void;
  onSave: (journal: NightJournal) => Promise<void>;
}) {
  const dialogRef = useModalFocus<HTMLElement>();
  const [journal, setJournal] = useState(initial);
  const vitalsValid =
    isValidVitals(journal.morningVitals ?? {}) &&
    isValidVitals(journal.eveningVitals ?? {});
  const initialSnapshotRef = useRef(initial);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState("");
  useEffect(() => {
    const draftIsUnchanged =
      JSON.stringify(journal) === JSON.stringify(initialSnapshotRef.current);
    initialSnapshotRef.current = initial;
    if (draftIsUnchanged) setJournal(initial);
  }, [initial, journal]);
  const close = useCallback(() => {
    if (saving) return;
    const dirty =
      JSON.stringify(journal) !== JSON.stringify(initialSnapshotRef.current);
    if (
      dirty &&
      !window.confirm(
        "В дневнике есть несохранённые изменения. Закрыть без сохранения?",
      )
    )
      return;
    onClose();
  }, [journal, onClose, saving]);
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (isTopmostModalEscape(event, dialogRef.current)) close();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [close, dialogRef]);
  const submit = async () => {
    if (saving || !vitalsValid) return;
    setSaving(true);
    setSaveError("");
    try {
      await onSave(journal);
    } catch (error) {
      setSaveError(
        error instanceof Error
          ? `Не удалось сохранить заметку: ${error.message}`
          : "Не удалось сохранить заметку. Попробуйте ещё раз.",
      );
    } finally {
      setSaving(false);
    }
  };
  const restedObservation = observedCheckIn(
    journal.recordingId,
    "rested",
    journal,
    journal.observationsV1,
  );
  const setRestedExplicit = (rested: number) =>
    setJournal((current) => {
      const prior = observedCheckIn(
        current.recordingId,
        "rested",
        current,
        current.observationsV1,
      );
      if (prior.source === "explicit-check-in" && prior.value === rested)
        return current;
      return {
        ...current,
        rested,
        observationsV1: applyCheckInPatch({
          recordingId: current.recordingId,
          prior: current.observationsV1,
          configuredKeys: ["rested"],
          touched: { rested },
          nowMs: Math.max(
            Date.now(),
            (current.observationsV1?.updatedAt ?? 0) + 1,
          ),
        }),
      };
    });
  const flag = (
    key:
      | "alcohol"
      | "caffeine"
      | "lateMeal"
      | "congestion"
      | "nicotine"
      | "eveningExercise"
      | "witnessedBreathingPause"
      | "gaspingOrChoking"
      | "daytimeSleepiness"
      | "morningHeadache",
    label: string,
  ) => {
    const active =
      observedCheckIn(journal.recordingId, key, journal, journal.observationsV1)
        .value === true;
    return (
      <button
        key={key}
        type="button"
        className={`journal-flag ${active ? "checked" : ""}`}
        disabled={saving}
        aria-pressed={active}
        onClick={() =>
          setJournal((current) => {
            const next =
              observedCheckIn(
                current.recordingId,
                key,
                current,
                current.observationsV1,
              ).value !== true;
            return {
              ...current,
              [key]: next,
              observationsV1: applyCheckInPatch({
                recordingId: current.recordingId,
                prior: current.observationsV1,
                configuredKeys: [key],
                touched: { [key]: next },
                nowMs: Math.max(
                  Date.now(),
                  (current.observationsV1?.updatedAt ?? 0) + 1,
                ),
              }),
            };
          })
        }
      >
        <JournalFactorIcon factor={key} /> <span>{label}</span>
        {active && (
          <Check
            size={14}
            className="journal-factor-check"
            aria-hidden="true"
          />
        )}
      </button>
    );
  };
  return (
    <div
      className="modal-backdrop"
      role="presentation"
      onMouseDown={(event) => {
        if (!saving && event.target === event.currentTarget) close();
      }}
    >
      <section
        ref={dialogRef}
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
            onClick={close}
            aria-disabled={saving}
            aria-label="Закрыть"
          >
            <X size={18} />
          </button>
        </div>
        <div className="journal-fields" aria-busy={saving}>
          <VitalsFields
            period="morning"
            disabled={saving}
            value={journal.morningVitals}
            onChange={(morningVitals) =>
              setJournal((current) => ({ ...current, morningVitals }))
            }
          />
          <VitalsFields
            period="evening"
            disabled={saving}
            value={journal.eveningVitals}
            onChange={(eveningVitals) =>
              setJournal((current) => ({ ...current, eveningVitals }))
            }
          />
          <div
            className="journal-flag-group"
            role="group"
            aria-labelledby="journal-evening-label"
          >
            <span
              className="journal-flag-group-title"
              id="journal-evening-label"
            >
              Что было вечером?
            </span>
            <span className="journal-flags">
              {flag("alcohol", "Алкоголь")}
              {flag("caffeine", "Кофеин")}
              {flag("lateMeal", "Поздний ужин")}
              {flag("congestion", "Заложенность носа")}
              {flag("nicotine", "Никотин / курение")}
              {flag("eveningExercise", "Интенсивный спорт вечером")}
            </span>
          </div>
          <div
            className="journal-flag-group"
            role="group"
            aria-labelledby="journal-observations-label"
          >
            <span
              className="journal-flag-group-title"
              id="journal-observations-label"
            >
              Наблюдения для личной заметки / обсуждения с врачом
            </span>
            <span className="journal-flags">
              {flag("witnessedBreathingPause", "Кто-то замечал паузы дыхания")}
              {flag(
                "gaspingOrChoking",
                "Пробуждение с удушьем / всхрапыванием",
              )}
              {flag("daytimeSleepiness", "Сильная дневная сонливость")}
              {flag("morningHeadache", "Головная боль утром")}
            </span>
          </div>
          <p className="sleep-safety-note">
            Эти отметки не подтверждают апноэ и не заменяют обследование. При
            повторных паузах дыхания, пробуждениях с удушьем или выраженной
            дневной сонливости обратитесь к врачу или специалисту по сну.
          </p>
          <div
            className="journal-flag-group"
            role="group"
            aria-labelledby="journal-devices-label"
          >
            <span
              className="journal-flag-group-title"
              id="journal-devices-label"
            >
              Какие устройства использовали этой ночью?
            </span>
            <span className="journal-flags">
              {SLEEP_DEVICE_OPTIONS.map(({ id, label }) => {
                const selected = (journal.devicesUsed ?? []).includes(id);
                return (
                  <button
                    key={id}
                    type="button"
                    className={`journal-flag ${selected ? "checked" : ""}`}
                    disabled={saving}
                    aria-pressed={selected}
                    onClick={() =>
                      setJournal((current) => {
                        const devicesUsed = current.devicesUsed ?? [];
                        return {
                          ...current,
                          devicesUsed: devicesUsed.includes(id)
                            ? devicesUsed.filter((device) => device !== id)
                            : [...devicesUsed, id],
                        };
                      })
                    }
                  >
                    <JournalFactorIcon factor={id} /> <span>{label}</span>
                    {selected && (
                      <Check
                        size={14}
                        className="journal-factor-check"
                        aria-hidden="true"
                      />
                    )}
                  </button>
                );
              })}
            </span>
          </div>
          <label>
            В какой позе чаще спали?
            <select
              disabled={saving}
              value={journal.position}
              onChange={(event) => {
                const position = event.target.value as NightJournal["position"];
                setJournal((current) => ({ ...current, position }));
              }}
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
              disabled={saving}
              aria-label="Что пробовали в эту ночь"
              value={journal.remedies ?? ""}
              onChange={(event) =>
                setJournal((current) => ({
                  ...current,
                  remedies: event.target.value,
                }))
              }
              placeholder="Например: спал на боку, использовал увлажнитель или устройство, назначенное врачом. Это дневник, не рекомендация."
              maxLength={1000}
              rows={2}
            />
          </label>
          <label>
            Насколько отдохнули?{" "}
            <span className="rating-value">
              {typeof restedObservation.value === "number"
                ? ["Совсем нет", "Немного", "Средне", "Хорошо", "Отлично"][
                    restedObservation.value - 1
                  ]
                : "Не указано"}
            </span>
            <input
              disabled={saving}
              type="range"
              min="1"
              max="5"
              step="1"
              value={journal.rested}
              onChange={(event) =>
                setRestedExplicit(Number(event.currentTarget.value))
              }
              onPointerUp={(event) =>
                setRestedExplicit(Number(event.currentTarget.value))
              }
              onKeyDown={(event) => {
                if (event.key === "Enter" || event.key === " ") {
                  event.preventDefault();
                  setRestedExplicit(Number(event.currentTarget.value));
                }
              }}
            />
          </label>
          <label>
            Заметка для себя
            <textarea
              disabled={saving}
              value={journal.note}
              onChange={(event) =>
                setJournal((current) => ({
                  ...current,
                  note: event.target.value,
                }))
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
        {saveError && (
          <p className="audio-playback-error" role="alert">
            {saveError}
          </p>
        )}
        <div className="modal-actions">
          <button
            className="outline-button"
            onClick={onClose}
            disabled={saving}
          >
            Отмена
          </button>
          <button
            className="button-primary small"
            onClick={() => void submit()}
            disabled={saving || !vitalsValid}
          >
            <Check size={14} />
            {saving ? "Сохраняем…" : "Сохранить заметку"}
          </button>
        </div>
      </section>
    </div>
  );
}
