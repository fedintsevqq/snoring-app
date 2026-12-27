"use client";
import { useState } from "react";
import type { Observation } from "@/lib/health-measurement-provenance";

const sourceLabel: Record<Observation["source"], string> = {
  "apple-health": "Apple Health",
  "health-connect": "Health Connect",
  ble: "Bluetooth",
  file: "Импорт файла",
  manual: "Ручной ввод",
  camera: "Камера (исследование)",
};
const originLabel: Record<Observation["origin"], string> = {
  watch: "Часы",
  other: "Другой источник",
  unknown: "Не указан",
};
const qualityLabel: Record<Observation["quality"], string> = {
  good: "Источник отметил хорошее качество",
  poor: "Источник отметил низкое качество",
  unknown: "Качество не указано",
};
const methodLabel: Record<Observation["method"], string> = {
  "ecg-rr": "HRV по ЭКГ",
  "ppg-prv": "PRV по PPG",
  "wearable-reported": "HRV по данным устройства",
  unknown: "Метод не указан",
};
const metricLabel: Record<Observation["metric"], string> = {
  heartRate: "Пульс",
  spo2: "SpO₂",
  respiratoryRate: "Частота дыхания",
  rmssd: "RMSSD",
  sdnn: "SDNN",
};
const units: Record<Observation["unit"], string> = {
  bpm: "уд/мин",
  percent: "%",
  "breaths/min": "дых/мин",
  ms: "мс",
};
const positions: Record<Observation["position"], string> = {
  seated: "Сидя",
  supine: "На спине",
  standing: "Стоя",
  side: "На боку",
  unknown: "Не указано",
};
const protocols: Record<Observation["protocol"], string> = {
  resting: "Покой",
  sleep: "Сон",
  activity: "Активность",
  unknown: "Не указан",
};
const pageSize = 8;
const utc = (ms: number | null) =>
  ms === null
    ? "Не указано"
    : new Date(ms).toISOString().replace("T", " ").replace("Z", " UTC");
function observedTime(o: Observation): string {
  if (o.startMs === o.endMs) return utc(o.startMs);
  return `${utc(o.startMs)} — ${utc(o.endMs)}`;
}
function offset(o: Observation): string {
  if (o.offsetMinutes === null) return "Не указан";
  const abs = Math.abs(o.offsetMinutes);
  return `UTC${o.offsetMinutes < 0 ? "−" : "+"}${String(Math.floor(abs / 60)).padStart(2, "0")}:${String(abs % 60).padStart(2, "0")}`;
}
/** Caller passes only selected, locally available observations. No device access or network. */
export function HealthMeasurementPassportPanel({
  observations,
}: {
  observations: readonly Observation[];
}) {
  const [page, setPage] = useState(0);
  const pages = Math.max(1, Math.ceil(observations.length / pageSize));
  const current = Math.min(page, pages - 1);
  return (
    <section
      className="settings-card mobile-analysis-card"
      aria-label="Паспорт медицинских измерений"
    >
      <h3>Паспорт медицинских измерений</h3>
      <p>
        Показаны только сведения из источника. Отсутствие измерения или сведений
        о качестве не означает норму и не позволяет судить о состоянии здоровья.
      </p>
      {observations.length === 0 ? (
        <p>Нет измерений для отображения.</p>
      ) : (
        <details>
          <summary>
            Происхождение и качество: {observations.length} измерений
          </summary>
          <ul>
            {observations
              .slice(current * pageSize, (current + 1) * pageSize)
              .map((o, i) => (
                <li key={current * pageSize + i}>
                  <details>
                    <summary>
                      {metricLabel[o.metric]}: {o.value} {units[o.unit]} ·{" "}
                      {sourceLabel[o.source]}
                    </summary>
                    <dl>
                      <dt>Источник</dt>
                      <dd>
                        {sourceLabel[o.source]} · {originLabel[o.origin]}
                      </dd>
                      <dt>Устройство</dt>
                      <dd>
                        {o.deviceKey === null
                          ? "Не указано"
                          : "Локальный идентификатор записан"}
                      </dd>
                      <dt>Метод</dt>
                      <dd>{methodLabel[o.method]}</dd>
                      <dt>Время измерения</dt>
                      <dd>{observedTime(o)}</dd>
                      <dt>Часовой пояс источника</dt>
                      <dd>{offset(o)}</dd>
                      <dt>Длительность измерения</dt>
                      <dd>
                        {o.durationMs === null
                          ? "Не указана"
                          : `${o.durationMs / 1000} сек`}
                      </dd>
                      <dt>Положение</dt>
                      <dd>{positions[o.position]}</dd>
                      <dt>Контекст</dt>
                      <dd>{protocols[o.protocol]}</dd>
                      <dt>Качество сигнала</dt>
                      <dd>{qualityLabel[o.quality]}</dd>
                      <dt>Доля артефактов по данным источника</dt>
                      <dd>
                        {o.artifactFraction === null
                          ? "Не указана"
                          : `${Math.round(o.artifactFraction * 10000) / 100}%`}
                      </dd>
                    </dl>
                  </details>
                </li>
              ))}
          </ul>
          {pages > 1 && (
            <div aria-label="Страницы измерений">
              <button
                type="button"
                disabled={current === 0}
                onClick={() => setPage(current - 1)}
              >
                Назад
              </button>
              <span aria-live="polite">
                {" "}
                {current + 1} / {pages}{" "}
              </span>
              <button
                type="button"
                disabled={current === pages - 1}
                onClick={() => setPage(current + 1)}
              >
                Далее
              </button>
            </div>
          )}
        </details>
      )}
    </section>
  );
}
