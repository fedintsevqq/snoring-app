import { useEffect, useRef } from "react";

const focusableSelector =
  'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

export function isTopmostModalEscape(
  event: KeyboardEvent,
  dialog: HTMLElement | null,
) {
  const focusedModal =
    document.activeElement instanceof HTMLElement
      ? document.activeElement.closest<HTMLElement>('[aria-modal="true"]')
      : null;
  if (
    event.key !== "Escape" ||
    !dialog ||
    focusedModal !== dialog ||
    !dialog.contains(document.activeElement)
  )
    return false;
  event.stopImmediatePropagation();
  return true;
}

export function useModalFocus<T extends HTMLElement>(active = true) {
  const dialogRef = useRef<T>(null);

  useEffect(() => {
    if (!active) return;
    const dialog = dialogRef.current;
    if (!dialog) return;
    const previous =
      document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null;
    const focusables = () =>
      Array.from(
        dialog.querySelectorAll<HTMLElement>(focusableSelector),
      ).filter(
        (element) =>
          !element.matches(":disabled") &&
          !element.closest('[hidden], [inert], [aria-hidden="true"]'),
      );
    const first =
      dialog.querySelector<HTMLElement>("[autofocus]") ?? focusables()[0];
    (first ?? dialog).focus();

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Tab") return;
      const focusedModal =
        document.activeElement instanceof HTMLElement
          ? document.activeElement.closest<HTMLElement>('[aria-modal="true"]')
          : null;
      if (focusedModal && focusedModal !== dialog) return;
      const topModal = Array.from(
        document.querySelectorAll<HTMLElement>('[aria-modal="true"]'),
      ).at(-1);
      if (!focusedModal && topModal !== dialog) return;
      const elements = focusables();
      if (!elements.length) {
        event.preventDefault();
        dialog.focus();
        return;
      }
      const firstElement = elements[0];
      const lastElement = elements[elements.length - 1];
      const focusIsOutside =
        !dialog.contains(document.activeElement) ||
        document.activeElement === dialog;
      if (
        event.shiftKey &&
        (focusIsOutside || document.activeElement === firstElement)
      ) {
        event.preventDefault();
        lastElement.focus();
      } else if (
        !event.shiftKey &&
        (focusIsOutside || document.activeElement === lastElement)
      ) {
        event.preventDefault();
        firstElement.focus();
      }
    };
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("keydown", onKeyDown);
      if (previous?.isConnected) previous.focus();
    };
  }, [active]);

  return dialogRef;
}
