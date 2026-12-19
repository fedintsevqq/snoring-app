"use client";

import { useCallback, useEffect, useRef, useState } from "react";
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
import type {
  AlarmSchedule,
  AlarmSettings,
  AlarmSound,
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
          className={stage === "hour" ? "selected" : ""}
          onClick={() => setStage("hour")}
          aria-label="Выбрать час"
        >
          {String(displayHour).padStart(2, "0")}
        </button>
        <span>:</span>
        <button
          className={stage === "minute" ? "selected" : ""}
          onClick={() => setStage("minute")}
          aria-label="Выбрать минуты"
        >
          {String(minutes).padStart(2, "0")}
        </button>
        <div className="alarm-period">
          <button
            className={!pm ? "selected" : ""}
            onClick={() =>
              onChange(
                `${String(hours % 12).padStart(2, "0")}:${String(minutes).padStart(2, "0")}`,
              )
            }
          >
            AM
          </button>
          <button
            className={pm ? "selected" : ""}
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
              key={item}
              className={active ? "selected" : ""}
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
      <p className="alarm-clock-hint">Нажмите на час, затем на минуты</p>
    </div>
  );
}

export function AlarmPanel({
  settings,
  recordingActive,
  currentLevel,
  audioMeterAvailable,
  motionSensorStatus,
  motionEvents,
  open,
  startAfterSave,
  onClose,
  onStartRecording,
  onAlarmStart,
  onSave,
}: {
  settings: AlarmSettings;
  recordingActive: boolean;
  currentLevel: number;
  audioMeterAvailable: boolean;
  motionSensorStatus: MotionSensorStatus;
  motionEvents: number[];
  open: boolean;
  startAfterSave: boolean;
  onClose: () => void;
  onStartRecording: () => void;
  onAlarmStart: () => void;
  onSave: (settings: AlarmSettings) => Promise<boolean>;
}) {
  const [draft, setDraft] = useState(settings);
  const [saved, setSaved] = useState(false);
  const [ringing, setRinging] = useState(false);
  const [scheduleMessage, setScheduleMessage] = useState("");
  const levelRef = useRef(currentLevel);
  const audioContextRef = useRef<AudioContext | null>(null);
  const soundRef = useRef<{
    context: AudioContext;
    source: AudioScheduledSourceNode;
    gain: GainNode;
    interval?: number;
    previewTimeout?: number;
  } | null>(null);
  const snoozeUntilRef = useRef<number | undefined>(undefined);
  const onAlarmStartRef = useRef(onAlarmStart);

  useEffect(() => {
    onAlarmStartRef.current = onAlarmStart;
  }, [onAlarmStart]);

  useEffect(() => {
    levelRef.current = currentLevel;
  }, [currentLevel]);
  const stopSound = useCallback(() => {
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
      try {
        const context = audioContextRef.current ?? new AudioContext();
        audioContextRef.current = context;
        if (context.state === "suspended") await context.resume();
        const gain = context.createGain();
        let source: AudioScheduledSourceNode;
        let interval: number | undefined;
        if (config.sound === "custom" && config.customAudioData) {
          const encoded = config.customAudioData.split(",")[1] ?? "";
          const binary = atob(encoded);
          const bytes = Uint8Array.from(binary, (char) => char.charCodeAt(0));
          const buffer = await context.decodeAudioData(bytes.buffer);
          const playerSource = context.createBufferSource();
          playerSource.buffer = buffer;
          playerSource.loop = true;
          source = playerSource;
        } else {
          const oscillator = context.createOscillator();
          const tones =
            toneSequences[config.sound] ?? toneSequences["soft-chime"]!;
          oscillator.type = config.sound === "warm-bell" ? "triangle" : "sine";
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
            config.sound === "wood-bird" ? 650 : 1_150,
          );
          source = oscillator;
        }
        source.connect(gain);
        gain.connect(context.destination);
        const now = context.currentTime;
        gain.gain.setValueAtTime(0, now);
        gain.gain.linearRampToValueAtTime(
          Math.max(0.01, Math.min(1, config.volume)),
          now + Math.max(0.5, config.fadeSeconds),
        );
        source.start();
        const player: NonNullable<typeof soundRef.current> = {
          context,
          source,
          gain,
          interval,
        };
        soundRef.current = player;
        if (preview) {
          player.previewTimeout = window.setTimeout(stopSound, 5_000);
        }
      } catch {
        setScheduleMessage(
          "Не удалось воспроизвести будильник. Проверьте вывод звука на Mac.",
        );
      }
    },
    [settings, stopSound],
  );

  useEffect(() => {
    const schedules = [
      ...(settings.enabled
        ? [
            {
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
    ];
    if (!schedules.length || ringing) return;
    const nextSchedule = schedules
      .map((schedule) => ({
        ...schedule,
        targetAt: nextAlarmAt(schedule.time, schedule.repeatDays),
      }))
      .sort((a, b) => a.targetAt - b.targetAt)[0];
    const targetAt = nextSchedule.targetAt;
    const windowStart = targetAt - nextSchedule.wakeWindowMinutes * 60_000;
    let quietStartedAt: number | null = null;
    const timer = window.setInterval(() => {
      const now = Date.now();
      const snoozeAt = snoozeUntilRef.current;
      if (snoozeAt !== undefined) {
        if (now >= snoozeAt) {
          snoozeUntilRef.current = undefined;
          setRinging(true);
          void playSound(false, settings);
          if (settings.stopRecordingAtAlarm && recordingActive)
            onAlarmStartRef.current();
          setScheduleMessage("Будильник: время отложенного пробуждения.");
        }
        return;
      }
      if (now >= targetAt) {
        setRinging(true);
        void playSound(false, settings);
        if (settings.stopRecordingAtAlarm && recordingActive)
          onAlarmStartRef.current();
        setScheduleMessage(
          nextSchedule.wakeWindowMinutes > 0 && !recordingActive
            ? `${nextSchedule.label}: наступило выбранное время. Ночная запись не шла, поэтому сработал резервный будильник.`
            : nextSchedule.wakeWindowMinutes > 0 &&
                motionSensorStatus !== "ready"
              ? `${nextSchedule.label}: наступило выбранное время. Датчик движения не смог откалиброваться; сработал резервный будильник.`
              : `${nextSchedule.label}: наступило выбранное время.`,
        );
        return;
      }
      if (
        nextSchedule.wakeWindowMinutes > 0 &&
        recordingActive &&
        now >= windowStart
      ) {
        if (
          motionSensorStatus === "ready" &&
          hasRecentMotionWakeSignal(motionEvents, now, windowStart)
        ) {
          setRinging(true);
          void playSound(false, settings);
          if (settings.stopRecordingAtAlarm && recordingActive)
            onAlarmStartRef.current();
          setScheduleMessage(
            "Датчик заметил повторные движения в окне пробуждения. Это признак активности, а не определение фазы сна.",
          );
          return;
        }

        if (motionSensorStatus === "unavailable" && audioMeterAvailable) {
          if (levelRef.current <= 0.025) {
            quietStartedAt ??= now;
            const quietFor = (now - quietStartedAt) / 1_000;
            if (chooseQuietWakeDelay(levelRef.current, quietFor)) {
              setRinging(true);
              void playSound(false, settings);
              if (settings.stopRecordingAtAlarm && recordingActive)
                onAlarmStartRef.current();
              setScheduleMessage(
                "Резервное пробуждение в тихом акустическом интервале. Это не определение фазы сна.",
              );
            }
          } else {
            quietStartedAt = null;
          }
        }
      }
    }, 1_000);
    return () => window.clearInterval(timer);
  }, [
    audioMeterAvailable,
    motionEvents,
    motionSensorStatus,
    recordingActive,
    ringing,
    settings,
    playSound,
  ]);

  useEffect(
    () => () => {
      stopSound();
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
    const number = (draft.extraSchedules?.length ?? 0) + 2;
    const extraSchedules = draft.extraSchedules ?? [];
    setDraft({
      ...draft,
      extraSchedules: [
        ...extraSchedules,
        {
          id: `alarm-${Date.now()}`,
          label: `Будильник ${number}`,
          enabled: true,
          time: "08:00",
          bedtime: draft.bedtime,
          repeatDays: [1, 2, 3, 4, 5],
          wakeWindowMinutes: draft.wakeWindowMinutes,
        },
      ],
    });
  };

  const save = async () => {
    if (draft.enabled) {
      try {
        audioContextRef.current ??= new AudioContext();
        if (audioContextRef.current.state === "suspended")
          await audioContextRef.current.resume();
      } catch {
        // Scheduling still works; the browser may require a new interaction to play audio.
      }
    }
    const ok = await onSave(draft);
    setSaved(ok);
    if (ok) window.setTimeout(() => setSaved(false), 2_500);
    return ok;
  };

  const saveAndStart = async () => {
    const ok = await save();
    if (ok) onStartRecording();
  };

  const stopAlarm = () => {
    setRinging(false);
    snoozeUntilRef.current = undefined;
    stopSound();
    setScheduleMessage("Будильник остановлен.");
  };

  const snooze = () => {
    stopSound();
    setRinging(false);
    snoozeUntilRef.current = Date.now() + 5 * 60_000;
    setScheduleMessage("Отложено на 5 минут.");
  };

  if (!open) return null;
  return (
    <div
      className="alarm-modal-backdrop"
      role="presentation"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <section
        className="settings-card alarm-panel alarm-modal-card"
        role="dialog"
        aria-modal="true"
        aria-labelledby="alarm-title"
      >
        <button
          className="alarm-modal-close"
          onClick={onClose}
          aria-label="Закрыть настройки будильника"
        >
          <X size={19} />
        </button>
        <div className="settings-heading">
          <div className="settings-icon">
            <Bell size={18} />
          </div>
          <div>
            <h2 id="alarm-title">Будильник</h2>
            <p>
              Локальный будильник с настраиваемым звуком и мягким нарастанием
              громкости.
            </p>
          </div>
        </div>
        <label className="alarm-enabled">
          <input
            type="checkbox"
            checked={draft.enabled}
            onChange={(event) =>
              setDraft({ ...draft, enabled: event.target.checked })
            }
          />
          Включить будильник на этом Mac
        </label>
        <div className="alarm-time-grid">
          <div>
            <span className="alarm-field-title">Время подъёма</span>
            <ClockPicker
              value={draft.time}
              onChange={(time) => setDraft({ ...draft, time })}
            />
          </div>
          <label className="settings-control">
            Время отхода ко сну
            <input
              aria-label="Время отхода ко сну"
              type="time"
              value={draft.bedtime}
              onChange={(event) =>
                setDraft({ ...draft, bedtime: event.target.value })
              }
            />
            <small className="alarm-field-hint">
              Для планирования режима; приложение не будет диагностировать фазы
              сна.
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
                    if (active && draft.repeatDays.length === 1) return;
                    setDraft({
                      ...draft,
                      repeatDays: active
                        ? draft.repeatDays.filter((day) => day !== value)
                        : [...draft.repeatDays, value].sort((a, b) => a - b),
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
                    setDraft({
                      ...draft,
                      extraSchedules: (draft.extraSchedules ?? []).filter(
                        (item) => item.id !== schedule.id,
                      ),
                    })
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
                        if (active && schedule.repeatDays.length === 1) return;
                        updateExtraSchedule(schedule.id, {
                          repeatDays: active
                            ? schedule.repeatDays.filter((day) => day !== value)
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
              onChange={(event) =>
                setDraft({ ...draft, sound: event.target.value as AlarmSound })
              }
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
              onChange={(event) =>
                setDraft({ ...draft, fadeSeconds: Number(event.target.value) })
              }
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
              onChange={(event) =>
                setDraft({
                  ...draft,
                  wakeWindowMinutes: Number(event.target.value),
                })
              }
            >
              <option value={0}>Выключено — в заданное время</option>
              <option value={10}>В течение последних 10 минут</option>
              <option value={20}>В течение последних 20 минут</option>
              <option value={30}>В течение последних 30 минут</option>
            </select>
            <small className="alarm-field-hint">
              Экспериментально: динамики подают тихий высокочастотный сигнал,
              микрофон отслеживает отражения. Два всплеска движения за минуту в
              выбранном окне могут запустить будильник. Если датчик не удаётся
              откалибровать, используется резервный тихий интервал; иначе без
              признаков активности — заданное время. Это не распознавание фаз;
              если сигнал слышен или мешает, выключите режим.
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
              if (file.size > 15 * 1024 * 1024) {
                setScheduleMessage(
                  "Файл больше 15 МБ. Выберите более короткую мелодию.",
                );
                event.target.value = "";
                return;
              }
              const reader = new FileReader();
              reader.onload = () =>
                setDraft({
                  ...draft,
                  sound: "custom",
                  customAudioData: String(reader.result),
                  customAudioName: file.name,
                });
              reader.onerror = () =>
                setScheduleMessage("Не удалось прочитать аудиофайл.");
              reader.readAsDataURL(file);
            }}
          />
          {draft.customAudioName && (
            <small>Выбрано: {draft.customAudioName}</small>
          )}
        </label>
        <label className="alarm-volume">
          <span>
            <Volume2 size={15} /> Громкость: {Math.round(draft.volume * 100)}%
          </span>
          <input
            type="range"
            min="0.1"
            max="1"
            step="0.05"
            value={draft.volume}
            onChange={(event) =>
              setDraft({ ...draft, volume: Number(event.target.value) })
            }
          />
        </label>
        <label className="alarm-stop-recording">
          <input
            type="checkbox"
            checked={draft.stopRecordingAtAlarm}
            onChange={(event) =>
              setDraft({ ...draft, stopRecordingAtAlarm: event.target.checked })
            }
          />
          <span>
            <b>Завершать запись, когда будильник сработает</b>
            <small>
              Отключите, если нужно оставить микрофон включённым после подъёма.
            </small>
          </span>
        </label>
        <p className="sleep-safety-note">
          Датчик движения — экспериментальная оценка активности по отражённому
          звуковому сигналу, а не определение лёгкой/глубокой стадии или REM.
          Движение партнёра или питомца может повлиять на результат. Если датчик
          не откалибруется, будет использован резервный акустический интервал;
          если активности не обнаружится — фиксированное время. Приложение
          должно оставаться открытым, а Mac — бодрствовать; после закрытия
          приложения или выключения устройства будильник не гарантирован.
        </p>
        {recordingActive &&
          ((settings.enabled && settings.wakeWindowMinutes > 0) ||
            settings.extraSchedules?.some(
              (schedule) => schedule.enabled && schedule.wakeWindowMinutes > 0,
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
              onClick={() => void playSound(true, draft)}
            >
              <Play size={14} /> Прослушать
            </button>
            <button
              className={`button-primary small ${saved ? "is-saved" : ""}`}
              onClick={() => void save()}
            >
              {saved ? <Check size={14} /> : <Bell size={14} />}
              {saved ? "Будильник сохранён" : "Сохранить будильник"}
            </button>
          </div>
        )}
        {startAfterSave && !ringing && (
          <div className="alarm-start-actions">
            <button
              type="button"
              className="outline-button"
              onClick={onStartRecording}
            >
              Продолжить без изменения будильника
            </button>
            <button
              type="button"
              className="button-primary"
              onClick={() => void saveAndStart()}
            >
              <Moon size={15} /> Сохранить выбор и начать запись
            </button>
          </div>
        )}
      </section>
    </div>
  );
}

export function BedtimeScene({
  onClose,
  onStartRecording,
}: {
  onClose: () => void;
  onStartRecording: () => void;
}) {
  const [minutes, setMinutes] = useState(20);
  const [scene, setScene] = useState("aurora");
  const [active, setActive] = useState(false);
  const [dark, setDark] = useState(false);
  const [message, setMessage] = useState("");
  const wakeLockRef = useRef<WakeLockSentinel | null>(null);
  const timerRef = useRef<number | undefined>(undefined);

  const releaseDisplay = useCallback(() => {
    if (wakeLockRef.current) {
      void wakeLockRef.current.release().catch(() => undefined);
      wakeLockRef.current = null;
    }
    if (isTauri()) void invoke("allow_display_sleep").catch(() => undefined);
  }, []);

  useEffect(
    () => () => {
      if (timerRef.current !== undefined) window.clearTimeout(timerRef.current);
      releaseDisplay();
    },
    [releaseDisplay],
  );

  const begin = async () => {
    setActive(true);
    setDark(false);
    if (isTauri()) {
      try {
        await invoke("prevent_display_sleep");
        setMessage(
          "Спокойная сцена включена. Через выбранное время экран приглушится до почти чёрного.",
        );
      } catch {
        setMessage(
          "Не удалось удержать экран включённым. Запись всё ещё можно начать.",
        );
      }
    } else if ("wakeLock" in navigator) {
      try {
        wakeLockRef.current = await navigator.wakeLock.request("screen");
        setMessage("Экран временно остаётся включённым, затем сцена погаснет.");
      } catch {
        setMessage(
          "Браузер не разрешил удерживать экран. Не закрывайте вкладку.",
        );
      }
    } else {
      setMessage("Удержание экрана недоступно в этой среде.");
    }
    onStartRecording();
    timerRef.current = window.setTimeout(() => {
      setDark(true);
      releaseDisplay();
      setMessage(
        "Экран приглушён. Если запись идёт, она продолжается при выключенном дисплее.",
      );
    }, minutes * 60_000);
  };

  return (
    <div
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
        onClick={() => {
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
