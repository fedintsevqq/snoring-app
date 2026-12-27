"use client";
import { useMemo, useState, type CSSProperties } from "react";
import { toRelativeDbfs } from "@/lib/sleep-insights";
import type { Recording } from "@/lib/recordings";
import {
  buildAudioTimeline,
  timelineLabel,
  timelineTime,
} from "@/lib/audio-timeline";
function binHeight(bin: ReturnType<typeof buildAudioTimeline>[number]): string {
  return `${bin.peak === null ? (bin.event ? 30 : 4) : Math.max(5, ((Math.max(-80, toRelativeDbfs(bin.peak) ?? -80) + 80) / 80) * 100)}%`;
}
export function AudioPeakTimeline({
  night,
  current,
  enabled,
  onPlay,
}: {
  night: Recording;
  current: number;
  enabled: boolean;
  onPlay: (clip: { startSecond: number; endSecond: number }) => void;
}) {
  const bins = useMemo(() => buildAudioTimeline(night), [night]);
  const [selected, setSelected] = useState<number | null>(null);
  const top = bins
    .map((b, i) => ({ b, i }))
    .filter(({ b }) => b.clip)
    .sort(
      (a, b) =>
        Number(!!b.b.event) - Number(!!a.b.event) ||
        (b.b.peak ?? 0) - (a.b.peak ?? 0),
    )
    .slice(0, 6);
  const play = (i: number) => {
    const bin = bins[i];
    if (!enabled || !bin.clip) return;
    setSelected(i);
    onPlay(bin.clip);
  };
  return (
    <section
      className="peak-timeline"
      aria-label="Интерактивный таймлайн звуков"
    >
      <h3>Таймлайн громких звуков</h3>
      <p>
        Нажмите на столбик или отметку, чтобы прослушать короткий фрагмент.
        Бирюзовый — уровень звука; фиолетовый — предполагаемый храп по модели.
        Это не медицинские измерения.
      </p>
      {bins.some((b) => b.clip) ? (
        <>
          <div
            className="peak-timeline-overview"
            role="img"
            aria-label="Обзор уровня звука по всей записи"
          >
            {bins.map((bin, i) => (
              <span
                key={i}
                className={bin.event ? "is-snore" : ""}
                style={{ height: binHeight(bin) }}
              />
            ))}
          </div>
          <div className="peak-timeline-axis">
            <span>00:00:00</span>
            <span>Вся запись</span>
            <span>{timelineTime(night.duration)}</span>
          </div>
          <p className="peak-timeline-scroll-hint">
            Листайте подробный график в стороны и выбирайте нужный фрагмент.
          </p>
          <div className="peak-timeline-scroll">
            <div
              className="peak-timeline-bars"
              style={{ "--bin-count": bins.length } as CSSProperties}
            >
              {bins.map((bin, i) => (
                <button
                  type="button"
                  key={i}
                  className={`peak-timeline-bin ${bin.event ? "is-snore" : ""} ${selected === i ? "is-selected" : ""} ${current >= bin.startSecond && current < bin.endSecond ? "is-current" : ""}`}
                  data-has-signal={bin.peak !== null ? "true" : undefined}
                  disabled={!enabled || !bin.clip}
                  aria-label={`Прослушать: ${timelineLabel(bin)}`}
                  title={timelineLabel(bin)}
                  onClick={() => play(i)}
                >
                  <span
                    style={{
                      height: binHeight(bin),
                    }}
                  />
                  <i aria-hidden="true" />
                </button>
              ))}
            </div>
          </div>
          <p className="peak-timeline-current">
            Позиция: {timelineTime(current)}
          </p>
          {top.length > 0 && (
            <div className="peak-timeline-list">
              <h4>Выраженные пики и метки</h4>
              {top.map(({ b, i }) => (
                <button
                  type="button"
                  key={i}
                  disabled={!enabled}
                  aria-pressed={selected === i}
                  onClick={() => play(i)}
                >
                  {timelineLabel(b)} <span aria-hidden="true">▶</span>
                </button>
              ))}
            </div>
          )}
        </>
      ) : (
        <p role="status">
          Уровень звука и модельные отметки пока недоступны. После локального
          анализа появится таймлайн (если есть данные).
        </p>
      )}
    </section>
  );
}
