"use client";
import {
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import type { Recording } from "@/lib/recordings";
import { healthDeviceClock } from "@/lib/health-device-time";
import {
  getHealthDeviceImports,
  saveHealthDeviceImport,
  removeHealthDeviceImport,
} from "@/lib/recordings";
import {
  healthNightWindow,
  makeHealthDevicePreview,
  nativeHealthDeviceProvider,
  summarizeHealthDeviceImport,
  type HealthDeviceKind,
  type HealthDevicePreview,
  type HealthDeviceProvider,
  type HealthDeviceSummary,
  type HealthDeviceSource,
  type HealthNightWindow,
} from "@/lib/health-device-sync";

const labels: Record<HealthDeviceKind, string> = {
  heartRate: "Пульс",
  spo2: "SpO₂",
  respiratoryRate: "Частота дыхания",
  sleepStage: "Стадии сна",
  breathingDisturbances: "Показатель нарушений дыхания Apple (не AHI)",
  bloodPressure: "Артериальное давление",
};
type Props = {
  night: Recording;
  onSaved?: (summary: HealthDeviceSummary) => void | Promise<void>;
  onRemoved?: (source: HealthDeviceSource) => void | Promise<void>;
  /** Injectable test adapter. Production always selects the native platform provider. */
  provider?: HealthDeviceProvider | null;
};
const subscribe = () => () => {};
export function HealthDeviceSync({
  night,
  onSaved,
  onRemoved,
  provider: override,
}: Props) {
  const hydrated = useSyncExternalStore(
    subscribe,
    () => true,
    () => false,
  );
  const provider = useMemo(
    () =>
      override === undefined
        ? hydrated
          ? nativeHealthDeviceProvider()
          : null
        : override,
    [hydrated, override],
  );
  if (!provider) return null;
  const window = healthNightWindow(night);
  if (!window)
    return (
      <section
        className="settings-card mobile-analysis-card"
        aria-label="Данные здоровья с устройства"
      >
        <h3>Данные здоровья с устройства</h3>
        <p>
          Для импорта нужна завершённая запись с известным диапазоном времени не
          более 24 часов.
        </p>
      </section>
    );
  return (
    <SyncPanel
      key={JSON.stringify([
        night.id,
        night.status,
        night.startedAt,
        night.endedAt,
        night.duration,
        window.approximate,
        provider.source,
      ])}
      night={night}
      window={window}
      provider={provider}
      onSaved={onSaved}
      onRemoved={onRemoved}
    />
  );
}

function SyncPanel({
  night,
  window,
  provider,
  onSaved,
  onRemoved,
}: {
  night: Recording;
  window: HealthNightWindow;
  provider: HealthDeviceProvider;
  onSaved?: Props["onSaved"];
  onRemoved?: Props["onRemoved"];
}) {
  const [available, setAvailable] = useState<
    "loading" | "available" | "unavailable"
  >("loading");
  const [summary, setSummary] = useState<HealthDeviceSummary | null>(null);
  const [extra, setExtra] = useState(false);
  const [preview, setPreview] = useState<HealthDevicePreview | null>(null);
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState<"idle" | "read" | "save" | "remove">("idle");
  const [confirmRemove, setConfirmRemove] = useState(false);
  const [cancelPending, setCancelPending] = useState(false);
  const [sessionNight] = useState(night);
  const mounted = useRef(false);
  const operation = useRef(false);
  const generation = useRef(0);
  const pendingRead = useRef<number | null>(null);
  const prior = useRef<number | null>(null);
  const controller = useRef<AbortController | null>(null);
  const previewActive = useRef(false);
  const pageHidden = useRef(false);
  const isVisible = () =>
    !pageHidden.current && document.visibilityState !== "hidden";
  const sourceName =
    provider.source === "apple-health" ? "Apple Health" : "Health Connect";
  useEffect(() => {
    let live = true;
    mounted.current = true;
    Promise.all([provider.availability(), getHealthDeviceImports(sessionNight)])
      .then(([status, imports]) => {
        if (!live) return;
        setAvailable(status);
        const row = imports.find((r) => r.source === provider.source);
        if (row) setSummary(summarizeHealthDeviceImport(row));
      })
      .catch(() => {
        if (live) {
          setAvailable("unavailable");
          setMessage("Не удалось проверить доступность локального импорта.");
        }
      });
    return () => {
      live = false;
      mounted.current = false;
      // Invalidate the latest imperative request, not the initial render's token.
      // eslint-disable-next-line react-hooks/exhaustive-deps
      generation.current++;
      pendingRead.current = null;
      controller.current?.abort();
      controller.current = null;
      operation.current = false;
    };
    // Panel is keyed by exact night identity/window; provider is memoized.
  }, [sessionNight, provider]);
  useEffect(() => {
    const hide = (event: Event) => {
      if (event.type === "pagehide") pageHidden.current = true;
      else if (document.visibilityState !== "hidden") return;
      setConfirmRemove(false);
      // A system authorization sheet can temporarily hide the webview. Native
      // collection enforces its own lifecycle; don't cancel that request merely
      // for visibilitychange. A real pagehide, however, invalidates the request.
      const leavingRead =
        event.type === "pagehide" && pendingRead.current !== null;
      if (!previewActive.current && !controller.current && !leavingRead) return;
      generation.current++;
      previewActive.current = false;
      controller.current?.abort();
      setPreview(null);
      if (leavingRead) setCancelPending(true);
      setMessage(
        "Предпросмотр закрыт при уходе из приложения. Проверьте локальные наблюдения после возвращения.",
      );
      // Keep the local/native operation lock until its actual settlement.
    };
    const show = () => {
      pageHidden.current = false;
    };
    document.addEventListener("visibilitychange", hide);
    globalThis.window.addEventListener("pagehide", hide);
    globalThis.window.addEventListener("pageshow", show);
    return () => {
      document.removeEventListener("visibilitychange", hide);
      globalThis.window.removeEventListener("pagehide", hide);
      globalThis.window.removeEventListener("pageshow", show);
    };
  }, []);
  const cancel = () => {
    generation.current++;
    controller.current?.abort();
    controller.current = null;
    // Native permission/query completion may arrive after cancellation. Keep
    // the in-flight lock until it resolves, but discard its result.
    if (busy === "read") setCancelPending(true);
    else {
      operation.current = false;
      setBusy("idle");
    }
    previewActive.current = false;
    setPreview(null);
    setMessage("Импорт отменён. Сохранённые данные не изменены.");
  };
  const read = async () => {
    if (
      !isVisible() ||
      operation.current ||
      confirmRemove ||
      available !== "available"
    )
      return;
    operation.current = true;
    const token = ++generation.current;
    pendingRead.current = token;
    setBusy("read");
    setCancelPending(false);
    previewActive.current = false;
    setPreview(null);
    setMessage("");
    try {
      // Capture prior revision immediately before explicit read, preventing a stale
      // preview from replacing another tab's later confirmed import.
      const imports = await getHealthDeviceImports(night);
      if (token !== generation.current || !isVisible()) return;
      prior.current =
        imports.find((r) => r.source === provider.source)?.importedAt ?? null;
      const result = await provider.read(window, extra);
      if (token !== generation.current) return;
      if (!isVisible()) {
        setMessage(
          "Наблюдения не показаны в фоне. Повторите чтение после возвращения.",
        );
        return;
      }
      const state = (result as { state?: unknown } | null)?.state;
      if (state === "empty_or_denied") {
        setMessage(
          "За выбранную ночь нет доступных наблюдений. Это может означать отсутствие данных или ограничения доступа.",
        );
        return;
      }
      if (state === "unavailable") {
        setMessage("Чтение данных недоступно в этой сборке или на устройстве.");
        return;
      }
      if (state === "error") {
        setMessage(
          "Не удалось прочитать данные. Существующие наблюдения сохранены.",
        );
        return;
      }
      const next = makeHealthDevicePreview(
        night,
        provider.source,
        result,
        extra,
      );
      previewActive.current = true;
      setPreview(next);
    } catch {
      if (token === generation.current)
        setMessage(
          "Не удалось подготовить наблюдения. Существующие данные сохранены.",
        );
    } finally {
      if (mounted.current && pendingRead.current === token) {
        pendingRead.current = null;
        operation.current = false;
        setBusy("idle");
        setCancelPending(false);
      }
    }
  };
  const save = async () => {
    if (!isVisible() || operation.current || !preview || !previewActive.current)
      return;
    operation.current = true;
    const token = ++generation.current;
    const c = new AbortController();
    controller.current = c;
    setBusy("save");
    setMessage("");
    try {
      const saved = await saveHealthDeviceImport(night, preview, {
        confirmed: true,
        expectedPriorImportedAt: prior.current,
        signal: c.signal,
      });
      const result = summarizeHealthDeviceImport(saved);
      // A transaction that had already committed before the lifecycle event
      // cannot be rolled back. Reflect its durable state, but never reopen preview.
      if (mounted.current) setSummary(result);
      if (token !== generation.current || c.signal.aborted) return;
      previewActive.current = false;
      setPreview(null);
      setMessage("Наблюдения сохранены только на этом устройстве.");
      try {
        await onSaved?.(result);
      } catch {
        /* report refresh is optional; data already saved */
      }
    } catch {
      if (token === generation.current)
        setMessage(
          "Сохранение не выполнено. Возможно, запись или наблюдения изменились. Повторите чтение.",
        );
    } finally {
      if (controller.current === c) {
        controller.current = null;
        operation.current = false;
        if (mounted.current) setBusy("idle");
      }
    }
  };
  const remove = async () => {
    if (!isVisible() || operation.current || !confirmRemove || !summary) return;
    operation.current = true;
    const token = ++generation.current;
    const c = new AbortController();
    controller.current = c;
    setBusy("remove");
    setMessage("");
    try {
      await removeHealthDeviceImport(night, provider.source, {
        confirmed: true,
        expectedPriorImportedAt: summary.importedAt,
        signal: c.signal,
      });
      if (mounted.current) setSummary(null);
      if (token !== generation.current || c.signal.aborted) return;
      setConfirmRemove(false);
      previewActive.current = false;
      setPreview(null);
      setMessage("Локальные наблюдения этого источника удалены.");
      try {
        await onRemoved?.(provider.source);
      } catch {
        /* local deletion already committed */
      }
    } catch {
      if (token === generation.current) {
        setConfirmRemove(false);
        setMessage(
          "Удаление не выполнено. Возможно, запись или наблюдения изменились. Откройте запись заново.",
        );
      }
    } finally {
      if (controller.current === c) {
        controller.current = null;
        operation.current = false;
        if (mounted.current) setBusy("idle");
      }
    }
  };
  const displayClock = healthDeviceClock();
  const previewSummary = preview
    ? summarizeHealthDeviceImport({ ...preview, importedAt: 0 })
    : null;
  return (
    <section
      className="settings-card mobile-analysis-card"
      aria-label="Данные здоровья с устройства"
    >
      <h3>{sourceName} · данные выбранной ночи</h3>
      <p>
        {displayClock.format(window.startMs)} –{" "}
        {displayClock.format(window.endMs)}
      </p>
      <p>{displayClock.label}</p>
      {window.approximate && (
        <p role="note">
          Время записи приблизительное или содержит перерыв. Сопоставление со
          звуком по точным секундам недоступно.
        </p>
      )}
      <p>
        Читаются только выбранные наблюдения за этот интервал. Данные остаются
        локально; это не диагноз и не медицинское заключение. Источник «часы»
        отмечается только при известном происхождении.
      </p>
      {summary && (
        <div aria-label="Сохранённые наблюдения">
          <h4>Сохранено из {sourceName}</h4>
          <ObservationSummary summary={summary} clock={displayClock.format} />
          <p>
            При повторном сохранении будут заменены только данные этого
            источника.
          </p>
          {confirmRemove ? (
            <div role="group" aria-label="Подтверждение удаления наблюдений">
              <p>
                Удалить только локальную копию наблюдений этого источника?
                Запись, дневник, данные другого источника и данные в{" "}
                {sourceName} не изменятся.
              </p>
              <div className="record-buttons">
                <button
                  type="button"
                  className="outline-button"
                  disabled={busy !== "idle"}
                  onClick={() => void remove()}
                >
                  Удалить локальную копию
                </button>
                <button
                  type="button"
                  className="outline-button"
                  disabled={busy !== "idle"}
                  onClick={() => setConfirmRemove(false)}
                >
                  Отмена удаления
                </button>
              </div>
            </div>
          ) : (
            <button
              type="button"
              className="outline-button"
              disabled={busy !== "idle" || !!preview}
              onClick={() => setConfirmRemove(true)}
            >
              Удалить наблюдения этого источника
            </button>
          )}
        </div>
      )}
      {available === "loading" && <p role="status">Проверяем доступность…</p>}
      {available === "unavailable" && (
        <p>
          Автоматический импорт недоступен на этом устройстве или в этой сборке.
          Используйте ручной JSON-импорт.
        </p>
      )}
      {available === "available" && !preview && !confirmRemove && (
        <>
          <label>
            <input
              type="checkbox"
              checked={extra}
              disabled={busy !== "idle"}
              onChange={(e) => setExtra(e.target.checked)}
            />
            {provider.source === "apple-health"
              ? " Дополнительно прочитать показатель нарушений дыхания Apple (если доступен)"
              : " Дополнительно прочитать измерения давления"}
          </label>
          <div className="record-buttons">
            <button
              type="button"
              className="outline-button"
              disabled={busy !== "idle"}
              onClick={() => void read()}
            >
              Прочитать данные за эту ночь
            </button>
            {busy === "read" && (
              <button
                type="button"
                className="outline-button"
                onClick={cancel}
                disabled={cancelPending}
              >
                Отменить импорт
              </button>
            )}
          </div>
          {busy === "read" && (
            <p role="status">
              {cancelPending
                ? "Ожидаем завершения системного запроса…"
                : "Чтение наблюдений…"}
            </p>
          )}
        </>
      )}
      {previewSummary && (
        <div aria-label="Предпросмотр наблюдений">
          <h4>Предпросмотр · ещё не сохранено</h4>
          <ObservationSummary
            summary={previewSummary}
            clock={displayClock.format}
          />
          <div className="record-buttons">
            <button
              type="button"
              className="button-primary"
              disabled={busy !== "idle"}
              onClick={() => void save()}
            >
              Сохранить наблюдения
            </button>
            <button
              type="button"
              className="outline-button"
              disabled={busy !== "idle"}
              onClick={cancel}
            >
              Отменить импорт
            </button>
          </div>
        </div>
      )}
      {message && (
        <p role="status" aria-live="polite">
          {message}
        </p>
      )}
    </section>
  );
}

function ObservationSummary({
  summary,
  clock,
}: {
  summary: HealthDeviceSummary;
  clock: (ms: number) => string;
}) {
  return (
    <div>
      <p>
        Наблюдений: {summary.observationCount}. Часы:{" "}
        {summary.originCounts.watch}; другие устройства:{" "}
        {summary.originCounts.other}; источник неизвестен:{" "}
        {summary.originCounts.unknown}.
      </p>
      <p>
        Наблюдения с {clock(summary.firstMs)} по {clock(summary.lastMs)}.
        Интервал не означает непрерывные измерения.
      </p>
      <ul>
        {Object.entries(summary.counts).map(([kind, count]) => (
          <li key={kind}>
            {labels[kind as HealthDeviceKind]}: {count} наблюдений
          </li>
        ))}
      </ul>
      {Object.keys(summary.numeric).length > 0 && (
        <ul aria-label="Наблюдаемые значения">
          {Object.entries(summary.numeric).map(([kind, metric]) => {
            const unit =
              kind === "heartRate"
                ? "уд/мин"
                : kind === "spo2"
                  ? "%"
                  : kind === "respiratoryRate"
                    ? "вдох/мин"
                    : "ед. Apple";
            const number = (n: number) =>
              n.toLocaleString("ru-RU", { maximumFractionDigits: 1 });
            return (
              <li key={kind}>
                {labels[kind as HealthDeviceKind]}: {number(metric.min)}–
                {number(metric.max)} {unit} (наблюдаемый диапазон)
              </li>
            );
          })}
        </ul>
      )}
      {summary.bloodPressure && (
        <p>
          АД: {summary.bloodPressure.count} пар; отдельно систолическое{" "}
          {summary.bloodPressure.systolic.min}–
          {summary.bloodPressure.systolic.max}, диастолическое{" "}
          {summary.bloodPressure.diastolic.min}–
          {summary.bloodPressure.diastolic.max} мм рт. ст.
        </p>
      )}
      {summary.missingKinds.length > 0 && (
        <p>
          Нет доступных наблюдений:{" "}
          {summary.missingKinds.map((k) => labels[k]).join(", ")}.
        </p>
      )}
      {summary.state === "partial" && (
        <p>
          Выборка неполная{summary.truncated ? " (достигнут лимит)" : ""}.
          Отсутствие данных не означает норму или болезнь.
        </p>
      )}
    </div>
  );
}
