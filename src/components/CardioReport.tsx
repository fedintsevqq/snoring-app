"use client";

import { useMemo, useState } from "react";
import { createPortal, flushSync } from "react-dom";
import { Printer } from "lucide-react";
import {
  isNativeMacPrint,
  printLocalMacReport,
  printLocalMobileReport,
  saveLocalMacReport,
} from "@/lib/mobile-print-report";
import { nightClockLabel } from "@/lib/audio-timeline";
import { isNativeMobile } from "@/lib/mobile-night-recorder";
import { Disclosure } from "./Disclosure";
import type { NightJournal, Recording } from "@/lib/recordings";
import { meanPressure, type Vitals } from "@/lib/bp-correlation";
import { summarizeAbpm } from "@/lib/abpm";
import { analyzeEventResponse } from "@/lib/event-response";
import {
  buildCardioHistory,
  onePerDate,
  type CardioRow,
} from "@/lib/cardio-history";

const missing = "—";
const disclaimer =
  "Это наблюдения для обсуждения с врачом. Приложение не ставит диагнозы, не прогнозирует АД и не оценивает симпатическую активность. Совпадения не доказывают причинную связь. Звуковые метки не подтверждают остановку дыхания. Не меняйте лечение по отчёту.";
const comparison =
  "Сравниваем утреннее АД или разницу между утром и вечером в похожих условиях. По очереди исключаем каждую ночь и скрываем неустойчивые связи. Даже устойчивое совпадение может быть случайным.";
const baselineNote =
  "Личный ориентир — медиана минимум трёх сопоставимых прошлых ночей с оценкой отдыха «Хорошо» или «Отлично», явными отрицательными ответами о паузах и удушье и без акустических меток пауз и циклов. Это не медицинская норма. Пропущенные ответы и измерения не означают отсутствия симптомов; отсутствие меток не исключает апноэ.";
const selection =
  "За каждую дату начала записи берём самую длинную ночь с утренним АД. Если АД нет, берём самую длинную запись.";
const number = (n?: number | null, digits = 1) =>
  n == null || !Number.isFinite(n)
    ? missing
    : n.toFixed(digits).replace(".", ",");
const signed = (n?: number | null) =>
  n != null && n > 0 ? "+" + number(n) : number(n);
const pad = (n: number) => String(n).padStart(2, "0");
const localDate = (d: Date) =>
  [d.getFullYear(), pad(d.getMonth() + 1), pad(d.getDate())].join("-");
const day = (date: string) => date.split("-").reverse().join(".");
function timestamp(second: number) {
  return [
    Math.floor(second / 3600),
    Math.floor(second / 60) % 60,
    Math.floor(second % 60),
  ]
    .map(pad)
    .join(":");
}
function pressure(v?: Vitals) {
  const pair = meanPressure(v);
  return pair
    ? (pair.sys + "/" + pair.dia).replaceAll(".", ",") +
        (v?.sys2 != null ? "*" : "")
    : missing;
}
export function vitalsSummary(v?: Vitals) {
  return [
    pressure(v) !== missing ? "АД " + pressure(v) : "",
    v?.hr != null ? "ЧСС " + v.hr : "",
    v?.medication == null ? "" : "препараты " + (v.medication ? "да" : "нет"),
  ]
    .filter(Boolean)
    .join(" · ");
}

function AcousticGlossary() {
  return (
    <dl className="cardio-glossary">
      <dt>Jitter</dt>
      <dd>Изменчивость длительности соседних периодов звуковой волны.</dd>
      <dt>Shimmer</dt>
      <dd>Изменчивость амплитуды этих периодов.</dd>
      <dt>Spectral Tilt</dt>
      <dd>Отношение энергии низких и высоких частот в децибелах.</dd>
      <dt>HNR</dt>
      <dd>Отношение гармонической составляющей к шуму.</dd>
      <dt>Dipper / Non-Dipper</dt>
      <dd>
        Термины анализа СМАД специалистом: заметное снижение среднего давления
        во сне или небольшое/отсутствующее снижение. Приложение не
        классифицирует этот профиль.
      </dd>
      <dt>Hypoxic burden</dt>
      <dd>
        Клиническая оценка глубины и длительности падений SpO₂; наша площадь
        отклонения после звука не эквивалентна этой оценке.
      </dd>
    </dl>
  );
}

