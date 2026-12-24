"use client";

import { useMemo, useState } from "react";
import {
  BarChart3,
  BookOpen,
  ChevronRight,
  Download,
  Moon,
  Play,
  Sparkles,
} from "lucide-react";
import type { MorningCheckIn, NightJournal, Recording } from "@/lib/recordings";
import {
  buildAnalysisTimeline,
  buildMorningComparisons,
  buildMorningNarrative,
  buildMorningReportSummary,
  formatDurationRu,
  formatPercent,
  formatPercentagePoints,
  russianPlural,
  selectInformativeEpisodes,
  type ComparisonSummary,
} from "@/lib/morning-report";
import "./morning-report.css";

type CheckInDraft = Omit<MorningCheckIn, "updatedAt">;
type OpenMode = "play" | "jump";

type Props = {
  recordings: Recording[];
  latest: Recording | null;
  audioAvailable: boolean | null;
  loading: boolean;
  journal?: NightJournal;
  onRecord: () => void;
  onOpen: (recording: Recording, eventId?: string, mode?: OpenMode) => void;
  onJournal: (recording: Recording) => void;
  onSaveCheckIn: (
    recordingId: string,
    checkIn: MorningCheckIn,
  ) => Promise<void>;
  onTrends: () => void;
  onExport: (recording: Recording) => void;
};

const dateLabel = (time: number) => {
  const date = new Date(time);
  return Number.isNaN(date.getTime())
    ? "Дата неизвестна"
    : new Intl.DateTimeFormat("ru-RU", {
        weekday: "long",
        day: "numeric",
        month: "long",
        year: "numeric",
      }).format(date);
};

const timeLabel = (time: number | null | undefined) => {
  if (typeof time !== "number" || !Number.isFinite(time)) return "—";
  const date = new Date(time);
  return Number.isNaN(date.getTime())
    ? "—"
    : new Intl.DateTimeFormat("ru-RU", {
        hour: "2-digit",
        minute: "2-digit",
      }).format(date);
};

const directions: Record<
  NonNullable<ComparisonSummary["durationDirection"]>,
  string
> = {
  less: "меньше",
  more: "больше",
  same: "столько же",
};

function ComparisonCard({ comparison }: { comparison: ComparisonSummary }) {
  return (
    <article className="morning-comparison-item">
      <h4>{comparison.label}</h4>
      {comparison.ready &&
      comparison.currentSnoreSeconds !== null &&
      comparison.baselineSnoreSeconds !== null &&
      comparison.currentSharePercent !== null &&
      comparison.baselineSharePercent !== null ? (
        <>
          <p>
            Сейчас {formatDurationRu(comparison.currentSnoreSeconds)}, база —{" "}
            {formatDurationRu(comparison.baselineSnoreSeconds)};{" "}
            {directions[comparison.durationDirection!]} на{" "}
            {formatDurationRu(
              Math.abs(
                comparison.currentSnoreSeconds -
                  comparison.baselineSnoreSeconds,
              ),
            )}
            .
          </p>
          <p>
            Доля: {formatPercent(comparison.baselineSharePercent)} →{" "}
            {formatPercent(comparison.currentSharePercent)} (
            {formatPercentagePoints(
              comparison.currentSharePercent - comparison.baselineSharePercent,
            )}
            ).
          </p>
          <small>
            Сравнение по {comparison.nights}{" "}
            {russianPlural(
              comparison.nights,
              "подходящей ночи",
              "подходящим ночам",
              "подходящим ночам",
            )}
            .
          </small>
        </>
      ) : (
        <>
          <p>
            {comparison.currentComparable
              ? `Недостаточно предыдущих сопоставимых ночей: ${comparison.eligibleNights} из ${comparison.requiredNights}.`
              : `Текущая запись не подходит для сравнения; найдено ${comparison.eligibleNights} предыдущих подходящих ночей.`}
          </p>
          <small>
            Ночь учитывается, если завершены запись и анализ, сохранены метки,
            длительность не меньше 30 минут, покрытие не ниже 95%, а версия
            детектора совпадает с текущей.
          </small>
        </>
      )}
    </article>
  );
}

