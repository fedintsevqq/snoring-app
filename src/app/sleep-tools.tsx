"use client";

import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
} from "react";
import {
  Bell,
  Check,
  Moon,
  Pause,
  Play,
  Plus,
  Sparkles,
  Sun,
  Upload,
  Volume2,
  X,
} from "lucide-react";
import { invoke, isTauri } from "@tauri-apps/api/core";
import { createAsyncLock } from "@/lib/async-lock";
import {
  isAlarmAudioRunning,
  resumeAlarmAudio,
} from "@/lib/alarm-audio-activation";
import {
  ALARM_MELODIES,
  alarmGain,
  createAlarmMelodyBuffer,
} from "@/lib/alarm-melodies";
import {
  STUDIO_ALARM_MELODIES,
  isStudioAlarmSound,
  loadStudioAlarmAudio,
} from "@/lib/studio-alarm-audio";
import { SleepScheduleDial } from "./sleep-schedule-dial";
import { AlarmChoiceGroup, AlarmMelodyChooser } from "./alarm-choice-controls";
import { usesMacNativeServices } from "@/lib/desktop-platform";
import { isTopmostModalEscape, useModalFocus } from "./modal-focus";
import type { AlarmSchedule, AlarmSettings } from "@/lib/recordings";
import { chooseQuietWakeDelay } from "@/lib/sleep-insights";
import {
  hasRecentMotionWakeSignal,
  type MotionSensorStatus,
} from "@/lib/acoustic-motion";

const weekDays = [
  { label: "Пн", value: 1 },
  { label: "Вт", value: 2 },
  { label: "Ср", value: 3 },
  { label: "Чт", value: 4 },
  { label: "Пт", value: 5 },
  { label: "Сб", value: 6 },
  { label: "Вс", value: 0 },
];

// Match the native Android policy: an occurrence five minutes late is
// missed, not a reason to ring or stop an unrelated active recording.
const LOCAL_ALARM_LATE_GRACE_MS = 5 * 60_000;

function nextAlarmAt(time: string, repeatDays: number[], from = new Date()) {
  const [hours, minutes] = time.split(":").map(Number);
  const days = repeatDays.length ? repeatDays : [0, 1, 2, 3, 4, 5, 6];
  for (let offset = 0; offset <= 7; offset += 1) {
    const candidate = new Date(from);
    candidate.setDate(from.getDate() + offset);
    candidate.setHours(hours || 0, minutes || 0, 0, 0);
    if (
      days.includes(candidate.getDay()) &&
      candidate.getTime() > from.getTime()
    )
      return candidate.getTime();
  }
  return from.getTime() + 24 * 60 * 60 * 1000;
}

