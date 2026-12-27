"use client";
import { useMemo, useState, type CSSProperties, type ReactNode } from "react";
import { toRelativeDbfs } from "@/lib/sleep-insights";
import type { Recording } from "@/lib/recordings";
import {
  buildAudioTimeline,
  timelineLabel,
  timelineSeverity,
  timelineTime,
  nightClockLabel,
  nightTimelineTime,
} from "@/lib/audio-timeline";
function peakHeight(peak: number | null, empty = 4): string {
  return `${peak === null ? empty : Math.max(5, ((Math.max(-80, toRelativeDbfs(peak) ?? -80) + 80) / 80) * 100)}%`;
}
const legend = [
  ["quiet", "Тихий"],
  ["light", "Лёгкий"],
  ["loud", "Громкий"],
  ["very-loud", "Очень громкий"],
  ["noise", "Шум / фон"],
] as const;
export function AudioPeakTimeline({
  night,
  current,
  enabled,
  onPlay,
  children,
}: {
  night: Recording;
  current: number;
  enabled: boolean;
  onPlay: (clip: { startSecond: number; endSecond: number }) => void;
  children?: ReactNode;
}) {
  const [zoomStart, setZoomStart] = useState<number | null>(null);
  const span = Math.min(300, night.duration);
  const viewStart = zoomStart ?? 0;
  const viewEnd =
    zoomStart === null
      ? night.duration
      : Math.min(night.duration, zoomStart + span);
  const bins = useMemo(
    () =>
      buildAudioTimeline(
        night,
        56,
        zoomStart === null
          ? undefined
          : { startSecond: viewStart, endSecond: viewEnd },
      ),
    [night, zoomStart, viewStart, viewEnd],
  );
  const [selected, setSelected] = useState<number | null>(null);
  const hasSignal = bins.some((b) => b.clip);
  const sorted = bins
    .map((b, i) => ({ b, i }))
    .filter(({ b }) => b.clip)
    .sort(
      (a, b) =>
        Number(!!b.b.event) - Number(!!a.b.event) ||
        (b.b.event ? (b.b.snorePeak ?? -1) : (b.b.peak ?? -1)) -
          (a.b.event ? (a.b.snorePeak ?? -1) : (a.b.peak ?? -1)),
    );
  const top = sorted
    .filter(
      ({ b }, index) =>
        !sorted
          .slice(0, index)
          .some(
            ({ b: previous }) =>
              (b.event && previous.event?.id === b.event.id) ||
              (!b.event &&
                !previous.event &&
                Math.abs(
                  (b.peakSecond ?? b.startSecond) -
                    (previous.peakSecond ?? previous.startSecond),
                ) < 2),
          ),
    )
    .slice(0, 6);
  const play = (i: number) => {
    const bin = bins[i];
    if (!enabled || !bin.clip) return;
    setSelected(i);
    onPlay(bin.clip);
  };
  const viewAt = (second: number) => {
    setSelected(null);
    setZoomStart(
      Math.max(0, Math.min(Math.max(0, night.duration - span), second)),
    );
  };
  const toggleZoom = () => {
    if (zoomStart !== null) {
      setZoomStart(null);
      setSelected(null);
    } else {
      const selectedClip = selected === null ? undefined : bins[selected]?.clip;
      const center = selectedClip
        ? (selectedClip.startSecond + selectedClip.endSecond) / 2
        : current;
      viewAt(center - span / 2);
    }
  };
  return (
    <section
      className="peak-timeline"
      aria-label="Интерактивный таймлайн звуков"
    >
      <h3>Акустическая картина ночи</h3>
      <p>
        Нажмите на пик, чтобы прослушать фрагмент. Цветом выделены
        предполагаемые эпизоды храпа по модели. Серый фон показывает все звуки,
        в том числе посторонний звук одновременно с храпом. Фильтр источника
        относится к списку эпизодов ниже. Громкость относительно микрофона
        (dBFS), не медицинское измерение.
      </p>
      <div
        className="peak-timeline-legend"
        aria-label="Цвета предполагаемого храпа и других звуков"
      >
        {legend.map(([tone, label]) => (
          <span key={tone}>
            <i className={`timeline-swatch ${tone}`} aria-hidden="true" />
            {label}
          </span>
        ))}
        {bins.some((b) => timelineSeverity(b) === "unknown") && (
          <span>
            <i className="timeline-swatch unknown" aria-hidden="true" />
            Уровень неизвестен
          </span>
        )}
        {bins.some((b) => timelineSeverity(b) === "missing") && (
          <span>
            <i className="timeline-swatch missing" aria-hidden="true" />
            Нет данных
          </span>
        )}
      </div>
      {bins.length > 0 ? (
        <>
          <div className="peak-timeline-toolbar">
            <button
              type="button"
              className="outline-button small"
              aria-label={
                zoomStart === null ? "Увеличить график" : "Показать всю запись"
              }
              aria-pressed={zoomStart !== null}
              onClick={toggleZoom}
            >
              {zoomStart === null ? "Увеличить" : "Вся ночь"}
            </button>
            {zoomStart !== null && night.duration > span && (
              <>
                <button
                  type="button"
                  className="outline-button small"
                  disabled={viewStart <= 0}
                  onClick={() => viewAt(viewStart - span)}
                  aria-label="Предыдущий участок таймлайна"
                >
                  ←
                </button>
                <button
                  type="button"
                  className="outline-button small"
                  disabled={viewEnd >= night.duration}
                  onClick={() => viewAt(viewStart + span)}
                  aria-label="Следующий участок таймлайна"
                >
                  →
                </button>
              </>
            )}
          </div>
          <div
            className={`peak-timeline-scroll ${zoomStart !== null ? "is-zoomed" : ""}`}
          >
            <div
              className="peak-timeline-bars"
              role="group"
              aria-label="Интерактивный график уровня звука"
              style={{ "--bin-count": bins.length } as CSSProperties}
            >
              {bins.map((bin, i) => (
                <button
                  type="button"
                  key={`${bin.startSecond}-${i}`}
                  className={`peak-timeline-bin ${timelineSeverity(bin)} ${selected === i ? "is-selected" : ""} ${current >= bin.startSecond && current < bin.endSecond ? "is-current" : ""}`}
                  data-has-signal={bin.peak !== null ? "true" : undefined}
                  disabled={!enabled || !bin.clip}
                  aria-pressed={selected === i}
                  aria-label={`${bin.event ? "Прослушать предполагаемый эпизод" : "Прослушать"}: ${timelineLabel(bin, night)}`}
                  title={timelineLabel(bin, night)}
                  onClick={() => play(i)}
                >
                  <span
                    className="timeline-sound-bed"
                    style={{ height: peakHeight(bin.peak) }}
                  />
                  {bin.event && (
                    <span
                      className="timeline-snore-mark"
                      style={{ height: peakHeight(bin.snorePeak, 20) }}
                    />
                  )}
                  <i aria-hidden="true" />
                </button>
              ))}
            </div>
          </div>
          <div className="peak-timeline-axis">
            <span>
              {nightClockLabel(night, viewStart) ?? timelineTime(viewStart)}
            </span>
            <span>
              {zoomStart === null ? "Вся запись" : "Выбранный участок"}
            </span>
            <span>
              {nightClockLabel(night, viewEnd) ?? timelineTime(viewEnd)}
            </span>
          </div>
          <div className="peak-timeline-axis">
            <span>+{timelineTime(viewStart)}</span>
            <span>От начала</span>
            <span>+{timelineTime(viewEnd)}</span>
          </div>
          {!hasSignal && (
            <p role="status">
              В этом участке нет сохранённых измерений. Выберите другой участок
              или всю ночь.
            </p>
          )}
          {zoomStart !== null && (
            <p>Прокрутите график в стороны, чтобы точно выбрать пик.</p>
          )}
          <p className="peak-timeline-current">
            Позиция: {nightTimelineTime(night, current)}
          </p>
        </>
      ) : (
        <p role="status">
          Уровень звука и модельные отметки пока недоступны. После локального
          анализа появится таймлайн (если есть данные).
        </p>
      )}
      <div
        className="peak-timeline-player"
        role="group"
        aria-label="Плеер ночной записи"
      >
        {children}
      </div>
      {top.length > 0 && (
        <div className="peak-timeline-list">
          <h4>Выраженные пики и метки</h4>
          {top.map(({ b, i }) => (
            <button
              type="button"
              key={i}
              disabled={!enabled}
              aria-pressed={selected === i}
              className={`peak-list-item ${timelineSeverity(b)}`}
              onClick={() => play(i)}
            >
              <i
                className={`timeline-swatch ${timelineSeverity(b)}`}
                aria-hidden="true"
              />
              <span>{timelineLabel(b, night)}</span>
              <span aria-hidden="true">▶</span>
            </button>
          ))}
        </div>
      )}
    </section>
  );
}