function QuickMorningCheckIn({
  journal,
  onSave,
}: {
  journal?: NightJournal;
  onSave: (checkIn: MorningCheckIn) => Promise<void>;
}) {
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const initial = journal?.morningCheckIn;
  const [draft, setDraft] = useState<CheckInDraft>(() => ({
    ...(initial?.rested !== undefined ? { rested: initial.rested } : {}),
    ...(initial?.feeling ? { feeling: initial.feeling } : {}),
    ...(initial?.position ? { position: initial.position } : {}),
    ...(initial?.congestion !== undefined
      ? { congestion: initial.congestion }
      : {}),
    ...(initial?.comment ? { comment: initial.comment } : {}),
  }));
  const dirty = useMemo(
    () =>
      JSON.stringify(draft) !==
      JSON.stringify({
        ...(initial?.rested !== undefined ? { rested: initial.rested } : {}),
        ...(initial?.feeling ? { feeling: initial.feeling } : {}),
        ...(initial?.position ? { position: initial.position } : {}),
        ...(initial?.congestion !== undefined
          ? { congestion: initial.congestion }
          : {}),
        ...(initial?.comment ? { comment: initial.comment } : {}),
      }),
    [draft, initial],
  );
  const save = async () => {
    setBusy(true);
    setMessage("");
    try {
      await onSave({ ...draft, updatedAt: Date.now() });
      setMessage("Отметки сохранены в дневнике этой ночи на устройстве.");
    } catch (error) {
      setMessage(
        error instanceof Error
          ? error.message
          : "Не удалось сохранить дневник.",
      );
    } finally {
      setBusy(false);
    }
  };
  return (
    <details className="morning-checkin">
      <summary>
        <BookOpen size={16} aria-hidden="true" />
        <span>Быстрый утренний дневник</span>
        <small>необязательно · около 20 секунд</small>
      </summary>
      <div className="morning-checkin-fields" aria-busy={busy}>
        <label>
          Насколько выспались?
          <select
            disabled={busy}
            value={draft.rested ?? ""}
            onChange={(event) =>
              setDraft((current) => ({
                ...current,
                ...(event.target.value
                  ? { rested: Number(event.target.value) }
                  : { rested: undefined }),
              }))
            }
          >
            <option value="">Не отмечать</option>
            <option value="1">Совсем нет</option>
            <option value="2">Немного</option>
            <option value="3">Средне</option>
            <option value="4">Хорошо</option>
            <option value="5">Отлично</option>
          </select>
        </label>
        <label>
          Самочувствие после пробуждения
          <select
            disabled={busy}
            value={draft.feeling ?? ""}
            onChange={(event) =>
              setDraft((current) => ({
                ...current,
                ...(event.target.value
                  ? { feeling: event.target.value as MorningCheckIn["feeling"] }
                  : { feeling: undefined }),
              }))
            }
          >
            <option value="">Не отмечать</option>
            <option value="well">Хорошее</option>
            <option value="okay">Обычное</option>
            <option value="tired">Усталость</option>
          </select>
        </label>
        <label>
          Положение тела, если известно
          <select
            disabled={busy}
            value={draft.position ?? ""}
            onChange={(event) =>
              setDraft((current) => ({
                ...current,
                ...(event.target.value
                  ? {
                      position: event.target
                        .value as MorningCheckIn["position"],
                    }
                  : { position: undefined }),
              }))
            }
          >
            <option value="">Не отмечать</option>
            <option value="side">На боку</option>
            <option value="back">На спине</option>
            <option value="stomach">На животе</option>
          </select>
        </label>
        <label>
          Заложенность носа утром
          <select
            disabled={busy}
            value={
              draft.congestion === undefined
                ? ""
                : draft.congestion
                  ? "yes"
                  : "no"
            }
            onChange={(event) =>
              setDraft((current) => ({
                ...current,
                ...(event.target.value
                  ? { congestion: event.target.value === "yes" }
                  : { congestion: undefined }),
              }))
            }
          >
            <option value="">Не отмечать</option>
            <option value="yes">Есть</option>
            <option value="no">Нет</option>
          </select>
        </label>
        <label className="morning-checkin-comment">
          Комментарий, если нужен
          <textarea
            disabled={busy}
            rows={2}
            maxLength={500}
            value={draft.comment ?? ""}
            onChange={(event) =>
              setDraft((current) => ({
                ...current,
                comment: event.target.value,
              }))
            }
            placeholder="Необязательно"
          />
        </label>
        <div className="morning-checkin-actions">
          <span>Отметки сохраняются в существующем локальном дневнике.</span>
          <button
            type="button"
            disabled={!dirty || busy}
            onClick={() => void save()}
          >
            {busy ? "Сохраняем…" : "Сохранить отметки"}
          </button>
        </div>
        {message && (
          <p role="status" aria-live="polite">
            {message}
          </p>
        )}
      </div>
    </details>
  );
}