export function AlarmPanel({
  settings,
  recordingActive,
  recordingInProgress = recordingActive,
  plannerOnly = false,
  currentLevel,
  audioMeterAvailable,
  motionSensorStatus,
  motionEvents,
  open,
  startAfterSave,
  onClose,
  onStartRecording,
  onAlarmStart,
  onRinging,
  onSave,
}: {
  settings: AlarmSettings;
  recordingActive: boolean;
  recordingInProgress?: boolean;
  plannerOnly?: boolean;
  currentLevel: number;
  audioMeterAvailable: boolean;
  motionSensorStatus: MotionSensorStatus;
  motionEvents: number[];
  open: boolean;
  startAfterSave: boolean;
  onClose: () => void;
  onStartRecording: () => void;
  onAlarmStart: () => void;
  onRinging: () => void;
  onSave: (settings: AlarmSettings) => Promise<boolean>;
}) {
  const macNativeServices = usesMacNativeServices(
    isTauri(),
    typeof navigator === "undefined" ? undefined : navigator.platform,
  );
  const dialogRef = useModalFocus<HTMLElement>(open);
  const filePickerId = useId();
  const [draft, setDraft] = useState(settings);
  const [savedSettings, setSavedSettings] = useState(settings);
  const savedSettingsRef = useRef(settings);
  const [saved, setSaved] = useState(false);
  const [saving, setSaving] = useState(false);
  const [customAudioReading, setCustomAudioReading] = useState(false);
  const [ringing, setRinging] = useState(false);
  const [previewing, setPreviewing] = useState(false);
  const previewRequested = useRef(false);
  const [scheduleRevision, setScheduleRevision] = useState(0);
  const [scheduleMessage, setScheduleMessage] = useState("");
  const levelRef = useRef(currentLevel);
  const motionEventsRef = useRef(motionEvents);
  const audioContextRef = useRef<AudioContext | null>(null);
  const soundRequestRef = useRef(0);
  const studioLoadAbortRef = useRef<AbortController | null>(null);
  const activationAbortRef = useRef<AbortController | null>(null);
  const saveActivationAbortRef = useRef<AbortController | null>(null);
  const lastSaveAudioReady = useRef(true);
  const customAudioReadRef = useRef(0);
  const savedResetTimerRef = useRef<number | undefined>(undefined);
  const soundRef = useRef<{
    context: AudioContext;
    source: AudioScheduledSourceNode;
    gain: GainNode;
    previewTimeout?: number;
  } | null>(null);
  const snoozeUntilRef = useRef(
    new Map<
      string,
      { wakeAt: number; targetAt: number; scheduleKey: string }
    >(),
  );
  const ringingScheduleRef = useRef<string | null>(null);
  const ringingTargetRef = useRef<number | null>(null);
  const ringingScheduleKeyRef = useRef<string | null>(null);
  const dismissedAlarmTargetsRef = useRef(new Map<string, number>());
  const occurrenceTargetsRef = useRef(new Map<string, number>());
  const onAlarmStartRef = useRef(onAlarmStart);
  const onRingingRef = useRef(onRinging);

  useEffect(() => {
    setDraft((current) =>
      JSON.stringify(current) === JSON.stringify(savedSettingsRef.current)
        ? settings
        : current,
    );
    savedSettingsRef.current = settings;
    setSavedSettings(settings);
  }, [settings]);

  useEffect(
    () => () => {
      customAudioReadRef.current += 1;
    },
    [],
  );

  useEffect(() => {
    onAlarmStartRef.current = onAlarmStart;
    onRingingRef.current = onRinging;
  }, [onAlarmStart, onRinging]);

  useEffect(() => {
    levelRef.current = currentLevel;
    motionEventsRef.current = motionEvents;
  }, [currentLevel, motionEvents]);
  const acquireAudioContext = useCallback(() => {
    if (!audioContextRef.current || audioContextRef.current.state === "closed")
      audioContextRef.current = new AudioContext();
    return audioContextRef.current;
  }, []);
  const stopSound = useCallback(() => {
    soundRequestRef.current += 1;
    activationAbortRef.current?.abort();
    activationAbortRef.current = null;
    studioLoadAbortRef.current?.abort();
    studioLoadAbortRef.current = null;
    previewRequested.current = false;
    setPreviewing(false);
    const player = soundRef.current;
    if (!player) return;
    soundRef.current = null;
    if (player.previewTimeout !== undefined)
      window.clearTimeout(player.previewTimeout);
    const now = player.context.currentTime;
    if (!isAlarmAudioRunning(player.context)) {
      // A suspended context must not retain a source that could briefly play
      // later when a browser grants audio activation to a new gesture.
      try {
        player.source.stop();
      } catch {
        /* Already stopped. */
      }
      player.source.disconnect();
      player.gain.disconnect();
      return;
    }
    try {
      player.gain.gain.cancelScheduledValues(now);
      player.gain.gain.setTargetAtTime(0, now, 0.045);
      player.source.stop(now + 0.2);
    } catch {
      // Already stopped or a closed context. Do not retain connected nodes.
      player.source.disconnect();
      player.gain.disconnect();
    }
  }, []);

  const playSound = useCallback(
    async (preview = false, config = settings) => {
      if (!preview && plannerOnly) return;
      stopSound();
      const requestId = soundRequestRef.current;
      if (preview) {
        setScheduleMessage("");
        previewRequested.current = true;
        setPreviewing(true);
      }
      let pendingSource: AudioScheduledSourceNode | undefined;
      let pendingGain: GainNode | undefined;
      try {
        const context = acquireAudioContext();
        if (!isAlarmAudioRunning(context)) {
          const activation = new AbortController();
          activationAbortRef.current = activation;
          const readRevision = customAudioReadRef.current;
          const result = await resumeAlarmAudio(context, activation.signal);
          if (activationAbortRef.current === activation)
            activationAbortRef.current = null;
          if (requestId !== soundRequestRef.current || result === "cancelled")
            return;
          if (result !== "running" || !isAlarmAudioRunning(context)) {
            // Avoid accumulating indefinitely pending native resume requests.
            // Do not close a context used by concurrent custom audio decoding
            // or an in-progress settings prewarm.
            if (
              audioContextRef.current === context &&
              !isAlarmAudioRunning(context) &&
              !customAudioReading &&
              readRevision === customAudioReadRef.current &&
              !saveActivationAbortRef.current
            ) {
              audioContextRef.current = null;
              void context.close().catch(() => undefined);
            }
            previewRequested.current = false;
            setPreviewing(false);
            setScheduleMessage(
              "Звук не удалось активировать. Проверьте устройство вывода звука или разрешение воспроизведения и попробуйте ещё раз.",
            );
            return;
          }
        }
        if (requestId !== soundRequestRef.current) return;
        const gain = context.createGain();
        pendingGain = gain;
        let source: AudioBufferSourceNode | undefined;
        let selectedTone = config.sound;
        let studioPreviewSeconds: number | undefined;
        if (isStudioAlarmSound(config.sound)) {
          const melody = STUDIO_ALARM_MELODIES.find(
            (item) => item.id === config.sound,
          )!;
          const abort = new AbortController();
          studioLoadAbortRef.current = abort;
          try {
            const loaded = await loadStudioAlarmAudio(context, config.sound, {
              signal: abort.signal,
            });
            // A cancelled or superseded decode is never allowed to create an audio source.
            if (requestId !== soundRequestRef.current) {
              gain.disconnect();
              pendingGain = undefined;
              return;
            }
            source = context.createBufferSource();
            source.buffer = loaded.buffer;
            const actualDuration = loaded.buffer.duration;
            if (Number.isFinite(actualDuration) && actualDuration > 0)
              studioPreviewSeconds = actualDuration;
            if (loaded.status === "fallback") {
              selectedTone = melody.fallbackId;
              const fallback = ALARM_MELODIES.find(
                (item) => item.id === selectedTone,
              );
              setScheduleMessage(
                `Студийная мелодия «${melody.label}» недоступна на этом устройстве. Играет резервная мелодия «${fallback?.label ?? "Рассвет"}».`,
              );
            } else {
              studioPreviewSeconds ??= melody.durationSeconds;
            }
          } catch {
            if (requestId !== soundRequestRef.current) {
              gain.disconnect();
              pendingGain = undefined;
              return;
            }
            source?.disconnect();
            source = undefined;
            selectedTone = melody.fallbackId;
            const fallback = ALARM_MELODIES.find(
              (item) => item.id === selectedTone,
            );
            setScheduleMessage(
              `Студийная мелодия «${melody.label}» недоступна на этом устройстве. Играет резервная мелодия «${fallback?.label ?? "Рассвет"}».`,
            );
          } finally {
            if (studioLoadAbortRef.current === abort)
              studioLoadAbortRef.current = null;
          }
        }
        if (config.sound === "custom" && config.customAudioData) {
          try {
            const encoded = config.customAudioData.split(",")[1] ?? "";
            const binary = atob(encoded);
            const bytes = Uint8Array.from(binary, (char) => char.charCodeAt(0));
            const buffer = await context.decodeAudioData(bytes.buffer);
            if (requestId !== soundRequestRef.current) {
              gain.disconnect();
              pendingGain = undefined;
              return;
            }
            source = context.createBufferSource();
            source.buffer = buffer;
          } catch {
            selectedTone = "soft-chime";
            if (requestId === soundRequestRef.current)
              setScheduleMessage(
                "Своя мелодия недоступна. Включён резервный сигнал будильника.",
              );
          }
          if (requestId !== soundRequestRef.current) {
            gain.disconnect();
            pendingGain = undefined;
            return;
          }
        }
        if (!source) {
          const buffer = createAlarmMelodyBuffer(context, selectedTone);
          source = context.createBufferSource();
          source.buffer = buffer;
        }
        pendingSource = source;
        if (
          !isAlarmAudioRunning(context) ||
          requestId !== soundRequestRef.current
        )
          throw new Error("Audio output no longer active");
        source.loop = true;
        source.connect(gain);
        gain.connect(context.destination);
        const now = context.currentTime;
        gain.gain.setValueAtTime(0, now);
        gain.gain.linearRampToValueAtTime(
          alarmGain(config.volume),
          now + (preview ? 1 : Math.max(0.5, config.fadeSeconds)),
        );
        const player: NonNullable<typeof soundRef.current> = {
          context,
          source,
          gain,
        };
        source.onended = () => {
          source.disconnect();
          gain.disconnect();
          if (soundRef.current !== player) return;
          soundRef.current = null;
          if (player.previewTimeout !== undefined)
            window.clearTimeout(player.previewTimeout);
          previewRequested.current = false;
          setPreviewing(false);
        };
        source.start();
        soundRef.current = player;
        if (preview) {
          const duration = Math.min(
            30,
            studioPreviewSeconds ??
              ALARM_MELODIES.find((melody) => melody.id === selectedTone)
                ?.durationSeconds ??
              12,
          );
          // Bound playback in audio time as well as wall time: a suspended or
          // throttled WebView must not leave the preview looping indefinitely.
          source.stop(now + duration);
          player.previewTimeout = window.setTimeout(
            stopSound,
            duration * 1_000,
          );
        }
        pendingSource = undefined;
        pendingGain = undefined;
      } catch {
        if (soundRef.current?.source === pendingSource) soundRef.current = null;
        try {
          pendingSource?.stop();
        } catch {
          // The source may not have started yet.
        }
        pendingSource?.disconnect();
        pendingGain?.disconnect();
        if (requestId === soundRequestRef.current) {
          previewRequested.current = false;
          setPreviewing(false);
          setScheduleMessage(
            "Не удалось воспроизвести будильник. Проверьте вывод звука на устройстве.",
          );
        }
      }
    },
    [settings, stopSound, plannerOnly, acquireAudioContext, customAudioReading],
  );
  useEffect(() => {
    if (!open) return;
    return () => {
      if (previewRequested.current) stopSound();
    };
  }, [open, stopSound]);

  const scheduleConfig = JSON.stringify({
    enabled: settings.enabled,
    time: settings.time,
    repeatDays: settings.repeatDays,
    wakeWindowMinutes: settings.wakeWindowMinutes,
    extraSchedules: (settings.extraSchedules ?? []).map(
      ({ id, label, enabled, time, repeatDays, wakeWindowMinutes }) => ({
        id,
        label,
        enabled,
        time,
        repeatDays,
        wakeWindowMinutes,
      }),
    ),
  });
  const schedules = useMemo(
    () =>
      [
        ...(settings.enabled
          ? [
              {
                id: "main",
                label: "Будильник",
                time: settings.time,
                repeatDays: settings.repeatDays,
                wakeWindowMinutes: settings.wakeWindowMinutes,
              },
            ]
          : []),
        ...(settings.extraSchedules ?? [])
          .filter((schedule) => schedule.enabled)
          .map((schedule) => ({
            ...schedule,
            wakeWindowMinutes: schedule.wakeWindowMinutes,
          })),
      ].map((schedule) => ({
        ...schedule,
        scheduleKey: `${schedule.id}:${schedule.time}:${schedule.repeatDays.join(",")}`,
      })),
    // The signature tracks only alarm fields that affect schedule occurrences.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [scheduleConfig],
  );

  useEffect(() => {
    if (plannerOnly) return;
    const scheduledSchedules = schedules.map((schedule) => {
      let targetAt = occurrenceTargetsRef.current.get(schedule.scheduleKey);
      if (targetAt === undefined) {
        targetAt = nextAlarmAt(schedule.time, schedule.repeatDays);
        occurrenceTargetsRef.current.set(schedule.scheduleKey, targetAt);
      }
      return { ...schedule, targetAt };
    });
    const activeKeys = new Set(
      scheduledSchedules.map((schedule) => schedule.scheduleKey),
    );
    for (const key of occurrenceTargetsRef.current.keys())
      if (!activeKeys.has(key)) occurrenceTargetsRef.current.delete(key);
    if (ringing) return;
    for (const [id, snooze] of snoozeUntilRef.current) {
      if (
        !scheduledSchedules.some(
          (schedule) =>
            schedule.id === id && schedule.scheduleKey === snooze.scheduleKey,
        )
      )
        snoozeUntilRef.current.delete(id);
    }
    for (const [id, targetAt] of dismissedAlarmTargetsRef.current) {
      if (
        !scheduledSchedules.some(
          (schedule) => schedule.id === id && schedule.targetAt === targetAt,
        )
      )
        dismissedAlarmTargetsRef.current.delete(id);
    }
    if (!scheduledSchedules.length) return;
    let quietScheduleId: string | null = null;
    let quietStartedAt: number | null = null;
    const ring = (
      schedule: (typeof scheduledSchedules)[number],
      occurrenceTarget = schedule.targetAt,
    ) => {
      ringingScheduleRef.current = schedule.id;
      ringingTargetRef.current = occurrenceTarget;
      ringingScheduleKeyRef.current = schedule.scheduleKey;
      onRingingRef.current();
      setRinging(true);
      void playSound(false, settings);
      if (settings.stopRecordingAtAlarm && recordingInProgress)
        onAlarmStartRef.current();
    };
    const timer = window.setInterval(() => {
      const now = Date.now();
      let scheduleChanged = false;
      const expiredScheduleKeys = new Set<string>();
      const missedLabels = new Set<string>();
      for (const [id, targetAt] of dismissedAlarmTargetsRef.current) {
        if (now >= targetAt) {
          dismissedAlarmTargetsRef.current.delete(id);
          const expiredSchedule = scheduledSchedules.find(
            (schedule) => schedule.id === id && schedule.targetAt === targetAt,
          );
          if (expiredSchedule) {
            occurrenceTargetsRef.current.set(
              expiredSchedule.scheduleKey,
              nextAlarmAt(
                expiredSchedule.time,
                expiredSchedule.repeatDays,
                new Date(Math.max(targetAt, now - LOCAL_ALARM_LATE_GRACE_MS)),
              ),
            );
            expiredScheduleKeys.add(expiredSchedule.scheduleKey);
          }
          scheduleChanged = true;
        }
      }
      // Browsers and desktop WebViews can suspend timers for hours. Drop a
      // stale occurrence rather than deliver it now, especially because ring()
      // can stop the user's current recording. A still-fresh explicit snooze
      // is evaluated against its own wake time, not the original deadline.
      for (const schedule of scheduledSchedules) {
        if (expiredScheduleKeys.has(schedule.scheduleKey)) continue;
        const snooze = snoozeUntilRef.current.get(schedule.id);
        if (snooze?.scheduleKey === schedule.scheduleKey) {
          if (now - snooze.wakeAt < LOCAL_ALARM_LATE_GRACE_MS) continue;
          snoozeUntilRef.current.delete(schedule.id);
          missedLabels.add(schedule.label);
          expiredScheduleKeys.add(schedule.scheduleKey);
          scheduleChanged = true;
          // If this was an early smart-wake snooze, keep a still-valid
          // scheduled fallback; it can be evaluated on the next timer tick.
        }
        if (now - schedule.targetAt < LOCAL_ALARM_LATE_GRACE_MS) continue;
        occurrenceTargetsRef.current.set(
          schedule.scheduleKey,
          nextAlarmAt(
            schedule.time,
            schedule.repeatDays,
            new Date(
              Math.max(schedule.targetAt, now - LOCAL_ALARM_LATE_GRACE_MS),
            ),
          ),
        );
        expiredScheduleKeys.add(schedule.scheduleKey);
        missedLabels.add(schedule.label);
        scheduleChanged = true;
      }
      if (scheduleChanged) setScheduleRevision((revision) => revision + 1);
      if (missedLabels.size)
        setScheduleMessage(
          `${[...missedLabels].join(", ")}: просроченное пробуждение пропущено. Этот сигнал не запущен и запись не остановлена. Проверьте системный будильник.`,
        );
      const dueSnooze = scheduledSchedules.find((schedule) => {
        const snooze = snoozeUntilRef.current.get(schedule.id);
        return (
          snooze !== undefined &&
          snooze.scheduleKey === schedule.scheduleKey &&
          now >= snooze.wakeAt
        );
      });
      if (dueSnooze) {
        const snooze = snoozeUntilRef.current.get(dueSnooze.id)!;
        snoozeUntilRef.current.delete(dueSnooze.id);
        ring(dueSnooze, snooze.targetAt);
        setScheduleMessage(
          `${dueSnooze.label}: время отложенного пробуждения.`,
        );
        return;
      }
      const availableSchedules = scheduledSchedules.filter((schedule) => {
        const snooze = snoozeUntilRef.current.get(schedule.id);
        return (
          !expiredScheduleKeys.has(schedule.scheduleKey) &&
          snooze?.scheduleKey !== schedule.scheduleKey &&
          dismissedAlarmTargetsRef.current.get(schedule.id) !==
            schedule.targetAt
        );
      });
      const dueSchedule = availableSchedules
        .filter((schedule) => now >= schedule.targetAt)
        .sort((left, right) => left.targetAt - right.targetAt)[0];
      if (dueSchedule) {
        ring(dueSchedule);
        setScheduleMessage(
          dueSchedule.wakeWindowMinutes > 0 && !recordingActive
            ? `${dueSchedule.label}: наступило выбранное время. Ночная запись не шла, поэтому сработал резервный будильник.`
            : dueSchedule.wakeWindowMinutes > 0 &&
                motionSensorStatus !== "ready"
              ? `${dueSchedule.label}: наступило выбранное время. Датчик движения не смог откалиброваться; сработал резервный будильник.`
              : `${dueSchedule.label}: наступило выбранное время.`,
        );
        return;
      }
      const activeWakeWindow = availableSchedules
        .filter(
          (schedule) =>
            schedule.wakeWindowMinutes > 0 &&
            now >= schedule.targetAt - schedule.wakeWindowMinutes * 60_000,
        )
        .sort((left, right) => left.targetAt - right.targetAt)[0];
      if (!activeWakeWindow || !recordingActive) {
        quietScheduleId = null;
        quietStartedAt = null;
        return;
      }
      const windowStart =
        activeWakeWindow.targetAt - activeWakeWindow.wakeWindowMinutes * 60_000;
      if (
        motionSensorStatus === "ready" &&
        hasRecentMotionWakeSignal(motionEventsRef.current, now, windowStart)
      ) {
        ring(activeWakeWindow);
        setScheduleMessage(
          `${activeWakeWindow.label}: датчик заметил повторные движения в окне пробуждения. Это признак активности, а не определение фазы сна.`,
        );
        return;
      }

      if (motionSensorStatus === "unavailable" && audioMeterAvailable) {
        if (quietScheduleId !== activeWakeWindow.id) {
          quietScheduleId = activeWakeWindow.id;
          quietStartedAt = null;
        }
        if (levelRef.current <= 0.025) {
          quietStartedAt ??= now;
          const quietFor = (now - quietStartedAt) / 1_000;
          if (chooseQuietWakeDelay(levelRef.current, quietFor)) {
            ring(activeWakeWindow);
            setScheduleMessage(
              `${activeWakeWindow.label}: резервное пробуждение в тихом акустическом интервале. Это не определение фазы сна.`,
            );
          }
        } else {
          quietStartedAt = null;
        }
      } else {
        quietScheduleId = null;
        quietStartedAt = null;
      }
    }, 1_000);
    return () => window.clearInterval(timer);
  }, [
    audioMeterAvailable,
    motionSensorStatus,
    recordingActive,
    recordingInProgress,
    plannerOnly,
    ringing,
    scheduleRevision,
    schedules,
    settings,
    playSound,
  ]);

  useEffect(
    () => () => {
      stopSound();
      saveActivationAbortRef.current?.abort();
      saveActivationAbortRef.current = null;
      if (savedResetTimerRef.current !== undefined)
        window.clearTimeout(savedResetTimerRef.current);
      void audioContextRef.current?.close().catch(() => undefined);
    },
    [stopSound],
  );

  const updateExtraSchedule = (id: string, update: Partial<AlarmSchedule>) =>
    setDraft((current) => ({
      ...current,
      extraSchedules: (current.extraSchedules ?? []).map((schedule) =>
        schedule.id === id ? { ...schedule, ...update } : schedule,
      ),
    }));
  const addExtraSchedule = () => {
    setDraft((current) => {
      const extraSchedules = current.extraSchedules ?? [];
      let number = 2;
      const labelPrefix = plannerOnly ? "Расписание" : "Будильник";
      while (
        extraSchedules.some(
          (schedule) => schedule.label === `${labelPrefix} ${number}`,
        )
      )
        number += 1;
      return {
        ...current,
        extraSchedules: [
          ...extraSchedules,
          {
            id: crypto.randomUUID(),
            label: `${labelPrefix} ${number}`,
            enabled: !plannerOnly,
            time: "08:00",
            bedtime: current.bedtime,
            repeatDays: [1, 2, 3, 4, 5],
            wakeWindowMinutes: plannerOnly ? 0 : current.wakeWindowMinutes,
          },
        ],
      };
    });
  };

  const save = async () => {
    if (saving || customAudioReading) return false;
    const validClockTime = (time: string) =>
      /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(time);
    if (!validClockTime(draft.time)) {
      setSaved(false);
      setScheduleMessage("Укажите корректное время подъёма.");
      return false;
    }
    if (
      (draft.extraSchedules ?? []).some(
        (schedule) => !validClockTime(schedule.time),
      )
    ) {
      setSaved(false);
      setScheduleMessage(
        "Укажите корректное время для каждого дополнительного расписания.",
      );
      return false;
    }
    if (
      !validClockTime(draft.bedtime) ||
      (draft.extraSchedules ?? []).some(
        (schedule) => !validClockTime(schedule.bedtime),
      )
    ) {
      setSaved(false);
      setScheduleMessage(
        "Укажите корректное время отхода ко сну для всех расписаний.",
      );
      return false;
    }
    setSaving(true);
    setScheduleMessage("");
    lastSaveAudioReady.current = true;
    try {
      if (
        !plannerOnly &&
        (draft.enabled ||
          draft.extraSchedules?.some((schedule) => schedule.enabled))
      ) {
        const activation = new AbortController();
        saveActivationAbortRef.current = activation;
        try {
          const context = acquireAudioContext();
          if (!isAlarmAudioRunning(context)) {
            const result = await resumeAlarmAudio(context, activation.signal);
            if (result === "cancelled") return false;
            lastSaveAudioReady.current =
              result === "running" && isAlarmAudioRunning(context);
            if (
              !lastSaveAudioReady.current &&
              audioContextRef.current === context &&
              !isAlarmAudioRunning(context) &&
              !activationAbortRef.current &&
              !soundRef.current
            ) {
              audioContextRef.current = null;
              void context.close().catch(() => undefined);
            }
          }
        } catch {
          // Keep the user's schedule even when audio output cannot be unlocked.
          lastSaveAudioReady.current = false;
        } finally {
          if (saveActivationAbortRef.current === activation)
            saveActivationAbortRef.current = null;
        }
      }
      const snapshot = draft;
      const saveBaseline = savedSettingsRef.current;
      const ok = await onSave(snapshot);
      setSaved(ok);
      if (ok) {
        const latestSettings = savedSettingsRef.current;
        const mergedSettings = { ...latestSettings };
        for (const key of Object.keys(snapshot) as (keyof AlarmSettings)[]) {
          if (
            JSON.stringify(snapshot[key]) !== JSON.stringify(saveBaseline[key])
          )
            mergedSettings[key] = snapshot[key] as never;
        }
        savedSettingsRef.current = mergedSettings;
        setSavedSettings(mergedSettings);
        setDraft(mergedSettings);
        if (savedResetTimerRef.current !== undefined)
          window.clearTimeout(savedResetTimerRef.current);
        if (!lastSaveAudioReady.current)
          setScheduleMessage(
            startAfterSave
              ? "Будильник сохранён, но сейчас не удалось активировать звук. Поставьте резервный системный будильник или проверьте предпрослушивание. Для записи без гарантированного звука выберите «Продолжить без изменения будильника»."
              : "Будильник сохранён, но сейчас не удалось активировать звук. Проверьте его предпрослушиванием или поставьте резервный системный будильник.",
          );
        savedResetTimerRef.current = window.setTimeout(() => {
          savedResetTimerRef.current = undefined;
          setSaved(false);
        }, 2_500);
      }
      return ok;
    } catch (error) {
      setSaved(false);
      setScheduleMessage(
        error instanceof Error
          ? `Не удалось сохранить будильник: ${error.message}`
          : "Не удалось сохранить будильник.",
      );
      return false;
    } finally {
      setSaving(false);
    }
  };

  const saveAndStart = async () => {
    const ok = await save();
    if (ok && lastSaveAudioReady.current) {
      stopSound();
      onStartRecording();
    }
  };

  const dismissRingingAlarm = useCallback(() => {
    const ringingId = ringingScheduleRef.current;
    const targetAt = ringingTargetRef.current;
    if (ringingId) {
      snoozeUntilRef.current.delete(ringingId);
      if (targetAt !== null && Number.isFinite(targetAt))
        dismissedAlarmTargetsRef.current.set(ringingId, targetAt);
    }
    ringingScheduleRef.current = null;
    ringingTargetRef.current = null;
  }, []);

  const stopAlarm = () => {
    dismissRingingAlarm();
    setRinging(false);
    stopSound();
    setScheduleMessage("Будильник остановлен.");
  };

  const closePanel = useCallback(() => {
    if (saving) return;
    customAudioReadRef.current += 1;
    setCustomAudioReading(false);
    setDraft(settings);
    stopSound();
    if (ringing) {
      dismissRingingAlarm();
      setRinging(false);
      setScheduleMessage("Будильник остановлен.");
    }
    onClose();
  }, [dismissRingingAlarm, onClose, ringing, saving, settings, stopSound]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (isTopmostModalEscape(event, dialogRef.current)) closePanel();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [closePanel, dialogRef, open]);

  const snooze = () => {
    const ringingId = ringingScheduleRef.current;
    if (!ringingId) return;
    stopSound();
    setRinging(false);
    const targetAt = ringingTargetRef.current;
    if (targetAt !== null)
      snoozeUntilRef.current.set(ringingId, {
        wakeAt: Date.now() + 5 * 60_000,
        targetAt,
        scheduleKey: ringingScheduleKeyRef.current ?? ringingId,
      });
    ringingScheduleRef.current = null;
    ringingTargetRef.current = null;
    ringingScheduleKeyRef.current = null;
    setScheduleMessage("Отложено на 5 минут.");
  };
  const isSaved =
    saved && JSON.stringify(draft) === JSON.stringify(savedSettings);

  if (!open) return null;
  return (
    <div
      className={`alarm-modal-backdrop ${ringing ? "is-ringing" : ""}`}
      role="presentation"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) closePanel();
      }}
    >
      <section
        ref={dialogRef}
        className="settings-card alarm-panel alarm-modal-card"
        role="dialog"
        aria-modal="true"
        aria-labelledby="alarm-title"
      >
        <button
          className="alarm-modal-close"
          aria-disabled={saving}
          onClick={closePanel}
          aria-label="Закрыть настройки будильника"
        >
          <X size={19} />
        </button>
        <fieldset
          className="alarm-panel-fieldset"
          aria-label="Настройки будильника"
          aria-busy={saving}
          disabled={saving}
        >
          <div className="settings-heading">
            <div className="settings-icon">
              <Bell size={18} />
            </div>
            <div>
              <h2 id="alarm-title">{plannerOnly ? "План сна" : "Будильник"}</h2>
              <p>
                {plannerOnly
                  ? "Сохраните время сна и выберите мелодию для предпрослушивания."
                  : "Режим сна, умное пробуждение и мягкое нарастание громкости."}
              </p>
            </div>
          </div>
          {plannerOnly ? (
            <p className="sleep-plan-notice" role="note">
              <b>Только план сна.</b> В этой мобильной версии звуковой будильник
              не срабатывает. Поставьте будильник в системном приложении
              устройства. Расписание сохраняется на устройстве, мелодии можно
              прослушать здесь.
            </p>
          ) : (
            <label className="alarm-enabled">
              <input
                type="checkbox"
                checked={draft.enabled}
                onChange={(event) => {
                  const enabled = event.target.checked;
                  setDraft((current) => ({ ...current, enabled }));
                }}
              />
              Включить будильник{" "}
              {macNativeServices ? "на этом Mac" : "на этом устройстве"}
            </label>
          )}
          <SleepScheduleDial
            bedtime={draft.bedtime}
            time={draft.time}
            disabled={saving}
            onChange={(schedule) =>
              setDraft((current) => ({ ...current, ...schedule }))
            }
          />
          <div className="alarm-repeat">
            <span className="alarm-field-title">Повторять</span>
            <div
              className="alarm-day-picker"
              role="group"
              aria-label="Дни повтора будильника"
            >
              {weekDays.map(({ label, value }) => {
                const active = (draft.repeatDays ?? []).includes(value);
                return (
                  <button
                    type="button"
                    key={value}
                    className={active ? "selected" : ""}
                    aria-pressed={active}
                    onClick={() => {
                      setDraft((current) => {
                        if (
                          active &&
                          current.repeatDays.length === 1 &&
                          current.repeatDays.includes(value)
                        )
                          return current;
                        const repeatDays = current.repeatDays.includes(value)
                          ? current.repeatDays.filter((day) => day !== value)
                          : [...current.repeatDays, value].sort(
                              (a, b) => a - b,
                            );
                        return { ...current, repeatDays };
                      });
                    }}
                  >
                    {label}
                  </button>
                );
              })}
            </div>
            <small className="alarm-field-hint">
              Выберите дни повтора; должен оставаться выбран хотя бы один день.
            </small>
          </div>
          <section
            className="alarm-extra-schedules"
            aria-labelledby="extra-alarm-title"
          >
            <div className="alarm-extra-heading">
              <div>
                <span id="extra-alarm-title" className="alarm-field-title">
                  Другие расписания
                </span>
                <small className="alarm-field-hint">
                  Добавьте отдельный подъём с собственными днями недели.
                </small>
              </div>
              <button
                type="button"
                className="outline-button"
                onClick={addExtraSchedule}
              >
                <Plus size={14} /> Добавить
              </button>
            </div>
            {(draft.extraSchedules ?? []).map((schedule) => (
              <div className="alarm-extra-card" key={schedule.id}>
                <div className="alarm-extra-card-top">
                  {!plannerOnly && (
                    <label className="alarm-extra-toggle">
                      <input
                        type="checkbox"
                        checked={schedule.enabled}
                        onChange={(event) =>
                          updateExtraSchedule(schedule.id, {
                            enabled: event.target.checked,
                          })
                        }
                      />
                      <span>Активен</span>
                    </label>
                  )}
                  <input
                    aria-label={`Название ${schedule.label}`}
                    className="alarm-extra-name"
                    value={schedule.label}
                    maxLength={32}
                    onChange={(event) =>
                      updateExtraSchedule(schedule.id, {
                        label: event.target.value || "Будильник",
                      })
                    }
                  />
                  <button
                    type="button"
                    className="alarm-remove"
                    aria-label={`Удалить ${schedule.label}`}
                    onClick={() =>
                      setDraft((current) => ({
                        ...current,
                        extraSchedules: (current.extraSchedules ?? []).filter(
                          (item) => item.id !== schedule.id,
                        ),
                      }))
                    }
                  >
                    <X size={16} />
                  </button>
                </div>
                <div className="alarm-extra-times">
                  <label className="settings-control">
                    Время подъёма
                    <input
                      aria-label={`Время подъёма ${schedule.label}`}
                      type="time"
                      value={schedule.time}
                      onChange={(event) =>
                        updateExtraSchedule(schedule.id, {
                          time: event.target.value,
                        })
                      }
                    />
                  </label>
                  <label className="settings-control">
                    Время отбоя
                    <input
                      aria-label={`Время отбоя ${schedule.label}`}
                      type="time"
                      value={schedule.bedtime}
                      onChange={(event) =>
                        updateExtraSchedule(schedule.id, {
                          bedtime: event.target.value,
                        })
                      }
                    />
                  </label>
                </div>
                <div
                  className="alarm-day-picker"
                  role="group"
                  aria-label={`Дни повтора ${schedule.label}`}
                >
                  {weekDays.map(({ label, value }) => {
                    const active = schedule.repeatDays.includes(value);
                    return (
                      <button
                        type="button"
                        key={value}
                        className={active ? "selected" : ""}
                        aria-pressed={active}
                        onClick={() => {
                          if (active && schedule.repeatDays.length === 1)
                            return;
                          updateExtraSchedule(schedule.id, {
                            repeatDays: active
                              ? schedule.repeatDays.filter(
                                  (day) => day !== value,
                                )
                              : [...schedule.repeatDays, value].sort(
                                  (a, b) => a - b,
                                ),
                          });
                        }}
                      >
                        {label}
                      </button>
                    );
                  })}
                </div>
              </div>
            ))}
          </section>
          <div className="alarm-choice-stack">
            <AlarmMelodyChooser
              value={draft.sound}
              hasCustom={Boolean(draft.customAudioData)}
              customName={draft.customAudioName}
              onChange={(sound) => {
                customAudioReadRef.current += 1;
                setCustomAudioReading(false);
                if (!ringing) stopSound();
                setDraft((current) => ({ ...current, sound }));
              }}
            />
            {!plannerOnly && (
              <AlarmChoiceGroup
                label="Плавное нарастание громкости"
                value={draft.fadeSeconds}
                options={[5, 15, 30, 60].map((value) => ({
                  value,
                  label: `${value} секунд`,
                  shortLabel: `${value} сек.`,
                }))}
                onChange={(fadeSeconds) =>
                  setDraft((current) => ({ ...current, fadeSeconds }))
                }
              />
            )}
            {!plannerOnly && (
              <AlarmChoiceGroup
                label="Умное пробуждение до выбранного времени"
                accessibleLabel="Окно умного пробуждения"
                value={draft.wakeWindowMinutes}
                options={[
                  {
                    value: 0,
                    label: "Выключено — в заданное время",
                    shortLabel: "Точно в срок",
                  },
                  ...[10, 20, 30].map((value) => ({
                    value,
                    label: `В течение последних ${value} минут`,
                    shortLabel: `${value} мин.`,
                  })),
                ]}
                onChange={(wakeWindowMinutes) =>
                  setDraft((current) => ({ ...current, wakeWindowMinutes }))
                }
                hint="Экспериментально: динамики подают тихий высокочастотный сигнал, микрофон отслеживает отражения. Два всплеска движения за минуту в выбранном окне могут запустить будильник. Если датчик не удаётся откалибровать, используется резервный тихий интервал; иначе без признаков активности — заданное время. Это не распознавание фаз; если сигнал слышен или мешает, выключите режим."
              />
            )}
          </div>
          <div className="alarm-file-picker">
            <span id={`${filePickerId}-formats`}>
              Своя мелодия (MP3, M4A, WAV; до 15 МБ)
            </span>
            <label className="alarm-file-trigger">
              <input
                aria-label="Загрузить свой звук будильника"
                aria-describedby={`${filePickerId}-formats ${filePickerId}-status`}
                type="file"
                accept="audio/mpeg,audio/mp3,audio/mp4,audio/wav,audio/*"
                onChange={(event) => {
                  const file = event.target.files?.[0];
                  if (file && !ringing) stopSound();
                  if (!file) return;
                  const requestId = ++customAudioReadRef.current;
                  setScheduleMessage("");
                  if (file.size > 15 * 1024 * 1024) {
                    setCustomAudioReading(false);
                    setScheduleMessage(
                      "Файл больше 15 МБ. Выберите более короткую мелодию.",
                    );
                    event.target.value = "";
                    return;
                  }
                  setCustomAudioReading(true);
                  const reader = new FileReader();
                  reader.onload = () => {
                    if (requestId !== customAudioReadRef.current) return;
                    void (async () => {
                      try {
                        const dataUrl = String(reader.result ?? "");
                        const separator = dataUrl.indexOf(",");
                        if (separator < 0)
                          throw new Error("Некорректный аудиофайл.");
                        const binary = atob(dataUrl.slice(separator + 1));
                        if (!binary.length)
                          throw new Error("Аудиофайл пустой.");
                        const bytes = Uint8Array.from(binary, (char) =>
                          char.charCodeAt(0),
                        );
                        const context = acquireAudioContext();
                        await context.decodeAudioData(
                          bytes.buffer.slice(
                            bytes.byteOffset,
                            bytes.byteOffset + bytes.byteLength,
                          ),
                        );
                        if (requestId !== customAudioReadRef.current) return;
                        setDraft((current) => ({
                          ...current,
                          sound: "custom",
                          customAudioData: dataUrl,
                          customAudioName: file.name,
                        }));
                      } catch {
                        if (requestId === customAudioReadRef.current)
                          setScheduleMessage(
                            "Не удалось декодировать аудио. Выберите файл MP3, M4A или WAV, поддерживаемый этим устройством.",
                          );
                      } finally {
                        if (requestId === customAudioReadRef.current)
                          setCustomAudioReading(false);
                      }
                    })();
                  };
                  reader.onerror = () => {
                    if (requestId === customAudioReadRef.current) {
                      setCustomAudioReading(false);
                      setScheduleMessage("Не удалось прочитать аудиофайл.");
                    }
                  };
                  reader.onabort = () => {
                    if (requestId === customAudioReadRef.current) {
                      setCustomAudioReading(false);
                      setScheduleMessage("Чтение аудиофайла было отменено.");
                    }
                  };
                  reader.readAsDataURL(file);
                  event.target.value = "";
                }}
              />
              <span className="alarm-file-trigger-face">
                <Upload size={17} aria-hidden />
                Выбрать аудиофайл
              </span>
            </label>
            <small
              id={`${filePickerId}-status`}
              role={customAudioReading ? "status" : undefined}
              aria-live="polite"
            >
              {customAudioReading
                ? "Загружаем мелодию…"
                : draft.customAudioName
                  ? `Выбрано: ${draft.customAudioName}`
                  : draft.customAudioData
                    ? "Локальная мелодия сохранена"
                    : "Файл не выбран"}
            </small>
          </div>
          <label className="alarm-volume">
            <span>
              <Volume2 size={15} /> Громкость: {Math.round(draft.volume * 100)}%
            </span>
            <input
              type="range"
              min="0"
              max="1"
              step="0.05"
              value={draft.volume}
              style={
                {
                  "--alarm-volume-progress": `${Math.round(alarmGain(draft.volume) * 100)}%`,
                } as CSSProperties
              }
              onChange={(event) => {
                const volume = Number(event.target.value);
                setDraft((current) => ({ ...current, volume }));
                if (previewRequested.current) {
                  const player = soundRef.current;
                  if (!player) {
                    stopSound();
                    return;
                  }
                  try {
                    const now = player.context.currentTime;
                    player.gain.gain.cancelScheduledValues(now);
                    if (volume === 0) player.gain.gain.setValueAtTime(0, now);
                    else
                      player.gain.gain.setTargetAtTime(
                        alarmGain(volume),
                        now,
                        0.06,
                      );
                  } catch {
                    stopSound();
                  }
                }
              }}
            />
          </label>
          {!plannerOnly && (
            <label className="alarm-stop-recording">
              <input
                type="checkbox"
                checked={draft.stopRecordingAtAlarm}
                onChange={(event) =>
                  setDraft((current) => ({
                    ...current,
                    stopRecordingAtAlarm: event.target.checked,
                  }))
                }
              />
              <span>
                <b>Завершать запись, когда будильник сработает</b>
                <small>
                  Отключите, если нужно оставить микрофон включённым после
                  подъёма.
                </small>
              </span>
            </label>
          )}
          {!plannerOnly && (
            <p className="sleep-safety-note">
              Датчик движения — экспериментальная оценка активности по
              отражённому звуковому сигналу, а не определение лёгкой/глубокой
              стадии или REM. Движение партнёра или питомца может повлиять на
              результат. Если датчик не откалибруется, будет использован
              резервный акустический интервал; если активности не обнаружится —
              фиксированное время. Приложение должно оставаться открытым, а
              устройство — бодрствовать; после закрытия приложения или
              выключения устройства будильник не гарантирован.
            </p>
          )}
          {!plannerOnly &&
            recordingActive &&
            ((settings.enabled && settings.wakeWindowMinutes > 0) ||
              settings.extraSchedules?.some(
                (schedule) =>
                  schedule.enabled && schedule.wakeWindowMinutes > 0,
              )) && (
              <p className="alarm-status" role="status" aria-live="polite">
                {motionSensorStatus === "ready"
                  ? "Датчик движения работает локально; ждём возможный момент пробуждения в заданном окне."
                  : motionSensorStatus === "calibrating"
                    ? "Проверяем сигнал движения. Для лучшего результата расположите устройство рядом с кроватью, направив к ней микрофон и динамики."
                    : "Датчик движения недоступен; резервный режим или фиксированное время."}
              </p>
            )}
          {scheduleMessage && (
            <p className="alarm-status" role="status">
              {scheduleMessage}
            </p>
          )}
          {ringing ? (
            <div className="alarm-actions">
              <button className="button-primary small" onClick={stopAlarm}>
                <Pause size={14} /> Остановить
              </button>
              <button className="outline-button" onClick={snooze}>
                <Moon size={14} /> Ещё 5 минут
              </button>
            </div>
          ) : (
            <div className="alarm-actions">
              <button
                className="outline-button"
                type="button"
                onClick={() =>
                  previewing ? stopSound() : void playSound(true, draft)
                }
              >
                {previewing ? (
                  <>
                    <Pause size={14} /> Остановить прослушивание
                  </>
                ) : (
                  <>
                    <Play size={14} /> Прослушать
                  </>
                )}
              </button>
              <button
                className={`button-primary small ${isSaved ? "is-saved" : ""}`}
                disabled={saving || customAudioReading}
                onClick={() => void save()}
              >
                {isSaved ? <Check size={14} /> : <Bell size={14} />}
                {plannerOnly
                  ? isSaved
                    ? "План сна сохранён"
                    : "Сохранить план сна"
                  : isSaved
                    ? "Будильник сохранён"
                    : "Сохранить будильник"}
              </button>
            </div>
          )}
          {!plannerOnly && startAfterSave && !ringing && (
            <div className="alarm-start-actions">
              <button
                type="button"
                className="outline-button"
                disabled={saving || customAudioReading}
                onClick={() => {
                  stopSound();
                  onStartRecording();
                }}
              >
                Продолжить без изменения будильника
              </button>
              <button
                type="button"
                className="button-primary"
                disabled={saving || customAudioReading}
                onClick={() => void saveAndStart()}
              >
                <Moon size={15} /> Сохранить выбор и начать запись
              </button>
            </div>
          )}
        </fieldset>
      </section>
    </div>
  );
}

