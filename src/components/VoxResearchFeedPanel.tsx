"use client";
import { useEffect, useRef, useState } from "react";
import {
  fetchPublicResearchFeed,
  parsePublicResearchFeed,
  publicResearchFreshness,
  PUBLIC_RESEARCH_FEED_MAX_BYTES,
  PUBLIC_RESEARCH_TOPICS,
  type PublicResearchFeed,
  type PublicResearchRecord,
  type PublicResearchTopic,
} from "@/lib/vox-public-research-feed";

const sourceLabel = { pubmed: "PubMed", "europe-pmc": "Europe PMC" } as const;
const classLabel: Record<PublicResearchRecord["evidenceClass"], string> = {
  preprint: "Препринт — рецензирование не подтверждено",
  "guideline-candidate":
    "Возможная рекомендация (тип из метаданных, не проверено)",
  "systematic-review-candidate":
    "Возможный обзор или метаанализ (не проверено)",
  "trial-candidate": "Возможное исследование (не проверено)",
  "publication-candidate": "Публикация-кандидат (не проверено)",
};
const dateStatus: Record<
  PublicResearchRecord["publicationDateStatus"],
  string
> = {
  "future-reported-date":
    "Дата позже даты выгрузки; публикация не подтверждена",
  "conflicting-reported-dates": "Даты источников расходятся",
  "date-not-exact": "Точная дата публикации неизвестна",
  "reported-date": "Дата сообщена в метаданных, не подтверждена приложением",
};
const retractionLabel: Record<
  PublicResearchRecord["retractionStatus"],
  string
> = {
  flagged:
    "В метаданных есть сигнал возможного отзыва / исключения — требуется проверка",
  "update-review-required":
    "В выгрузке указан сигнал обновления — требуется проверка",
  unknown: "Статус отзыва неизвестен",
  "no-indicator-in-crossref-at-check":
    "По данным выгрузки Crossref не показал сигнал на момент проверки. Это не гарантия отсутствия отзыва",
};
const pageSize = 5;
function dateTime(iso: string) {
  return (
    new Intl.DateTimeFormat("ru-RU", {
      dateStyle: "medium",
      timeStyle: "short",
      timeZone: "UTC",
    }).format(new Date(iso)) + " UTC"
  );
}
function Publication({ row }: { row: PublicResearchRecord }) {
  return (
    <li className="vox-research-row">
      <details>
        <summary>{row.title}</summary>
        <dl>
          <div>
            <dt>Журнал</dt>
            <dd>{row.journal ?? "Не указан"}</dd>
          </div>
          <div>
            <dt>Сообщённая дата</dt>
            <dd>
              {row.published ?? "Не указана"}
              <small>{dateStatus[row.publicationDateStatus]}</small>
            </dd>
          </div>
          <div>
            <dt>Тип публикации</dt>
            <dd>{classLabel[row.evidenceClass]}</dd>
          </div>
          <div>
            <dt>Отзыв или обновление</dt>
            <dd>{retractionLabel[row.retractionStatus]}</dd>
          </div>
          <div>
            <dt>Источники метаданных</dt>
            <dd>{row.sources.map((s) => sourceLabel[s]).join(" · ")}</dd>
          </div>
          <div>
            <dt>Темы</dt>
            <dd>
              {row.topicIds.map((t) => PUBLIC_RESEARCH_TOPICS[t]).join(" · ")}
            </dd>
          </div>
        </dl>
        {row.reportedDates.length > 0 && (
          <p>
            Даты в отдельных источниках:{" "}
            {row.reportedDates
              .map(
                (d) => `${sourceLabel[d.source]} — ${d.date ?? "не уточнена"}`,
              )
              .join("; ")}
            .
          </p>
        )}
        <p>
          Не прошла экспертную проверку. Не используется в медицинских ответах
          Вокса.
        </p>
        <p>
          Публичная ссылка (можно скопировать): <code>{row.referenceUrl}</code>
        </p>
      </details>
    </li>
  );
}

