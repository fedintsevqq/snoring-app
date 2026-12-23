"use client";

import { useState } from "react";
import { Check } from "lucide-react";
import { useModalFocus } from "./modal-focus";
import { ageInYears } from "@/lib/sleep-insights";
import type { UserProfile } from "@/lib/recordings";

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
  onSave: (profile: UserProfile) => void | Promise<void>;
  onSkip: () => void;
}) {
  const dialogRef = useModalFocus<HTMLElement>();
  const [profile, setProfile] = useState(initial);
  const [saving, setSaving] = useState(false);
  const invalidProfile = profileHasInvalidValues(profile);
  const update = <K extends keyof UserProfile>(key: K, value: UserProfile[K]) =>
    setProfile((current) => ({ ...current, [key]: value }));
  const save = async () => {
    if (!ready || saving || invalidProfile) return;
    setSaving(true);
    try {
      await onSave(profile);
    } finally {
      setSaving(false);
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
            <h2 id="profile-onboarding-title">Настроить профиль</h2>
            <p>
              Заполните только те поля, которыми хотите поделиться с
              приложением.
            </p>
          </div>
        </div>
        <div className="journal-fields" aria-busy={!ready || saving}>
          <label>
            Имя или обращение
            <input
              disabled={saving}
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
              disabled={saving}
              type="date"
              max={today}
              value={profile.birthDate}
              onChange={(event) => update("birthDate", event.target.value)}
            />
          </label>
          <label>
            Пол (необязательно)
            <select
              disabled={saving}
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
                disabled={saving}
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
                disabled={saving}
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
              disabled={saving}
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
        <p className="journal-privacy">
          ХрапаНет не определяет заболевания и не назначает лечение. Вес, рост и
          дата рождения остаются в локальном профиле; профиль можно пропустить
          или удалить.
        </p>
        <div className="modal-actions">
          <button
            className="outline-button"
            onClick={onSkip}
            disabled={!ready || saving}
          >
            Пропустить
          </button>
          <button
            className="button-primary small"
            disabled={!ready || invalidProfile || saving}
            onClick={() => void save()}
          >
            <Check size={14} />{" "}
            {saving ? "Сохраняем профиль…" : "Сохранить профиль"}
          </button>
        </div>
      </section>
    </div>
  );
}
