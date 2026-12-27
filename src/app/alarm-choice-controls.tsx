"use client";

import { useEffect, useId, useRef, useState } from "react";
import { Check, ChevronDown, Headphones, Music2 } from "lucide-react";
import { ALARM_MELODIES } from "@/lib/alarm-melodies";
import { STUDIO_ALARM_MELODIES } from "@/lib/studio-alarm-audio";
import type { AlarmSound } from "@/lib/recordings";

type Choice<T extends string | number> = {
  value: T;
  label: string;
  shortLabel?: string;
};

/** Actual radio inputs retain native arrows, Space, touch and screen-reader
 * behavior. Only their visual treatment is replaced. */
export function AlarmChoiceGroup<T extends string | number>({
  label,
  accessibleLabel = label,
  value,
  options,
  onChange,
  hint,
}: {
  label: string;
  accessibleLabel?: string;
  value: T;
  options: readonly Choice<T>[];
  onChange: (value: T) => void;
  hint?: string;
}) {
  const id = useId();
  return (
    <fieldset
      className="alarm-choice-group"
      role="radiogroup"
      aria-label={accessibleLabel}
      aria-describedby={hint ? `${id}-hint` : undefined}
    >
      <legend>{label}</legend>
      <div className="alarm-choice-segments">
        {options.map((option) => (
          <label className="alarm-choice-option" key={option.value}>
            <input
              className="alarm-choice-radio"
              type="radio"
              name={id}
              value={option.value}
              aria-label={option.label}
              checked={value === option.value}
              onChange={() => onChange(option.value)}
            />
            <span className="alarm-choice-content">
              <span>{option.shortLabel ?? option.label}</span>
              <Check className="alarm-choice-check" size={14} aria-hidden />
            </span>
          </label>
        ))}
      </div>
      {hint && (
        <p id={`${id}-hint`} className="alarm-choice-hint">
          {hint}
        </p>
      )}
    </fieldset>
  );
}

type MelodyOption = {
  id: AlarmSound;
  label: string;
  description: string;
  durationSeconds?: number;
};

export function AlarmMelodyChooser({
  value,
  customName,
  hasCustom,
  onChange,
}: {
  value: AlarmSound;
  customName?: string;
  hasCustom: boolean;
  onChange: (sound: AlarmSound) => void;
}) {
  const id = useId();
  const [expanded, setExpanded] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const keyboardOpen = useRef(false);
  const custom: MelodyOption | undefined = hasCustom
    ? {
        id: "custom",
        label: `Моя аудиозапись — ${customName || "файл"}`,
        description: "Ваш локальный аудиофайл",
      }
    : undefined;
  const groups = [
    { label: "Студийная коллекция", options: STUDIO_ALARM_MELODIES },
    { label: "Основные мелодии", options: ALARM_MELODIES },
    ...(custom ? [{ label: "Свой звук", options: [custom] }] : []),
  ];
  const selectedGroup = groups.find((group) =>
    group.options.some((option) => option.id === value),
  );
  const selected: MelodyOption | undefined = selectedGroup?.options.find(
    (option) => option.id === value,
  );
  useEffect(() => {
    if (!expanded || !keyboardOpen.current) return;
    keyboardOpen.current = false;
    (
      list.current?.querySelector<HTMLInputElement>("input:checked") ??
      list.current?.querySelector<HTMLInputElement>("input")
    )?.focus();
  }, [expanded]);
  function close() {
    setExpanded(false);
    trigger.current?.focus();
  }
  return (
    <section
      className="alarm-melody-chooser"
      onKeyDown={(event) => {
        if (
          expanded &&
          event.key === "Escape" &&
          !event.nativeEvent.isComposing
        ) {
          event.preventDefault();
          event.stopPropagation();
          close();
        }
      }}
    >
      <button
        ref={trigger}
        type="button"
        className="alarm-melody-trigger"
        aria-label="Звук будильника"
        aria-expanded={expanded}
        aria-controls={`${id}-list`}
        aria-describedby={`${id}-summary`}
        data-selected-sound={value}
        onClick={(event) => {
          if (expanded) close();
          else {
            keyboardOpen.current = event.detail === 0;
            setExpanded(true);
          }
        }}
      >
        <span className="alarm-melody-symbol" aria-hidden>
          <Music2 size={20} />
        </span>
        <span className="alarm-melody-trigger-copy" id={`${id}-summary`}>
          <span className="alarm-melody-kicker">Звук будильника</span>
          <strong>{selected?.label ?? "Моя аудиозапись"}</strong>
          <span className="alarm-melody-meta">
            {selectedGroup?.label ?? "Свой звук"}
            {selected?.durationSeconds
              ? ` · ${Math.round(selected.durationSeconds)} сек.`
              : ""}
          </span>
        </span>
        <ChevronDown className="alarm-melody-chevron" size={18} aria-hidden />
      </button>
      <p className="alarm-choice-hint">
        {selected?.description ?? "Ваш локальный аудиофайл"}
      </p>
      <div
        ref={list}
        id={`${id}-list`}
        className="alarm-melody-list"
        hidden={!expanded}
      >
        {expanded && (
          <div role="radiogroup" aria-label="Звук будильника">
            {groups.map((group, index) => (
              <div
                className="alarm-melody-group"
                role="group"
                aria-labelledby={`${id}-group-${index}`}
                key={group.label}
              >
                <h3 id={`${id}-group-${index}`}>
                  {index === 0 ? (
                    <Headphones size={16} aria-hidden />
                  ) : (
                    <Music2 size={16} aria-hidden />
                  )}
                  {group.label}
                </h3>
                {(group.options as readonly MelodyOption[]).map((option) => (
                  <label key={option.id} className="alarm-melody-option">
                    <input
                      className="alarm-choice-radio"
                      type="radio"
                      name={id}
                      value={option.id}
                      aria-label={option.label}
                      aria-describedby={`${id}-${option.id}-description`}
                      checked={value === option.id}
                      onChange={() => onChange(option.id)}
                    />
                    <span className="alarm-melody-card">
                      <span className="alarm-melody-card-copy">
                        <span className="alarm-melody-name">
                          <strong>{option.label}</strong>
                          {option.durationSeconds && (
                            <small>
                              {Math.round(option.durationSeconds)} сек.
                            </small>
                          )}
                        </span>
                        <span
                          className="alarm-melody-detail"
                          id={`${id}-${option.id}-description`}
                        >
                          {option.description}
                        </span>
                      </span>
                      <Check
                        className="alarm-choice-check"
                        size={17}
                        aria-hidden
                      />
                    </span>
                  </label>
                ))}
              </div>
            ))}
          </div>
        )}
        <button type="button" className="alarm-melody-done" onClick={close}>
          <Check size={16} aria-hidden /> Готово
        </button>
        <p className="alarm-choice-hint">
          Выбор не запускает звук. Прослушивание доступно отдельно.
        </p>
      </div>
    </section>
  );
}
