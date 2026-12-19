"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  Bell,
  Check,
  Moon,
  Pause,
  Play,
  Sparkles,
  Sun,
  Volume2,
  X,
} from "lucide-react";
import { invoke, isTauri } from "@tauri-apps/api/core";
import type { AlarmSettings, AlarmSound } from "@/lib/recordings";
import { chooseQuietWakeDelay } from "@/lib/sleep-insights";

const toneSequences: Record<AlarmSound, number[]> = {
  "soft-chime": [523, 659, 784, 659],
  "wood-bird": [784, 988, 880, 659],
  "warm-bell": [392, 523, 659, 523],
};

export function AlarmPanel({
  settings,
  recordingActive,
  currentLevel,
  onSave,
}: {
  settings: AlarmSettings;
  recordingActive: boolean;
  currentLevel: number;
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
    oscillator: OscillatorNode;
    gain: GainNode;
    interval?: number;
    previewTimeout?: number;
  } | null>(null);
  const snoozeUntilRef = useRef<number | undefined>(undefined);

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
      player.oscillator.stop(now + 1.2);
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
        const oscillator = context.createOscillator();
        const gain = context.createGain();
        const tones = toneSequences[config.sound];
        oscillator.type = config.sound === "warm-bell" ? "triangle" : "sine";
        oscillator.frequency.value = tones[0];
        oscillator.connect(gain);
        gain.connect(context.destination);
        const now = context.currentTime;
        gain.gain.setValueAtTime(0, now);
        gain.gain.linearRampToValueAtTime(
          Math.max(0.01, Math.min(1, config.volume)),
          now + Math.max(0.5, config.fadeSeconds),
        );
        oscillator.start();
        let index = 0;
        const interval = window.setInterval(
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
        const player: NonNullable<typeof soundRef.current> = {
          context,
          oscillator,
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
    if (!settings.enabled || ringing) return;
    const [hours, minutes] = settings.time.split(":").map(Number);
    const target = new Date();
    target.setHours(hours || 0, minutes || 0, 0, 0);
    if (target.getTime() <= Date.now()) target.setDate(target.getDate() + 1);
    const targetAt = target.getTime();
    const windowStart = targetAt - settings.wakeWindowMinutes * 60_000;
    let quietStartedAt: number | null = null;
    const timer = window.setInterval(() => {
      const now = Date.now();
      const snoozeAt = snoozeUntilRef.current;
      if (snoozeAt !== undefined) {
        if (now >= snoozeAt) {
          snoozeUntilRef.current = undefined;
          setRinging(true);
          void playSound(false, settings);
          setScheduleMessage("Будильник: время отложенного пробуждения.");
        }
        return;
      }
      if (now >= targetAt) {
        setRinging(true);
        void playSound(false, settings);
        setScheduleMessage("Будильник: наступило выбранное время.");
        return;
      }
      if (recordingActive && now >= windowStart) {
        if (levelRef.current <= 0.025) {
          quietStartedAt ??= now;
          const quietFor = (now - quietStartedAt) / 1_000;
          if (chooseQuietWakeDelay(levelRef.current, quietFor)) {
            setRinging(true);
            void playSound(false, settings);
            setScheduleMessage(
              "Экспериментальное пробуждение в тихом акустическом интервале — это не определение фазы сна.",
            );
          }
        } else {
          quietStartedAt = null;
        }
      }
    }, 1_000);
    return () => window.clearInterval(timer);
  }, [recordingActive, ringing, settings, playSound]);

  useEffect(
    () => () => {
      stopSound();
      void audioContextRef.current?.close().catch(() => undefined);
    },
    [stopSound],
  );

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

  return (
    <section
      className="settings-card alarm-panel"
      aria-labelledby="alarm-title"
    >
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
      <div className="profile-grid">
        <label className="settings-control">
          Время
          <input
            type="time"
            value={draft.time}
            onChange={(event) =>
              setDraft({ ...draft, time: event.target.value })
            }
          />
        </label>
        <label className="settings-control">
          Окно тихого пробуждения
          <select
            value={draft.wakeWindowMinutes}
            onChange={(event) =>
              setDraft({
                ...draft,
                wakeWindowMinutes: Number(event.target.value),
              })
            }
          >
            <option value={0}>Только в выбранное время</option>
            <option value={10}>До 10 минут раньше</option>
            <option value={20}>До 20 минут раньше</option>
            <option value={30}>До 30 минут раньше</option>
          </select>
        </label>
        <label className="settings-control">
          Мелодия
          <select
            value={draft.sound}
            onChange={(event) =>
              setDraft({ ...draft, sound: event.target.value as AlarmSound })
            }
          >
            <option value="soft-chime">Мягкие колокольчики</option>
            <option value="wood-bird">Лесные переливы</option>
            <option value="warm-bell">Тёплый звон</option>
          </select>
        </label>
        <label className="settings-control">
          Плавное нарастание
          <select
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
      </div>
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
      <p className="sleep-safety-note">
        Тихий интервал — только акустическая эвристика, не REM и не стадия сна.
        При отсутствии непрерывной записи будильник сработает в заданное время.
        Приложение должно оставаться открытым, а Mac — бодрствовать; будильник
        не гарантирован после закрытия приложения или выключения устройства.
      </p>
      {settings.enabled && scheduleMessage && (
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
    </section>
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
      className={`bedtime-backdrop ${active ? "scene-active" : ""} ${dark ? "scene-dark" : ""}`}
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
