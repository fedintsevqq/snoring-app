"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Check, LockKeyhole, Plus, X } from "lucide-react";
import { isTopmostModalEscape, useModalFocus } from "./modal-focus";
import { RemedyUsePicker } from "./remedy-use-picker";
import type { ExperimentPreferences } from "@/lib/experiments";
import {
  SLEEP_DEVICE_OPTIONS,
  type NightJournal,
  type Recording,
} from "@/lib/recordings";

const dateLong = (time: number) =>
  new Intl.DateTimeFormat("ru-RU", {
    weekday: "long",
    day: "numeric",
    month: "long",
    year: "numeric",
  }).format(new Date(time));

export function JournalEditor({
  night,
  initial,
  onClose,
  onSave,
  remedyOptions = { remedies: [], lastUsed: [] },
  onPreferencesChange = async () => undefined,
}: {
  night: Recording;
  initial: NightJournal;
  onClose: () => void;
  onSave: (journal: NightJournal) => Promise<void>;
  remedyOptions?: ExperimentPreferences;
  onPreferencesChange?: (preferences: ExperimentPreferences) => Promise<void>;
}) {
  const dialogRef = useModalFocus<HTMLElement>();
  const [journal, setJournal] = useState(initial);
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
    if (!saving) onClose();
  }, [onClose, saving]);
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (isTopmostModalEscape(event, dialogRef.current)) close();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [close, dialogRef]);
  const submit = async () => {
    if (saving) return;
    setSaving(true);
    setSaveError("");
    try {
      await onSave({ ...journal, factorDataVersion: 1 });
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
  const flag = (
    key:
      | "alcohol"
      | "caffeine"
      | "lateMeal"
      | "congestion"
      | "nicotine"
      | "eveningExercise"
      | "cold"
      | "openWindow"
      | "humidifier"
      | "highPillow"
      | "witnessedBreathingPause"
      | "gaspingOrChoking"
      | "daytimeSleepiness"
      | "morningHeadache",
    label: string,
  ) => (
    <label className="journal-factor-field" key={key}>
      <span>{label}</span>
      <select
        disabled={saving}
        aria-label={label}
        value={journal[key] === undefined ? "" : journal[key] ? "yes" : "no"}
        onChange={(event) =>
          setJournal((current) => ({
            ...current,
            [key]:
              event.target.value === ""
                ? undefined
                : event.target.value === "yes",
          }))
        }
      >
        <option value="">Не указано</option>
        <option value="yes">Да</option>
        <option value="no">Нет</option>
      </select>
    </label>
  );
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
          <details className="journal-extra-context">
            <summary>Дополнительный контекст — необязательно</summary>
            <div className="journal-extra-fields">
              {flag("nicotine", "Курение перед сном")}
              {flag("eveningExercise", "Физическая активность вечером")}
              {flag("cold", "Простуда")}
              {flag("openWindow", "Открытое окно")}
              {flag("humidifier", "Использование увлажнителя")}
              {flag("highPillow", "Высокая подушка")}
              <label className="journal-factor-field">
                <span>Уровень стресса перед сном, 1–5</span>
                <select
                  disabled={saving}
                  aria-label="Уровень стресса перед сном"
                  value={journal.stressLevel ?? ""}
                  onChange={(event) =>
                    setJournal((current) => ({
                      ...current,
                      stressLevel: event.target.value
                        ? Number(event.target.value)
                        : undefined,
                    }))
                  }
                >
                  <option value="">Не указано</option>
                  {[1, 2, 3, 4, 5].map((value) => (
                    <option key={value} value={value}>
                      {value}
                    </option>
                  ))}
                </select>
              </label>
              <label className="journal-factor-field">
                <span>Усталость перед сном, 1–5</span>
                <select
                  disabled={saving}
                  aria-label="Усталость перед сном"
                  value={journal.fatigueBeforeBed ?? ""}
                  onChange={(event) =>
                    setJournal((current) => ({
                      ...current,
                      fatigueBeforeBed: event.target.value
                        ? Number(event.target.value)
                        : undefined,
                    }))
                  }
                >
                  <option value="">Не указано</option>
                  {[1, 2, 3, 4, 5].map((value) => (
                    <option key={value} value={value}>
                      {value}
                    </option>
                  ))}
                </select>
              </label>
              <label className="journal-factor-field">
                <span>Температура спальни, °C</span>
                <input
                  disabled={saving}
                  type="number"
                  min="-40"
                  max="60"
                  step="0.5"
                  value={journal.bedroomTemperatureC ?? ""}
                  onChange={(event) =>
                    setJournal((current) => ({
                      ...current,
                      bedroomTemperatureC:
                        event.target.value === ""
                          ? undefined
                          : Number(event.target.value),
                    }))
                  }
                />
              </label>
              <label className="journal-factor-field journal-extra-note">
                <span>Дополнительные заметки</span>
                <textarea
                  disabled={saving}
                  value={journal.additionalNotes ?? ""}
                  maxLength={2000}
                  rows={3}
                  onChange={(event) =>
                    setJournal((current) => ({
                      ...current,
                      additionalNotes: event.target.value,
                    }))
                  }
                />
              </label>
            </div>
          </details>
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
            <p className="device-use-hint">
              Отсутствие отметки — не то же самое, что «не использовал».
            </p>
            <span className="journal-flags">
              <button
                type="button"
                className={`journal-flag ${journal.devicesUsed === undefined ? "checked" : ""}`}
                disabled={saving}
                aria-pressed={journal.devicesUsed === undefined}
                onClick={() =>
                  setJournal((current) => ({
                    ...current,
                    devicesUsed: undefined,
                  }))
                }
              >
                Не указано
              </button>
              <button
                type="button"
                className={`journal-flag ${journal.devicesUsed !== undefined && journal.devicesUsed.length === 0 ? "checked" : ""}`}
                disabled={saving}
                aria-pressed={
                  journal.devicesUsed !== undefined &&
                  journal.devicesUsed.length === 0
                }
                onClick={() =>
                  setJournal((current) => ({ ...current, devicesUsed: [] }))
                }
              >
                Не использовал
              </button>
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
                    {selected ? <Check size={14} /> : <Plus size={14} />}
                    {label}
                  </button>
                );
              })}
            </span>
          </div>
          <label>
            Положение тела (ваша отметка, не измерение устройства)
            <select
              disabled={saving}
              value={journal.position ?? ""}
              onChange={(event) => {
                const position = event.target.value as NightJournal["position"];
                setJournal((current) => ({
                  ...current,
                  position: position || undefined,
                }));
              }}
            >
              <option value="">Не указано</option>
              <option value="unknown">Не знаю</option>
              <option value="back">На спине</option>
              <option value="left-side">На левом боку</option>
              <option value="right-side">На правом боку</option>
              <option value="side">На боку, сторона не различается</option>
              <option value="stomach">На животе</option>
              <option value="mixed">Смешанное положение</option>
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
            Насколько отдохнули утром? (ваша оценка)
            <select
              disabled={saving}
              aria-label="Насколько отдохнули утром"
              value={journal.rested ?? ""}
              onChange={(event) =>
                setJournal((current) => ({
                  ...current,
                  rested: event.target.value
                    ? Number(event.target.value)
                    : undefined,
                }))
              }
            >
              <option value="">Не указано</option>
              {["Совсем нет", "Немного", "Средне", "Хорошо", "Отлично"].map(
                (label, index) => (
                  <option key={label} value={index + 1}>
                    {index + 1} — {label}
                  </option>
                ),
              )}
            </select>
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
        <RemedyUsePicker
          value={journal.remedyUse ?? { state: "unknown", items: [] }}
          options={remedyOptions.remedies}
          lastUsed={remedyOptions.lastUsed}
          disabled={saving}
          onChange={(remedyUse) =>
            setJournal((current) => ({ ...current, remedyUse }))
          }
          onPreferencesChange={onPreferencesChange}
        />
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
            disabled={saving}
          >
            <Check size={14} />
            {saving ? "Сохраняем…" : "Сохранить заметку"}
          </button>
        </div>
      </section>
    </div>
  );
}
