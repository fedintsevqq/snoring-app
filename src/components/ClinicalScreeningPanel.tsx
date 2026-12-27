"use client";

import { useMemo } from "react";
import {
  buildClinicalSummary,
  CLINICAL_SCREENING_QUESTIONS,
  CLINICAL_SCREENING_SOURCE,
  type ClinicalScreeningAnswers,
  type ClinicalSection,
} from "@/lib/clinical-screening";
import type { NightJournal, Recording } from "@/lib/recordings";
import { Disclosure } from "./Disclosure";

export type ClinicalScreeningPanelProps = {
  answers: ClinicalScreeningAnswers;
  onChange: (answers: ClinicalScreeningAnswers) => void;
  night: Recording;
  journal?: NightJournal;
};

function Facts({ section }: { section: ClinicalSection }) {
  return (
    <Disclosure title={section.heading}>
      <dl style={{ margin: 0, overflowWrap: "anywhere" }}>
        {section.rows.map(({ label, value }) => (
          <div
            key={label}
            style={{ padding: "8px 0", borderBottom: "1px solid #39465f" }}
          >
            <dt style={{ fontWeight: 650, fontSize: 13, color: "#edf1ff" }}>
              {label}
            </dt>
            <dd style={{ margin: "3px 0 0", fontSize: 13, lineHeight: 1.6 }}>
              {value}
            </dd>
          </div>
        ))}
      </dl>
    </Disclosure>
  );
}

/** Controlled, explicit self-report. No question is derived from audio, BP or journal. */
export function ClinicalScreeningPanel({
  answers,
  onChange,
  night,
  journal,
}: ClinicalScreeningPanelProps) {
  const summary = useMemo(
    () => buildClinicalSummary({ answers, recording: night, journal }),
    [answers, night, journal],
  );
  const answered = CLINICAL_SCREENING_QUESTIONS.some(
    ({ key }) => typeof answers[key] === "boolean",
  );
  const change = (key: keyof ClinicalScreeningAnswers, value: string) => {
    const next = { ...answers };
    if (value === "yes") next[key] = true;
    else if (value === "no") next[key] = false;
    else delete next[key];
    onChange(next);
  };
  return (
    <section
      className="wearable-correlation"
      aria-label="Скрининг нарушений дыхания во сне"
      style={{ minWidth: 0, overflowWrap: "anywhere" }}
    >
      <h3 style={{ fontSize: 16 }}>Скрининг нарушений дыхания во сне</h3>
      <p style={{ fontSize: 13 }}>
        Ответьте о себе, а не о партнёре. Можно оставить неизвестные ответы. Это
        сводка для обсуждения с врачом, а не диагностический тест.
      </p>
      <div
        role="status"
        aria-live="polite"
        style={{
          padding: 12,
          margin: "10px 0",
          background: "#182238",
          border: "1px solid #455475",
          borderRadius: 12,
        }}
      >
        <h4 style={{ fontSize: 15, margin: "0 0 6px", color: "#edf1ff" }}>
          {summary.heading}
        </h4>
        <p
          style={{ fontSize: 13, lineHeight: 1.6, margin: 0, color: "#d3ddf2" }}
        >
          {summary.guidance}
        </p>
      </div>
      <p style={{ fontSize: 13 }}>
        Отсутствие отметок не исключает апноэ. Отрицательные ответы также не
        исключают его; решение об обследовании принимает врач.
      </p>
      <Disclosure title="Ответить на вопросы">
        <fieldset
          className="journal-fields"
          style={{ border: 0, padding: 0, margin: 0, minWidth: 0 }}
        >
          <legend style={{ fontSize: 13, padding: 0, marginBottom: 8 }}>
            Ответы (со слов пользователя)
          </legend>
          {CLINICAL_SCREENING_QUESTIONS.map(({ key, label }) => (
            <label
              key={key}
              style={{
                fontSize: 14,
                lineHeight: 1.5,
                color: "#edf1ff",
                minWidth: 0,
              }}
            >
              {label}
              <select
                value={
                  answers[key] === true
                    ? "yes"
                    : answers[key] === false
                      ? "no"
                      : "unknown"
                }
                onChange={(event) => change(key, event.target.value)}
                style={{
                  minHeight: 44,
                  height: "auto",
                  width: "100%",
                  minWidth: 0,
                  fontSize: 16,
                }}
              >
                <option value="unknown">Не знаю / не указано</option>
                <option value="yes">Да</option>
                <option value="no">Нет</option>
              </select>
            </label>
          ))}
        </fieldset>
        <button
          type="button"
          className="button-secondary small"
          disabled={!answered}
          onClick={() => onChange({})}
          style={{ minHeight: 44, marginTop: 16 }}
        >
          Очистить ответы
        </button>
        <p style={{ fontSize: 12, lineHeight: 1.6 }}>
          Ответы используются в текущем окне и не сохраняются в дневник. Текущие
          ответы включаются в печатную сводку для сомнолога и кардиолога, если
          Вы её подготовите.
        </p>
      </Disclosure>
      <Facts section={summary.somnologist} />
      <Facts section={summary.cardiologist} />
      <Disclosure title="Достоверность, ограничения и источник">
        <ul style={{ fontSize: 13 }}>
          {summary.limitations.map((item) => (
            <li key={item}>{item}</li>
          ))}
        </ul>
        <p style={{ fontSize: 13, lineHeight: 1.6 }}>{summary.privacy}</p>
      </Disclosure>
      <small style={{ fontSize: 12 }}>
        Клинический источник: {CLINICAL_SCREENING_SOURCE.title}; DOI:{" "}
        {CLINICAL_SCREENING_SOURCE.doi}.
      </small>
    </section>
  );
}
