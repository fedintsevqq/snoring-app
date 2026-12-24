"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Bell,
  Check,
  Moon,
  Pause,
  Play,
  Plus,
  Sparkles,
  Sun,
  Volume2,
  X,
} from "lucide-react";
import { invoke, isTauri } from "@tauri-apps/api/core";
import { createAsyncLock } from "@/lib/async-lock";
import {
  isMissedAlarmOccurrence,
  probeCustomAlarmDuration,
  validateCustomAlarmDuration,
} from "@/lib/alarm-audio";
import { usesMacNativeServices } from "@/lib/desktop-platform";
import { isTopmostModalEscape, useModalFocus } from "./modal-focus";
import {
  getAlarmRuntimeState as loadAlarmRuntimeState,
  saveAlarmRuntimeState as persistAlarmRuntimeState,
  type AlarmSchedule,
  type AlarmSettings,
  type AlarmSound,
} from "@/lib/recordings";
import { chooseQuietWakeDelay } from "@/lib/sleep-insights";
import {
  hasRecentMotionWakeSignal,
  type MotionSensorStatus,
} from "@/lib/acoustic-motion";

const toneSequences: Partial<Record<AlarmSound, number[]>> = {
  "soft-chime": [523, 659, 784, 659],
  "wood-bird": [784, 988, 880, 659],
  "warm-bell": [392, 523, 659, 523],
  ocean: [392, 440, 523, 440],
  rain: [659, 587, 523, 587],
  piano: [523, 659, 784, 1047],
};
const weekDays = [
  { label: "Пн", value: 1 },
  { label: "Вт", value: 2 },
  { label: "Ср", value: 3 },
  { label: "Чт", value: 4 },
  { label: "Пт", value: 5 },
  { label: "Сб", value: 6 },
  { label: "Вс", value: 0 },
];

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

function ClockPicker({
  value,
  onChange,
}: {
  value: string;
  onChange: (value: string) => void;
}) {
  const [stage, setStage] = useState<"hour" | "minute">("hour");
  const [hours, minutes] = value.split(":").map(Number);
  const pm = hours >= 12;
  const displayHour = hours % 12 || 12;
  const handAngle = stage === "hour" ? displayHour * 30 : minutes * 6;
  const clockValues =
    stage === "hour"
      ? Array.from({ length: 12 }, (_, i) => i + 1)
      : Array.from({ length: 12 }, (_, i) => i * 5);
  const selectValue = (selected: number) => {
    if (stage === "hour") {
      const hour24 = (selected % 12) + (pm ? 12 : 0);
      onChange(
        `${String(hour24).padStart(2, "0")}:${String(minutes).padStart(2, "0")}`,
      );
      setStage("minute");
    } else {
      onChange(
        `${String(hours).padStart(2, "0")}:${String(selected).padStart(2, "0")}`,
      );
      setStage("hour");
    }
  };
  return (
    <div className="alarm-clock-picker">
      <div className="alarm-clock-digital">
        <button
          type="button"
          className={stage === "hour" ? "selected" : ""}
          aria-pressed={stage === "hour"}
          onClick={() => setStage("hour")}
          aria-label="Выбрать час"
        >
          {String(displayHour).padStart(2, "0")}
        </button>
        <span>:</span>
        <button
          type="button"
          className={stage === "minute" ? "selected" : ""}
          aria-pressed={stage === "minute"}
          onClick={() => setStage("minute")}
          aria-label="Выбрать минуты"
        >
          {String(minutes).padStart(2, "0")}
        </button>
        <div className="alarm-period">
          <button
            type="button"
            className={!pm ? "selected" : ""}
            aria-pressed={!pm}
            onClick={() =>
              onChange(
                `${String(hours % 12).padStart(2, "0")}:${String(minutes).padStart(2, "0")}`,
              )
            }
          >
            AM
          </button>
          <button
            type="button"
            className={pm ? "selected" : ""}
            aria-pressed={pm}
            onClick={() =>
              onChange(
                `${String((hours % 12) + 12).padStart(2, "0")}:${String(minutes).padStart(2, "0")}`,
              )
            }
          >
            PM
          </button>
        </div>
      </div>
      <div
        className="alarm-clock-face"
        role="group"
        aria-label={stage === "hour" ? "Выбор часа" : "Выбор минут"}
      >
        <div
          className="alarm-clock-hand"
          style={{
            transform: `translate(-50%, -100%) rotate(${handAngle}deg)`,
          }}
        />
        <div className="alarm-clock-center" />
        {clockValues.map((item, index) => {
          const angle = (index / 12) * Math.PI * 2 - Math.PI / 2;
          const active =
            stage === "hour" ? item === displayHour : item === minutes;
          return (
            <button
              type="button"
              key={item}
              className={active ? "selected" : ""}
              aria-pressed={active}
              style={{
                left: `${50 + Math.cos(angle) * 39}%`,
                top: `${50 + Math.sin(angle) * 39}%`,
              }}
              onClick={() => selectValue(item)}
              aria-label={stage === "hour" ? `${item} часов` : `${item} минут`}
            >
              {stage === "minute" ? String(item).padStart(2, "0") : item}
            </button>
          );
        })}
      </div>
      {stage === "minute" && (
        <label className="alarm-precise-minute">
          Точная минута
          <select
            aria-label="Точная минута будильника"
            value={minutes}
            onChange={(event) =>
              onChange(
                `${String(hours).padStart(2, "0")}:${String(Number(event.target.value)).padStart(2, "0")}`,
              )
            }
          >
            {Array.from({ length: 60 }, (_, minute) => (
              <option key={minute} value={minute}>
                {String(minute).padStart(2, "0")}
              </option>
            ))}
          </select>
        </label>
      )}
      <p className="alarm-clock-hint">Нажмите на час, затем на минуты</p>
    </div>
  );
}

