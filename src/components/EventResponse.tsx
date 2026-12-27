"use client";
import { useMemo } from "react";
import { analyzeEventResponse } from "@/lib/event-response";
import type { Recording } from "@/lib/recordings";

type Summary = ReturnType<typeof analyzeEventResponse>["control"];
const format = (value: number) => value.toFixed(1).replace(".", ",");
function comparison(before: number, delta: number, unit: string) {
  return (
    <>
      {format(before)} → {format(before + delta)} {unit} (
      {delta >= 0.05 ? "+" : ""}
      {format(delta)})
    </>
  );
}

function SummaryText({ row }: { row: Summary }) {
  const { observed } = row;
  if (
    row.meanHrBefore === null ||
    row.meanHrDelta === null ||
    row.meanSpo2Before === null ||
    row.meanSpo2Delta === null ||
    row.meanSeconds === null ||
    row.meanArea === null ||
    observed.hrBeforePercent === null ||
    observed.hrAfterPercent === null ||
    observed.spo2BeforePercent === null ||
    observed.spo2AfterPercent === null
  )
    return null;
  return (
    <>
      <p>
        Пульс {comparison(row.meanHrBefore, row.meanHrDelta, "уд/мин")}
        <br />
        SpO₂ {comparison(row.meanSpo2Before, row.meanSpo2Delta, "%")}
        <br />
        SpO₂ ниже исходного уровня в среднем около {format(row.meanSeconds)} с,
        площадь снижения {format(row.meanArea)} п. п. × с
      </p>
      <small>
        Доля секунд с прямыми измерениями (до / после): пульс{" "}
        {format(observed.hrBeforePercent)} / {format(observed.hrAfterPercent)}%,
        SpO₂ {format(observed.spo2BeforePercent)} /{" "}
        {format(observed.spo2AfterPercent)}%.
        {observed.motionPercent !== null &&
          " Движение измерено в " +
            format(observed.motionPercent) +
            "% секунд."}
      </small>
    </>
  );
}

function Chart({
  field,
  title,
  row,
  control,
}: {
  field: "hr" | "oxygen";
  title: string;
  row: Summary;
  control: Summary;
}) {
  const limit = Math.max(
    1,
    Math.ceil(
      Math.max(
        ...[...row.curve, ...control.curve].map((point) =>
          Math.abs(point[field]),
        ),
      ),
    ),
  );
  const line = (source: Summary, color: string, dash?: string) =>
    source.count > 0 && (
      <path
        d={source.curve
          .map(
            (point, i) =>
              (i === 0 || i === 30 ? "M" : "L") +
              (36 + i * 3 + (i >= 30 ? 6 : 0)) +
              " " +
              (40 - (point[field] * 30) / limit),
          )
          .join(" ")}
        stroke={color}
        fill="none"
        strokeWidth="2"
        strokeDasharray={dash}
      />
    );
  return (
    <figure style={{ margin: "10px 0", maxWidth: 460 }}>
      <figcaption style={{ fontSize: 12 }}>{title}</figcaption>
      <svg
        role="img"
        aria-label={title + " относительно среднего до эпизода"}
        viewBox="0 0 320 94"
        style={{ width: "100%", display: "block" }}
      >
        <path d="M36 40H309 M127 6V74" stroke="#71819c" strokeDasharray="3 3" />
        <g fill="#b9c5de" fontSize="11">
          <text x="30" y="14" textAnchor="end">
            +{limit}
          </text>
          <text x="30" y="44" textAnchor="end">
            0
          </text>
          <text x="30" y="73" textAnchor="end">
            −{limit}
          </text>
          <text x="36" y="90">
            −30 с
          </text>
          <text x="127" y="90" textAnchor="middle">
            эпизод
          </text>
          <text x="309" y="90" textAnchor="end">
            +60 с
          </text>
        </g>
        {line(row, "#74e3cd")}
        {line(control, "#ffcf89", "4 3")}
      </svg>
    </figure>
  );
}

export function EventResponse({ recording }: { recording: Recording }) {
  const row = useMemo(() => analyzeEventResponse(recording), [recording]);
  const { excluded, control } = row;
  return (
    <section
      className="wearable-correlation"
      aria-label="Пульс и SpO₂ около эпизодов храпа"
    >
      <h3>ChronoSense · Пульс и SpO₂ около храпа</h3>
      <p>
        Для сравнения подошло {row.count} из {row.total} своих эпизодов. Окно:
        30 с до начала и 60 с после конца.
      </p>
      {recording.bedroomMode === "partner" && (
        <p>
          При записи вдвоём учитываются только эпизоды, подтверждённые как свои;
          без подтверждения сравнение недоступно.
        </p>
      )}
      {row.clockDiscontinuous ? (
        <p>
          Сравнение недоступно: таймлайн аудио не совпадает с временем
          биометрических измерений.
        </p>
      ) : (
        <>
          {row.total > row.count && (
            <p>
              Исключено: границы записи — {excluded.edge}, соседние события —{" "}
              {excluded.overlap}, замер СМАД (запас ±60 с) — {excluded.cuff},
              пробелы в биометрии — {excluded.sparse}.
            </p>
          )}
          <small>
            Нужны данные пульса и SpO₂ с интервалами не более 5 с. Пропущенные
            секунды оцениваются по ближайшему измерению в начале окна и
            предыдущему далее; значения до и после эпизода не смешиваются.
          </small>
          {row.count > 0 && (
            <>
              <SummaryText row={row} />
              <small>
                Площадь — сумма снижения SpO₂ относительно среднего до эпизода,
                в процентных пунктах за каждую расчётную секунду. Это оценка, а
                не точная длительность и не клиническая гипоксическая нагрузка
                (hypoxic burden).
              </small>
              <h3 style={{ marginTop: 14 }}>
                Тихие участки той же ночи · {control.count}
              </h3>
              {control.count ? (
                <SummaryText row={control} />
              ) : (
                <p>
                  Нет полных 90-секундных тихих участков с подходящими данными
                  пульса, SpO₂ и движения.
                </p>
              )}
              <small>
                Контроль — измеренные тихие секунды без зарегистрированного
                движения, вне защитных интервалов событий и СМАД. Движение между
                измерениями неизвестно. График показывает оценку средних
                отклонений: сплошная линия — эпизоды.
                {control.count > 0 && " Пунктир — тихие участки."}
              </small>
              <Chart
                field="hr"
                title="Пульс, уд/мин"
                row={row}
                control={control}
              />
              <Chart
                field="oxygen"
                title="SpO₂, процентные пункты"
                row={row}
                control={control}
              />
            </>
          )}
        </>
      )}
      <small>
        Расчёты выполняются локально. Совпадение по времени не доказывает
        причину изменений и не устанавливает диагноз.
      </small>
    </section>
  );
}
