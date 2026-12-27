const viewportProps = [
  "--native-modal-top",
  "--native-modal-left",
  "--native-modal-width",
  "--native-modal-height",
] as const;
const viewportAttributes = [
  "data-native-viewport",
  "data-native-keyboard",
] as const;

function iosViewport(view: Window) {
  const { userAgent, platform, maxTouchPoints } = view.navigator;
  return (
    /iPhone|iPad|iPod/i.test(userAgent) ||
    (/MacIntel/i.test(platform) && maxTouchPoints > 1)
  );
}

function keepFocusedFieldVisible(dialog: HTMLElement) {
  const active = dialog.ownerDocument.activeElement;
  if (
    !active ||
    active.closest('[aria-modal="true"]') !== dialog ||
    !active.matches(
      'textarea, select, input:not([type="range"]):not([type="checkbox"]):not([type="radio"]):not([type="button"]):not([type="submit"]):not([type="hidden"])',
    )
  )
    return;

  // Scroll only the modal's internal content, never the body/WebView.
  const outer = dialog.getBoundingClientRect();
  const inner = active.getBoundingClientRect();
  if (!dialog.clientHeight || !inner.height) return;
  const top = outer.top + dialog.clientTop + 12;
  const bottom =
    Math.min(outer.bottom, outer.top + dialog.clientTop + dialog.clientHeight) -
    12;
  if (bottom <= top) return;
  const delta =
    inner.top < top || inner.height > bottom - top
      ? inner.top - top
      : inner.bottom > bottom
        ? inner.bottom - bottom
        : 0;
  if (delta !== 0) {
    const next = Math.max(
      0,
      Math.min(
        dialog.scrollHeight - dialog.clientHeight,
        dialog.scrollTop + delta,
      ),
    );
    if (dialog.scrollTop !== next) dialog.scrollTop = next;
  }
}

/**
 * WKWebView may pan the visual viewport on focus while a fixed dialog still
 * occupies the full layout viewport. Restrict only native iOS modal backdrops
 * to the actual visible rectangle. Preserve ordinary web/desktop/Android
 * layout and intentional zoom.
 */
export function bindNativeModalViewport(
  dialog: HTMLElement,
  view = dialog.ownerDocument.defaultView as Window | null,
): () => void {
  const backdrop = dialog.parentElement;
  if (
    !view ||
    !iosViewport(view) ||
    !dialog.closest(".native-mobile") ||
    !dialog.matches(".journal-modal, .night-detail-modal") ||
    !backdrop?.classList.contains("modal-backdrop") ||
    !view.visualViewport
  )
    return () => {};

  const viewport = view.visualViewport;
  const previousProps = viewportProps.map((name) => ({
    name,
    value: backdrop.style.getPropertyValue(name),
    priority: backdrop.style.getPropertyPriority(name),
  }));
  const previousAttributes = viewportAttributes.map((name) => ({
    name,
    value: backdrop.getAttribute(name),
  }));
  const restore = () => {
    for (const { name, value, priority } of previousProps) {
      if (value) backdrop.style.setProperty(name, value, priority);
      else backdrop.style.removeProperty(name);
    }
    for (const { name, value } of previousAttributes) {
      if (value === null) backdrop.removeAttribute(name);
      else backdrop.setAttribute(name, value);
    }
  };
  let baselineHeight = 0;
  let lastWidth = 0;
  let pending: number | undefined;
  let detached = false;
  const sync = () => {
    pending = undefined;
    if (detached || !dialog.isConnected) return;
    const { width, height, offsetTop, offsetLeft, scale } = viewport;
    if (
      ![width, height, offsetTop, offsetLeft, scale].every(Number.isFinite) ||
      width <= 0 ||
      height <= 0 ||
      Math.abs(scale - 1) > 0.01
    ) {
      // Do not fight the user's pinch zoom or transient invalid geometry.
      restore();
      return;
    }
    if (!lastWidth || Math.abs(lastWidth - width) > 2) {
      // Orientation/window width change: previous portrait height isn't a keyboard.
      baselineHeight = Math.max(height, view.innerHeight);
      lastWidth = width;
    } else {
      baselineHeight = Math.max(baselineHeight, view.innerHeight, height);
    }
    const top = Math.max(0, offsetTop);
    const left = Math.max(0, offsetLeft);
    const keyboard = baselineHeight - height > 80 || top > 1;
    const values = [top, left, width, height];
    viewportProps.forEach((name, index) => {
      const value = `${values[index]}px`;
      if (backdrop.style.getPropertyValue(name) !== value)
        backdrop.style.setProperty(name, value);
    });
    if (backdrop.getAttribute("data-native-viewport") !== "true")
      backdrop.setAttribute("data-native-viewport", "true");
    if (keyboard) backdrop.setAttribute("data-native-keyboard", "true");
    else backdrop.removeAttribute("data-native-keyboard");
    if (keyboard) keepFocusedFieldVisible(dialog);
  };
  const schedule = () => {
    if (!detached && pending === undefined)
      pending = view.requestAnimationFrame(sync);
  };
  viewport.addEventListener("resize", schedule);
  viewport.addEventListener("scroll", schedule);
  view.addEventListener("resize", schedule);
  dialog.addEventListener("focusin", schedule);
  dialog.addEventListener("focusout", schedule);
  sync();

  return () => {
    if (detached) return;
    detached = true;
    if (pending !== undefined) view.cancelAnimationFrame(pending);
    viewport.removeEventListener("resize", schedule);
    viewport.removeEventListener("scroll", schedule);
    view.removeEventListener("resize", schedule);
    dialog.removeEventListener("focusin", schedule);
    dialog.removeEventListener("focusout", schedule);
    restore();
  };
}