export function BedtimeScene({
  onClose,
  onStartRecording,
}: {
  onClose: () => void;
  onStartRecording: () => Promise<boolean>;
}) {
  const [minutes, setMinutes] = useState(20);
  const [scene, setScene] = useState("aurora");
  const [active, setActive] = useState(false);
  const [dark, setDark] = useState(false);
  const [recordingStartPending, setRecordingStartPending] = useState(false);
  const dialogRef = useModalFocus<HTMLDivElement>();
  const [message, setMessage] = useState("");
  const displayAssertionLock = useMemo(
    () =>
      createAsyncLock(
        () => invoke("prevent_display_sleep"),
        () => invoke("allow_display_sleep"),
      ),
    [],
  );
  const wakeLockRef = useRef<WakeLockSentinel | null>(null);
  const displayRequestRef = useRef(0);
  const startInProgressRef = useRef(false);
  const mountedRef = useRef(true);
  const timerRef = useRef<number | undefined>(undefined);

  const releaseDisplay = useCallback(() => {
    displayRequestRef.current += 1;
    if (wakeLockRef.current) {
      void wakeLockRef.current.release().catch(() => undefined);
      wakeLockRef.current = null;
    }
    void displayAssertionLock.setWanted(false).catch(() => undefined);
  }, [displayAssertionLock]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      if (timerRef.current !== undefined) window.clearTimeout(timerRef.current);
      releaseDisplay();
    };
  }, [releaseDisplay]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (!isTopmostModalEscape(event, dialogRef.current)) return;
      if (recordingStartPending) {
        event.preventDefault();
        return;
      }
      releaseDisplay();
      onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [dialogRef, onClose, recordingStartPending, releaseDisplay]);

  const begin = async () => {
    if (startInProgressRef.current) return;
    startInProgressRef.current = true;
    const requestId = ++displayRequestRef.current;
    setRecordingStartPending(true);
    setActive(true);
    setDark(false);
    setMessage("");
    try {
      let displayHeld = false;
      if (isTauri()) {
        try {
          await displayAssertionLock.setWanted(true);
          if (!mountedRef.current || requestId !== displayRequestRef.current)
            return;
          displayHeld = true;
        } catch {
          if (!mountedRef.current || requestId !== displayRequestRef.current)
            return;
        }
      }
      if (!displayHeld && "wakeLock" in navigator) {
        try {
          const sentinel = await navigator.wakeLock.request("screen");
          if (!mountedRef.current || requestId !== displayRequestRef.current) {
            await sentinel.release();
            return;
          }
          wakeLockRef.current = sentinel;
          sentinel.addEventListener("release", () => {
            if (wakeLockRef.current === sentinel) wakeLockRef.current = null;
          });
          displayHeld = true;
        } catch {
          if (!mountedRef.current || requestId !== displayRequestRef.current)
            return;
        }
      }
      if (!mountedRef.current || requestId !== displayRequestRef.current)
        return;
      setMessage("Подготавливаем запись. Дождитесь завершения подготовки.");
      let recordingStarted = false;
      try {
        recordingStarted = await onStartRecording();
      } catch {
        recordingStarted = false;
      }
      if (!mountedRef.current || requestId !== displayRequestRef.current)
        return;
      if (!recordingStarted) {
        releaseDisplay();
        setActive(false);
        setMessage(
          "Запись не началась. Исправьте проблему и попробуйте снова.",
        );
        return;
      }
      setMessage(
        displayHeld
          ? "Запись началась. Экран приглушится через выбранное время."
          : "Запись началась. Не удалось удержать экран активным; проверьте настройки энергосбережения.",
      );
      timerRef.current = window.setTimeout(() => {
        setDark(true);
        releaseDisplay();
        setMessage(
          "Экран приглушён. Если запись идёт, она продолжается при выключенном дисплее.",
        );
      }, minutes * 60_000);
    } finally {
      startInProgressRef.current = false;
      if (mountedRef.current) setRecordingStartPending(false);
    }
  };

  return (
    <div
      ref={dialogRef}
      className={`bedtime-backdrop scene-${scene} ${active ? "scene-active" : ""} ${dark ? "scene-dark" : ""}`}
      role="dialog"
      aria-modal="true"
      aria-labelledby="bedtime-title"
    >
      <div className="bedtime-stars" aria-hidden="true" />
      <div className="bedtime-orb" aria-hidden="true">
        <span />
      </div>
      <button
        className="bedtime-close"
        disabled={recordingStartPending}
        onClick={() => {
          if (recordingStartPending) return;
          releaseDisplay();
          onClose();
        }}
        aria-label="Закрыть"
      >
        <X size={18} />
      </button>
      {!active ? (
        <div className="bedtime-controls">
          <span className="modal-kicker">
            <Sparkles size={13} /> ТИХИЙ РЕЖИМ
          </span>
          <h2 id="bedtime-title">Пора замедлиться</h2>
          <p>
            Мягкая локальная анимация без звука и внешнего видео. Выберите
            длительность; затем экран постепенно уйдёт в темноту, а запись
            сможет продолжаться.
          </p>
          <AlarmChoiceGroup
            label="Вид анимации"
            accessibleLabel="Вид расслабляющей анимации"
            value={scene}
            onChange={setScene}
            options={[
              { value: "aurora", label: "Северное сияние" },
              { value: "ocean", label: "Тихий океан" },
              { value: "starlight", label: "Звёздное небо" },
            ]}
          />
          <AlarmChoiceGroup
            label="Время спокойной сцены"
            value={minutes}
            onChange={setMinutes}
            options={[10, 20, 30].map((value) => ({
              value,
              label: `${value} минут`,
              shortLabel: `${value} мин.`,
            }))}
          />
          {message && (
            <p className="bedtime-message" role="status" aria-live="polite">
              {message}
            </p>
          )}
          <button className="button-primary" onClick={() => void begin()}>
            <Moon size={15} /> Начать запись и тихую сцену
          </button>
        </div>
      ) : (
        <div className="bedtime-caption">
          <Sun size={15} />
          <span>
            {dark
              ? "Спокойной ночи. Запись продолжается, экран приглушён."
              : "Медленно выдохните. Не нужно ничего делать."}
          </span>
          {message && <small>{message}</small>}
        </div>
      )}
    </div>
  );
}
