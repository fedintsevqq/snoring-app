import { useEffect, useRef } from "react";

const focusableSelector =
  'a[href], button, input, select, textarea, [tabindex], [contenteditable="true"]';
const stack: HTMLElement[] = [];

function focusedModal() {
  return document.activeElement?.closest<HTMLElement>('[aria-modal="true"]');
}

function topDialog() {
  return stack.findLast((element) => element.isConnected);
}

function visible(element: HTMLElement) {
  if (element.closest('[hidden], [inert], [aria-hidden="true"]')) return false;
  for (
    let node: HTMLElement | null = element;
    node;
    node = node.parentElement
  ) {
    const style = window.getComputedStyle(node);
    if (
      style.display === "none" ||
      style.visibility === "hidden" ||
      style.visibility === "collapse"
    )
      return false;
  }
  return true;
}

function controls(dialog: HTMLElement) {
  return Array.from(dialog.querySelectorAll<HTMLElement>(focusableSelector))
    .filter(
      (element) =>
        element.tabIndex >= 0 &&
        !element.matches(':disabled, input[type="hidden"]') &&
        element.closest('[aria-modal="true"]') === dialog &&
        visible(element),
    )
    .sort((a, b) => (a.tabIndex || Infinity) - (b.tabIndex || Infinity));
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
    (focusedModal() ?? topDialog()) !== dialog
  )
    return false;
  event.stopImmediatePropagation();
  return true;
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
      items.find(
        (el) =>
          el.hasAttribute("data-initial-focus") || el.hasAttribute("autofocus"),
      ) ??
      items[0] ??
      dialog
    ).focus();

    const onKeyDown = (event: KeyboardEvent) => {
      if (
        event.key !== "Tab" ||
        event.isComposing ||
        event.defaultPrevented ||
        (focusedModal() ?? topDialog()) !== dialog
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
      const owner = focusedModal();
      const wasTop = stack.at(-1) === dialog;
      const index = stack.lastIndexOf(dialog);
      if (index !== -1) stack.splice(index, 1);
      // Removing an underlying modal must not steal focus from an open one.
      if ((owner && owner !== dialog) || (!owner && !wasTop)) return;
      const parent = topDialog();
      if (
        previous?.isConnected &&
        visible(previous) &&
        (!parent || parent.contains(previous))
      )
        previous.focus({ preventScroll: true });
      else if (parent)
        (controls(parent)[0] ?? parent).focus({ preventScroll: true });
    };
  }, [active]);

  return dialogRef;
}
