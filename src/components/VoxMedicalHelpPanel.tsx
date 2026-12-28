"use client";
import {
  lazy,
  Suspense,
  useEffect,
  useId,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import {
  qaSafetyBrowserSnapshot,
  qaSafetyServerSnapshot,
  qaSafetySubscribe,
  qaSafetyDispatch,
  qaSafetyPrepareConfirmation,
  qaSafetyForgetConfirmation,
  type QaSafetyAction,
} from "@/lib/vox-explicit-safety-qa";
import { retrieveVoxKnowledge } from "@/lib/vox-retrieval";
import { VoxResearchFeedPanel } from "./VoxResearchFeedPanel";
import {
  getVoxKnowledge,
  hasVoxKnowledgeProvenance,
  hasVoxKnowledgeSource,
  resolveVoxKnowledge,
  VOX_KNOWLEDGE_SOURCES,
  VOX_KNOWLEDGE_MENU,
} from "@/lib/vox-knowledge";
import {
  getVoxSafetyResponse,
  getVoxUrgentHelp,
  VOX_SAFETY_FALLBACK,
  VOX_URGENT_SIGNS,
} from "@/lib/vox-safety";

// A compile-time branch keeps even the synthetic QA fixture and its validator
// out of production chunks, including a production build with the opt-in flag.
const W1QaPreview =
  process.env.NODE_ENV === "development" &&
  process.env.NEXT_PUBLIC_VOX_W1_PREVIEW_QA === "1"
    ? lazy(() =>
        import("./VoxW1EducationalQaPreview").then(
          ({ VoxW1EducationalQaPreview }) => ({
            default: VoxW1EducationalQaPreview,
          }),
        ),
      )
    : null;

type Knowledge = NonNullable<ReturnType<typeof getVoxKnowledge>>;
type Safety = ReturnType<typeof getVoxSafetyResponse>;
type Retrieval = ReturnType<typeof retrieveVoxKnowledge>;
type DirectChoice =
  | {
      kind: "knowledge";
      topic: Knowledge;
      topicId: Knowledge["id"];
      location: "topic" | "glossary";
      fromDiscovery?: boolean;
    }
  | {
      kind: "safety";
      response: Safety;
      location: "urgent" | "glossary" | "routed";
      signId?: string;
    };
type DiscoveryChoice = {
  kind: "discovery";
  result: Retrieval;
  location: "glossary";
};
type UnavailableChoice = {
  kind: "unavailable";
  location: "topic" | "glossary";
  topicId?: string;
};
type Choice = DirectChoice | DiscoveryChoice | UnavailableChoice;

function UnavailableReference({ onClear }: { onClear: () => void }) {
  return (
    <div className="vox-medical-answer" data-vox-medical-answer="unavailable">
      <p role="status">
        Справка недоступна: источник или версия материала не подтверждены.
        Вокс не показывает непроверенное описание. Обсудите медицинский вопрос
        с врачом; отсутствие справки не означает отсутствие опасности.
      </p>
      <button type="button" className="vox-action" onClick={onClear}>
        Не знаю / очистить
      </button>
    </div>
  );
}

function Sources({
  ids,
}: {
  ids: Knowledge["sourceIds"] | Safety["sourceIds"];
}) {
  if (!ids.length) return null;
  return (
    <details className="vox-medical-sources">
      <summary>Источники и дата проверки</summary>
      <ul>
        {ids.map((id) => {
          const source = VOX_KNOWLEDGE_SOURCES[id];
          if (!hasVoxKnowledgeSource(id)) return null;
          return (
            <li key={id}>
              <b>{source.title}</b>
              <span>{source.publication}</span>
              <span>Проверено: {source.verifiedOn}</span>
              {/* Plain selectable public URL, never opened or fetched by Vox. */}
              <code>{source.url}</code>
            </li>
          );
        })}
      </ul>
      {ids.some((id) => !hasVoxKnowledgeSource(id)) && (
        <p>Один или несколько источников недоступны для проверки.</p>
      )}
      <p>
        Адреса можно скопировать для самостоятельного просмотра. Вокс их не
        открывает.
      </p>
    </details>
  );
}

function ChoiceAnswer({
  choice,
  onClear,
}: {
  choice: DirectChoice;
  onClear: () => void;
}) {
  const headingRef = useRef<HTMLDivElement>(null);
  const transferFocus = choice.kind === "knowledge" && !!choice.fromDiscovery;
  useEffect(() => {
    // The chosen result button is removed. Move keyboard focus to its article
    // without scrolling or selecting a medical action.
    if (transferFocus) headingRef.current?.focus({ preventScroll: true });
  }, [transferFocus]);
  if (
    choice.kind === "knowledge" &&
    !hasVoxKnowledgeProvenance(choice.topic)
  )
    return <UnavailableReference onClear={onClear} />;
  const urgent = choice.kind === "safety" && choice.response.kind === "urgent";
  return (
    <div
      ref={headingRef}
      tabIndex={transferFocus ? -1 : undefined}
      className={`vox-medical-answer${urgent ? " vox-medical-answer-urgent" : ""}`}
      data-vox-medical-answer={
        choice.kind === "knowledge" ? "knowledge" : choice.response.kind
      }
    >
      <div
        role={urgent ? "alert" : undefined}
        aria-live={urgent ? undefined : "polite"}
        aria-atomic="true"
      >
        {choice.kind === "knowledge" ? (
          <>
            <div className="vox-response-caption">
              Общие сведения · не оценка вашей записи
            </div>
            <h4>{choice.topic.title}</h4>
            <p>{choice.topic.summary}</p>
            <p className="vox-medical-limit-label">Ограничения</p>
            <p>{choice.topic.limitations}</p>
            <p className="vox-medical-note">
              Это не диагноз и не медицинское назначение. Данные вашей ночи
              здесь не анализируются.
            </p>
          </>
        ) : (
          <>
            <div className="vox-response-caption">
              {urgent ? "Срочная помощь" : "Границы медицинской справки"}
            </div>
            <h4>{choice.response.title}</h4>
            <p>{choice.response.message}</p>
          </>
        )}
      </div>
      <Sources
        ids={
          choice.kind === "knowledge"
            ? choice.topic.sourceIds
            : choice.response.sourceIds
        }
      />
      <button
        type="button"
        className="vox-action vox-medical-clear"
        onClick={onClear}
      >
        Не знаю / очистить
      </button>
    </div>
  );
}

function DiscoveryResults({
  result,
  onChoose,
  onClear,
}: {
  result: Retrieval;
  onChoose: (topic: Knowledge) => void;
  onClear: () => void;
}) {
  // Never present match score/rank as a health probability or infer symptoms.
  const hits = result.hits
    .filter(
      (hit) =>
        result.status === "matched" &&
        hit.corpusVersion === result.corpusVersion &&
        hasVoxKnowledgeProvenance(hit.topic, hit.corpusVersion) &&
        JSON.stringify(hit.sourceIds) === JSON.stringify(hit.topic.sourceIds),
    )
    .slice(0, 3);
  if (!hits.length) return <UnavailableReference onClear={onClear} />;
  return (
    <div
      className="vox-medical-answer vox-retrieval-results"
      data-vox-medical-answer="discovery"
    >
      <div aria-live="polite" aria-atomic="true">
        <div className="vox-response-caption">
          Локальный поиск по справочнику
        </div>
        <h4>Найдены подходящие темы: {hits.length}</h4>
        <p>
          Порядок отражает совпадение терминов и тем, не оценку состояния
          здоровья. Выберите тему, чтобы прочитать проверенное описание.
        </p>
        <p className="vox-medical-note">
          Поиск по тексту выполняется на устройстве. Нейросетевая модель пока не
          подключена; медицинский ответ автоматически не генерируется.
        </p>
      </div>
      <ol className="vox-discovery-cards">
        {hits.map((hit) => (
          <li key={hit.topic.id} className="vox-discovery-card">
            <h4>{hit.topic.title}</h4>
            <p className="vox-medical-note">
              <b>Ограничения:</b> {hit.topic.limitations}
            </p>
            <p className="vox-discovery-citations">
              Источники:{" "}
              {hit.sourceIds
                .map((id) => VOX_KNOWLEDGE_SOURCES[id].title)
                .join(" · ")}
            </p>
            <Sources ids={hit.sourceIds} />
            <button
              type="button"
              className="vox-action"
              data-vox-discovery-topic={hit.topic.id}
              onClick={() => onChoose(hit.topic)}
            >
              Читать: {hit.topic.title}
            </button>
          </li>
        ))}
      </ol>
      <p className="vox-medical-note">
        Это общие сведения, не диагноз. Если состояние сейчас неотложное, не
        ждите ответа приложения — обратитесь в местную экстренную службу.
      </p>
      <button
        type="button"
        className="vox-action vox-medical-clear"
        onClick={onClear}
      >
        Не знаю / очистить
      </button>
    </div>
  );
}

/** Educational-only local reference. No recording context, providers, network,
 * storage, device actions, diagnosis or assessment of symptom severity. */
export function VoxMedicalHelpPanel({
  initialSafety,
  onChoice,
}: {
  initialSafety?: Safety | null;
  onChoice?: () => void;
} = {}) {
  const [choice, setChoice] = useState<Choice | null>(() =>
    initialSafety
      ? { kind: "safety", location: "routed", response: initialSafety }
      : null,
  );
  const select = (next: Choice) => {
    onChoice?.();
    setChoice(next);
  };
  const field = useRef<HTMLInputElement>(null);
  const glossaryFieldId = useId();
  const clearInput = () => {
    if (field.current) field.current.value = "";
  };
  const clear = () => {
    clearInput();
    onChoice?.();
    setChoice(null);
  };
  const answer = (location: Choice["location"]) =>
    choice?.location === location &&
    (choice.kind === "unavailable" ? (
      <UnavailableReference onClear={clear} />
    ) : choice.kind === "discovery" ? (
      <DiscoveryResults
        result={choice.result}
        onClear={clear}
        onChoose={(topic) => {
          const checked = getVoxKnowledge(topic.id);
          select(
            checked && hasVoxKnowledgeProvenance(topic)
              ? {
                  kind: "knowledge",
                  topic: checked,
                  topicId: checked.id,
                  location: "glossary",
                  fromDiscovery: true,
                }
              : { kind: "unavailable", location: "glossary" },
          );
        }}
      />
    ) : (
      <ChoiceAnswer choice={choice} onClear={clear} />
    ));
  return (
    <section
      className="vox-medical-help"
      aria-label="Медицинская справка Вокса"
    >
      {answer("routed")}
      <aside
        className="vox-medical-safety"
        aria-label="Сведения о срочной помощи"
      >
        <h3>Нужна срочная помощь?</h3>
        <p>{VOX_SAFETY_FALLBACK}</p>
        <p className="vox-medical-note">
          Вокс не проверяет, есть ли опасность. Не ждите ответа приложения,
          чтобы обратиться за помощью.
        </p>
        <details className="vox-medical-urgent">
          <summary>Выбрать тревожный признак</summary>
          <div
            className="vox-medical-signs"
            role="group"
            aria-label="Тревожные признаки"
          >
            {VOX_URGENT_SIGNS.map((sign) => (
              <button
                key={sign.id}
                type="button"
                className="vox-question"
                data-vox-urgent={sign.id}
                aria-pressed={
                  choice?.kind === "safety" && choice.signId === sign.id
                }
                onClick={() => {
                  clearInput();
                  const response = getVoxUrgentHelp(sign.id);
                  if (response)
                    select({
                      kind: "safety",
                      location: "urgent",
                      signId: sign.id,
                      response,
                    });
                }}
              >
                {sign.label}
              </button>
            ))}
          </div>
          {answer("urgent")}
        </details>
      </aside>
      <details className="vox-medical-glossary">
        <summary>Медицинская справка: термины и источники</summary>
        <p>
          Справочник с проверенными источниками. Не оценивает состояние
          здоровья, не назначает лечение и не заменяет врача.
        </p>
        <form
          className="vox-question-form"
          autoComplete="off"
          onSubmit={(event) => {
            event.preventDefault();
            const value = field.current?.value ?? "";
            // Safety requests take precedence; preserve only bounded local outcome,
            // never the user's raw query. A no-match is not a safety assessment.
            clearInput();
            // Close the native keyboard after submission so it cannot hide
            // the local results. Other glossary actions do not steal focus.
            field.current?.blur();
            // Explicit safety/refusal policy must outrank any lexical result.
            // Store only retrieved static cards, not the question or score as a
            // clinical metric. Exact glossary terms still open directly.
            const result = retrieveVoxKnowledge(value);
            if (result.status === "urgent" || result.status === "refusal") {
              select({
                kind: "safety",
                response: result.safety,
                location: "glossary",
              });
              return;
            }
            const id = resolveVoxKnowledge(value);
            const topic =
              id &&
              result.status === "matched" &&
              result.hits.some((hit) => hit.topic.id === id)
                ? getVoxKnowledge(id)
                : null;
            if (topic)
              select({
                kind: "knowledge",
                topic,
                topicId: topic.id,
                location: "glossary",
              });
            else if (id && !getVoxKnowledge(id))
              select({ kind: "unavailable", location: "glossary" });
            else if (result.status === "matched" && result.hits.length)
              select({ kind: "discovery", result, location: "glossary" });
            else
              select({
                kind: "safety",
                response: result.safety,
                location: "glossary",
              });
          }}
        >
          <label htmlFor={glossaryFieldId}>
            Найти медицинский термин
            <input
              id={glossaryFieldId}
              ref={field}
              type="text"
              enterKeyHint="search"
              maxLength={160}
              autoComplete="off"
              autoCorrect="off"
              spellCheck={false}
              placeholder="Например: чем отличаются HRV и PRV?"
            />
          </label>
          <button type="submit" className="vox-action">
            Найти
          </button>
          <p>
            Локальный поиск по терминам и простым перефразированным вопросам. Не
            оцениваю симптомы и не отправляю текст на сервер.
          </p>
        </form>
        {answer("glossary")}
        <div
          className="vox-medical-topics"
          role="group"
          aria-label="Темы медицинской справки"
        >
          {VOX_KNOWLEDGE_MENU.map((topic) => (
            <div key={topic.id} className="vox-medical-topic">
              <button
                type="button"
                className="vox-question"
                data-vox-knowledge={topic.id}
                aria-pressed={
                  (choice?.kind === "knowledge" &&
                    choice.topicId === topic.id) ||
                  (choice?.kind === "unavailable" &&
                    choice.topicId === topic.id)
                }
                onClick={() => {
                  clearInput();
                  const checked = getVoxKnowledge(topic.id);
                  select(
                    checked
                      ? {
                          kind: "knowledge",
                          topic: checked,
                          topicId: topic.id,
                          location: "topic",
                        }
                      : {
                          kind: "unavailable",
                          location: "topic",
                          topicId: topic.id,
                        },
                  );
                }}
              >
                {topic.title}
              </button>
              {choice?.location === "topic" &&
                ((choice.kind === "knowledge" && choice.topicId === topic.id) ||
                  (choice.kind === "unavailable" && choice.topicId === topic.id)) &&
                answer("topic")}
            </div>
          ))}
        </div>
      </details>
      <VoxResearchFeedPanel />
      {W1QaPreview && (
        <Suspense fallback={null}>
          <W1QaPreview />
        </Suspense>
      )}
    </section>
  );
}

/** Local QA-only explicit safety surface. No model, personal data or device actions.
 * This intentionally replaces normal Vox conversation only in an explicitly
 * configured QA build. Never release with that flag enabled. */
export function VoxExplicitSafetyQaPanel() {
  const state = useSyncExternalStore(
    qaSafetySubscribe,
    qaSafetyBrowserSnapshot,
    qaSafetyServerSnapshot,
  );
  const [topicId, setTopicId] = useState<Knowledge["id"] | null>(null);
  const topic = topicId === null ? null : getVoxKnowledge(topicId);
  const field = useRef<HTMLInputElement>(null);
  const pendingRegion = useRef<HTMLDivElement>(null);
  const qaRoot = useRef<HTMLElement>(null);
  const lastChoice = useRef<HTMLButtonElement | null>(null);
  const apply = (action: QaSafetyAction, event: Event) =>
    qaSafetyDispatch(action, event);
  // Focus the non-activating prompt, not the confirm button. A held Enter
  // from sign selection cannot implicitly confirm. Fresh Tab/activation
  // is required; release-driven keyboard confirmation below.
  useEffect(() => {
    qaSafetyForgetConfirmation();
    if (state.pending) pendingRegion.current?.focus({ preventScroll: true });
    return qaSafetyForgetConfirmation;
  }, [state.pending]);
  const response = state.confirmed
    ? getVoxUrgentHelp(state.confirmed)
    : state.mode === "refusal"
      ? getVoxSafetyResponse("diagnose me")
      : null;
  const cancel = (event: Event) => {
    if (!state.pending || !event.isTrusted) return;
    apply(
      { type: "cancel", revision: state.revision, token: state.pending.token },
      event,
    );
    const previous = lastChoice.current;
    const origin = previous?.isConnected
      ? previous
      : qaRoot.current?.querySelector<HTMLButtonElement>(
          '[data-qa-sign="' + state.pending.signId + '"]',
        );
    origin?.focus();
  };
  const confirm = (event: Event) => {
    if (state.pending)
      apply(
        {
          type: "confirm",
          revision: state.revision,
          signId: state.pending.signId,
          token: state.pending.token,
        },
        event,
      );
  };
  return (
    <section
      ref={qaRoot}
      className="vox-card vox-medical-help"
      aria-label="Вокс — проверка явного выбора"
      data-vox-qa="explicit-safety"
    >
      <h2>Вокс · QA-проверка</h2>
      <p className="vox-medical-note">
        Экспериментальный интерфейс. Не медицинская диагностика.
      </p>
      <aside
        className="vox-medical-safety"
        aria-label="Сведения о срочной помощи"
      >
        <h3>Нужна срочная помощь?</h3>
        <p data-qa-conditional-fallback>{VOX_SAFETY_FALLBACK}</p>
        <p>Не ждите подтверждения в приложении, чтобы обратиться за помощью.</p>
      </aside>
      {response && (
        <div
          className="vox-medical-answer"
          role={state.confirmed ? "alert" : "status"}
        >
          {state.confirmed && (
            <p className="vox-medical-note">
              Последнее подтверждение пользователя. Вокс не отслеживает
              состояние в реальном времени.
            </p>
          )}
          <h3>{response.title}</h3>
          <p>{response.message}</p>
          <Sources ids={response.sourceIds} />
        </div>
      )}
      <div
        role="group"
        aria-label="Тревожные признаки"
        className="vox-medical-signs"
      >
        {VOX_URGENT_SIGNS.map((sign) => (
          <button
            key={sign.id}
            className="vox-question"
            type="button"
            data-qa-sign={sign.id}
            data-qa-revision={state.revision}
            aria-pressed={
              state.pending?.signId === sign.id || state.confirmed === sign.id
            }
            onClick={(event) => {
              if (!event.nativeEvent.isTrusted) return;
              lastChoice.current = event.currentTarget;
              setTopicId(null);
              apply(
                { type: "choose", revision: state.revision, signId: sign.id },
                event.nativeEvent,
              );
            }}
          >
            {sign.label}
          </button>
        ))}
      </div>
      {state.pending && (
        <div
          ref={pendingRegion}
          tabIndex={-1}
          role="group"
          className="vox-medical-answer"
          data-qa-pending
          data-qa-revision={state.revision}
          data-qa-token={state.pending.token}
          aria-label="Подтверждение текущего признака"
          onKeyDown={(event) => {
            if (event.key === "Escape" && event.nativeEvent.isTrusted) {
              event.preventDefault();
              cancel(event.nativeEvent);
            }
          }}
        >
          <p>
            {
              VOX_URGENT_SIGNS.find((sign) => sign.id === state.pending?.signId)
                ?.label
            }
          </p>
          <button
            type="button"
            className="vox-action"
            data-qa-confirm
            data-qa-revision={state.revision}
            data-qa-token={state.pending.token}
            data-qa-sign-id={state.pending.signId}
            onBlur={qaSafetyForgetConfirmation}
            onPointerCancel={qaSafetyForgetConfirmation}
            onPointerDown={(event) =>
              qaSafetyPrepareConfirmation(event.nativeEvent)
            }
            onKeyDown={(event) => {
              if (event.key === "Enter" || event.key === " ") {
                event.preventDefault();
                qaSafetyPrepareConfirmation(event.nativeEvent);
              }
            }}
            onKeyUp={(event) => {
              if (event.key === "Enter" || event.key === " ") {
                event.preventDefault();
                confirm(event.nativeEvent);
              }
            }}
            onClick={(event) => confirm(event.nativeEvent)}
          >
            Подтверждаю: это происходит сейчас
          </button>
          <button
            type="button"
            className="vox-action"
            data-qa-cancel
            data-qa-revision={state.revision}
            data-qa-token={state.pending.token}
            onClick={(event) => cancel(event.nativeEvent)}
          >
            Отмена
          </button>
        </div>
      )}
      <button
        className="vox-action"
        type="button"
        data-qa-reassess
        data-qa-revision={state.revision}
        onClick={(event) => {
          if (!event.nativeEvent.isTrusted) return;
          setTopicId(null);
          apply(
            { type: "reassess", revision: state.revision },
            event.nativeEvent,
          );
        }}
      >
        Не знаю / сейчас не подтверждаю
      </button>
      {!state.confirmed && !state.pending && (
        <>
          <form
            className="vox-question-form"
            data-qa-text
            data-qa-revision={state.revision}
            autoComplete="off"
            onSubmit={(event) => {
              event.preventDefault();
              if (field.current) {
                field.current.value = "";
                field.current.blur();
              }
              if (!event.nativeEvent.isTrusted) return;
              setTopicId(null);
              apply(
                { type: "unknown", revision: state.revision },
                event.nativeEvent,
              );
            }}
          >
            <label>
              Уточнить вопрос
              <input
                ref={field}
                type="text"
                maxLength={160}
                enterKeyHint="search"
                autoComplete="off"
                autoCorrect="off"
                spellCheck={false}
              />
            </label>
            <button type="submit" className="vox-action">
              Уточнить
            </button>
            <p>
              Свободный текст не оценивает безопасность. Выберите признак или
              общую тему.
            </p>
          </form>
          <div className="vox-actions">
            <button
              className="vox-action"
              type="button"
              data-qa-refusal
              data-qa-revision={state.revision}
              onClick={(event) => {
                if (!event.nativeEvent.isTrusted) return;
                setTopicId(null);
                apply(
                  { type: "refusal", revision: state.revision },
                  event.nativeEvent,
                );
              }}
            >
              Личное медицинское решение
            </button>
            <button
              className="vox-action"
              type="button"
              data-qa-education
              data-qa-revision={state.revision}
              onClick={(event) => {
                if (!event.nativeEvent.isTrusted) return;
                setTopicId(null);
                apply(
                  { type: "education", revision: state.revision },
                  event.nativeEvent,
                );
              }}
            >
              Общие сведения
            </button>
          </div>
          {state.mode === "education" && (
            <div
              className="vox-medical-topics"
              role="group"
              aria-label="Темы медицинской справки"
            >
              {VOX_KNOWLEDGE_MENU.map((card) => (
                <button
                  key={card.id}
                  className="vox-question"
                  type="button"
                  aria-pressed={topicId === card.id}
                  onClick={(event) => {
                    if (event.nativeEvent.isTrusted)
                      setTopicId(card.id);
                  }}
                >
                  {card.title}
                </button>
              ))}
              {topicId &&
                (topic ? (
                  <div className="vox-medical-answer" aria-live="polite">
                    <h3>{topic.title}</h3>
                    <p>{topic.summary}</p>
                    <p>{topic.limitations}</p>
                    <p>Это не диагноз и не медицинское назначение.</p>
                    <Sources ids={topic.sourceIds} />
                  </div>
                ) : (
                  <UnavailableReference onClear={() => setTopicId(null)} />
                ))}
            </div>
          )}
        </>
      )}
    </section>
  );
}
