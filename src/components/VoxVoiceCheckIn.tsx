"use client";

import { useEffect, useId, useRef, useState } from "react";
import type { CheckInKey } from "../lib/morning-check-in";
import {
  acquireVoiceAudioLease,
  audioOwnershipAvailable,
  browserSpeechPort,
  createVoiceSession,
  localVoiceOptions,
  questionSpeechText,
  registerVoxSpeechCancellation,
  type SpeechPort,
  type VoiceDescriptor,
  type VoiceLanguage,
  type VoiceState,
} from "../lib/vox-check-in-voice";

type Props = {
  keys: readonly CheckInKey[];
  allowed: boolean;
  canSpeak: () => Promise<boolean>;
};

const statusText: Record<VoiceState, string> = {
  idle: "Готов к озвучиванию. Ответьте обычными кнопками опроса.",
  checking: "Проверяем локальный голос и доступность аудио.",
  speaking: "Вокс читает вопрос.",
  stopping:
    "Остановка голоса не подтверждена. Используйте текст; запись недоступна до завершения воспроизведения.",
  blocked: "Аудио занято или его состояние неизвестно. Ответьте вручную.",
  unavailable: "Локальный голос недоступен. Ответьте вручную.",
  failed: "Не удалось озвучить вопрос. Опрос остаётся доступен.",
};

