const imeAttribute = "data-native-android-ime";
const textInput =
  'textarea, input:not([type]), input[type="text"], input[type="search"], input[type="email"], input[type="tel"], input[type="url"], input[type="password"], input[type="number"]';

/** Android WebView resize does not reserve the app's fixed bottom dock. Only a
 * focused editable page field plus a substantial same-width viewport contraction
 * indicates an IME. Hardware keyboard focus, rotation and zoom are not IME events. */
export function bindNativeAndroidIme(
  root: HTMLElement,
  view = root.ownerDocument.defaultView as Window | null,
): () => void {
  const viewport = view?.visualViewport;
  if (!view || !viewport || !root.matches(".native-mobile.native-android"))
    return () => {};
  const previous = root.getAttribute(imeAttribute);
  let baseline = 0;
  let width = 0;
  let pending: number | undefined;
  let detached = false;
  const field = () => {
    const active = root.ownerDocument.activeElement;
    return active &&
      root.contains(active) &&
      active.matches(textInput) &&
      !active.matches(":disabled, [readonly], [inputmode=none]") &&
      !active.closest('[aria-modal="true"]')
      ? (active as HTMLElement)
      : null;
  };
  const showIme = (open: boolean) => {
    if (open) root.setAttribute(imeAttribute, "true");
    else root.removeAttribute(imeAttribute);
  };
  const keepVisible = (active: HTMLElement, keyboard: boolean) => {
    const outer = root.getBoundingClientRect();
    const inner = active.getBoundingClientRect();
    const header = root.querySelector(".topbar")?.getBoundingClientRect();
    const nav = root
      .querySelector(".mobile-glass-tabs")
      ?.getBoundingClientRect();
    const top =
      Math.max(outer.top, viewport.offsetTop, header?.bottom ?? 0) + 8;
    const bottom =
      Math.min(
        outer.bottom,
        viewport.offsetTop + viewport.height,
        !keyboard && nav && nav.height > 0 ? nav.top : Infinity,
      ) - 8;
    if (bottom <= top || inner.height <= 0) return;
    // Do not scroll the body or move a field already in the visible area.
    const delta =
      inner.top < top || inner.height > bottom - top
        ? inner.top - top
        : inner.bottom > bottom
          ? inner.bottom - bottom
          : 0;
    if (Math.abs(delta) > 1)
      root.scrollTop = Math.max(
        0,
        Math.min(root.scrollHeight - root.clientHeight, root.scrollTop + delta),
      );
  };
  const sync = () => {
    pending = undefined;
    if (detached || !root.isConnected) return;
    const active = field();
    const { width: nextWidth, height, offsetTop, scale } = viewport;
    if (
      ![nextWidth, height, offsetTop, scale].every(Number.isFinite) ||
      nextWidth <= 0 ||
      height <= 0 ||
      Math.abs(scale - 1) > 0.01
    ) {
      showIme(false);
      width = 0;
      baseline = 0;
      return;
    }
    if (!width || Math.abs(nextWidth - width) > 2) {
      // Rotation/window-width change invalidates the old keyboard baseline.
      baseline = height;
      width = nextWidth;
      showIme(false);
      return;
    }
    if (!active) {
      // A height-only resize without editable focus is a new idle baseline.
      baseline = height;
      showIme(false);
      return;
    }
    baseline = Math.max(baseline, height);
    const keyboard = baseline - height > Math.max(80, baseline * 0.15);
    showIme(keyboard);
    keepVisible(active, keyboard);
  };
  const schedule = () => {
    if (!detached && pending === undefined)
      pending = view.requestAnimationFrame(sync);
  };
  const escape = (event: KeyboardEvent) => {
    if (event.key === "Escape" && root.getAttribute(imeAttribute) === "true")
      field()?.blur();
  };
  viewport.addEventListener("resize", schedule);
  viewport.addEventListener("scroll", schedule);
  view.addEventListener("resize", schedule);
  root.addEventListener("focusin", schedule);
  root.addEventListener("focusout", schedule);
  root.addEventListener("keydown", escape);
  sync();
  return () => {
    if (detached) return;
    detached = true;
    if (pending !== undefined) view.cancelAnimationFrame(pending);
    viewport.removeEventListener("resize", schedule);
    viewport.removeEventListener("scroll", schedule);
    view.removeEventListener("resize", schedule);
    root.removeEventListener("focusin", schedule);
    root.removeEventListener("focusout", schedule);
    root.removeEventListener("keydown", escape);
    if (previous === null) root.removeAttribute(imeAttribute);
    else root.setAttribute(imeAttribute, previous);
  };
}
