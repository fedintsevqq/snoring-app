"use client";

import { useRef, useState } from "react";
import { Disclosure } from "./Disclosure";
import { hasContinuousAudioClock, type Recording } from "@/lib/recordings";
import {
  type AbpmSession,
  beforeAbpm,
  duringSleep,
  isAbpmSession,
  parseAbpmCsv,
  parseAbpmInstant,
  summarizeAbpm,
} from "@/lib/abpm";

type Props = {
  recording: Recording;
  onSave: (session: AbpmSession | null) => Promise<void>;
  onPlay?: (startSecond: number, endSecond: number) => void;
};

const iso = (ms: number) =>
  Number.isFinite(ms) ? new Date(ms).toISOString() : "";
const fmt = (n: number | null) =>
  n === null ? "—" : n.toLocaleString("ru-RU", { maximumFractionDigits: 1 });

function Profile({
  session,
  recording,
  onPlay,
}: { session: AbpmSession } & Pick<Props, "recording" | "onPlay">) {
  const { dayStats, nightStats, sysDip } = summarizeAbpm(session);
  const continuous = hasContinuousAudioClock(recording);
  return (
    <>
      <ul>
        {(
          [
            ["Бодрствование", dayStats],
            ["Сон", nightStats],
          ] as const
        ).map(([name, stats]) => (
          <li key={name}>
            {name} · замеров {stats.count}, часовых интервалов {stats.hours} ·{" "}
            {stats.average
              ? fmt(stats.average.sys) +
                "/" +
                fmt(stats.average.dia) +
                " мм рт. ст."
              : "мало данных"}
          </li>
        ))}
      </ul>
      <p>
        Разница среднего верхнего давления во сне относительно бодрствования:{" "}
        {sysDip === null ? "мало данных" : fmt(sysDip) + " %"}. Отрицательное
        значение означает рост.
      </p>
      <small>
        Для отображения средних и процента нужен минимум: 20 замеров в 8 разных
        часовых интервалах бодрствования и 7 в 4 интервалах сна. Это фильтр
        полноты данных, а не диагностика. Часовые интервалы отсчитываются от
        первого замера каждой группы. Для сравнения нужны оба средних.
      </small>
      <p>
        Dipper — заметное снижение среднего давления во сне; Non-Dipper —
        небольшое или отсутствующее снижение. Это термины анализа СМАД
        специалистом; приложение не классифицирует профиль. Здесь указан только
        процент различия средних значений давления.
      </p>
      {!continuous && (
        <p role="status">
          Аудиозапись содержит паузу или разрыв временной шкалы. Реальные замеры
          показаны, но сопоставление храпа, пульса, SpO₂ и прослушивание
          фрагментов недоступны.
        </p>
      )}
      <Disclosure title={"Все замеры · " + session.readings.length}>
        <small>
          Время показано в часовом поясе устройства:{" "}
          {Intl.DateTimeFormat().resolvedOptions().timeZone}. Сопоставление
          использует последние непрерывные 1–4 минуты в интервале от 5 до 1
          минуты перед реальным замером, исключая ±1 минуту от других замеров.
          Это лишь приближённая защита от шума манжеты; время накачивания
          неизвестно. Она не доказывает ни отсутствие шума, ни связь давления с
          храпом. Прочерк означает отсутствие надёжных данных.
        </small>
        <ol
          className="wearable-event-timeline"
          style={{ maxHeight: 360, overflowY: "auto" }}
        >
          {session.readings.map((row) => {
            const { clip, snores, heartRate, spo2 } = beforeAbpm(
              session,
              recording,
              row.timestamp,
            );
            const time = new Date(row.timestamp).toLocaleString("ru-RU", {
              timeZoneName: "short",
            });
            return (
              <li key={row.timestamp}>
                <b>
                  {time} ·{" "}
                  {duringSleep(session, row.timestamp)
                    ? "сон"
                    : "бодрствование"}
                </b>
                <span>
                  {row.sys}/{row.dia} мм рт. ст. · пульс по тонометру{" "}
                  {row.hr ?? "—"}
                </span>
                {clip ? (
                  <>
                    <span>
                      Метки храпа {snores ?? "—"} · пульс {fmt(heartRate)} ·
                      SpO₂ {spo2 === null ? "—" : fmt(spo2) + " %"} (если есть
                      данные датчика)
                    </span>
                    {onPlay && recording.size > 0 && (
                      <span className="wearable-import-actions">
                        <button
                          type="button"
                          aria-label={"Прослушать фрагмент до замера " + time}
                          onClick={() =>
                            onPlay(clip.startSecond, clip.endSecond)
                          }
                        >
                          Слушать · {fmt(clip.endSecond - clip.startSecond)} с
                        </button>
                      </span>
                    )}
                  </>
                ) : (
                  <span>Нет сопоставимого фрагмента</span>
                )}
              </li>
            );
          })}
        </ol>
      </Disclosure>
    </>
  );
}

export function AbpmPanel(props: Props) {
  return <Editor key={props.recording.id} {...props} />;
}

