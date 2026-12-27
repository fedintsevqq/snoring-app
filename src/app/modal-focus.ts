import { useEffect, useRef } from "react";
import {
  bindNativeModalViewport,
  nativeIosModalRoot,
  nativeModalBackgroundAttribute,
} from "./native-modal-viewport";

const focusableSelector =
  'a[href], button, input, select, textarea, [tabindex], [contenteditable="true"]';
const stack: HTMLElement[] = [];
const isolated = new Map<
  HTMLElement,
  { inert: string | null; background?: string | null }
>();
let isolatedDialog: HTMLElement | undefined;

// Only inert siblings of the active dialog's ancestor chain: never inert an
// ancestor containing the dialog, even when dialogs are nested in the DOM.
function isolateBackground(dialog: HTMLElement | undefined) {
  for (const [element, previous] of isolated) {
    if (previous.inert === null) element.removeAttribute("inert");
    else element.setAttribute("inert", previous.inert);
    if (previous.background === null)
      element.removeAttribute(nativeModalBackgroundAttribute);
    else if (previous.background !== undefined)
      element.setAttribute(nativeModalBackgroundAttribute, previous.background);
  }
  isolated.clear();
  isolatedDialog = dialog;
  if (!dialog) return;
  const nativeRoot = nativeIosModalRoot(dialog);
  for (
    let node: HTMLElement | null = dialog;
    node?.parentElement;
    node = node.parentElement
  ) {
    for (const sibling of Array.from(node.parentElement.children)) {
      if (sibling === node || !(sibling instanceof HTMLElement)) continue;
      const previous: { inert: string | null; background?: string | null } = {
        inert: sibling.getAttribute("inert"),
      };
      if (nativeRoot?.contains(sibling)) {
        previous.background = sibling.getAttribute(
          nativeModalBackgroundAttribute,
        );
        sibling.setAttribute(nativeModalBackgroundAttribute, "true");
      }
      isolated.set(sibling, previous);
      sibling.setAttribute("inert", "");
    }
    if (node.parentElement === document.body) break;
  }
}

function focusedModal() {
  return document.activeElement?.closest<HTMLElement>('[aria-modal="true"]');
}

function topDialog() {
  let top = stack.findLast((element) => element.isConnected);
  // Child effects may register before parent effects. A mounted descendant
  // must still win regardless of registration order.
  while (top) {
    const child = stack.findLast(
      (element) =>
        element !== top && element.isConnected && top!.contains(element),
    );
    if (!child) break;
    top = child;
  }
  return top;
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
    (topDialog() ?? focusedModal()) !== dialog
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
    isolateBackground(topDialog());
    const releaseViewport = bindNativeModalViewport(dialog);
    const items = controls(dialog);
    const initial = Array.from(
      dialog.querySelectorAll<HTMLElement>("[data-initial-focus]"),
    ).find(
      (element) =>
        element.closest('[aria-modal="true"]') === dialog &&
        !element.matches(":disabled") &&
        visible(element),
    );
    if (topDialog() === dialog)
      (
        initial ??
        items.find(
          (el) =>
            el.hasAttribute("data-initial-focus") ||
            el.hasAttribute("autofocus"),
        ) ??
        items[0] ??
        dialog
      ).focus();

    let lastFocused =
      document.activeElement instanceof HTMLElement &&
      dialog.contains(document.activeElement)
        ? document.activeElement
        : null;
    const onFocusIn = (event: FocusEvent) => {
      if (topDialog() !== dialog) return;
      if (
        event.target instanceof HTMLElement &&
        dialog.contains(event.target)
      ) {
        lastFocused = event.target;
        return;
      }
      const fallback =
        lastFocused &&
        !lastFocused.matches(":disabled") &&
        visible(lastFocused) &&
        dialog.contains(lastFocused)
          ? lastFocused
          : (controls(dialog)[0] ?? dialog);
      fallback.focus({ preventScroll: true });
    };
    document.addEventListener("focusin", onFocusIn);
    // React may insert a new sibling while the modal is open. Reapply the
    // inert boundary on tree changes; attribute changes are not observed.
    const observer = new window.MutationObserver(() => {
      if (topDialog() === dialog) isolateBackground(dialog);
    });
    observer.observe(document.body, { childList: true, subtree: true });
    const onKeyDown = (event: KeyboardEvent) => {
      if (
        event.key !== "Tab" ||
        event.isComposing ||
        event.defaultPrevented ||
        (topDialog() ?? focusedModal()) !== dialog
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
      document.removeEventListener("focusin", onFocusIn);
      observer.disconnect();
      releaseViewport();
      const owner = focusedModal();
      const wasTop = isolatedDialog === dialog;
      const index = stack.lastIndexOf(dialog);
      if (index !== -1) stack.splice(index, 1);
      isolateBackground(topDialog());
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
