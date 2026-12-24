"use client";

import { useEffect, useState } from "react";
import {
  getStorageEstimate,
  type AlarmSettings,
  type NightAutomationSettings,
  type Recording,
} from "@/lib/recordings";
import { localDayKey, nextReminderOccurrence } from "@/lib/auto-stop";
import { formatBytes } from "@/lib/storage-management";

const WEEKDAYS = ["Пн", "Вт", "Ср", "Чт", "Пт", "Сб", "Вс"];
const dayValue = (index: number) => (index === 6 ? 0 : index + 1);
export function NightAutomationPanel({
  settings,
  alarm,
  onChange,
  onReminder,
  recordings,
  now,
  saveState = "idle",
  onRetrySave,
}: {
  settings: NightAutomationSettings;
  alarm: AlarmSettings;
  onChange: (value: NightAutomationSettings) => void;
  onReminder: () => void;
  saveState?: "idle" | "saving" | "saved" | "error";
  onRetrySave?: () => void;
  recordings: Recording[];
  now: number;
}) {
  const [storage, setStorage] = useState<{
    used: number | null;
    quota: number | null;
  }>({ used: null, quota: null });
  useEffect(() => {
    let active = true;
    void getStorageEstimate()
      .then((value) => {
        if (active) setStorage(value);
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, []);
  const [permission, setPermission] = useState<
    NotificationPermission | "unsupported"
  >("unsupported");
  const [microphonePermission, setMicrophonePermission] = useState<
    PermissionState | "unsupported"
  >("unsupported");
  const patch = (value: Partial<NightAutomationSettings>) =>
    onChange({ ...settings, ...value });
  useEffect(() => {
    let active = true;
    let microphoneStatus: PermissionStatus | undefined;
    let onMicrophonePermissionChange: (() => void) | undefined;
    const refreshNotificationPermission = () => {
      if (typeof Notification === "undefined") setPermission("unsupported");
      else setPermission(Notification.permission);
    };
    const onVisible = () => {
      if (document.visibilityState === "visible")
        refreshNotificationPermission();
    };
    refreshNotificationPermission();
    window.addEventListener("focus", refreshNotificationPermission);
    document.addEventListener("visibilitychange", onVisible);
    if (typeof navigator !== "undefined" && navigator.permissions?.query)
      void navigator.permissions
        .query({ name: "microphone" as PermissionName })
        .then((status) => {
          if (!active) return;
          microphoneStatus = status;
          onMicrophonePermissionChange = () =>
            setMicrophonePermission(status.state);
          status.addEventListener("change", onMicrophonePermissionChange);
          onMicrophonePermissionChange();
        })
        .catch(() => {
          if (active) setMicrophonePermission("unsupported");
        });
    return () => {
      active = false;
      window.removeEventListener("focus", refreshNotificationPermission);
      document.removeEventListener("visibilitychange", onVisible);
      if (microphoneStatus && onMicrophonePermissionChange)
        microphoneStatus.removeEventListener(
          "change",
          onMicrophonePermissionChange,
        );
    };
  }, []);
  useEffect(() => {
    if (!settings.reminderEnabled) return;
    let timer = 0;
    let active = true;
    let target: number | null = null;
    const deliver = () => {
      if (!active || target === null) return;
      if (Date.now() < target) {
        schedule();
        return;
      }
      const date = localDayKey(target);
      if (date !== settings.skippedReminderDate) {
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
          )
            new Notification("ХрапаНет", {
              body: "Пора подготовиться ко сну. Микрофон не запускается автоматически.",
            });
          onReminder();
        }
      }
      schedule();
    };
    const schedule = () => {
      if (!active) return;
      target = nextReminderOccurrence(
        Date.now(),
        settings.reminderTime,
        settings.reminderDays,
        settings.skippedReminderDate,
      );
      if (target !== null)
        timer = window.setTimeout(
          deliver,
          Math.min(Math.max(0, target - Date.now()) + 20, 2_147_000_000),
        );
    };
    const onVisible = () => {
      if (document.visibilityState !== "visible") return;
      if (timer) window.clearTimeout(timer);
      if (target !== null && Date.now() >= target) deliver();
      else schedule();
    };
    schedule();
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      active = false;
      if (timer) window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [
    settings.reminderEnabled,
    settings.reminderTime,
    settings.reminderDays,
    settings.skippedReminderDate,
    onReminder,
  ]);
  const requestReminder = async () => {
    if (typeof Notification === "undefined") {
      setPermission("unsupported");
      patch({ reminderEnabled: true });
      return;
    }
    try {
      const result = await Notification.requestPermission();
      setPermission(result);
    } catch {
      setPermission("unsupported");
    }
    patch({ reminderEnabled: true });
  };
  const micAvailable =
    typeof navigator !== "undefined" && !!navigator.mediaDevices?.getUserMedia;
  const headroom =
    storage.quota !== null && storage.used !== null
      ? Math.max(0, storage.quota - storage.used)
      : null;
  const previous = recordings.find((item) => item.status === "interrupted")
    ? "требует проверки"
    : recordings.length
      ? "завершена"
      : "ещё нет";
  const nextAutoStop =
    settings.autoStopMode === "duration"
      ? new Date(now + settings.autoStopHours * 3_600_000).toLocaleTimeString(
          "ru-RU",
          { hour: "2-digit", minute: "2-digit" },
        )
      : settings.autoStopMode === "time"
        ? settings.autoStopAt
        : settings.autoStopMode === "alarm"
          ? "по срабатыванию будильника"
          : "вручную";
  return (
    <section
      className="night-automation-panel settings-card"
      aria-labelledby="night-automation-title"
    >
      <h2 id="night-automation-title">Ночной режим и автоматизация</h2>
      <p
        className={`night-auto-save-state is-${saveState}`}
        role="status"
        aria-live="polite"
      >
        {saveState === "saving"
          ? "Сохраняем настройки на этом устройстве…"
          : saveState === "saved"
            ? "✓ Настройки сохранены на этом устройстве"
            : saveState === "error"
              ? "Не удалось сохранить настройки."
              : "Выбор автоматически сохраняется на этом устройстве."}
        {saveState === "error" && onRetrySave && (
          <button type="button" onClick={onRetrySave}>
            Повторить сохранение
          </button>
        )}
      </p>
      <p>
        Настройки действуют только на этом устройстве. Разрешение микрофона не
        запрашивается до вашего явного нажатия «Начать запись».
      </p>
      <div className="night-mode-settings">
        <label>
          <input
            type="checkbox"
            checked={settings.nightModeEnabled}
            onChange={(e) => patch({ nightModeEnabled: e.target.checked })}
          />
          Минимальный тёмный экран во время записи
        </label>
        <label>
          <input
            type="checkbox"
            checked={settings.hideSecondary}
            disabled={!settings.nightModeEnabled}
            onChange={(e) => patch({ hideSecondary: e.target.checked })}
          />
          Скрывать второстепенные сведения
        </label>
        <label>
          <input
            type="checkbox"
            checked={settings.lockControls}
            onChange={(e) => patch({ lockControls: e.target.checked })}
          />
          Блокировать паузу и второстепенные кнопки во время записи
        </label>
      </div>
      <p>
        Экстренная остановка остаётся доступной. Системные разрешения и
        управление микрофоном не блокируются. Яркость устройства не меняется.
      </p>
      <div className="night-auto-stop">
        <label>
          Автоостановка
          <select
            value={settings.autoStopMode}
            onChange={(e) =>
              patch({
                autoStopMode: e.target
                  .value as NightAutomationSettings["autoStopMode"],
              })
            }
          >
            <option value="manual">Вручную</option>
            <option value="duration">Через длительность</option>
            <option value="time">В заданное локальное время</option>
            <option value="alarm">При будильнике</option>
          </select>
        </label>
        {settings.autoStopMode === "duration" && (
          <label>
            Длительность
            <select
              value={
                [1, 2, 4, 6, 8, 10, 12].includes(settings.autoStopHours)
                  ? String(settings.autoStopHours)
                  : "custom"
              }
              onChange={(e) =>
                patch({
                  autoStopHours:
                    e.target.value === "custom" ? 13 : Number(e.target.value),
                })
              }
            >
              <option value="1">1 час</option>
              <option value="2">2 часа</option>
              <option value="4">4 часа</option>
              <option value="6">6 часов</option>
              <option value="8">8 часов</option>
              <option value="10">10 часов</option>
              <option value="12">12 часов</option>
              <option value="custom">Пользовательское значение</option>
            </select>
            {![1, 2, 4, 6, 8, 10, 12].includes(settings.autoStopHours) && (
              <input
                type="number"
                min={1}
                max={48}
                step={1}
                aria-label="Пользовательская длительность в часах"
                value={settings.autoStopHours}
                onChange={(e) =>
                  patch({
                    autoStopHours: Math.max(
                      1,
                      Math.min(48, Number(e.target.value) || 1),
                    ),
                  })
                }
              />
            )}
          </label>
        )}
        {settings.autoStopMode === "time" && (
          <label>
            Остановить по местным часам
            <input
              type="time"
              value={settings.autoStopAt}
              onChange={(e) => patch({ autoStopAt: e.target.value })}
            />
          </label>
        )}
      </div>
      <p>
        Ожидаемая остановка при старте: {nextAutoStop}. Длительность считает
        только время записи и не увеличивается на паузе. Выбранное время —
        настенные часы и сработает также на паузе; при смене часов/возврате из
        сна проверяется актуальное локальное время, поэтому сдвиг часов может
        изменить момент остановки. Срабатывание будильника остаётся совместимо с
        его отдельной настройкой. Ручная остановка и таймер сходятся в один
        безопасный stop-путь.
      </p>
      <div className="bedtime-reminder">
        <h3>Напоминание о подготовке ко сну</h3>
        <label>
          <input
            type="checkbox"
            checked={settings.reminderEnabled}
            onChange={(e) => {
              if (e.target.checked) void requestReminder();
              else patch({ reminderEnabled: false });
            }}
          />
          Напоминать, пока приложение открыто
        </label>
        <label>
          Время
          <input
            type="time"
            value={settings.reminderTime}
            onChange={(e) => patch({ reminderTime: e.target.value })}
          />
        </label>
        <fieldset>
          <legend>Дни недели</legend>
          {WEEKDAYS.map((label, index) => {
            const value = dayValue(index);
            return (
              <label key={value}>
                <input
                  type="checkbox"
                  checked={settings.reminderDays.includes(value)}
                  onChange={(e) =>
                    patch({
                      reminderDays: e.target.checked
                        ? [...new Set([...settings.reminderDays, value])]
                        : settings.reminderDays.filter((day) => day !== value),
                    })
                  }
                />
                {label}
              </label>
            );
          })}
        </fieldset>
        <button
          className="outline-button"
          onClick={() => patch({ skippedReminderDate: localDayKey(now) })}
        >
          Пропустить сегодня
        </button>
        <small role="status" aria-live="polite">
          Разрешение уведомлений:{" "}
          {permission === "granted"
            ? "разрешено"
            : permission === "denied"
              ? "запрещено"
              : permission === "default"
                ? "ещё не запрошено"
                : "недоступно"}
          . При закрытом приложении напоминание не гарантируется. Микрофон не
          запускается автоматически.
        </small>
      </div>
      <details className="night-readiness">
        <summary>Проверка готовности перед сном</summary>
        <ul>
          <li>
            Микрофон:{" "}
            {micAvailable
              ? "доступен для запроса разрешения"
              : "недоступен в этой среде"}
            . Разрешение микрофона:{" "}
            {microphonePermission === "granted"
              ? "разрешено"
              : microphonePermission === "denied"
                ? "запрещено"
                : microphonePermission === "prompt"
                  ? "ещё не запрошено"
                  : "статус недоступен"}
            . Проверка без захвата аудио.
          </li>
          <li>
            Квота browser origin:{" "}
            {headroom === null
              ? "неизвестно"
              : "приблизительно " + formatBytes(headroom)}
            ; это не свободное место диска.
          </li>
          <li>
            Детектор: будет подготовлен при явном старте; его отказ не должен
            препятствовать сохранению доступного аудио.
          </li>
          <li>
            Будильник:{" "}
            {alarm.enabled ||
            alarm.extraSchedules?.some((schedule) => schedule.enabled)
              ? "есть активное расписание"
              : "отключён"}
            .
          </li>
          <li>Автоостановка: {nextAutoStop}.</li>
          <li>Последняя запись: {previous}.</li>
        </ul>
      </details>
    </section>
  );
}
