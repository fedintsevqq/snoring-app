"use client";
import { useEffect, useMemo, useRef, useState } from "react";
import { VoxMascot } from "./VoxMascot";
import { buildVoxBrief } from "@/lib/vox-assistant";
import {
  answerVoxQuestion,
  resolveVoxQuestion,
  VOX_QUESTIONS,
  type VoxAnswer,
  type VoxIntent,
} from "@/lib/vox-conversation";
import type { Recording, NightJournal } from "@/lib/recordings";

export type VoxPanelAction = VoxAnswer["actions"][number];

function nightLabel(night: Recording, zone: string): string {
  try {
    return new Intl.DateTimeFormat("ru-RU", {
      dateStyle: "medium",
      timeStyle: "short",
      timeZone: zone,
    }).format(night.startedAt);
  } catch {
    return "Дата записи недоступна";
  }
}

/** A bounded visual reaction, suspended outside the viewport or a visible tab. */
function useVoxVisibility(ref: React.RefObject<HTMLElement | null>) {
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    const node = ref.current;
    if (!node || typeof IntersectionObserver === "undefined") return;
    let intersecting = false;
    const update = () => setVisible(intersecting && !document.hidden);
    const observer = new IntersectionObserver(
      ([entry]) => {
        intersecting = !!entry?.isIntersecting;
        update();
      },
      { threshold: 0.1 },
    );
    observer.observe(node);
    document.addEventListener("visibilitychange", update);
    return () => {
      observer.disconnect();
      document.removeEventListener("visibilitychange", update);
    };
  }, [ref]);
  return visible;
}

