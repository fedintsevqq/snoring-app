import { Disclosure } from "./Disclosure";
import {
  estimateNightAudioBytes,
  evaluateNightStorageBudget,
} from "@/lib/night-storage-budget";

export type NightStorageBudgetPanelProps = {
  /** App-origin storage estimate, not the physical disk capacity. */
  storageEstimate: { used: number | null; quota: number | null } | null;
  /** Independent native free-space measurement, if provided by the OS. */
  volumeFreeBytes?: number | null;
};

const validBytes = (value: number | null | undefined): number | null =>
  typeof value === "number" && Number.isSafeInteger(value) && value >= 0
    ? value
    : null;
const formatGB = (bytes: number, roundUp = false) => {
  const gb = roundUp ? Math.ceil(bytes / 1e7) / 100 : bytes / 1e9;
  return `${gb.toLocaleString("ru-RU", { maximumFractionDigits: 2 })} ГБ`;
};
const formatAvailable = (bytes: number | null) =>
  bytes === null
    ? "неизвестно"
    : bytes > 0 && bytes < 1e7
      ? "менее 0,01 ГБ"
      : `≈ ${formatGB(bytes)}`;

/** Pre-flight estimate for current native mobile PCM capture only.
 * Does not probe storage, alter recording controls or remove any files. */
export function NightStorageBudgetPanel({
  storageEstimate,
  volumeFreeBytes = null,
}: NightStorageBudgetPanelProps) {
  const volume = validBytes(volumeFreeBytes);
  const quota = validBytes(storageEstimate?.quota);
  const used = validBytes(storageEstimate?.used);
  const availableOrigin =
    quota === null || used === null ? null : Math.max(0, quota - used);
  const hours = [8, 12] as const;
  const plans = hours.map((duration) => ({
    hours: duration,
    audioBytes: estimateNightAudioBytes(duration * 3600, "pcm16-mono16k")
      .audioBytes,
    ...evaluateNightStorageBudget({
      volumeFreeBytes: volume,
      originQuotaBytes: quota,
      originUsedBytes: used,
      capture: "native",
      encoding: "pcm16-mono16k",
      targetSeconds: duration * 3600,
      elapsedSeconds: 0,
      capturedBytes: 0,
      stagedBytes: 0,
    }),
  }));
  const lowVolume = plans.find(
    (plan) => volume !== null && volume < plan.requiredVolumeBytes,
  );
  const lowOrigin = plans.find(
    (plan) =>
      availableOrigin !== null && availableOrigin < plan.requiredOriginBytes,
  );
  const notices: string[] = [];
  if (lowVolume)
    notices.push(
      `Свободного места на устройстве мало для планируемых ${lowVolume.hours} часов записи с импортом.`,
    );
  if (lowOrigin)
    notices.push(
      `Лимит хранилища приложения не покрывает импорт за ${lowOrigin.hours} часов записи.`,
    );
  if (volume === null && availableOrigin === null)
    notices.push("Не удалось оценить запас свободного места.");
  else if (volume === null)
    notices.push("Свободное место на устройстве неизвестно.");
  else if (availableOrigin === null)
    notices.push("Лимит хранилища приложения неизвестен.");
  else if (!lowVolume && !lowOrigin)
    notices.push(
      "По текущей оценке запас рассчитан на 12 часов, но это не гарантия записи.",
    );
  return (
    <section className="cardio-disclosure" aria-label="Место для ночной записи">
      <div
        className="cardio-disclosure-panel"
        role="status"
        style={{ paddingTop: 10 }}
      >
        <p style={{ margin: 0, fontSize: 13 }}>
          <strong>Место для ночной записи</strong>
          <br />
          Аудио:{" "}
          {plans
            .map((plan) => `${plan.hours} ч ≈ ${formatGB(plan.audioBytes)}`)
            .join(" · ")}
        </p>
        <p style={{ marginBlock: "6px 0", fontSize: 13 }}>
          {notices.join(" ")}
        </p>
      </div>
      <Disclosure title="Расчёт места и ограничения">
        <p>
          Текущий формат записи: WAV (PCM 16 бит, моно, 16 кГц). Размер зависит
          от длительности записи.
        </p>
        <p>
          С учётом временной копии при переносе аудио в историю и запаса
          свободного места:
        </p>
        <ul>
          {plans.map((plan) => (
            <li key={plan.hours}>
              <strong>{plan.hours} ч:</strong> устройство — около{" "}
              {formatGB(plan.requiredVolumeBytes, true)}; лимит приложения —
              около {formatGB(plan.requiredOriginBytes, true)}.
            </li>
          ))}
        </ul>
        <p>Физически свободно: {formatAvailable(volume)}.</p>
        <p>
          Лимит хранилища приложения: {formatAvailable(availableOrigin)}{" "}
          осталось по оценке.
        </p>
        <p>
          Это два разных ограничения, их нельзя складывать. Размер временной
          копии, накладные расходы и свободное место могут меняться. Расчёт не
          запускает запись и не удаляет данные.
        </p>
      </Disclosure>
    </section>
  );
}
