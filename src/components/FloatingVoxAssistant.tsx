"use client";

import { useEffect, useId, useRef, useState, type ComponentType } from "react";
import { VoxMascot } from "./VoxMascot";
import {
  voxFloatingVisibility,
  voxSheetViewport,
  type VoxFloatingBlockers,
} from "../lib/vox-floating-state";

export type FloatingVoxAssistantProps = {
  language: "ru" | "en";
  blockers: VoxFloatingBlockers;
  /** Mount approved, local text conversation only while the sheet is open.
   *  Close before any explicit navigation or other modal action. */
  TextContent: ComponentType<{ onClose: () => void }>;
};

const copy = {
  ru: {
    name: "Вокс",
    open: "Открыть помощника Вокс",
    close: "Закрыть помощника Вокс",
    local: "Локальный помощник",
    mode: "Текстовый режим · голос пока не подключён",
    medical: "Наблюдения о записи сна, не диагноз и не медицинское назначение.",
    mic: "Голосовой ввод недоступен",
    output: "Озвучивание недоступно",
    pending:
      "Голосовые функции готовятся. Пока используйте текст; микрофон не активируется.",
    unavailable:
      "Панель недоступна на этом устройстве. Используйте текстового Вокса в разделе «Сегодня».",
  },
  en: {
    name: "Vox",
    open: "Open Vox assistant",
    close: "Close Vox assistant",
    local: "Local assistant",
    mode: "Text mode · voice is not connected yet",
    medical: "Sleep recording observations, not a diagnosis or medical advice.",
    mic: "Voice input unavailable",
    output: "Read aloud unavailable",
    pending:
      "Voice features are being prepared. Use text for now; the microphone is not activated.",
    unavailable:
      "The panel is unavailable on this device. Use the text Vox assistant in Today.",
  },
} as const;

const tabbableSelector = [
  "button:not([disabled])",
  "a[href]",
  "input:not([disabled]):not([type=hidden])",
  "select:not([disabled])",
  "textarea:not([disabled])",
  "summary",
  "[tabindex]:not([tabindex='-1'])",
].join(",");

/** QA-only shell. No microphone, speech recognition/synthesis, persistence,
 *  network or automatic actions. The native modal isolates background controls. */
