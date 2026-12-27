"use client";
import { useMemo } from "react";
import { VoxMascot } from "./VoxMascot";
import { buildVoxBrief } from "@/lib/vox-assistant";
import type { Recording, NightJournal } from "@/lib/recordings";

export function VoxAssistantPanel({
  recordings,
  journals,
  onOpenNight,
}: {
  recordings: readonly Recording[];
  journals: Readonly<Record<string, NightJournal>>;
  onOpenNight: (night: Recording) => void;
}) {
  const brief = useMemo(
    () => buildVoxBrief(recordings, journals),
    [recordings, journals],
  );
  const night = recordings.find((n) => n.id === brief.nightId);
  return (
    <section className="vox-card" aria-label="Локальный помощник Вокс">
      <div className="vox-heading">
        <VoxMascot size={72} />
        <div>
          <div className="vox-kicker">ВОКС · ЛОКАЛЬНО</div>
          <h2>{brief.heading}</h2>
          <p>Ваш помощник в понимании записи сна.</p>
        </div>
      </div>
      <details className="vox-details">
        <summary>
          {brief.status === "empty" ? "Как я помогаю" : "Посмотреть наблюдения"}
        </summary>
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
      </details>
      <p className="vox-privacy">
        На вашем устройстве · Не медицинская диагностика
      </p>
    </section>
  );
}
