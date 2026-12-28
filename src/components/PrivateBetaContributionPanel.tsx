"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import {
  createPrivateBetaContribution,
  verifyPrivateBetaReceipt,
  type ContributionConsent,
} from "@/lib/private-beta-contribution";
import {
  extractPrivateBetaNativeClip,
  getOrCreatePrivateBetaParticipantId,
  isPrivateBetaNativeRecording,
  type PrivateBetaRecording,
} from "@/lib/private-beta-native-clip";
import { isNativeMobile } from "@/lib/mobile-night-recorder";
import { saveMobileBlob } from "@/lib/mobile-file-export";

type SaveResult = "saved" | "download-requested" | "cancelled";
type ClipReader = typeof extractPrivateBetaNativeClip;
type Props = {
  night: PrivateBetaRecording;
  readClip?: ClipReader;
  saveContribution?: (blob: Blob, fileName: string) => Promise<SaveResult>;
};
type ClipLabel = "" | "snore" | "other" | "uncertain";
const consentItems = [
  [
    "optIn",
    "Я добровольно предоставляю только выбранный фрагмент для частного обучения модели храпа.",
  ],
  ["selectedClipsReviewed", "Я прослушал и проверил этот фрагмент."],
  [
    "allAudiblePersonsConsented",
    "Все слышимые люди осознанно согласились на передачу; записи детей исключены.",
  ],
  [
    "noPrivateConversation",
    "В фрагменте нет личных разговоров и чувствительных сведений.",
  ],
  [
    "understoodWithdrawalLimits",
    "Я понимаю право на отзыв и что уже обученные модели могут потребовать переобучения.",
  ],
] as const;
type ConsentKey = (typeof consentItems)[number][0];
type Checks = Record<ConsentKey, boolean>;
const emptyChecks = (): Checks => ({
  optIn: false,
  selectedClipsReviewed: false,
  allAudiblePersonsConsented: false,
  noPrivateConversation: false,
  understoodWithdrawalLimits: false,
});

async function saveLocally(blob: Blob, fileName: string): Promise<SaveResult> {
  if (isNativeMobile())
    return (await saveMobileBlob(blob, fileName)) ? "saved" : "cancelled";
  // A browser click requests a download. It cannot prove the OS saved the file.
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  try {
    anchor.href = url;
    anchor.download = fileName;
    anchor.hidden = true;
    document.body.append(anchor);
    anchor.click();
    return "download-requested";
  } finally {
    anchor.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
  }
}

function stopPreviewPlayback(audio: HTMLAudioElement | null) {
  if (!audio) return;
  audio.pause();
  audio.removeAttribute("src");
  audio.load();
}

/** Opt-in UI for a single already recorded native WAV clip. It never requests
 * a microphone, calls an upload API, reads a journal or sends a network request. */
