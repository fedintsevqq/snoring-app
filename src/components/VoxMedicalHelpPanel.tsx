"use client";
import { useEffect, useRef, useState } from "react";
import { retrieveVoxKnowledge } from "@/lib/vox-retrieval";
import { VoxResearchFeedPanel } from "./VoxResearchFeedPanel";
import {
  getVoxKnowledge,
  resolveVoxKnowledge,
  VOX_KNOWLEDGE_SOURCES,
  VOX_KNOWLEDGE_TOPICS,
} from "@/lib/vox-knowledge";
import {
  getVoxSafetyResponse,
  getVoxUrgentHelp,
  VOX_SAFETY_FALLBACK,
  VOX_URGENT_SIGNS,
} from "@/lib/vox-safety";

type Knowledge = NonNullable<ReturnType<typeof getVoxKnowledge>>;
type Safety = ReturnType<typeof getVoxSafetyResponse>;
type Retrieval = ReturnType<typeof retrieveVoxKnowledge>;
type DirectChoice =
  | {
      kind: "knowledge";
      topic: Knowledge;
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
type Choice = DirectChoice | DiscoveryChoice;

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
          if (!source) return null;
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
  const hits = result.hits.slice(0, 3);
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
    (choice.kind === "discovery" ? (
      <DiscoveryResults
        result={choice.result}
        onClear={clear}
        onChoose={(topic) =>
          select({
            kind: "knowledge",
            topic,
            location: "glossary",
            fromDiscovery: true,
          })
        }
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
            const topic = id ? getVoxKnowledge(id) : null;
            if (topic)
              select({ kind: "knowledge", topic, location: "glossary" });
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
          <label>
            Найти медицинский термин
            <input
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
          {VOX_KNOWLEDGE_TOPICS.map((topic) => (
            <div key={topic.id} className="vox-medical-topic">
              <button
                type="button"
                className="vox-question"
                data-vox-knowledge={topic.id}
                aria-pressed={
                  choice?.kind === "knowledge" && choice.topic.id === topic.id
                }
                onClick={() => {
                  clearInput();
                  select({ kind: "knowledge", topic, location: "topic" });
                }}
              >
                {topic.title}
              </button>
              {choice?.kind === "knowledge" &&
                choice.location === "topic" &&
                choice.topic.id === topic.id && (
                  <ChoiceAnswer choice={choice} onClear={clear} />
                )}
            </div>
          ))}
        </div>
      </details>
      <VoxResearchFeedPanel />
    </section>
  );
}