export function FloatingVoxAssistant({
  language,
  blockers,
  TextContent,
}: FloatingVoxAssistantProps) {
  const labels = copy[language];
  const titleId = useId();
  const dialogId = useId();
  const noticeId = useId();
  const footerId = useId();
  const [open, setOpen] = useState(false);
  const [unavailable, setUnavailable] = useState(false);
  const launcher = useRef<HTMLButtonElement>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const closeButton = useRef<HTMLButtonElement>(null);
  const restoreAfterKeyboard = useRef(false);
  const visibility = voxFloatingVisibility(blockers, open);
  // Read only React-owned state on every render, not native app data or input.
  const hardBlocked = blockers.recording || blockers.otherModal;

  const close = () => {
    const node = dialog.current;
    restoreAfterKeyboard.current = !hardBlocked && blockers.keyboard;
    if (node?.open) node.close();
    setOpen(false);
    if (!visibility.launcherHidden)
      launcher.current?.focus({ preventScroll: true });
  };

  const launch = () => {
    if (!visibility.canOpen || dialog.current?.open) return;
    restoreAfterKeyboard.current = false;
    const node = dialog.current;
    if (!node || typeof node.showModal !== "function") {
      setUnavailable(true);
      return;
    }
    try {
      node.showModal();
      setUnavailable(false);
      setOpen(true);
      closeButton.current?.focus({ preventScroll: true });
    } catch {
      // Do not create a non-modal overlay or auto-route to another section.
      setUnavailable(true);
    }
  };

  useEffect(() => {
    if (hardBlocked) restoreAfterKeyboard.current = false;
    if (!hardBlocked || !dialog.current?.open) return;
    // Parent owns focus when a different modal or the recorder takes over.
    dialog.current.close();
  }, [hardBlocked]);

  useEffect(() => {
    if (
      open ||
      hardBlocked ||
      blockers.keyboard ||
      !restoreAfterKeyboard.current
    )
      return;
    restoreAfterKeyboard.current = false;
    // Never steal focus if the host navigated or the user selected another control.
    if (
      document.activeElement === document.body ||
      dialog.current?.contains(document.activeElement)
    )
      launcher.current?.focus({ preventScroll: true });
  }, [open, hardBlocked, blockers.keyboard]);

  useEffect(() => {
    const node = dialog.current;
    if (!open || !node) return;
    const viewport = window.visualViewport;
    const update = () => {
      const bounds =
        viewport &&
        voxSheetViewport(
          window.innerHeight,
          viewport.height,
          viewport.offsetTop,
        );
      if (!bounds) {
        delete node.dataset.compact;
        node.style.removeProperty("--vox-sheet-height");
        node.style.removeProperty("--vox-sheet-top");
        return;
      }
      node.dataset.compact = String(bounds.height < 440);
      node.style.setProperty("--vox-sheet-height", `${bounds.height}px`);
      node.style.setProperty("--vox-sheet-top", `${bounds.top}px`);
    };
    update();
    viewport?.addEventListener("resize", update);
    viewport?.addEventListener("scroll", update);
    window.addEventListener("resize", update);
    return () => {
      viewport?.removeEventListener("resize", update);
      viewport?.removeEventListener("scroll", update);
      window.removeEventListener("resize", update);
      delete node.dataset.compact;
      node.style.removeProperty("--vox-sheet-height");
      node.style.removeProperty("--vox-sheet-top");
    };
  }, [open]);

  return (
    <>
      <button
        ref={launcher}
        className="vox-floating-launcher"
        type="button"
        aria-label={labels.open}
        aria-haspopup="dialog"
        aria-controls={dialogId}
        aria-expanded={open}
        hidden={visibility.launcherHidden}
        onClick={launch}
      >
        <VoxMascot size={48} />
        <span aria-hidden="true">{labels.name}</span>
      </button>
      {unavailable && !visibility.launcherHidden && (
        <p className="vox-floating-unavailable" role="status">
          {labels.unavailable}
        </p>
      )}
      <dialog
        ref={dialog}
        id={dialogId}
        className="vox-floating-sheet"
        lang={language}
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={noticeId}
        onCancel={(event) => {
          event.preventDefault();
          close();
        }}
        onClose={() => {
          // Ignore a queued close event after a fresh explicit open.
          if (dialog.current?.open) return;
          setOpen(false);
          if (!visibility.launcherHidden)
            launcher.current?.focus({ preventScroll: true });
        }}
        onKeyDown={(event) => {
          if (event.key !== "Tab") return;
          const targets = Array.from(
            event.currentTarget.querySelectorAll<HTMLElement>(tabbableSelector),
          ).filter(
            (item) =>
              item.tabIndex >= 0 &&
              item.getClientRects().length > 0 &&
              !item.closest("[hidden], [inert]") &&
              !item.matches(":disabled"),
          );
          const first = targets[0];
          const last = targets[targets.length - 1];
          if (!first || !last) {
            event.preventDefault();
            closeButton.current?.focus();
          } else if (event.shiftKey && document.activeElement === first) {
            event.preventDefault();
            last.focus();
          } else if (!event.shiftKey && document.activeElement === last) {
            event.preventDefault();
            first.focus();
          }
        }}
      >
        <header className="vox-floating-header">
          <VoxMascot size={56} />
          <div>
            <p className="vox-floating-kicker">{labels.local}</p>
            <h2 id={titleId}>{labels.name}</h2>
          </div>
          <button
            ref={closeButton}
            type="button"
            className="vox-floating-close"
            aria-label={labels.close}
            onClick={close}
          >
            <svg
              width="22"
              height="22"
              viewBox="0 0 24 24"
              fill="none"
              aria-hidden="true"
              focusable="false"
            >
              <path
                d="m6 6 12 12M18 6 6 18"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
              />
            </svg>
          </button>
        </header>
        <div className="vox-floating-body">
          <p id={noticeId} className="vox-floating-mode">
            {labels.mode}
          </p>
          <p className="vox-floating-medical">{labels.medical}</p>
          {open && !hardBlocked && <TextContent onClose={close} />}
        </div>
        <footer className="vox-floating-controls">
          <p id={footerId}>{labels.pending}</p>
          <div className="vox-floating-control-grid">
            <button type="button" disabled aria-describedby={footerId}>
              {labels.mic}
            </button>
            <button type="button" disabled aria-describedby={footerId}>
              {labels.output}
            </button>
          </div>
        </footer>
      </dialog>
    </>
  );
}