export function PrivateBetaContributionPanel(props: Props) {
  if (!isPrivateBetaNativeRecording(props.night)) return null;
  return (
    <ContributionPanel
      key={props.night.id + ":" + props.night.size}
      {...props}
    />
  );
}
function ContributionPanel({
  night,
  readClip = extractPrivateBetaNativeClip,
  saveContribution = saveLocally,
}: Props) {
  const maxDuration = Math.floor(night.duration);
  const [start, setStart] = useState("0");
  const [duration, setDuration] = useState(String(Math.min(5, maxDuration)));
  const [preview, setPreview] = useState<{ blob: Blob; url: string } | null>(
    null,
  );
  const [played, setPlayed] = useState(false);
  const [label, setLabel] = useState<ClipLabel>("");
  const [checks, setChecks] = useState<Checks>(emptyChecks);
  const [pending, setPending] = useState(false);
  const [message, setMessage] = useState("");
  const [receiptMessage, setReceiptMessage] = useState("");
  const [secret, setSecret] = useState("");
  const [expected, setExpected] = useState<{
    packageId: string;
    envelopeSha256: string;
    clipSha256: string[];
  } | null>(null);
  const live = useRef(false);
  const operation = useRef<AbortController | null>(null);
  const previewUrl = useRef<string | null>(null);
  const previewAudio = useRef<HTMLAudioElement>(null);
  const attachPreviewAudio = useCallback((audio: HTMLAudioElement | null) => {
    if (previewAudio.current !== audio)
      stopPreviewPlayback(previewAudio.current);
    previewAudio.current = audio;
  }, []);

  const clearPreview = useCallback(() => {
    stopPreviewPlayback(previewAudio.current);
    if (previewUrl.current) URL.revokeObjectURL(previewUrl.current);
    previewUrl.current = null;
    setPreview(null);
    setPlayed(false);
    setLabel("");
    setChecks(emptyChecks());
  }, []);
  useEffect(() => {
    live.current = true;
    const stop = () => operation.current?.abort();
    const invalidate = () => {
      // A page in the back-forward cache can preserve both mounted React
      // state and its DOM. Invalidate async work and remove private preview,
      // approval and one-time key synchronously before that snapshot. Keep
      // only the nonsecret identity of any previously confirmed saved package.
      stop();
      flushSync(() => {
        clearPreview();
        setSecret("");
        setMessage(
          "Предпросмотр и согласия сброшены при уходе со страницы. Ключ, если отображался, забыт. Если защищённый файл успел сохраниться, он не удалён. Ничего не отправлялось автоматически.",
        );
      });
    };
    const restore = (event: PageTransitionEvent) => {
      if (event.persisted) invalidate();
    };
    // Do not handle visibilitychange: a native file-picker sheet may hide
    // the WebView while the explicit save is still legitimately in progress.
    window.addEventListener("pagehide", invalidate);
    window.addEventListener("pageshow", restore);
    return () => {
      live.current = false;
      stop();
      window.removeEventListener("pagehide", invalidate);
      window.removeEventListener("pageshow", restore);
      if (previewUrl.current) URL.revokeObjectURL(previewUrl.current);
      previewUrl.current = null;
    };
  }, [clearPreview]);
  const selectionChanged = () => {
    clearPreview();
    setMessage("");
    setReceiptMessage("");
  };
  const startNumber = Number(start);
  const durationNumber = Number(duration);
  const valid =
    start.trim() !== "" &&
    duration.trim() !== "" &&
    Number.isSafeInteger(startNumber) &&
    startNumber >= 0 &&
    Number.isSafeInteger(durationNumber) &&
    durationNumber >= 1 &&
    durationNumber <= 30 &&
    startNumber + durationNumber <= maxDuration;
  const consentReady = consentItems.every(([key]) => checks[key]);
  const canSave =
    !!preview &&
    played &&
    label !== "" &&
    consentReady &&
    !expected &&
    !pending;
  const begin = () => {
    if (operation.current) return null;
    const controller = new AbortController();
    operation.current = controller;
    setPending(true);
    setMessage("");
    return controller;
  };
  const active = (controller: AbortController) =>
    live.current &&
    !controller.signal.aborted &&
    operation.current === controller;
  const finish = (controller: AbortController) => {
    if (operation.current === controller) operation.current = null;
    if (live.current) setPending(false);
  };
  const prepare = async () => {
    if (!valid || expected) return;
    const controller = begin();
    if (!controller) return;
    clearPreview();
    try {
      const blob = await readClip(
        night,
        startNumber,
        durationNumber,
        controller.signal,
      );
      if (!active(controller)) return;
      const url = URL.createObjectURL(blob);
      previewUrl.current = url;
      setPreview({ blob, url });
      setMessage(
        "Фрагмент подготовлен на устройстве. Прослушайте его целиком перед согласием.",
      );
    } catch {
      if (active(controller))
        setMessage(
          "Не удалось безопасно подготовить фрагмент. Аудио не отправлено и не изменено.",
        );
    } finally {
      finish(controller);
    }
  };
  const exportClip = async () => {
    if (!canSave || !preview || !label) return;
    const controller = begin();
    if (!controller) return;
    let result:
      Awaited<ReturnType<typeof createPrivateBetaContribution>> | undefined;
    try {
      // Create/reuse a random installation-local pseudonym only after the user
      // opts in. Do not query their account, profile or any journal data.
      const participantId = getOrCreatePrivateBetaParticipantId();
      const consent: ContributionConsent = {
        consentVersion: 1,
        purpose: "private-snore-training",
        optIn: true,
        selectedClipsReviewed: true,
        allAudiblePersonsConsented: true,
        noPrivateConversation: true,
        understoodWithdrawalLimits: true,
      };
      result = await createPrivateBetaContribution(participantId, consent, [
        {
          wav: preview.blob,
          label,
          labelProvenance: "participant-self-review",
        },
      ]);
      if (!active(controller)) return;
      const saved = await saveContribution(result.blob, result.fileName);
      if (!active(controller)) return;
      if (saved === "cancelled") {
        setMessage("Сохранение отменено. Фрагмент никому не отправлен.");
        return;
      }
      setExpected({
        packageId: result.packageId,
        envelopeSha256: result.envelopeSha256,
        clipSha256: result.clipSha256,
      });
      setSecret(result.key);
      clearPreview();
      setMessage(
        saved === "saved"
          ? "Защищённый архив сохранён. Передайте его вручную, ключ отдельно."
          : "Скачивание защищённого архива запрошено. Проверьте сохранение, передачу сделайте вручную.",
      );
    } catch {
      if (active(controller))
        setMessage(
          "Не удалось сохранить защищённый архив. Незашифрованный файл не создавался.",
        );
    } finally {
      // Do not retain the encrypted Blob or its secret in logs/storage.
      result = undefined;
      finish(controller);
    }
  };
  const verifyReceipt = async (file: File | undefined) => {
    if (!file || !expected) return;
    const controller = begin();
    if (!controller) return;
    setReceiptMessage("");
    try {
      if (file.size > 32 * 1024) throw new Error("receipt too large");
      const value: unknown = JSON.parse(await file.text());
      if (active(controller))
        setReceiptMessage(
          verifyPrivateBetaReceipt(value, expected)
            ? "Получено и проверено: квитанция соответствует этому архиву. Получателя подтвердите отдельно."
            : "Квитанция не соответствует этому архиву. Получение не подтверждено.",
        );
    } catch {
      if (active(controller))
        setReceiptMessage("Квитанция не прочитана. Получение не подтверждено.");
    } finally {
      finish(controller);
    }
  };
  const newContribution = () => {
    setSecret("");
    setExpected(null);
    clearPreview();
    setMessage("");
    setReceiptMessage("");
  };
  return (
    <details
      className="settings-card mobile-analysis-card"
      onToggle={(event) => {
        if (!event.currentTarget.open) {
          operation.current?.abort();
          clearPreview();
          setSecret("");
        }
      }}
    >
      <summary>Добровольная приватная бета</summary>
      <p>
        Помочь улучшить модель храпа можно только по собственному желанию.
        Запись и история работают и без участия. Ничего не отправляется
        автоматически.
      </p>
      <p className="sleep-safety-note">
        Звук может идентифицировать человека. Передавайте только выбранный
        фрагмент без разговоров, медицинских сведений и детей. Все слышимые люди
        должны согласиться. Псевдоним связывает отправки одного участника на
        этом устройстве; не отправляйте записи другого участника с этим
        псевдонимом.
      </p>
      <fieldset disabled={pending || !!expected} style={{ minWidth: 0 }}>
        <legend>Выбор одного фрагмента</legend>
        <div className="journal-fields">
          <label>
            Начало фрагмента, секунды
            <input
              type="number"
              min={0}
              max={maxDuration - 1}
              step={1}
              value={start}
              onChange={(event) => {
                setStart(event.target.value);
                selectionChanged();
              }}
            />
          </label>
          <label>
            Длительность фрагмента, секунды
            <input
              type="number"
              min={1}
              max={Math.min(30, maxDuration)}
              step={1}
              value={duration}
              onChange={(event) => {
                setDuration(event.target.value);
                selectionChanged();
              }}
            />
          </label>
        </div>
        <button
          type="button"
          className="outline-button"
          disabled={!valid || pending || !!expected}
          onClick={() => void prepare()}
        >
          Подготовить фрагмент для прослушивания
        </button>
        {preview && (
          <audio
            ref={attachPreviewAudio}
            aria-label="Прослушать выбранный фрагмент"
            controls
            preload="metadata"
            src={preview.url}
            onEnded={() => setPlayed(true)}
            style={{ width: "100%", maxWidth: "100%" }}
          />
        )}
        <label>
          Метка выбранного фрагмента
          <select
            value={label}
            disabled={!preview}
            onChange={(event) => {
              setLabel(event.target.value as ClipLabel);
              setChecks(emptyChecks());
            }}
          >
            <option value="">Выберите после прослушивания</option>
            <option value="snore">Храп</option>
            <option value="other">Другой звук</option>
            <option value="uncertain">Не уверен</option>
          </select>
        </label>
      </fieldset>
      <fieldset
        style={{ minWidth: 0 }}
        disabled={!preview || !played || !label || pending || !!expected}
      >
        <legend>Согласие на эту передачу</legend>
        {consentItems.map(([key, text]) => (
          <label
            key={key}
            style={{
              display: "flex",
              gap: 8,
              alignItems: "flex-start",
              marginBlock: 8,
            }}
          >
            <input
              type="checkbox"
              checked={checks[key]}
              onChange={(event) =>
                setChecks((old) => ({ ...old, [key]: event.target.checked }))
              }
            />
            <span>{text}</span>
          </label>
        ))}
      </fieldset>
      <button
        type="button"
        className="outline-button"
        disabled={!canSave}
        onClick={() => void exportClip()}
      >
        Сохранить защищённый архив
      </button>
      {pending && <p role="status">Локальная операция выполняется…</p>}
      {message && <p role="status">{message}</p>}
      {expected && (
        <section aria-label="Защищённый архив готов">
          <p>
            Никаких отправок автоматически. Ключ показывается только здесь;
            после скрытия, закрытия или нового экспорта его нельзя восстановить.
            Передайте ключ отдельно от файла, не добавляйте его в архив или
            переписку с архивом.
          </p>
          {secret && (
            <>
              <p>Одноразовый ключ:</p>
              <output
                aria-label="Одноразовый ключ"
                style={{
                  display: "block",
                  overflowWrap: "anywhere",
                  userSelect: "all",
                }}
              >
                {secret}
              </output>
              <button
                type="button"
                className="outline-button"
                onClick={() => setSecret("")}
              >
                Скрыть ключ
              </button>
            </>
          )}
          <p style={{ overflowWrap: "anywhere" }}>
            ID пакета: {expected.packageId}
            <br />
            SHA-256 архива: {expected.envelopeSha256}
          </p>
          <p>
            Для отзыва передайте владельцу ПК ID пакета и попросите исключить
            его из обучения и удалить копии. Если веса уже обучены, может
            понадобиться переобучение.
          </p>
          <label>
            Проверить полученную квитанцию (JSON)
            <input
              type="file"
              accept=".json,application/json"
              disabled={pending}
              onChange={(event) => {
                const file = event.target.files?.[0];
                event.target.value = "";
                void verifyReceipt(file);
              }}
            />
          </label>
          {receiptMessage && <p role="status">{receiptMessage}</p>}
          <button
            type="button"
            className="outline-button"
            disabled={pending}
            onClick={newContribution}
          >
            Начать новый выбор (ключ будет забыт)
          </button>
        </section>
      )}
    </details>
  );
}