/** Opt-in per foreground session; no microphone, persistence, network service or auto-answer. */
export function VoxVoiceCheckIn({ keys, allowed, canSpeak }: Props) {
  const id = useId();
  const [enabled, setEnabled] = useState(false);
  const [language, setLanguage] = useState<VoiceLanguage>("ru");
  const [voices, setVoices] = useState<VoiceDescriptor[]>([]);
  const [voiceId, setVoiceId] = useState("");
  const [position, setPosition] = useState(0);
  const [state, setState] = useState<VoiceState>("idle");
  const port = useRef<SpeechPort | null>(null);
  const session = useRef<ReturnType<typeof createVoiceSession> | null>(null);
  const guard = useRef(canSpeak);
  const permitted = useRef(allowed);
  const options = localVoiceOptions(voices, language);
  const current = keys[position];
  const prompt = current ? questionSpeechText(current, language) : "";
  const selected = options.find((v) => v.id === voiceId);
  const busy =
    state === "checking" || state === "speaking" || state === "stopping";

  useEffect(() => {
    guard.current = canSpeak;
    permitted.current = allowed;
    if (!allowed) void session.current?.stop();
  }, [allowed, canSpeak]);

  useEffect(() => {
    if (!enabled) return;
    const controller = session.current;
    const stop = () => controller?.stop() ?? Promise.resolve(true);
    const unregister = registerVoxSpeechCancellation(stop);
    const refresh = () => {
      try {
        setVoices(port.current?.voices() ?? []);
      } catch {
        setVoices([]);
      }
    };
    const stopWhenHidden = () => {
      if (document.visibilityState !== "visible") void stop();
    };
    const stopOnBlur = () => {
      void stop();
    };
    window.speechSynthesis?.addEventListener("voiceschanged", refresh);
    document.addEventListener("visibilitychange", stopWhenHidden);
    window.addEventListener("blur", stopOnBlur);
    window.addEventListener("pagehide", stopOnBlur);
    return () => {
      unregister();
      session.current = null;
      port.current = null;
      window.speechSynthesis?.removeEventListener("voiceschanged", refresh);
      document.removeEventListener("visibilitychange", stopWhenHidden);
      window.removeEventListener("blur", stopOnBlur);
      window.removeEventListener("pagehide", stopOnBlur);
    };
  }, [enabled]);

  function enable() {
    if (!allowed || !audioOwnershipAvailable()) {
      setState("blocked");
      return;
    }
    try {
      const adapter = browserSpeechPort();
      if (!adapter) {
        setState("unavailable");
        return;
      }
      port.current = adapter;
      setVoices(adapter.voices());
      const controller = createVoiceSession({
        port: adapter,
        acquire: acquireVoiceAudioLease,
        isAllowed: async () =>
          permitted.current &&
          document.visibilityState === "visible" &&
          document.hasFocus() &&
          (await guard.current()) &&
          permitted.current &&
          document.visibilityState === "visible" &&
          document.hasFocus(),
        onState: (next) => {
          if (session.current === controller) setState(next);
        },
      });
      session.current = controller;
      setState("idle");
      setEnabled(true);
    } catch {
      setState("unavailable");
    }
  }

  function disable() {
    void session.current?.stop();
    setEnabled(false);
    setVoices([]);
    setVoiceId("");
  }

  return (
    <section className="clinician-panel" aria-labelledby={`${id}-title`}>
      <h3 id={`${id}-title`}>Вокс · озвучивание вопросов</h3>
      <p>
        Локальный голос по выбору. Микрофон не используется. Ответы — обычными
        кнопками.
      </p>
      {!allowed ? (
        <p role="status">
          Озвучивание недоступно при записи, проверке микрофона или на этой
          платформе. Можно ответить вручную.
        </p>
      ) : !enabled ? (
        <button
          type="button"
          className="outline-button"
          style={{ minHeight: 44 }}
          onClick={enable}
        >
          Включить озвучивание
        </button>
      ) : (
        <>
          <div className="settings-control">
            <label htmlFor={`${id}-language`}>Язык голоса</label>
            <select
              id={`${id}-language`}
              style={{ minHeight: 44 }}
              value={language}
              onChange={(event) => {
                void session.current?.stop();
                setLanguage(event.target.value === "en" ? "en" : "ru");
                setVoiceId("");
              }}
            >
              <option value="ru">Русский</option>
              <option value="en">English</option>
            </select>
          </div>
          <div className="settings-control">
            <label htmlFor={`${id}-voice`}>Локальный голос</label>
            <select
              id={`${id}-voice`}
              style={{ minHeight: 44, maxWidth: "100%" }}
              value={selected?.id ?? ""}
              onChange={(event) => {
                void session.current?.stop();
                setVoiceId(event.target.value);
              }}
            >
              <option value="">
                {" "}
                {options.length
                  ? "Выберите голос"
                  : "Голоса этого языка недоступны"}
              </option>
              {options.map((voice) => (
                <option key={voice.id} value={voice.id}>
                  {voice.name} ({voice.lang})
                </option>
              ))}
            </select>
            <p>
              Пол голоса в браузере не указан надёжно. Выберите доступное
              название.
            </p>
          </div>
          <p>
            Вопрос {position + 1} из {keys.length}: {prompt}
          </p>
          <div className="clinician-actions" style={{ flexWrap: "wrap" }}>
            <button
              type="button"
              className="outline-button"
              style={{ minHeight: 44 }}
              disabled={!selected || !prompt || busy}
              onClick={() => {
                if (selected)
                  void session.current?.start(prompt, selected.id, language);
              }}
            >
              Озвучить вопрос
            </button>
            {busy && (
              <button
                type="button"
                className="outline-button"
                style={{ minHeight: 44 }}
                onClick={() => void session.current?.stop()}
              >
                Остановить
              </button>
            )}
            <button
              type="button"
              className="outline-button"
              style={{ minHeight: 44 }}
              disabled={position === 0}
              onClick={() => {
                void session.current?.stop();
                setPosition((p) => p - 1);
              }}
            >
              Предыдущий
            </button>
            <button
              type="button"
              className="outline-button"
              style={{ minHeight: 44 }}
              disabled={position >= keys.length - 1}
              onClick={() => {
                void session.current?.stop();
                setPosition((p) => p + 1);
              }}
            >
              Следующий
            </button>
            <button
              type="button"
              className="clinician-text-button"
              style={{ minHeight: 44 }}
              onClick={disable}
            >
              Выключить озвучивание
            </button>
          </div>
        </>
      )}
      <p role="status" aria-live="polite">
        {statusText[state]}
      </p>
    </section>
  );
}