export function AlarmPanel({
  settings,
  recordingActive,
  recordingInProgress = recordingActive,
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
  const [draft, setDraft] = useState(settings);
  const [savedSettings, setSavedSettings] = useState(settings);
  const savedSettingsRef = useRef(settings);
  const [saved, setSaved] = useState(false);
  const [saving, setSaving] = useState(false);
  const [customAudioReading, setCustomAudioReading] = useState(false);
  const [ringing, setRinging] = useState(false);
  const [scheduleRevision, setScheduleRevision] = useState(0);
  const [alarmRuntimeReady, setAlarmRuntimeReady] = useState(false);
  const [scheduleMessage, setScheduleMessage] = useState("");
  const levelRef = useRef(currentLevel);
  const motionEventsRef = useRef(motionEvents);
  const audioContextRef = useRef<AudioContext | null>(null);
  const soundRequestRef = useRef(0);
  const customAudioReadRef = useRef(0);
  const savedResetTimerRef = useRef<number | undefined>(undefined);
  const soundRef = useRef<{
    context: AudioContext;
    source: AudioScheduledSourceNode;
    gain: GainNode;
    interval?: number;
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

  const persistRuntimeState = useCallback(async () => {
    try {
      await persistAlarmRuntimeState({
        snoozes: [...snoozeUntilRef.current.entries()].map(([id, value]) => ({
          id,
          ...value,
        })),
        dismissed: [...dismissedAlarmTargetsRef.current.entries()].map(
          ([id, targetAt]) => ({ id, targetAt }),
        ),
      });
    } catch {
      setScheduleMessage(
        "Не удалось сохранить состояние будильника. При перезапуске это срабатывание может повториться.",
      );
    }
  }, []);

  useEffect(() => {
    let live = true;
    void loadAlarmRuntimeState()
      .then((state) => {
        if (!live) return;
        const now = Date.now();
        const currentSnoozes = [...snoozeUntilRef.current.entries()];
        snoozeUntilRef.current = new Map(
          state.snoozes
            .filter((item) => item.wakeAt >= now - 15 * 60_000)
            .map((item) => [item.id, item]),
        );
        for (const [id, snooze] of currentSnoozes)
          snoozeUntilRef.current.set(id, snooze);
        const currentDismissals = [
          ...dismissedAlarmTargetsRef.current.entries(),
        ];
        dismissedAlarmTargetsRef.current = new Map(
          state.dismissed
            .filter((item) => item.targetAt > now)
            .map((item) => [item.id, item.targetAt]),
        );
        for (const [id, targetAt] of currentDismissals)
          dismissedAlarmTargetsRef.current.set(id, targetAt);
        setAlarmRuntimeReady(true);
      })
      .catch(() => {
        if (!live) return;
        setScheduleMessage(
          "Не удалось восстановить состояние будильника; проверьте расписание после перезапуска.",
        );
        setAlarmRuntimeReady(true);
      });
    return () => {
      live = false;
    };
  }, []);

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
    motionEventsRef.current = motionEvents;
    levelRef.current = currentLevel;
  }, [currentLevel, motionEvents]);
  const stopSound = useCallback(() => {
    soundRequestRef.current += 1;
    const player = soundRef.current;
    if (!player) return;
    soundRef.current = null;
    if (player.interval !== undefined) window.clearInterval(player.interval);
    if (player.previewTimeout !== undefined)
      window.clearTimeout(player.previewTimeout);
    const now = player.context.currentTime;
    player.gain.gain.cancelScheduledValues(now);
    player.gain.gain.setTargetAtTime(0, now, 0.25);
    try {
      player.source.stop(now + 1.2);
    } catch {
      // The sound may already have stopped.
    }
  }, []);

  const playSound = useCallback(
    async (preview = false, config = settings) => {
      stopSound();
      const requestId = soundRequestRef.current;
      let pendingSource: AudioScheduledSourceNode | undefined;
      let pendingGain: GainNode | undefined;
      let pendingInterval: number | undefined;
      try {
        const context = audioContextRef.current ?? new AudioContext();
        audioContextRef.current = context;
        if (context.state === "suspended") await context.resume();
        if (requestId !== soundRequestRef.current) return;
        const gain = context.createGain();
        pendingGain = gain;
        let source: AudioScheduledSourceNode | undefined;
        let interval: number | undefined;
        let selectedTone = config.sound;
        if (config.sound === "custom" && config.customAudioData) {
          try {
            const encoded = config.customAudioData.split(",")[1] ?? "";
            const binary = atob(encoded);
            const bytes = Uint8Array.from(binary, (char) => char.charCodeAt(0));
            const buffer = await context.decodeAudioData(bytes.buffer);
            if (requestId !== soundRequestRef.current) {
              pendingGain.disconnect();
              pendingGain = undefined;
              return;
            }
            const playerSource = context.createBufferSource();
            playerSource.buffer = buffer;
            playerSource.loop = true;
            source = playerSource;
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
          const oscillator = context.createOscillator();
          const tones =
            toneSequences[selectedTone] ?? toneSequences["soft-chime"]!;
          oscillator.type = selectedTone === "warm-bell" ? "triangle" : "sine";
          oscillator.frequency.value = tones[0];
          let index = 0;
          interval = window.setInterval(
            () => {
              index = (index + 1) % tones.length;
              oscillator.frequency.setTargetAtTime(
                tones[index],
                context.currentTime,
                0.18,
              );
            },
            selectedTone === "wood-bird" ? 650 : 1_150,
          );
          source = oscillator;
        }
        pendingSource = source;
        pendingInterval = interval;
        source.connect(gain);
        gain.connect(context.destination);
        const now = context.currentTime;
        gain.gain.setValueAtTime(0, now);
        gain.gain.linearRampToValueAtTime(
          Math.max(0.01, Math.min(1, config.volume)),
          now + Math.max(0.5, config.fadeSeconds),
        );
        source.onended = () => {
          source.disconnect();
          gain.disconnect();
        };
        source.start();
        const player: NonNullable<typeof soundRef.current> = {
          context,
          source,
          gain,
          interval,
        };
        soundRef.current = player;
        pendingSource = undefined;
        pendingGain = undefined;
        pendingInterval = undefined;
        if (preview) {
          player.previewTimeout = window.setTimeout(stopSound, 5_000);
        }
      } catch {
        if (pendingInterval !== undefined)
          window.clearInterval(pendingInterval);
        try {
          pendingSource?.stop();
        } catch {
          // The source may not have started yet.
        }
        pendingSource?.disconnect();
        pendingGain?.disconnect();
        if (requestId === soundRequestRef.current)
          setScheduleMessage(
            "Не удалось воспроизвести будильник. Проверьте вывод звука на устройстве.",
          );
      }
    },
    [settings, stopSound],
  );

  const localTimeZone = `${Intl.DateTimeFormat().resolvedOptions().timeZone || "local-time"}:${new Date().getTimezoneOffset()}`;
  const scheduleConfig = JSON.stringify({
    timeZone: localTimeZone,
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
        scheduleKey: `${schedule.id}:${schedule.time}:${schedule.repeatDays.join(",")}:${localTimeZone}`,
      })),
    // The signature tracks only alarm fields that affect schedule occurrences.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [scheduleConfig],
  );

  useEffect(() => {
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
      const observedTimeZone = `${Intl.DateTimeFormat().resolvedOptions().timeZone || "local-time"}:${new Date().getTimezoneOffset()}`;
      if (observedTimeZone !== localTimeZone) {
        setScheduleRevision((revision) => revision + 1);
        return;
      }
      let expiredDismissal = false;
      const expiredScheduleKeys = new Set<string>();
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
                new Date(targetAt),
              ),
            );
            expiredScheduleKeys.add(expiredSchedule.scheduleKey);
          }
          expiredDismissal = true;
        }
      }
      if (expiredDismissal) {
        void persistRuntimeState();
        setScheduleRevision((revision) => revision + 1);
      }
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
        void persistRuntimeState();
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
      const missedSchedules = availableSchedules.filter((schedule) =>
        isMissedAlarmOccurrence(now, schedule.targetAt),
      );
      for (const schedule of missedSchedules)
        occurrenceTargetsRef.current.set(
          schedule.scheduleKey,
          nextAlarmAt(
            schedule.time,
            schedule.repeatDays,
            new Date(schedule.targetAt),
          ),
        );
      if (missedSchedules.length)
        setScheduleRevision((revision) => revision + 1);
      const eligibleSchedules = availableSchedules.filter(
        (schedule) => !missedSchedules.includes(schedule),
      );
      const dueSchedule = eligibleSchedules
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
      const activeWakeWindow = eligibleSchedules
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
    alarmRuntimeReady,
    audioMeterAvailable,
    motionSensorStatus,
    recordingActive,
    recordingInProgress,
    ringing,
    scheduleRevision,
    schedules,
    settings,
    localTimeZone,
    playSound,
    persistRuntimeState,
  ]);

  useEffect(
    () => () => {
      stopSound();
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
      while (
        extraSchedules.some(
          (schedule) => schedule.label === `Будильник ${number}`,
        )
      )
        number += 1;
      return {
        ...current,
        extraSchedules: [
          ...extraSchedules,
          {
            id: crypto.randomUUID(),
            label: `Будильник ${number}`,
            enabled: true,
            time: "08:00",
            bedtime: current.bedtime,
            repeatDays: [1, 2, 3, 4, 5],
            wakeWindowMinutes: current.wakeWindowMinutes,
          },
        ],
      };
    });
  };

  const save = async () => {
    if (saving || customAudioReading) return false;
    const validClockTime = (time: string) =>
      /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(time);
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
    try {
      if (draft.enabled) {
        try {
          audioContextRef.current ??= new AudioContext();
          if (audioContextRef.current.state === "suspended")
            await audioContextRef.current.resume();
        } catch {
          // Scheduling still works; the browser may require a new interaction to play audio.
        }
      }
      const snapshot = draft;
      const saveBaseline = savedSettingsRef.current;
      const ok = await onSave(snapshot);
      setSaved(ok);
      setScheduleMessage(
        ok
          ? "Сохранено на этом устройстве. Будильник сработает, пока приложение открыто и Mac не выключен."
          : "Не удалось сохранить будильник. Проверьте сообщение приложения и попробуйте ещё раз.",
      );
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
    if (ok) onStartRecording();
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
    ringingScheduleKeyRef.current = null;
    void persistRuntimeState();
  }, [persistRuntimeState]);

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
    void persistRuntimeState();
    ringingScheduleRef.current = null;
    ringingTargetRef.current = null;
    ringingScheduleKeyRef.current = null;
    setScheduleMessage("Отложено на 5 минут.");
  };
  const isSaved =
    saved && JSON.stringify(draft) === JSON.stringify(savedSettings);
  const installedSchedules = [
    {
      id: "main",
      label: "Основной будильник",
      enabled: draft.enabled,
      time: draft.time,
      repeatDays: draft.repeatDays,
    },
    ...(draft.extraSchedules ?? []).map((schedule) => ({
      id: schedule.id,
      label: schedule.label,
      enabled: schedule.enabled,
      time: schedule.time,
      repeatDays: schedule.repeatDays,
    })),
  ];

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
          className={`alarm-panel-fieldset ${ringing ? "is-ringing" : ""}`}
          aria-label="Настройки будильника"
          aria-busy={saving}
          disabled={saving}
        >
          <div className="settings-heading">
            <div className="settings-icon">
              <Bell size={18} />
            </div>
            <div>
              <h2 id="alarm-title">
                {ringing ? "Пора просыпаться" : "Будильник"}
              </h2>
              <p>
                {ringing
                  ? "Будильник звонит. Остановите сигнал кнопкой ниже."
                  : "Локальный будильник с настраиваемым звуком и мягким нарастанием громкости."}
              </p>
            </div>
          </div>
          {ringing && (
            <div className="alarm-ringing-banner">
              {scheduleMessage && (
                <p
                  className="alarm-ringing-detail"
                  role="status"
                  aria-live="polite"
                >
                  {scheduleMessage}
                </p>
              )}
              <p
                className="alarm-ringing-status"
                role="alert"
                aria-live="assertive"
              >
                Будильник звонит
              </p>
              <div className="alarm-actions alarm-ringing-actions">
                <button
                  type="button"
                  className="button-primary alarm-stop-button"
                  onClick={stopAlarm}
                >
                  <Pause size={17} /> Остановить будильник
                </button>
                <button className="outline-button" onClick={snooze}>
                  <Moon size={14} /> Ещё 5 минут
                </button>
              </div>
            </div>
          )}
          <div inert={ringing} aria-hidden={ringing}>
            <section
              className="alarm-installed-list"
              aria-labelledby="installed-alarms-title"
            >
              <div className="alarm-installed-heading">
                <h3 id="installed-alarms-title">Сохранённые будильники</h3>
                <span>{installedSchedules.length}</span>
              </div>
              <p className="alarm-installed-help">
                Это сводка сохранённых расписаний. Основной будильник изменяется
                ниже, дополнительные — в разделе «Другие расписания».
              </p>
              <ul aria-label="Расписание будильников">
                {installedSchedules.map((schedule) => (
                  <li
                    key={schedule.id}
                    className={!schedule.enabled ? "is-disabled" : ""}
                  >
                    <span className="alarm-installed-time">
                      {schedule.time}
                    </span>
                    <span className="alarm-installed-description">
                      <b>{schedule.label}</b>
                      <small>
                        {(schedule.repeatDays ?? [])
                          .map(
                            (day) =>
                              weekDays.find((item) => item.value === day)
                                ?.label,
                          )
                          .filter(Boolean)
                          .join(" · ") || "Повтор не задан"}
                      </small>
                    </span>
                    <span className="alarm-installed-state">
                      {schedule.enabled ? "Включён" : "Выключен"}
                    </span>
                  </li>
                ))}
              </ul>
            </section>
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
            <div className="alarm-time-grid">
              <div>
                <span className="alarm-field-title">Время подъёма</span>
                <ClockPicker
                  value={draft.time}
                  onChange={(time) =>
                    setDraft((current) => ({ ...current, time }))
                  }
                />
              </div>
              <label className="settings-control">
                Время отхода ко сну
                <input
                  aria-label="Время отхода ко сну"
                  type="time"
                  value={draft.bedtime}
                  onChange={(event) => {
                    const bedtime = event.target.value;
                    setDraft((current) => ({ ...current, bedtime }));
                  }}
                />
                <small className="alarm-field-hint">
                  Для планирования режима; приложение не будет диагностировать
                  фазы сна.
                </small>
              </label>
            </div>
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
                Выберите дни повтора; должен оставаться выбран хотя бы один
                день.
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
            <div className="profile-grid alarm-options-grid">
              <label className="settings-control">
                Звук будильника
                <select
                  aria-label="Звук будильника"
                  value={draft.sound}
                  onChange={(event) => {
                    customAudioReadRef.current += 1;
                    setCustomAudioReading(false);
                    const sound = event.target.value as AlarmSound;
                    setDraft((current) => ({ ...current, sound }));
                  }}
                >
                  <option value="soft-chime">Мягкие колокольчики</option>
                  <option value="wood-bird">Лесные переливы</option>
                  <option value="warm-bell">Тёплый звон</option>
                  <option value="ocean">Прибой</option>
                  <option value="rain">Дождь и ветер</option>
                  <option value="piano">Утреннее пиано</option>
                  {draft.customAudioData && (
                    <option value="custom">
                      Моя аудиозапись — {draft.customAudioName || "файл"}
                    </option>
                  )}
                </select>
              </label>
              <label className="settings-control">
                Плавное нарастание
                <select
                  aria-label="Плавное нарастание громкости"
                  value={draft.fadeSeconds}
                  onChange={(event) => {
                    const fadeSeconds = Number(event.target.value);
                    setDraft((current) => ({ ...current, fadeSeconds }));
                  }}
                >
                  <option value={5}>5 секунд</option>
                  <option value={15}>15 секунд</option>
                  <option value={30}>30 секунд</option>
                  <option value={60}>60 секунд</option>
                </select>
              </label>
              <label className="settings-control">
                Умное пробуждение до выбранного времени
                <select
                  aria-label="Окно умного пробуждения"
                  value={draft.wakeWindowMinutes}
                  onChange={(event) => {
                    const wakeWindowMinutes = Number(event.target.value);
                    setDraft((current) => ({ ...current, wakeWindowMinutes }));
                  }}
                >
                  <option value={0}>Выключено — в заданное время</option>
                  <option value={10}>В течение последних 10 минут</option>
                  <option value={20}>В течение последних 20 минут</option>
                  <option value={30}>В течение последних 30 минут</option>
                </select>
                <small className="alarm-field-hint">
                  Экспериментально: динамики подают тихий высокочастотный
                  сигнал, микрофон отслеживает отражения. Два всплеска движения
                  за минуту в выбранном окне могут запустить будильник. Если
                  датчик не удаётся откалибровать, используется резервный тихий
                  интервал; иначе без признаков активности — заданное время. Это
                  не распознавание фаз; если сигнал слышен или мешает, выключите
                  режим.
                </small>
              </label>
            </div>
            <label className="alarm-file-picker">
              <span>Своя мелодия (MP3, M4A, WAV; до 15 МБ)</span>
              <input
                aria-label="Загрузить свой звук будильника"
                type="file"
                accept="audio/mpeg,audio/mp3,audio/mp4,audio/wav,audio/*"
                onChange={(event) => {
                  const file = event.target.files?.[0];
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
                        let probedDuration: number | null = null;
                        try {
                          probedDuration = await probeCustomAlarmDuration(file);
                        } catch {
                          // The Web Audio decoder below is the authoritative fallback.
                        }
                        if (
                          probedDuration !== null &&
                          Number.isFinite(probedDuration) &&
                          probedDuration > 0
                        )
                          validateCustomAlarmDuration(probedDuration);
                        const bytes = Uint8Array.from(binary, (char) =>
                          char.charCodeAt(0),
                        );
                        const context =
                          audioContextRef.current ?? new AudioContext();
                        audioContextRef.current = context;
                        const decoded = await context.decodeAudioData(
                          bytes.buffer.slice(
                            bytes.byteOffset,
                            bytes.byteOffset + bytes.byteLength,
                          ),
                        );
                        validateCustomAlarmDuration(decoded.duration);
                        if (requestId !== customAudioReadRef.current) return;
                        setDraft((current) => ({
                          ...current,
                          sound: "custom",
                          customAudioData: dataUrl,
                          customAudioName: file.name,
                        }));
                      } catch (error) {
                        if (requestId === customAudioReadRef.current)
                          setScheduleMessage(
                            error instanceof Error &&
                              error.message.includes("10 минут")
                              ? error.message
                              : "Не удалось декодировать аудио. Выберите файл MP3, M4A или WAV, поддерживаемый этим устройством.",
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
              {customAudioReading ? (
                <small role="status">Загружаем мелодию…</small>
              ) : (
                draft.customAudioName && (
                  <small>Выбрано: {draft.customAudioName}</small>
                )
              )}
            </label>
            <label className="alarm-volume">
              <span>
                <Volume2 size={15} /> Громкость:{" "}
                {Math.round(draft.volume * 100)}%
              </span>
              <input
                type="range"
                min="0.1"
                max="1"
                step="0.05"
                value={draft.volume}
                onChange={(event) =>
                  setDraft((current) => ({
                    ...current,
                    volume: Number(event.target.value),
                  }))
                }
              />
            </label>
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
            <p className="sleep-safety-note">
              Датчик движения — экспериментальная оценка активности по
              отражённому звуковому сигналу, а не определение лёгкой/глубокой
              стадии или REM. Движение партнёра или питомца может повлиять на
              результат. Если датчик не откалибруется, будет использован
              резервный акустический интервал; если активности не обнаружится —
              фиксированное время. Приложение должно оставаться открытым, а Mac
              — бодрствовать; после закрытия приложения или выключения
              устройства будильник не гарантирован.
            </p>
            {recordingActive &&
              ((settings.enabled && settings.wakeWindowMinutes > 0) ||
                settings.extraSchedules?.some(
                  (schedule) =>
                    schedule.enabled && schedule.wakeWindowMinutes > 0,
                )) && (
                <p className="alarm-status" role="status" aria-live="polite">
                  {motionSensorStatus === "ready"
                    ? "Датчик движения работает локально; ждём возможный момент пробуждения в заданном окне."
                    : motionSensorStatus === "calibrating"
                      ? "Проверяем сигнал движения. Для лучшего результата расположите Mac рядом с кроватью, направив к ней микрофон и динамики."
                      : "Датчик движения недоступен; резервный режим или фиксированное время."}
                </p>
              )}
            {(settings.enabled ||
              settings.extraSchedules?.some((schedule) => schedule.enabled)) &&
              scheduleMessage && (
                <p className="alarm-status" role="status">
                  {scheduleMessage}
                </p>
              )}
            {!ringing && (
              <div className="alarm-actions">
                <button
                  className="outline-button"
                  onClick={() => void playSound(true, draft)}
                >
                  <Play size={14} /> Прослушать
                </button>
                <button
                  className={`button-primary small ${isSaved ? "is-saved" : ""}`}
                  disabled={saving || customAudioReading}
                  onClick={() => void save()}
                >
                  {isSaved ? <Check size={14} /> : <Bell size={14} />}
                  {isSaved ? "Будильник сохранён" : "Сохранить будильник"}
                </button>
              </div>
            )}
            {startAfterSave && !ringing && (
              <div className="alarm-start-actions">
                <button
                  type="button"
                  className="outline-button"
                  disabled={saving || customAudioReading}
                  onClick={onStartRecording}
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
          </div>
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
      if (
        usesMacNativeServices(
          isTauri(),
          typeof navigator === "undefined" ? undefined : navigator.platform,
        )
      ) {
        try {
          await displayAssertionLock.setWanted(true);
          if (!mountedRef.current || requestId !== displayRequestRef.current)
            return;
          setMessage(
            "Спокойная сцена включена. Через выбранное время экран приглушится до почти чёрного.",
          );
        } catch {
          if (!mountedRef.current || requestId !== displayRequestRef.current)
            return;
          setMessage(
            "Не удалось удержать экран включённым. Запись всё ещё можно начать.",
          );
        }
      } else if ("wakeLock" in navigator) {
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
          setMessage(
            "Экран временно остаётся включённым, затем сцена погаснет.",
          );
        } catch {
          if (!mountedRef.current || requestId !== displayRequestRef.current)
            return;
          setMessage(
            "Браузер не разрешил удерживать экран. Не закрывайте вкладку.",
          );
        }
      } else {
        setMessage("Удержание экрана недоступно в этой среде.");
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
      setMessage("Запись началась. Экран приглушится через выбранное время.");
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
          <label>
            Вид анимации
            <select
              aria-label="Вид расслабляющей анимации"
              value={scene}
              onChange={(event) => setScene(event.target.value)}
            >
              <option value="aurora">Северное сияние</option>
              <option value="ocean">Тихий океан</option>
              <option value="starlight">Звёздное небо</option>
            </select>
          </label>
          <label>
            Время спокойной сцены
            <select
              value={minutes}
              onChange={(event) => setMinutes(Number(event.target.value))}
            >
              <option value={10}>10 минут</option>
              <option value={20}>20 минут</option>
              <option value={30}>30 минут</option>
            </select>
          </label>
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
