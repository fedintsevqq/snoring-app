import { useEffect, useRef } from "react";

const focusableSelector =
  'a[href], button, input, select, textarea, [tabindex], [contenteditable="true"]';
const stack: HTMLElement[] = [];
function topDialog() {
  return stack.findLast((element) => element.isConnected);
}

export function isTopmostModalEscape(
  event: KeyboardEvent,
  dialog: HTMLElement | null,
) {
  if (
    event.key !== "Escape" ||
    event.isComposing ||
    event.defaultPrevented ||
    !dialog ||
    (topDialog() ?? document.activeElement?.closest('[aria-modal="true"]')) !==
      dialog
  )
    return false;
  event.stopImmediatePropagation();
  return true;
}

function controls(dialog: HTMLElement) {
  return Array.from(
    dialog.querySelectorAll<HTMLElement>(focusableSelector),
  ).filter((element) => {
    if (
      element.tabIndex < 0 ||
      element.matches(':disabled, input[type="hidden"]') ||
      element.closest('[hidden],[inert],[aria-hidden="true"]')
    )
      return false;
    for (
      let node: HTMLElement | null = element;
      node && node !== dialog;
      node = node.parentElement
    ) {
      const style = window.getComputedStyle(node);
      if (style.display === "none" || style.visibility === "hidden")
        return false;
    }
    return true;
  });
}

export function useModalFocus<T extends HTMLElement>(active = true) {
  const dialogRef = useRef<T>(null);
  useEffect(() => {
    const dialog = dialogRef.current;
    if (!active || !dialog) return;
    const previous =
      document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null;
    stack.push(dialog);
    if (!dialog.hasAttribute("tabindex")) dialog.tabIndex = -1;
    const items = controls(dialog);
    (
      items.find((el) => el.hasAttribute("data-initial-focus")) ??
      items[0] ??
      dialog
    ).focus();
    const onKeyDown = (event: KeyboardEvent) => {
      if (
        event.key !== "Tab" ||
        event.defaultPrevented ||
        topDialog() !== dialog
      )
        return;
      const elements = controls(dialog);
      const current = document.activeElement;
      const outside = !elements.some((el) => el === current);
      if (
        outside ||
        current === (event.shiftKey ? elements[0] : elements.at(-1))
      ) {
        event.preventDefault();
        ((event.shiftKey ? elements.at(-1) : elements[0]) ?? dialog).focus();
      }
    };
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("keydown", onKeyDown);
      const wasTop = stack.at(-1) === dialog;
      const index = stack.lastIndexOf(dialog);
      if (index !== -1) stack.splice(index, 1);
      if (!wasTop) return;
      const parent = topDialog();
      if (previous?.isConnected && (!parent || parent.contains(previous)))
        previous.focus({ preventScroll: true });
      else parent?.focus({ preventScroll: true });
    };
  }, [active]);
  return dialogRef;
}