/** Explicit-user-action viewer. Session-only public metadata; never clinical RAG. */
export function VoxResearchFeedPanel() {
  const [loaded, setLoaded] = useState<{
    feed: PublicResearchFeed;
    origin: "file" | "endpoint";
    loadedAt: number;
  } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [topic, setTopic] = useState<PublicResearchTopic | "all">("all");
  const [page, setPage] = useState(0);
  const active = useRef<AbortController | null>(null);
  useEffect(
    () => () => {
      active.current?.abort();
      active.current = null;
    },
    [],
  );
  const begin = () => {
    if (active.current) return null;
    const request = new AbortController();
    active.current = request;
    setBusy(true);
    setError(null);
    return request;
  };
  const finish = (request: AbortController) => {
    if (active.current === request) {
      active.current = null;
      setBusy(false);
    }
  };
  const accept = (
    request: AbortController,
    feed: PublicResearchFeed,
    origin: "file" | "endpoint",
  ) => {
    if (active.current !== request || request.signal.aborted) return;
    setLoaded({ feed, origin, loadedAt: Date.now() });
    setTopic("all");
    setPage(0);
    setError(null);
  };
  const refresh = async () => {
    const request = begin();
    if (!request) return;
    try {
      accept(
        request,
        await fetchPublicResearchFeed(globalThis.fetch, request.signal),
        "endpoint",
      );
    } catch {
      if (active.current === request && !request.signal.aborted)
        setError(
          "Обновление недоступно: файл публикаций не опубликован на этой сборке или не удалось прочитать его. Можно импортировать локальный JSON.",
        );
    } finally {
      finish(request);
    }
  };
  const importFile = async (file: File) => {
    const request = begin();
    if (!request) return;
    try {
      if (file.size <= 0 || file.size > PUBLIC_RESEARCH_FEED_MAX_BYTES)
        throw new Error("size");
      const payload = await file.arrayBuffer();
      if (
        payload.byteLength !== file.size ||
        payload.byteLength > PUBLIC_RESEARCH_FEED_MAX_BYTES
      )
        throw new Error("size");
      const raw = new TextDecoder("utf-8", { fatal: true }).decode(payload);
      accept(request, parsePublicResearchFeed(raw), "file");
    } catch {
      if (active.current === request && !request.signal.aborted)
        setError(
          "Файл не принят: нужен JSON выгрузки публичных метаданных до 256 КБ. Ничего не импортировано.",
        );
    } finally {
      finish(request);
    }
  };
  const clear = () => {
    active.current?.abort();
    active.current = null;
    setBusy(false);
    setLoaded(null);
    setError(null);
    setTopic("all");
    setPage(0);
  };
  const feed = loaded?.feed;
  const freshness =
    loaded && publicResearchFreshness(loaded.feed, loaded.loadedAt);
  const filtered =
    feed?.records.filter(
      (r) => topic === "all" || r.topicIds.includes(topic),
    ) ?? [];
  const pages = Math.max(1, Math.ceil(filtered.length / pageSize));
  const current = Math.min(page, pages - 1);
  return (
    <section
      className="vox-research-feed"
      aria-label="Научные публикации Вокса"
    >
      <details>
        <summary>Научные публикации · публичные метаданные</summary>
        <p>
          Обновляемый перечень по пяти фиксированным темам из PubMed и Europe
          PMC. Метаданные не проверены экспертами, это не рекомендации и не
          источник медицинских ответов Вокса.
        </p>
        <p className="vox-medical-note">
          Обновление только по вашему нажатию: запрос к файлу текущего сайта,
          без дневника, вопросов или иных личных данных. Если файл ещё не
          опубликован, можно импортировать выгрузку JSON.
        </p>
        <div className="vox-research-actions">
          <button
            type="button"
            className="vox-action"
            disabled={busy}
            onClick={() => void refresh()}
          >
            Обновить публикации
          </button>
          <label className="vox-research-import">
            Импортировать JSON публикаций
            <input
              type="file"
              accept=".json,application/json"
              disabled={busy}
              onChange={(event) => {
                const file = event.currentTarget.files?.[0];
                event.currentTarget.value = "";
                if (file) void importFile(file);
              }}
            />
          </label>
          {(loaded || busy || error) && (
            <button type="button" className="vox-action" onClick={clear}>
              Очистить список
            </button>
          )}
        </div>
        <p className="vox-medical-note">
          Только в памяти до закрытия Вокса или перезапуска приложения.
        </p>
        <p role="status" aria-live="polite">
          {busy
            ? "Читаем публичные метаданные…"
            : error
              ? `${error}${loaded ? " Предыдущий список оставлен без изменений." : ""}`
              : loaded
                ? `Загружено записей: ${loaded.feed.records.length}.`
                : "Публикации пока не загружены."}
        </p>
        {feed && loaded && freshness && (
          <>
            <div className="vox-research-metadata">
              <p>
                <b>Выгрузка:</b> {dateTime(feed.generatedAt)} ·{" "}
                {loaded.origin === "file"
                  ? "локальный JSON"
                  : "файл текущего сайта"}
                .
              </p>
              <p>
                {freshness.state === "future"
                  ? "Время выгрузки позже часов устройства; свежесть неизвестна."
                  : freshness.ageHours === null
                    ? "Свежесть неизвестна."
                    : `На момент загрузки: ${freshness.ageHours} ч назад. ${freshness.state === "stale" ? "Старше целевых 24 часов." : "В пределах целевых 24 часов, не гарантия полноты."}`}
              </p>
              <p>
                <b>
                  {feed.complete
                    ? "По выгрузке все фиксированные источники отчитались"
                    : "Неполная выгрузка: часть тем или источников не подтверждена"}
                  .
                </b>{" "}
                Доступность не означает полноту исследований.
              </p>
              <details>
                <summary>Отчёт источников</summary>
                <ul>
                  {Object.entries(PUBLIC_RESEARCH_TOPICS).map(([id, label]) => (
                    <li key={id}>
                      {label}:{" "}
                      {(["pubmed", "europe-pmc"] as const)
                        .map(
                          (s) =>
                            `${sourceLabel[s]} — ${feed.sourceChecks.find((c) => c.topicId === id && c.source === s)?.status === "ok" ? "сообщил результат" : feed.sourceChecks.some((c) => c.topicId === id && c.source === s) ? "недоступен" : "не проверен"}`,
                        )
                        .join(" · ")}
                    </li>
                  ))}
                </ul>
              </details>
            </div>
            <label className="vox-research-filter">
              Тема публикаций
              <select
                value={topic}
                onChange={(event) => {
                  const value = event.target.value;
                  if (
                    value === "all" ||
                    Object.prototype.hasOwnProperty.call(
                      PUBLIC_RESEARCH_TOPICS,
                      value,
                    )
                  ) {
                    setTopic(value as PublicResearchTopic | "all");
                    setPage(0);
                  }
                }}
              >
                <option value="all">Все темы</option>
                {Object.entries(PUBLIC_RESEARCH_TOPICS).map(([key, label]) => (
                  <option key={key} value={key}>
                    {label}
                  </option>
                ))}
              </select>
            </label>
            <p>
              Найдено: {filtered.length}. Порядок в выгрузке, не рейтинг
              доказательности.
            </p>
            <ul className="vox-research-list">
              {filtered
                .slice(current * pageSize, (current + 1) * pageSize)
                .map((row) => (
                  <Publication key={row.pmid ?? row.doi!} row={row} />
                ))}
            </ul>
            {filtered.length === 0 && (
              <p>
                Нет метаданных по этой теме; это не подтверждает отсутствие
                исследований.
              </p>
            )}
            {pages > 1 && (
              <div
                className="vox-research-actions"
                aria-label="Страницы публикаций"
              >
                <button
                  type="button"
                  className="vox-action"
                  disabled={current === 0}
                  onClick={() => setPage(current - 1)}
                >
                  Назад
                </button>
                <span aria-live="polite">
                  Страница {current + 1} из {pages}
                </span>
                <button
                  type="button"
                  className="vox-action"
                  disabled={current + 1 >= pages}
                  onClick={() => setPage(current + 1)}
                >
                  Далее
                </button>
              </div>
            )}
          </>
        )}
      </details>
    </section>
  );
}