export function NightCardio({
  row,
  insights = [],
  onJournal,
}: {
  row?: CardioRow;
  insights?: string[];
  onJournal: () => void;
}) {
  const night = row?.night;
  return (
    <section
      className="wearable-correlation"
      aria-label="Акустическое напряжение и давление"
    >
      <h3>Акустическое напряжение · {number(night?.index, 0)} / 100</h3>
      <p>
        Личный ориентир {number(night?.baseline)} · разница в баллах{" "}
        {signed(night?.delta)}
      </p>
      {row?.recording.bedroomMode === "partner" && (
        <p>
          В режиме с партнёром в персональный анализ входят только эпизоды,
          отнесённые к подтверждённому профилю. Неопределённые эпизоды
          исключены.
        </p>
      )}
      {row?.recording.audioClockDiscontinuous === true && (
        <p>
          Запись прерывалась: сопоставление звука с медицинскими измерениями
          недоступно.
        </p>
      )}
      <small>
        Индекс «акустическое напряжение» условный, не измеряет нагрузку на
        сердце. Признаки зависят от микрофона и условий записи.
      </small>
      {night?.index == null && <p>Для расчёта пока мало звуковых данных.</p>}
      <p>{baselineNote}</p>
      <p>
        Jitter, % (ночь / ориентир) · {number(night?.acoustics?.jitterPct, 2)} /{" "}
        {number(row?.jitterBaseline, 2)}
        <br />
        Spectral Tilt, дБ (ночь / ориентир) · {number(
          night?.acoustics?.tiltDb,
        )}{" "}
        / {number(row?.tiltBaseline)}
        <br />
        Shimmer · {number(night?.acoustics?.shimmerPct, 2)} % · HNR ·{" "}
        {number(night?.acoustics?.hnrDb)} дБ
      </p>
      <AcousticGlossary />
      {night?.cycles == null && (
        <p>
          Недостаточно подходящих звуковых эпизодов для оценки акустических
          циклов.
        </p>
      )}
      {night?.cycles != null && (
        <p>
          Серия храпа, тишина 10–45 с и резкий всхрап · {night.cycles} за запись
          {night.cyclesPerHour !== null && (
            <> ({number(night.cyclesPerHour)} в час)</>
          )}
          .
          {row?.recording.rhythmModelAvailable && (
            <> Совпадений с метками ритма v7.2 — {night.confirmedCycles}.</>
          )}
        </p>
      )}
      <p>
        Вечер · {vitalsSummary(row?.evening) || missing}
        <br />
        Утро · {vitalsSummary(row?.morning) || missing}
      </p>
      <button type="button" className="outline-button" onClick={onJournal}>
        Внести АД и пульс в дневник
      </button>
      {insights.length > 0 && (
        <>
          <h3>Связь с давлением за всю историю</h3>
          {insights.map((text) => (
            <p key={text}>{text}</p>
          ))}
          <p>{comparison}</p>
        </>
      )}
      <p>{disclaimer}</p>
    </section>
  );
}

function VitalsCell({ value }: { value?: Vitals }) {
  return (
    <td>
      {pressure(value)} · {value?.hr ?? missing} ·{" "}
      {value?.medication == null ? missing : value.medication ? "да" : "нет"}
    </td>
  );
}