export function MorningReport({
  recordings,
  latest,
  audioAvailable,
  loading,
  journal,
  onRecord,
  onOpen,
  onJournal,
  onSaveCheckIn,
  onTrends,
  onExport,
}: Props) {
  if (!latest) {
    const active = recordings.some(
      (recording) => recording.status === "recording",
    );
    return (
      <section
        className="morning-report-card morning-report-empty"
        aria-labelledby="morning-report-title"
      >
        <div className="morning-report-header">
          <span className="morning-report-icon">
            <Moon size={18} />
          </span>
          <div>
            <p className="morning-kicker">УТРО · КРАТКАЯ СВОДКА</p>
            <h2 id="morning-report-title">Итоги ночи</h2>
          </div>
        </div>
        <p
          role={loading ? "status" : undefined}
          className={loading ? "morning-loading" : undefined}
        >
          {loading
            ? "Загружаем метаданные одной последней записи. Аудиофайлы не загружаются для расчёта показателей."
            : active
              ? "Запись ещё идёт. Итоги появятся после её завершения."
              : "Пока нет завершённых записей. Первая ночь начнёт вашу историю."}
        </p>
        {!active && !loading && (
          <button
            type="button"
            className="morning-action-primary"
            onClick={onRecord}
          >
            Начать первую запись <ChevronRight size={15} />
          </button>
        )}
      </section>
    );
  }
  const summary = buildMorningReportSummary(latest, audioAvailable);
  const comparisons = buildMorningComparisons(latest, recordings);
  const excerpts = selectInformativeEpisodes(latest, 5);
  const timeline = buildAnalysisTimeline(latest);
  const hasStoredWindows = (latest.snoreAnalysisIntervals?.length ?? 0) > 0;
  const narrative = buildMorningNarrative(summary);
  const formatClockOffset = (seconds: number) => {
    const hours = Math.floor(seconds / 3_600);
    const minutes = Math.floor((seconds % 3_600) / 60);
    const remainder = Math.floor(seconds % 60);
    return [hours, minutes, remainder]
      .map((value) => String(value).padStart(2, "0"))
      .join(":");
  };
  return (
    <section
      className="morning-report-card"
      aria-labelledby="morning-report-title"
    >
      <div className="morning-report-header">
        <span className="morning-report-icon">
          <Moon size={18} />
        </span>
        <div>
          <p className="morning-kicker">УТРО · КРАТКАЯ СВОДКА</p>
          <h2 id="morning-report-title">Итоги ночи</h2>
          <p className="morning-date">{dateLabel(latest.startedAt)}</p>
        </div>
        <span
          className={`morning-quality-badge state-${summary.analysisState}`}
          role="status"
        >
          {summary.analysisLabel}
        </span>
      </div>

      <div className="morning-time-row" aria-label="Начало и окончание записи">
        <span>
          <small>НАЧАЛО</small>
          <b>{timeLabel(latest.startedAt)}</b>
        </span>
        <span className="morning-time-connector" aria-hidden="true" />
        <span>
          <small>ОКОНЧАНИЕ</small>
          <b>{timeLabel(summary.endedAt)}</b>
        </span>
      </div>

      <div
        className="morning-stat-grid"
        aria-label="Показатели записи и анализа"
      >
        <div className="morning-stat featured">
          <span>Время записи</span>
          <b>{formatDurationRu(summary.recordingDurationSeconds)}</b>
          <small>Это записанное время, не измерение сна.</small>
        </div>
        <div className="morning-stat">
          <span>Время с метками</span>
          <b>{formatDurationRu(summary.detectedDurationSeconds)}</b>
          <small>предполагаемая длительность храпа</small>
        </div>
        <div className="morning-stat">
          <span>Доля записи</span>
          <b>{formatPercent(summary.snoreSharePercent)}</b>
          <small>от длительности записи</small>
        </div>
        <div className="morning-stat">
          <span>Эпизоды</span>
          <b>{summary.episodeCount ?? "—"}</b>
          <small>пересекающиеся метки объединены</small>
        </div>
        <div className="morning-stat">
          <span>Самый длинный</span>
          <b>{formatDurationRu(summary.longestEpisodeSeconds)}</b>
          <small>один объединённый эпизод</small>
        </div>
        <div className="morning-stat">
          <span>Покрытие анализа</span>
          <b>{formatPercent(summary.coveragePercent)}</b>
          <small>полнота обработки, не точность</small>
        </div>
      </div>

      <div className={`morning-quality-detail state-${summary.analysisState}`}>
        <Sparkles size={15} aria-hidden="true" />
        <p>{summary.analysisDetail}</p>
      </div>
      <div className="morning-narrative" aria-label="Краткое резюме ночи">
        {narrative.map((line) => (
          <p key={line}>{line}</p>
        ))}
      </div>
      {summary.modelVersion && (
        <small className="morning-model-note">
          Модель: {summary.modelVersion}. Оценка модели не является вероятностью
          или громкостью.
        </small>
      )}

      <section
        className="morning-comparisons"
        aria-labelledby="morning-comparison-title"
      >
        <div className="morning-subheading">
          <div>
            <h3 id="morning-comparison-title">
              Сравнение с предыдущими ночами
            </h3>
            <p>
              Текущая ночь в базу не входит; сравниваются только полные
              сопоставимые записи.
            </p>
          </div>
        </div>
        <div className="morning-comparison-grid">
          <ComparisonCard comparison={comparisons.previous} />
          <ComparisonCard comparison={comparisons.median7} />
          <ComparisonCard comparison={comparisons.median30} />
        </div>
      </section>

      <section
        className="morning-timeline-section"
        aria-labelledby="morning-timeline-title"
      >
        <div className="morning-subheading">
          <div>
            <h3 id="morning-timeline-title">Шкала ночи</h3>
            <p>
              Зелёный — участок без меток при известном покрытии; янтарный —
              анализ не подтверждён; красный — предполагаемый эпизод.
            </p>
          </div>
        </div>
        {summary.recordingDurationSeconds &&
        summary.recordingDurationSeconds > 0 ? (
          <div
            className="morning-timeline"
            role="group"
            aria-label="Временная шкала анализа. Уровень сигнала не трактуется как храп."
          >
            {timeline.map((segment, index) => {
              const left =
                (segment.startSecond / summary.recordingDurationSeconds!) * 100;
              const width =
                ((segment.endSecond - segment.startSecond) /
                  summary.recordingDurationSeconds!) *
                100;
              const label =
                segment.kind === "snore"
                  ? "Предполагаемый эпизод"
                  : segment.kind === "no-snore"
                    ? "Проанализировано, меток нет"
                    : "Участок без подтверждённого анализа";
              if (segment.kind === "snore") {
                const matching = summary.episodes.find(
                  (episode) =>
                    episode.startSecond <= segment.startSecond &&
                    episode.endSecond >= segment.endSecond,
                );
                return (
                  <button
                    key={`${index}-${segment.startSecond}`}
                    type="button"
                    className={`morning-timeline-segment kind-${segment.kind}`}
                    style={{
                      left: `${left}%`,
                      width: `${Math.max(width, 0.25)}%`,
                    }}
                    title={`${label} · ${formatClockOffset(segment.startSecond)} · ${formatDurationRu(segment.endSecond - segment.startSecond)}. Нажмите, чтобы открыть событие.`}
                    aria-label={`${label} в ${formatClockOffset(segment.startSecond)}, ${formatDurationRu(segment.endSecond - segment.startSecond)}. Перейти к событию.`}
                    onClick={() =>
                      matching && onOpen(latest, matching.eventId, "jump")
                    }
                  />
                );
              }
              return (
                <span
                  key={`${index}-${segment.startSecond}`}
                  role="img"
                  className={`morning-timeline-segment kind-${segment.kind}`}
                  style={{
                    left: `${left}%`,
                    width: `${Math.max(width, 0.25)}%`,
                  }}
                  title={`${label} · ${formatClockOffset(segment.startSecond)}–${formatClockOffset(segment.endSecond)}`}
                  aria-label={`${label}, ${formatClockOffset(segment.startSecond)}–${formatClockOffset(segment.endSecond)}`}
                />
              );
            })}
          </div>
        ) : (
          <p className="morning-muted">
            Длительность записи неизвестна; временная шкала недоступна.
          </p>
        )}
        <div className="morning-timeline-axis">
          <span>{timeLabel(latest.startedAt)}</span>
          <span>ВРЕМЯ ОТ НАЧАЛА ЗАПИСИ</span>
          <span>{timeLabel(summary.endedAt)}</span>
        </div>
        {!hasStoredWindows && summary.coveragePercent !== null && (
          <p className="morning-muted">
            Для этой старой записи сохранено только суммарное покрытие. Точные
            интервалы пропусков и паузы по времени не записывались, поэтому их
            расположение не угадывается.
          </p>
        )}
        {!latest.snoreAnalysisIntervals?.length &&
          summary.analysisState === "partial" && (
            <p className="morning-muted">
              Паузы записи не имеют временных меток; на шкале они не выделены.
            </p>
          )}
      </section>

      <section
        className="morning-excerpts"
        aria-labelledby="morning-excerpts-title"
      >
        <div className="morning-subheading">
          <div>
            <h3 id="morning-excerpts-title">Показательные фрагменты</h3>
            <p>
              До пяти непересекающихся эпизодов: приоритет по оценке модели,
              затем длительности и разнесённости по времени.
            </p>
          </div>
        </div>
        {excerpts.length && audioAvailable === true ? (
          <ol className="morning-excerpt-list">
            {excerpts.map((episode) => (
              <li key={episode.eventId}>
                <span className="morning-excerpt-icon">
                  <Play size={13} fill="currentColor" aria-hidden="true" />
                </span>
                <span className="morning-excerpt-copy">
                  <b>
                    {formatClockOffset(episode.startSecond)} ·{" "}
                    {formatDurationRu(episode.durationSeconds)}
                  </b>
                  <small>
                    Оценка модели {episode.score.toFixed(2)}; не громкость звука
                    {episode.event.userReview
                      ? ` · ваша оценка: ${episode.event.userReview === "sounds_like_snore" ? "похоже на храп" : "другой звук"}`
                      : ""}
                  </small>
                </span>
                <button
                  type="button"
                  aria-label={`Прослушать фрагмент с ${formatClockOffset(episode.startSecond)}`}
                  onClick={() => onOpen(latest, episode.eventId, "play")}
                >
                  Слушать
                </button>
                <button
                  type="button"
                  aria-label={`Перейти к ${formatClockOffset(episode.startSecond)} на полной шкале`}
                  onClick={() => onOpen(latest, episode.eventId, "jump")}
                >
                  На графике
                </button>
              </li>
            ))}
          </ol>
        ) : (
          <p className="morning-muted">
            {audioAvailable === false
              ? "Исходное аудио отсутствует; фрагменты нельзя прослушать."
              : summary.analysisState === "complete"
                ? "Подходящих эпизодов для прослушивания нет."
                : "Фрагменты недоступны без подтверждённых меток или данных о наличии исходного аудио."}
          </p>
        )}
      </section>

      <QuickMorningCheckIn
        key={latest.id}
        journal={journal}
        onSave={(checkIn) => onSaveCheckIn(latest.id, checkIn)}
      />

      <div
        className="morning-report-actions"
        aria-label="Действия с итогами ночи"
      >
        <button type="button" onClick={() => onOpen(latest)}>
          <Moon size={15} /> Полная запись
        </button>
        <button type="button" onClick={() => onJournal(latest)}>
          <BookOpen size={15} /> Дневник
        </button>
        <button type="button" onClick={onTrends}>
          <BarChart3 size={15} /> Динамика
        </button>
        <button type="button" onClick={() => onExport(latest)}>
          <Download size={15} /> Экспорт
        </button>
      </div>
      <p className="morning-report-disclaimer">
        Приложение показывает предполагаемые звуковые метки, а не диагноз,
        фактическую громкость или измерение продолжительности сна.
      </p>
    </section>
  );
}