export function VoxAssistantPanel({
  recordings,
  journals,
  onOpenNight,
  onAction,
  asOf,
  timeZone,
}: {
  recordings: readonly Recording[];
  journals: Readonly<Record<string, NightJournal>>;
  onOpenNight: (night: Recording) => void;
  onAction?: (action: VoxPanelAction) => void;
  asOf?: number;
  timeZone?: string;
}) {
  const brief = useMemo(
    () => buildVoxBrief(recordings, journals),
    [recordings, journals],
  );
  const night = recordings.find((n) => n.id === brief.nightId);
  const [mountedAt] = useState(() => Date.now());
  const zone = timeZone ?? Intl.DateTimeFormat().resolvedOptions().timeZone;
  const ref = useRef<HTMLDivElement>(null);
  const questionInput = useRef<HTMLInputElement>(null);
  const visible = useVoxVisibility(ref);
  const [expanded, setExpanded] = useState(false);
  const [selection, setSelection] = useState<{
    intent: VoxIntent | "unsupported";
    nightId: string | null;
    askedAt: number;
    revision: number;
  } | null>(null);
  const chooseQuestion = (intent: VoxIntent | "unsupported") =>
    setSelection((previous) => ({
      intent,
      nightId: brief.nightId,
      askedAt: asOf ?? mountedAt,
      revision: (previous?.revision ?? 0) + 1,
    }));
  const answer = useMemo(
    () =>
      selection &&
      answerVoxQuestion(
        {
          recordings: selection.nightId === null ? [] : recordings,
          journals,
          nightId: selection.nightId,
          asOf: selection.askedAt,
          timeZone: zone,
        },
        selection.intent,
      ),
    [selection, recordings, journals, zone],
  );
  const availableNight = (id: string | undefined | null) =>
    id
      ? recordings.find(
          (item) =>
            item.id === id &&
            (item.status === "ready" || item.status === "interrupted") &&
            !item.recoveryPending,
        )
      : undefined;
  const actions = (answer?.actions ?? []).filter((action) => {
    if (action.id === "open-night") return !!availableNight(action.nightId);
    return !!onAction && (!action.nightId || !!availableNight(action.nightId));
  });
  const openAction = (action: VoxPanelAction) => {
    if (action.id === "open-night") {
      const target = availableNight(action.nightId);
      if (target) onOpenNight(target);
    } else if (!action.nightId || availableNight(action.nightId)) {
      onAction?.(action);
    }
  };
  const evidenceGroups = new Map<
    string,
    NonNullable<typeof answer>["evidence"]
  >();
  for (const row of answer?.evidence ?? []) {
    const values = evidenceGroups.get(row.nightId) ?? [];
    values.push(row);
    evidenceGroups.set(row.nightId, values);
  }
  return (
    <section
      className="vox-card vox-live-card"
      aria-label="Локальный помощник Вокс"
    >
      <div className="vox-heading">
        <div
          ref={ref}
          className="vox-motion"
          data-visible={visible}
          data-reaction={expanded && answer ? "answer" : "idle"}
          aria-hidden="true"
        >
          <div className="vox-motion-shell" key={selection?.revision ?? 0}>
            <VoxMascot size={88} className="vox-living-mascot" />
          </div>
        </div>
        <div className="vox-heading-copy">
          <div className="vox-kicker">ВОКС · ЛОКАЛЬНО</div>
          <h2>{brief.heading}</h2>
          <p>Помогу понять, что записано, и найти нужный раздел.</p>
        </div>
      </div>
      <details
        className="vox-details"
        onToggle={(event) => {
          if (event.target === event.currentTarget)
            setExpanded(event.currentTarget.open);
        }}
      >
        <summary>
          {brief.status === "empty" ? "Как я помогаю" : "Посмотреть наблюдения"}
        </summary>
        {expanded && (
          <div className="vox-conversation">
            <div
              className="vox-questions"
              role="group"
              aria-label="Вопросы Воксу"
            >
              <p>Выберите вопрос о записи или дневнике.</p>
              {VOX_QUESTIONS.map((question) => (
                <button
                  key={question.id}
                  type="button"
                  className="vox-question"
                  data-vox-intent={question.id}
                  aria-pressed={selection?.intent === question.id}
                  onClick={() => chooseQuestion(question.id)}
                >
                  {question.label}
                </button>
              ))}
            </div>
            <form
              className="vox-question-form"
              autoComplete="off"
              onSubmit={(event) => {
                event.preventDefault();
                const field = questionInput.current;
                if (!field) return;
                // Resolve only the bounded local allow-list. Keep neither the raw
                // input nor an echo in the response or React state.
                const resolved = resolveVoxQuestion(field.value);
                field.value = "";
                chooseQuestion(resolved ?? "unsupported");
              }}
            >
              <label>
                Задать вопрос о своей ночи
                <input
                  ref={questionInput}
                  type="text"
                  maxLength={160}
                  autoComplete="off"
                  autoCorrect="off"
                  spellCheck={false}
                  placeholder="Например: что изменилось?"
                />
              </label>
              <button type="submit" className="vox-action">
                Спросить
              </button>
              <p>Понимаю эти шесть тем. Не отправляю текст на сервер.</p>
            </form>
            {answer && (
              <div className="vox-response">
                <div
                  className="vox-answer"
                  aria-live="polite"
                  aria-atomic="true"
                  data-answer-status={answer.status}
                >
                  <div className="vox-response-caption">
                    {answer.status === "ready"
                      ? "Наблюдения"
                      : answer.status === "empty"
                        ? "Пока нет данных"
                        : answer.status === "unsupported"
                          ? "Только поддерживаемые вопросы"
                          : "Ограниченные сведения"}
                  </div>
                  <h3>{answer.title}</h3>
                  {answer.paragraphs.map((paragraph, index) => (
                    <p key={index}>{paragraph}</p>
                  ))}
                  <p className="vox-disclaimer">{answer.disclaimer}</p>
                </div>
                {actions.length > 0 && (
                  <div
                    className="vox-actions"
                    role="group"
                    aria-label="Следующие действия"
                  >
                    {actions.map((action, index) => (
                      <button
                        key={`${action.id}-${action.nightId ?? ""}-${index}`}
                        type="button"
                        data-vox-action={action.id}
                        className={
                          index === 0
                            ? "vox-action vox-action-primary"
                            : "vox-action"
                        }
                        onClick={() => openAction(action)}
                      >
                        {action.label}
                      </button>
                    ))}
                  </div>
                )}
                {evidenceGroups.size > 0 && (
                  <details className="vox-evidence">
                    <summary>На чём основан ответ</summary>
                    {Array.from(evidenceGroups.entries()).map(([id, rows]) => {
                      const sourceNight = availableNight(id);
                      return (
                        <div className="vox-evidence-night" key={id}>
                          <h4>
                            {sourceNight
                              ? nightLabel(sourceNight, zone)
                              : "Запись недоступна"}
                          </h4>
                          <dl>
                            {rows.map((row, i) => (
                              <div key={i}>
                                <dt>{row.label}</dt>
                                <dd>
                                  {row.value}
                                  <small>{row.source}</small>
                                </dd>
                              </div>
                            ))}
                          </dl>
                          {sourceNight && (
                            <button
                              className="vox-action"
                              type="button"
                              onClick={() => onOpenNight(sourceNight)}
                            >
                              К записи источника
                            </button>
                          )}
                        </div>
                      );
                    })}
                  </details>
                )}
              </div>
            )}
          </div>
        )}
        {/* Preserve the brief even when collapsed; no action is mounted in a
            closed empty disclosure, and choosing a question avoids duplicate CTAs. */}
        <div className="vox-brief" hidden={expanded && !!answer}>
          {brief.facts.length > 0 && (
            <dl className="vox-facts">
              {brief.facts.map((f) => (
                <div key={f.key}>
                  <dt>{f.label}</dt>
                  <dd>{f.value}</dd>
                </div>
              ))}
            </dl>
          )}
          <ul>
            {brief.suggestions.map((s) => (
              <li key={s}>{s}</li>
            ))}
          </ul>
          <p className="vox-disclaimer">{brief.disclaimer}</p>
          {night && (
            <button
              className="vox-link"
              type="button"
              onClick={() => onOpenNight(night)}
            >
              Открыть запись ночи
            </button>
          )}
        </div>
      </details>
      <p className="vox-privacy">
        На вашем устройстве · Не медицинская диагностика
      </p>
    </section>
  );
}
