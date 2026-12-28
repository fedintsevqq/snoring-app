"use client";

import { useId, useRef, useState } from "react";
import { Check, Sun } from "lucide-react";
import { VoxVoiceCheckIn } from "./VoxVoiceCheckIn";
import { cancelVoxSpeech } from "../lib/vox-check-in-voice";
import {
  CHECK_IN_QUESTIONS,
  normalizeCheckIn,
  normalizeCheckInQuestions,
  type CheckInAnswers,
  type CheckInKey,
  type MorningCheckIn,
} from "../lib/morning-check-in";

export type MorningCheckInPatch = {
  recordingId: string;
  configuredKeys: readonly CheckInKey[];
  touched: CheckInAnswers;
};
export type MorningCheckInPanelProps = {
  recordingId: string;
  nightLabel: string;
  configuredKeys?: readonly CheckInKey[];
  initial?: MorningCheckIn;
  onSave: (patch: MorningCheckInPatch) => Promise<boolean>;
  onSkip: () => void;
  onOpenDiary?: () => void;
  voiceAllowed?: boolean;
  canSpeak?: () => Promise<boolean>;
};

// A fresh mounted recording has no default observations. Only user-selected
// answers leave this component; persistence applies the patch atomically.
export function MorningCheckInPanel(props: MorningCheckInPanelProps) {
  return <CheckIn key={props.recordingId} {...props} />;
}
function CheckIn({
  recordingId,
  nightLabel,
  configuredKeys,
  initial,
  onSave,
  onSkip,
  onOpenDiary,
  voiceAllowed = false,
  canSpeak,
}: MorningCheckInPanelProps) {
  const id = useId();
  const keys = normalizeCheckInQuestions(configuredKeys);
  const [expanded, setExpanded] = useState(false);
  const [touched, setTouched] = useState<CheckInAnswers>({});
  const [localSaved, setLocalSaved] = useState<{
    baseline: number | null;
    answers: CheckInAnswers;
  }>({ baseline: null, answers: {} });
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const pending = useRef(false);
  const opener = useRef<HTMLButtonElement>(null);
  const persisted = normalizeCheckIn(initial, recordingId);
  const baseline = persisted?.updatedAt ?? null;
  const localAnswers =
    localSaved.baseline === baseline ? localSaved.answers : {};
  const draft = { ...persisted?.answers, ...localAnswers, ...touched };
  const dirty = keys.some((key) => Object.hasOwn(touched, key));
  if (!keys.length) return null;
  async function save() {
    if (pending.current || !dirty) return;
    pending.current = true;
    setSaving(true);
    setError("");
    setMessage("");
    const patch = Object.fromEntries(
      keys.flatMap((key) =>
        Object.hasOwn(touched, key) ? [[key, touched[key]]] : [],
      ),
    ) as CheckInAnswers;
    try {
      await cancelVoxSpeech();
      if (
        !Object.keys(patch).length ||
        !(await onSave({ recordingId, configuredKeys: keys, touched: patch }))
      )
        throw new Error("save failed");
      setLocalSaved({ baseline, answers: { ...localAnswers, ...patch } });
      setTouched({});
      setMessage("Ответы сохранены локально.");
    } catch {
      setError(
        "Не удалось сохранить ответы. Попробуйте ещё раз: выбранные ответы не потеряны.",
      );
    } finally {
      pending.current = false;
      setSaving(false);
    }
  }
  function update(key: CheckInKey, value: boolean | number | null) {
    setTouched((current) => ({ ...current, [key]: value }));
    setError("");
    setMessage("");
  }
  function skip() {
    if (saving) return;
    void cancelVoxSpeech();
    setTouched({});
    setExpanded(false);
    onSkip();
  }
  return (
    <section
      className="morning-check-in-panel clinician-panel"
      aria-labelledby={`${id}-title`}
      onKeyDown={(event) => {
        if (
          expanded &&
          !saving &&
          event.key === "Escape" &&
          !event.nativeEvent.isComposing
        ) {
          event.preventDefault();
          event.stopPropagation();
          void cancelVoxSpeech();
          setExpanded(false);
          opener.current?.focus();
        }
      }}
    >
      <header className="clinician-panel-heading">
        <span className="clinician-panel-icon" aria-hidden>
          <Sun size={21} />
        </span>
        <div>
          <h2 id={`${id}-title`}>Утренний чек-ин</h2>
          <p>
            {nightLabel} · {keys.length} коротких вопросов
          </p>
        </div>
      </header>
      <p>
        Как вы себя чувствуете? Можно ответить только на то, что знаете. Это
        личные наблюдения, а не медицинский тест.
      </p>
      <div className="clinician-actions">
        <button
          ref={opener}
          type="button"
          className="outline-button"
          aria-expanded={expanded}
          aria-controls={`${id}-questions`}
          disabled={saving}
          onClick={() => {
            if (expanded) void cancelVoxSpeech();
            setExpanded((x) => !x);
          }}
        >
          {expanded ? "Свернуть" : "Ответить"}
        </button>
        {!expanded && (
          <button
            type="button"
            className="clinician-text-button"
            onClick={skip}
          >
            Не сейчас
          </button>
        )}
        {onOpenDiary && !dirty && (
          <button
            type="button"
            className="clinician-text-button"
            disabled={saving}
            onClick={onOpenDiary}
          >
            Добавить АД и пульс / дневник
          </button>
        )}
      </div>
      <div
        id={`${id}-questions`}
        hidden={!expanded}
        className="check-in-questions"
      >
        {expanded && (
          <>
            {canSpeak && (
              <VoxVoiceCheckIn
                key={keys.join(":")}
                keys={keys}
                allowed={voiceAllowed && !saving}
                canSpeak={canSpeak}
              />
            )}
            <fieldset className="check-in-fields" disabled={saving}>
              <legend className="clinician-visually-hidden">
                Ответы за эту ночь
              </legend>
              {keys.map((key) => {
                const question = CHECK_IN_QUESTIONS.find((q) => q.key === key)!;
                const options =
                  question.kind === "rating"
                    ? [
                        ...[1, 2, 3, 4, 5].map((value) => ({
                          value,
                          label:
                            value === 1
                              ? "1 — совсем не отдохнул"
                              : value === 5
                                ? "5 — хорошо отдохнул"
                                : String(value),
                          short: String(value),
                        })),
                        { value: null, label: "Не знаю", short: "Не знаю" },
                      ]
                    : [
                        { value: true, label: "Да", short: "Да" },
                        { value: false, label: "Нет", short: "Нет" },
                        { value: null, label: "Не знаю", short: "Не знаю" },
                      ];
                return (
                  <fieldset
                    key={key}
                    className="check-in-question"
                    role="radiogroup"
                    aria-label={question.label}
                  >
                    <legend>{question.label}</legend>
                    {question.kind === "rating" && (
                      <p className="clinician-muted">
                        1 — совсем не отдохнул · 5 — хорошо отдохнул
                      </p>
                    )}
                    <div className="check-in-options">
                      {options.map((option) => (
                        <label
                          key={String(option.value)}
                          className="check-in-option"
                        >
                          <input
                            type="radio"
                            name={`${id}-${key}`}
                            value={String(option.value)}
                            aria-label={option.label}
                            checked={
                              Object.hasOwn(draft, key) &&
                              draft[key] === option.value
                            }
                            onChange={() => update(key, option.value)}
                          />
                          <span className="check-in-option-face">
                            {option.short}
                            <Check
                              className="check-in-check"
                              size={14}
                              aria-hidden
                            />
                          </span>
                        </label>
                      ))}
                    </div>
                  </fieldset>
                );
              })}
            </fieldset>
            <div className="clinician-actions">
              <button
                type="button"
                className="button-primary small"
                disabled={!dirty || saving}
                onClick={() => void save()}
              >
                {saving ? "Сохраняем…" : "Сохранить ответы"}
              </button>
              <button
                type="button"
                className="clinician-text-button"
                disabled={saving}
                onClick={() => {
                  skip();
                  opener.current?.focus();
                }}
              >
                {dirty ? "Пропустить без сохранения" : "Пропустить"}
              </button>
            </div>
          </>
        )}
      </div>
      {message && <p role="status">{message}</p>}
      {error && (
        <p role="alert" className="clinician-error">
          {error}
        </p>
      )}
    </section>
  );
}

