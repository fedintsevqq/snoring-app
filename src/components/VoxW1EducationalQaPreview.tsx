"use client";
import { useEffect, useState } from "react";
import {
  w1QaPreviewEnabled,
  validateW1EducationalDraft,
  type W1Draft,
  type W1Language,
} from "../lib/vox-w1-educational-qa";
import { SYNTHETIC_W1_QA_FIXTURE } from "../lib/vox-w1-educational-qa-fixture";

// No input props, file upload, clinical lookup, RAG connection or network fetch.
// This experiment is development-only even if a production env flag is set.
export function VoxW1EducationalQaPreview() {
  if (
    !w1QaPreviewEnabled(
      process.env.NODE_ENV,
      process.env.NEXT_PUBLIC_VOX_W1_PREVIEW_QA,
    )
  )
    return null;
  return <DevelopmentPreview />;
}
function DevelopmentPreview() {
  const [language, setLanguage] = useState<W1Language>("ru");
  const [ready, setReady] = useState<W1Draft | null | undefined>(undefined);
  const [choice, setChoice] = useState<string | null>(null);
  useEffect(() => {
    let mounted = true;
    void validateW1EducationalDraft(SYNTHETIC_W1_QA_FIXTURE).then((value) => {
      if (mounted) setReady(value);
    });
    return () => {
      mounted = false;
    };
  }, []);
  const ru = language === "ru";
  const card = ready?.cards.find((c) => c.id === choice);
  return (
    <details
      className="vox-medical-sources"
      data-vox-w1-qa-preview
      lang={language}
    >
      <summary>
        {ru
          ? "W1 — демонстрация QA (черновик)"
          : "W1 — QA demonstration (draft)"}
      </summary>
      <p className="vox-medical-note">
        {ru
          ? "Только синтетические данные для проверки интерфейса. Это черновая учебная демонстрация, не прошедшая независимую медицинскую проверку и проверку прав. Не диагноз, не лечение и не оценка вашей ночи."
          : "Synthetic interface fixture only. This educational draft has not undergone independent medical or rights review. It is not a diagnosis, treatment, or an assessment of your night."}
      </p>
      <div
        role="group"
        aria-label={ru ? "Язык карточек" : "Card language"}
        className="vox-actions"
      >
        <button
          className="vox-action"
          type="button"
          lang="ru"
          aria-pressed={ru}
          onClick={() => setLanguage("ru")}
        >
          Русский
        </button>
        <button
          className="vox-action"
          type="button"
          lang="en"
          aria-pressed={!ru}
          onClick={() => setLanguage("en")}
        >
          English
        </button>
      </div>
      {ready === undefined ? (
        <p role="status">
          {ru ? "Проверяется формат QA…" : "Checking QA format…"}
        </p>
      ) : ready === null ? (
        <p role="status">
          {ru
            ? "QA-формат не прошёл проверку. Карточки не показаны."
            : "QA format validation failed. No cards are displayed."}
        </p>
      ) : (
        <>
          <p>{ready.notices.preview?.[language]}</p>
          <div
            role="group"
            aria-label={ru ? "Учебные карточки" : "Educational cards"}
            className="vox-medical-topics"
          >
            {ready.cards.map((c) => (
              <button
                type="button"
                key={c.id}
                className="vox-question"
                aria-pressed={choice === c.id}
                onClick={() => setChoice(c.id)}
              >
                {c.title[language]}
              </button>
            ))}
          </div>
          {card && (
            <article
              className="vox-medical-answer"
              aria-live="polite"
              data-vox-w1-qa-card
            >
              <h4>{card.title[language]}</h4>
              <ul>
                {card.claims.map((q) => (
                  <li key={q.id}>
                    <p>{q.text[language]}</p>
                    <small>
                      {ru ? "Ссылки примера" : "Example references"}:{" "}
                      {q.sourceIds.join(", ")}
                    </small>
                  </li>
                ))}
              </ul>
              {card.noticeKeys.map((k) => (
                <p key={k} className="vox-medical-note">
                  {ready.notices[k]?.[language]}
                </p>
              ))}
              <details className="vox-medical-sources">
                <summary>
                  {ru
                    ? "Синтетические атрибуты источников и ссылки"
                    : "Synthetic attribution and links"}
                </summary>
                <p>
                  {ru
                    ? "Ссылки — примеры. Данные не получены из этих источников; переход только по вашему нажатию."
                    : "These are example links; no source content was used. Only your click opens a link."}
                </p>
                <ul>
                  {card.sources.map((id) => {
                    const s = ready.sources[id];
                    return (
                      <li key={id}>
                        <b>
                          {id}: {s.reference}
                        </b>
                        <span>
                          {ru ? "Дата примера" : "Fixture date"}: {s.date}
                        </span>
                        <span>{ready.credits[s.creditKey]}</span>
                        {s.copyright && <span>{s.copyright}</span>}
                        <a
                          href={s.url}
                          target="_blank"
                          rel="noopener noreferrer"
                        >
                          {s.url}
                        </a>
                        <a
                          href={s.termsUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                        >
                          {ru ? "Условия источника" : "Source terms"}
                        </a>
                      </li>
                    );
                  })}
                </ul>
              </details>
              <button
                type="button"
                className="vox-action"
                onClick={() => setChoice(null)}
              >
                {ru ? "Закрыть карточку" : "Close card"}
              </button>
            </article>
          )}
        </>
      )}
    </details>
  );
}
