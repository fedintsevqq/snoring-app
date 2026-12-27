"use client";
import { useId, useMemo, useState } from "react";
import { Disclosure } from "./Disclosure";
import {
  planRetentionReview,
  verifiesExternalArchive,
  type BlockReason,
  type Policy,
  type RetentionPlan,
  type RetentionRow,
} from "@/lib/retention-review-plan";

export type RetentionReviewPanelProps = {
  /** Minimal metadata supplied by caller; unknown pin/archive/ML flags stay unknown. */
  rows: readonly RetentionRow[];
  /** Independent measurements and current time; all choices are preview-only. */
  policy: Omit<Policy, "enabled" | "days"> & { days?: Policy["days"] };
};
const reasonLabels: Record<BlockReason, string> = {
  "policy-disabled": "Просмотр плана выключен",
  "duplicate-or-invalid-id": "Не удалось однозначно определить запись",
  "unknown-state": "Не подтверждён статус, защита или другая информация",
  "active-or-recovery": "Активная, незавершённая или восстановленная запись",
  "pinned-or-protected": "Закреплённая запись или защищённые данные",
  "ml-unexported":
    "Статус данных для обучения не подтверждён или данные не экспортированы",
  recent: "Недавняя запись",
  "archive-not-verified": "Нет подтверждения полного внешнего архива",
  "invalid-byte-count": "Размер аудио неизвестен или отсутствует",
};
function bytesLabel(bytes: number | null) {
  if (bytes === null) return "неизвестно";
  if (bytes === 0) return "0 Б";
  const [scale, unit] =
    bytes >= 1e9
      ? [1e9, "ГБ"]
      : bytes >= 1e6
        ? [1e6, "МБ"]
        : bytes >= 1e3
          ? [1e3, "КБ"]
          : [1, "Б"];
  return `${(bytes / Number(scale)).toLocaleString("ru-RU", { maximumFractionDigits: 2 })} ${unit}`;
}
function ReviewSummary({
  plan,
  rows,
  now,
}: {
  plan: RetentionPlan;
  rows: readonly RetentionRow[];
  now: number;
}) {
  const counts = new Map<BlockReason, number>();
  for (const item of plan.protected)
    counts.set(item.reason, (counts.get(item.reason) ?? 0) + 1);
  // A receipt is only a supplied record of prior verification; this component
  // has no I/O capability to validate a physically mounted archive.
  const receipts = rows.filter((row) =>
    verifiesExternalArchive(row, now),
  ).length;
  return (
    <div role="status" aria-live="polite">
      <p>
        Проверено записей: <strong>{rows.length}</strong>. Отложены:{" "}
        <strong>{plan.protected.length}</strong>.
      </p>
      <p>
        Сумма размеров аудио по метаданным (оценка):{" "}
        {bytesLabel(plan.knownAudioBytes)}. Записей с неизвестным размером или
        идентификатором: {plan.unknownAudioRows}.
      </p>
      <p>
        Физически свободно: {bytesLabel(plan.measuredVolumeFreeBytes)}. Остаток
        лимита приложения: {bytesLabel(plan.measuredOriginRemainingBytes)}. Это
        разные оценки, их нельзя складывать.
      </p>
      {receipts === 0 ? (
        <p>
          Нет подтверждений полных внешних архивов. Записи без подтверждения не
          предлагаются к освобождению места.
        </p>
      ) : (
        <p>
          Передано подтверждений внешних архивов: {receipts}. Доступность
          внешнего носителя здесь не проверяется.
        </p>
      )}
      <p>
        Записей для дальнейшего ручного просмотра:{" "}
        <strong>{plan.proposed.length}</strong>, потенциальный размер аудио:{" "}
        {bytesLabel(plan.proposedAudioBytes)}. Это не гарантированный объём
        свободного места.
      </p>
      {plan.proposed.length > 0 && (
        <ul aria-label="Записи для ручного просмотра">
          {plan.proposed.slice(0, 20).map((item) => {
            const row = rows.find((value) => value.id === item.id);
            const date = new Date(row?.endedAt ?? NaN);
            return (
              <li key={item.id}>
                {Number.isFinite(date.getTime())
                  ? date.toLocaleString("ru-RU")
                  : "Дата неизвестна"}{" "}
                · {bytesLabel(item.potentialAudioBytes)}
              </li>
            );
          })}
          {plan.proposed.length > 20 && (
            <li>Ещё {plan.proposed.length - 20} записей</li>
          )}
        </ul>
      )}
      {plan.unfilledDesiredBytes !== null && plan.unfilledDesiredBytes > 0 && (
        <p>
          Не покрыто целевым планом: {bytesLabel(plan.unfilledDesiredBytes)}.
        </p>
      )}
      {counts.size > 0 && (
        <ul aria-label="Причины защиты записей">
          {Array.from(counts, ([reason, count]) => (
            <li key={reason}>
              {reasonLabels[reason]}: {count}
            </li>
          ))}
        </ul>
      )}
      {plan.proposed.length === 0 && (
        <p>
          Нет записей, которые можно безопасно предложить к проверке для
          освобождения места.
        </p>
      )}
      <p>
        <strong>Файлы не удалены.</strong> План не создаёт архив и не запускает
        автоматическое удаление или сжатие.
      </p>
    </div>
  );
}
/** Local advisory preview; no IDB/native access, no actions on recordings. */
export function RetentionReviewPanel({
  rows,
  policy,
}: RetentionReviewPanelProps) {
  const id = useId();
  const [days, setDays] = useState<Policy["days"]>(policy.days ?? 30);
  const [review, setReview] = useState(false);
  const result = useMemo(() => {
    if (!review) return null;
    try {
      return {
        plan: planRetentionReview(rows, { ...policy, days, enabled: true }),
        error: false,
      };
    } catch {
      return { plan: null, error: true };
    }
  }, [review, rows, policy, days]);
  return (
    <section className="cardio-disclosure" aria-label="План хранения аудио">
      <Disclosure title="План хранения аудио">
        <p>
          Посмотрите, какие старые записи можно будет рассмотреть после проверки
          полного внешнего архива. Это только план: файлы не удаляются, формат
          записи не меняется.
        </p>
        <fieldset aria-label="Минимальный возраст записи">
          <legend>Хранить не менее</legend>
          <div className="retention-age-options">
            {([7, 30, 90] as const).map((value) => (
              <label key={value} className="retention-age-choice">
                <input
                  type="radio"
                  name={id}
                  value={value}
                  checked={days === value}
                  onChange={() => {
                    setDays(value);
                    setReview(false);
                  }}
                />
                {value} дней
              </label>
            ))}
          </div>
        </fieldset>
        <p>
          Защищены минимум две последние записи, закреплённые, активные,
          восстановленные записи и данные с неизвестным статусом.
        </p>
        <button
          type="button"
          className="outline-button"
          onClick={() => setReview((value) => !value)}
        >
          {review ? "Скрыть расчёт" : "Рассчитать план"}
        </button>
        {result?.error && (
          <p role="status">
            Не удалось рассчитать безопасный план. Файлы не удалены.
          </p>
        )}
        {result?.plan && (
          <ReviewSummary plan={result.plan} rows={rows} now={policy.now} />
        )}
      </Disclosure>
    </section>
  );
}
