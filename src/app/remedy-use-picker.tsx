"use client";

import { useState } from "react";
import type { RemedyUse } from "@/lib/recordings";
import {
  EXPERIMENT_CATEGORIES,
  type ExperimentPreferences,
  type RemedyOption,
} from "@/lib/experiments";

const categoryLabel: Record<(typeof EXPERIMENT_CATEGORIES)[number], string> = {
  position: "Положение тела",
  pillow: "Подушка",
  "nasal-strip": "Носовая полоска",
  "nasal-dilator": "Назальный расширитель",
  "dental-appliance": "Капа",
  humidifier: "Увлажнитель",
  "room-temperature": "Температура комнаты",
  bedtime: "Время отхода ко сну",
  "evening-activity": "Вечерняя активность",
  other: "Другое",
};

export function RemedyUsePicker({
  value,
  options,
  lastUsed,
  disabled,
  onChange,
  onPreferencesChange,
}: {
  value: RemedyUse;
  options: RemedyOption[];
  lastUsed: { id: string; label: string }[];
  disabled?: boolean;
  onChange: (value: RemedyUse) => void;
  onPreferencesChange: (preferences: ExperimentPreferences) => Promise<void>;
}) {
  const [customName, setCustomName] = useState("");
  const [customCategory, setCustomCategory] =
    useState<(typeof EXPERIMENT_CATEGORIES)[number]>("other");
  const selected = new Set(value.items.map((item) => item.id));
  const chooseState = (state: RemedyUse["state"]) =>
    onChange({ state, items: state === "some" ? value.items : [] });
  const toggleOption = (option: RemedyOption) => {
    const next = selected.has(option.id)
      ? value.items.filter((item) => item.id !== option.id)
      : [...value.items, { id: option.id, label: option.label }];
    onChange({ state: next.length ? "some" : "unknown", items: next });
  };
  const addCustom = async () => {
    const label = customName.trim().slice(0, 100);
    if (!label) return;
    const id = `custom-${label
      .toLocaleLowerCase("ru-RU")
      .normalize("NFKC")
      .replace(/[^\p{L}\p{N}]+/gu, "-")
      .slice(0, 80)}`;
    const option: RemedyOption = {
      id,
      label,
      category: customCategory,
      favorite: false,
    };
    const nextOptions = [...options.filter((item) => item.id !== id), option];
    await onPreferencesChange({ remedies: nextOptions, lastUsed });
    onChange({
      state: "some",
      items: [...value.items.filter((item) => item.id !== id), { id, label }],
    });
    setCustomName("");
  };
  const toggleFavorite = (option: RemedyOption) =>
    void onPreferencesChange({
      remedies: options.map((item) =>
        item.id === option.id ? { ...item, favorite: !item.favorite } : item,
      ),
      lastUsed,
    });
  return (
    <section
      className="remedy-use-picker"
      aria-label="Отметка использованных средств"
    >
      <h3>Какие средства использовались?</h3>
      <p>
        Это пользовательская отметка о конкретной ночи. Активный эксперимент сам
        по себе не отмечает использование.
      </p>
      <div
        className="remedy-state-controls"
        role="group"
        aria-label="Состояние отметки средств"
      >
        <button
          type="button"
          disabled={disabled}
          aria-pressed={value.state === "unknown"}
          onClick={() => chooseState("unknown")}
        >
          Не указано
        </button>
        <button
          type="button"
          disabled={disabled}
          aria-pressed={value.state === "none"}
          onClick={() => chooseState("none")}
        >
          Не использовал
        </button>
        <button
          type="button"
          disabled={disabled}
          aria-pressed={value.state === "some"}
          onClick={() => chooseState("some")}
        >
          Использовал
        </button>
      </div>
      <div className="remedy-options">
        {[...options]
          .sort(
            (a, b) =>
              Number(b.favorite) - Number(a.favorite) ||
              a.label.localeCompare(b.label, "ru"),
          )
          .map((option) => (
            <div key={option.id} className="remedy-option-row">
              <label>
                <input
                  type="checkbox"
                  disabled={disabled || value.state === "none"}
                  checked={selected.has(option.id)}
                  onChange={() => toggleOption(option)}
                />{" "}
                {option.label}
                <small>{categoryLabel[option.category]}</small>
              </label>
              <button
                type="button"
                disabled={disabled}
                aria-label={`${option.favorite ? "Убрать из" : "Добавить в"} избранное: ${option.label}`}
                onClick={() => toggleFavorite(option)}
              >
                {option.favorite ? "★" : "☆"}
              </button>
            </div>
          ))}
      </div>
      {lastUsed.length > 0 && (
        <button
          className="outline-button"
          type="button"
          disabled={disabled}
          onClick={() =>
            onChange({ state: "some", items: lastUsed.slice(0, 20) })
          }
        >
          Повторить прошлый набор ({lastUsed.length})
        </button>
      )}
      <form
        className="remedy-custom-form"
        onSubmit={(event) => {
          event.preventDefault();
          void addCustom();
        }}
      >
        <label>
          Своё средство
          <input
            value={customName}
            maxLength={100}
            disabled={disabled}
            onChange={(event) => setCustomName(event.target.value)}
            placeholder="Например, изменённый режим"
          />
        </label>
        <label>
          Категория
          <select
            value={customCategory}
            disabled={disabled}
            onChange={(event) =>
              setCustomCategory(event.target.value as typeof customCategory)
            }
          >
            {EXPERIMENT_CATEGORIES.map((category) => (
              <option key={category} value={category}>
                {categoryLabel[category]}
              </option>
            ))}
          </select>
        </label>
        <button
          className="outline-button"
          type="submit"
          disabled={disabled || !customName.trim()}
        >
          Добавить
        </button>
      </form>
    </section>
  );
}