function DeviceSummary({ rows }: { rows: CardioRow[] }) {
  const devices = useMemo(
    () =>
      rows.flatMap(({ date, recording }) => {
        const abpm = recording.abpm ? summarizeAbpm(recording.abpm) : null;
        const response = recording.biometrics?.length
          ? analyzeEventResponse(recording)
          : null;
        return abpm || response?.total ? [{ date, abpm, response }] : [];
      }),
    [rows],
  );
  if (!devices.length)
    return <p>Нет пригодных сопоставленных измерений за этот период.</p>;
  const average = (p: { sys: number; dia: number } | null | undefined) =>
    p ? number(p.sys) + "/" + number(p.dia) : missing;
  return (
    <section className="cardio-devices">
      <h2>СМАД и сопоставление по времени после звуковой метки</h2>
      <p>
        Среднее АД по манжете в мм рт. ст. Снижение верхнего АД во сне указано
        относительно бодрствования. Отрицательное значение означает рост.
      </p>
      <p>
        Процент снижения среднего САД во сне — описательное сравнение, а не
        определение клинического профиля Dipper. Площадь снижения SpO₂ после
        звука — расчётное отклонение от уровня до эпизода, не клиническая
        hypoxic burden (гипоксическая нагрузка).
      </p>
      <div
        className="cardio-responsive-table"
        tabIndex={0}
        role="region"
        aria-label="Данные устройств по датам"
      >
        <table
          style={{ width: "100%", textAlign: "left", borderSpacing: "8px 4px" }}
        >
          <thead>
            <tr>
              <th>Дата</th>
              <th>Бодрствование</th>
              <th>Сон</th>
              <th>Снижение, %</th>
              <th>Подошло / всего</th>
              <th>Δ ЧСС, уд/мин</th>
              <th>SpO₂, п.п. × с</th>
            </tr>
          </thead>
          <tbody>
            {devices.map(({ date, abpm, response }) => (
              <tr key={date}>
                <th scope="row">{day(date).slice(0, 5)}</th>
                <td data-label="АД бодрствования">{average(abpm?.day)}</td>
                <td data-label="АД сна">{average(abpm?.night)}</td>
                <td data-label="Изменение САД, %">{signed(abpm?.sysDip)}</td>
                <td data-label="Подошло / всего">
                  {response ? response.count + "/" + response.total : missing}
                </td>
                <td data-label="Пульс, изменение">
                  {signed(response?.meanHrDelta)}
                </td>
                <td data-label="Снижение SpO₂, п. п. × с">
                  {number(response?.meanArea)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p>
        По пригодным эпизодам показаны среднее изменение пульса и средняя
        площадь снижения SpO₂ относительно уровня до звука. Прочерк означает,
        что данных недостаточно.
      </p>
    </section>
  );
}

export function DoctorReport({
  rows,
  from,
  to,
}: {
  rows: CardioRow[];
  from: string;
  to: string;
}) {
  const ranked = rows
    .flatMap((row) => row.episodes.map((event) => ({ row, event })))
    .sort((a, b) => b.event.score - a.event.score);
  // Сначала берём по одному примеру с разных ночей, затем дополняем до пяти.
  const seen = new Set<string>();
  const episodes = ranked
    .filter(({ row }) => {
      if (seen.has(row.date)) return false;
      seen.add(row.date);
      return true;
    })
    .slice(0, 5);
  for (const candidate of ranked) {
    if (episodes.length === 5) break;
    if (!episodes.includes(candidate)) episodes.push(candidate);
  }
  return (
    <article className="night-print-report doctor-report">
      <style>{`
@media print {
@page {size:A4 portrait; margin:12mm;}
html:has(.doctor-report) {background:white!important; color-scheme:light!important;}
body > .night-print-report.doctor-report {font:9pt/1.3 Arial,sans-serif; padding:0; color:#111!important; background:#fff!important; color-scheme:light;}
.doctor-report * {background:white!important; color:#111!important; box-shadow:none!important;}
.doctor-report h1 {margin:0 0 3mm; font: bold 16pt Arial,sans-serif;}
.doctor-report h2 {margin:3mm 0 1mm; font:bold 11pt Arial,sans-serif;}
.doctor-report p {margin:1.6mm 0; break-inside:avoid;}
.doctor-report thead {display:table-header-group;}
.doctor-report table th,.doctor-report table td {padding:0.8mm 0.4mm; text-align:center; font-size:8pt; line-height:1.2; border:0.25mm solid #999;}
.doctor-report table th {border-bottom:0.5mm solid #333; font-weight:700;}
.doctor-report td {white-space:nowrap; font-variant-numeric:tabular-nums;}
.doctor-report footer {break-inside:avoid;}
.doctor-report .cardio-devices {break-inside:auto;}
.doctor-report .cardio-devices tr {break-inside:avoid;}
.doctor-report .cardio-devices div {overflow:visible!important;}
}
`}</style>
      <h1>ХрапаНет · Наблюдения для кардиолога / сомнолога</h1>
      <p>
        {day(from)} — {day(to)} · Записей в таблице {rows.length}. {selection}
      </p>
      <p>
        Вечер и утро — АД (мм рт. ст.) · ЧСС (уд/мин) · приём назначенных врачом
        препаратов со слов пользователя. Ночью — ЧСС (уд/мин) и SpO₂ (%) с
        носимого устройства. Прочерк означает отсутствие данных. Звёздочка у АД
        означает среднее двух замеров.
      </p>
      <table aria-label="Показатели по ночам">
        <thead>
          <tr>
            <th>Дата</th>
            <th>
              Вечер
              <br />
              АД · ЧСС · преп.
            </th>
            <th>
              Утро
              <br />
              АД · ЧСС · преп.
            </th>
            <th>
              Храп
              <br />
              /ч
            </th>
            <th>
              Звуковые паузы
              <br />
              /ч
            </th>
            <th>
              Индекс
              <br />
              0–100
            </th>
            <th>
              Jitter
              <br />%
            </th>
            <th>
              Spectral Tilt
              <br />
              дБ
            </th>
            <th>
              Ночь
              <br />
              ЧСС · SpO₂
            </th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.recording.id}>
              <td>{day(row.date).slice(0, 5)}</td>
              <VitalsCell value={row.evening} />
              <VitalsCell value={row.morning} />
              <td>{number(row.snorePerHour)}</td>
              <td>{number(row.pausesPerHour)}</td>
              <td>
                {number(row.night.index, 0)} / {number(row.night.baseline, 0)}
              </td>
              <td>
                {number(row.night.acoustics?.jitterPct, 2)} /{" "}
                {number(row.jitterBaseline, 2)}
              </td>
              <td>
                {number(row.night.acoustics?.tiltDb)} /{" "}
                {number(row.tiltBaseline)}
              </td>
              <td>
                {number(row.hr)} · {number(row.spo2)}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <p>
        Метки храпа и похожих на паузу звуков за час записи. Это не индекс
        апноэ. Для акустического напряжения, Jitter и Spectral Tilt указаны
        значение за ночь / личный ориентир. {baselineNote}
      </p>
      <DeviceSummary rows={rows} />
      <footer>
        <h2>Примеры предполагаемого храпа</h2>
        {episodes.length ? (
          <>
            <p>
              Дата начала записи · местные часы (≈ — расчётное время, не
              медицинская синхронизация) · время от начала (чч:мм:сс) · оценка
              модели
            </p>
            {episodes.map(({ row, event }) => (
              <p key={row.recording.id + ":" + event.id}>
                {day(row.date)} ·{" "}
                {nightClockLabel(row.recording, event.startSecond) ??
                  "время неизвестно"}
                –
                {nightClockLabel(row.recording, event.endSecond) ??
                  "время неизвестно"}{" "}
                · +{timestamp(event.startSecond)}–{timestamp(event.endSecond)} ·{" "}
                {number(event.score, 2)}
              </p>
            ))}
          </>
        ) : (
          <p>Нет доступных эпизодов.</p>
        )}
        <p>
          <b>{disclaimer}</b>
        </p>
      </footer>
    </article>
  );
}

export function CardioReport({
  recordings,
  journals,
  now,
}: {
  recordings: Recording[];
  journals: Record<string, NightJournal>;
  now: number;
}) {
  const [days, setDays] = useState(14);
  const [printing, setPrinting] = useState(false);
  const [printError, setPrintError] = useState("");
  const [printStatus, setPrintStatus] = useState("");
  const [retainPrintReport, setRetainPrintReport] = useState(false);
  const macNative = isNativeMacPrint();
  const selector = "body > .doctor-report";
  const history = useMemo(
    () => buildCardioHistory(recordings, journals),
    [recordings, journals],
  );
  const start = new Date(now);
  const to = localDate(start);
  start.setDate(start.getDate() - days + 1);
  const from = localDate(start);
  const rows = useMemo(
    () =>
      onePerDate(history.rows)
        .filter((row) => row.date >= from && row.date <= to)
        .reverse(),
    [from, to, history.rows],
  );
  async function print() {
    if (printing) return;
    setPrintError("");
    setPrintStatus("");
    flushSync(() => {
      setPrinting(true);
      if (macNative) setRetainPrintReport(true);
    });
    try {
      if (isNativeMobile()) await printLocalMobileReport(selector);
      else if (macNative) await printLocalMacReport(selector);
      else window.print();
    } catch {
      setPrintError(
        macNative
          ? "Не удалось открыть диалог печати. Повторите попытку или сохраните локальный HTML-отчёт."
          : "Не удалось открыть диалог печати. Проверьте доступность системной печати или откройте отчёт в браузере.",
      );
    } finally {
      setPrinting(false);
    }
  }
  async function saveHtml() {
    if (printing) return;
    setPrinting(true);
    setPrintStatus("");
    try {
      const saved = await saveLocalMacReport(selector);
      if (saved) setPrintError("");
      setPrintStatus(
        saved
          ? "HTML-отчёт сохранён. Откройте его для печати или сохранения в PDF."
          : "Сохранение отменено.",
      );
    } catch {
      setPrintError("Не удалось сохранить HTML-отчёт. Повторите попытку.");
    } finally {
      setPrinting(false);
    }
  }
  return (
    <section
      className="trend-card"
      aria-label="Акустическое напряжение и АД"
      style={{ color: "#e8edff", fontSize: 13, lineHeight: 1.65 }}
    >
      <h2>Акустическое напряжение и АД</h2>
      <p>
        Индекс от 0 до 100 описывает особенности звука. {baselineNote} Прочерк
        означает, что данных пока мало.
      </p>
      <div
        style={{
          display: "flex",
          alignItems: "center",
          flexWrap: "wrap",
          gap: 12,
          marginBlock: 16,
        }}
      >
        <label>
          Период отчёта{" "}
          <select
            aria-label="Период отчёта"
            style={{
              background: "#0d1322",
              color: "#e8edff",
              border: "1px solid #52617e",
              borderRadius: 9,
              padding: 10,
            }}
            value={days}
            onChange={(event) => setDays(Number(event.target.value))}
          >
            <option value={14}>14 дней</option>
            <option value={30}>30 дней</option>
          </select>
        </label>
        <button
          type="button"
          className="outline-button"
          disabled={!rows.length || printing}
          style={{ height: "auto", whiteSpace: "normal", minHeight: 44 }}
          onClick={print}
        >
          <Printer size={16} /> Отчёт для врача (кардиолога / сомнолога)
        </button>
      </div>
      {printError && <p role="alert">{printError}</p>}
      {retainPrintReport && macNative && (
        <button
          type="button"
          className="outline-button"
          disabled={printing}
          onClick={saveHtml}
        >
          Сохранить отчёт (HTML)
        </button>
      )}
      {printStatus && <p role="status">{printStatus}</p>}
      {(printing || retainPrintReport) &&
        createPortal(
          <DoctorReport rows={rows} from={from} to={to} />,
          document.body,
        )}
      <p>
        {day(from)} — {day(to)} · {selection}
      </p>
      {rows.some((row) => row.night.index !== null) && (
        <IndexTrend rows={rows} from={from} days={days} />
      )}
      {rows.length ? (
        <div
          className="cardio-responsive-table"
          style={{ marginBlock: 12 }}
          role="region"
          aria-label="Индекс по датам"
          tabIndex={0}
        >
          <table
            style={{
              width: "100%",
              whiteSpace: "nowrap",
              textAlign: "left",
              borderSpacing: "10px 5px",
            }}
          >
            <thead>
              <tr>
                <th>Ночь</th>
                <th>Индекс</th>
                <th>Личный ориентир</th>
                <th>Разница</th>
                <th>АД вечером</th>
                <th>АД утром</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr key={row.recording.id}>
                  <th scope="row">{day(row.date).slice(0, 5)}</th>
                  <td data-label="Индекс">{number(row.night.index, 0)}</td>
                  <td data-label="Личный ориентир">
                    {number(row.night.baseline)}
                  </td>
                  <td data-label="Разница">{signed(row.night.delta)}</td>
                  <td data-label="АД вечером">{pressure(row.evening)}</td>
                  <td data-label="АД утром">{pressure(row.morning)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <p>За этот период нет завершённых записей.</p>
      )}
      <p>
        Звёздочка у АД означает среднее двух замеров. Для импорта СМАД и
        показаний часов откройте нужную ночь в истории.
      </p>
      <p className="night-cardio-notice">
        Акустический индекс не является медицинским измерением. Данные устройств
        и дневника показывают совпадения по времени, не причинную связь. При
        отсутствии измерений показатели не рассчитываются.
      </p>
      {rows.some(
        ({ recording }) => recording.abpm || recording.biometrics?.length,
      ) ? (
        <Disclosure title="Сводка данных устройств по ночам">
          <DeviceSummary rows={rows} />
        </Disclosure>
      ) : (
        <p>Нет локальных данных СМАД или часов за выбранный период.</p>
      )}
      <Disclosure title="Что значат акустические признаки">
        <AcousticGlossary />
      </Disclosure>
      <h3>Связь с давлением за всю историю</h3>
      <p>
        {comparison} Учитываем время измерений, длительность записи и отметки о
        препаратах. Если время или приём не указаны, сравниваем с такими же
        записями.
      </p>
      {history.insights.length ? (
        history.insights.map((insight) => <p key={insight}>{insight}</p>)
      ) : (
        <p>
          Для сравнения нужно хотя бы пять похожих ночей с утренним АД. В самой
          большой группе сейчас {history.count}. Вносите измерения в дневник
          ночи.
        </p>
      )}
      <p style={{ color: "#bcc8e0", fontSize: 12, marginTop: 10 }}>
        {disclaimer}
      </p>
    </section>
  );
}

function IndexTrend({
  rows,
  from,
  days,
}: {
  rows: CardioRow[];
  from: string;
  days: number;
}) {
  const byDay = new Map(rows.map((row) => [row.date, row.night]));
  const start = Date.parse(from);
  return (
    <figure style={{ margin: "18px 0 0" }}>
      <figcaption style={{ fontSize: 12, marginBottom: 10 }}>
        <span style={{ color: "#aa9aff" }}>▮ Индекс</span> ·{" "}
        <span style={{ color: "#79edeb" }}>━ Личный ориентир</span>
      </figcaption>
      <div
        aria-hidden="true"
        style={{
          display: "flex",
          gap: 3,
          height: 100,
          borderBottom: "1px solid #53627d",
          background:
            "linear-gradient(transparent 49%, #293149 50%, transparent 51%)",
        }}
      >
        {Array.from({ length: days }, (_, i) => {
          // Арифметика календарных дат без сдвига при смене часового пояса.
          const date = new Date(start + i * 86400000)
            .toISOString()
            .slice(0, 10);
          const night = byDay.get(date);
          return (
            <div
              key={date}
              style={{ flex: 1, position: "relative" }}
              title={
                day(date) +
                " · " +
                number(night?.index, 0) +
                " / " +
                number(night?.baseline)
              }
            >
              {night?.index != null && (
                <div
                  style={{
                    position: "absolute",
                    bottom: 0,
                    left: "12%",
                    right: "12%",
                    height: Math.max(1, night.index) + "%",
                    background: "#aa9aff",
                    borderRadius: "3px 3px 0 0",
                  }}
                />
              )}
              {night?.baseline != null && (
                <div
                  style={{
                    position: "absolute",
                    left: 0,
                    right: 0,
                    bottom: night.baseline + "%",
                    height: 2,
                    background: "#79edeb",
                  }}
                />
              )}
            </div>
          );
        })}
      </div>
      <div
        style={{
          display: "flex",
          justifyContent: "space-between",
          fontSize: 11,
          color: "#bcc8e0",
        }}
      >
        <span>{day(from)}</span>
        <span>
          {day(
            new Date(start + (days - 1) * 86400000).toISOString().slice(0, 10),
          )}
        </span>
      </div>
    </figure>
  );
}