function Editor({ recording, onSave, onPlay }: Props) {
  const fileInput = useRef<HTMLInputElement>(null);
  const [draft, setDraft] = useState<AbpmSession>();
  const [bounds, setBounds] = useState<[string, string]>();
  const [approvedBounds, setApprovedBounds] = useState(false);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState("");
  const [confirmDelete, setConfirmDelete] = useState(false);
  const session = draft ?? recording.abpm;
  const valid = isAbpmSession(session, recording);
  function stage(next: AbpmSession) {
    setDraft(next);
    setBounds([iso(next.sleepStart), iso(next.sleepEnd)]);
    setApprovedBounds(false);
  }
  async function load(file: File) {
    setBusy(true);
    setConfirmDelete(false);
    try {
      if (!/\.csv$/i.test(file.name) || file.size > 1024 * 1024)
        throw new Error("Выберите CSV до 1 МБ.");
      stage(parseAbpmCsv(await file.text(), recording));
      setStatus("Проверьте границы сна и сохраните данные.");
    } catch (error) {
      setStatus(
        error instanceof Error ? error.message : "Не удалось прочитать файл.",
      );
    } finally {
      setBusy(false);
    }
  }
  async function save(next: AbpmSession | null) {
    if (next && (!approvedBounds || !isAbpmSession(next, recording))) return;
    setBusy(true);
    try {
      await onSave(next);
      setStatus(
        next ? "Данные сохранены на устройстве." : "Данные СМАД удалены.",
      );
      setDraft(undefined);
      setBounds(undefined);
      setApprovedBounds(false);
      setConfirmDelete(false);
    } catch {
      setStatus("Не удалось сохранить изменения. Данные не изменены.");
    } finally {
      setBusy(false);
    }
  }
  return (
    <section
      className="wearable-correlation wearable-import"
      aria-label="Суточное мониторирование давления"
    >
      <h3>СМАД и давление во сне</h3>
      <p>
        Загрузите CSV с реальными замерами за сутки. Файл остаётся на
        устройстве. Столбец hr необязателен.
      </p>
      <small>
        <code>timestamp,sys,dia,hr</code>
        <br />
        <code>2026-03-03T23:15:00+03:00,120,80,68</code>
      </small>
      <input
        hidden
        ref={fileInput}
        type="file"
        accept=".csv,text/csv"
        aria-label="Файл СМАД"
        onChange={(event) => {
          const file = event.target.files?.[0];
          event.target.value = "";
          if (file) void load(file);
        }}
      />
      <div className="wearable-import-actions">
        <button
          type="button"
          disabled={busy}
          onClick={() => fileInput.current?.click()}
        >
          Выбрать CSV
        </button>
        {recording.abpm && !draft && !confirmDelete && (
          <button
            type="button"
            disabled={busy}
            onClick={() => setConfirmDelete(true)}
          >
            Удалить СМАД
          </button>
        )}
        {confirmDelete && (
          <>
            <button
              type="button"
              disabled={busy}
              onClick={() => void save(null)}
            >
              Подтвердить удаление
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => setConfirmDelete(false)}
            >
              Отмена
            </button>
          </>
        )}
      </div>
      {session && (
        <>
          <small>
            Укажите реальные начало и конец сна, а не только время аудиозаписи.
            Время в ISO 8601 с явным смещением или Z (UTC). Вне интервала сна
            замеры относятся к бодрствованию.
          </small>
          <div className="journal-fields">
            {(["sleepStart", "sleepEnd"] as const).map((key, i) => (
              <label key={key}>
                {key === "sleepStart" ? "Заснули" : "Проснулись"}
                <input
                  type="text"
                  spellCheck={false}
                  autoComplete="off"
                  disabled={busy || confirmDelete}
                  style={{ width: "100%", padding: 8, colorScheme: "dark" }}
                  value={bounds?.[i] ?? iso(session[key])}
                  placeholder="2026-03-03T23:15:00+03:00"
                  onChange={(event) => {
                    const next: [string, string] = [
                      ...(bounds ?? [
                        iso(session.sleepStart),
                        iso(session.sleepEnd),
                      ]),
                    ];
                    next[i] = event.target.value;
                    setBounds(next);
                    setApprovedBounds(false);
                    setDraft({
                      ...session,
                      [key]: parseAbpmInstant(event.target.value),
                    });
                    setStatus("");
                  }}
                />
              </label>
            ))}
          </div>
          {draft && (
            <>
              <label>
                <input
                  type="checkbox"
                  checked={approvedBounds}
                  disabled={busy || !valid}
                  onChange={(event) => setApprovedBounds(event.target.checked)}
                />{" "}
                Подтверждаю реальные границы сна
              </label>
              <div className="wearable-import-actions">
                <button
                  type="button"
                  disabled={busy || !valid || !approvedBounds}
                  onClick={() => void save(draft)}
                >
                  {recording.abpm ? "Обновить СМАД" : "Сохранить СМАД"}
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => {
                    setDraft(undefined);
                    setBounds(undefined);
                    setApprovedBounds(false);
                    setStatus("");
                  }}
                >
                  Отменить изменения
                </button>
              </div>
            </>
          )}
          {valid ? (
            draft && !approvedBounds ? (
              <p>Подтвердите границы сна для расчёта показателей.</p>
            ) : (
              <Profile
                session={session}
                recording={recording}
                onPlay={onPlay}
              />
            )
          ) : (
            <p role="alert">
              Укажите начало и конец сна в пределах записи. Время конца должно
              быть позже начала.
            </p>
          )}
          <small>
            Измерения по времени не устанавливают причинной связи с храпом и не
            являются диагнозом.
          </small>
        </>
      )}
      <p role="status">{busy ? "Обработка…" : status}</p>
    </section>
  );
}