/** Optional settings UI: an explicitly empty list disables check-in. */
export function MorningCheckInQuestionSettings({
  configuredKeys,
  onSave,
}: {
  configuredKeys?: readonly CheckInKey[];
  onSave: (keys: readonly CheckInKey[]) => Promise<boolean>;
}) {
  const [draft, setDraft] = useState(() =>
    normalizeCheckInQuestions(configuredKeys),
  );
  const [saving, setSaving] = useState(false);
  const [status, setStatus] = useState("");
  const guard = useRef(false);
  return (
    <section
      className="clinician-panel check-in-settings"
      aria-label="Вопросы утреннего чек-ина"
    >
      <h3>Вопросы утреннего чек-ина</h3>
      <p>
        Оставьте только нужные вопросы. Если снять все, чек-ин не будет
        появляться. Ранее сохранённые ответы остаются.
      </p>
      <fieldset disabled={saving} className="check-in-fields">
        <legend className="clinician-visually-hidden">Выберите вопросы</legend>
        {CHECK_IN_QUESTIONS.map((q) => (
          <label className="check-in-setting" key={q.key}>
            <input
              type="checkbox"
              checked={draft.includes(q.key)}
              onChange={() => {
                setStatus("");
                setDraft((current) =>
                  current.includes(q.key)
                    ? current.filter((x) => x !== q.key)
                    : [...current, q.key],
                );
              }}
            />
            <span>{q.label}</span>
          </label>
        ))}
      </fieldset>
      <button
        className="outline-button"
        type="button"
        disabled={saving}
        onClick={async () => {
          if (guard.current) return;
          guard.current = true;
          setSaving(true);
          try {
            setStatus(
              (await onSave(draft))
                ? "Настройки вопросов сохранены"
                : "Не удалось сохранить настройки",
            );
          } catch {
            setStatus("Не удалось сохранить настройки");
          } finally {
            guard.current = false;
            setSaving(false);
          }
        }}
      >
        Сохранить вопросы
      </button>
      {status && <p role="status">{status}</p>}
    </section>
  );
}
