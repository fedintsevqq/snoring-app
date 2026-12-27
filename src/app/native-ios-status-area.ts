const shieldAttribute = "data-native-ios-status-shield";
const topProperty = "--native-ios-status-top";
const heightProperty = "--native-ios-status-height";
const limitProperty = "--native-ios-status-limit";
const originLimitProperty = "--native-ios-status-origin-limit";
const editableField =
  'textarea, input:not([type]), input[type="text"], input[type="search"], input[type="email"], input[type="tel"], input[type="url"], input[type="password"], input[type="number"]';

/** WKWebView keyboard panning may paint page content under the native status
 * clock even when the ordinary scrolling shell clips correctly. Fit a small
 * opaque exclusion to the visual viewport only for the main iOS keyboard.
 * Modal keyboards retain their independent viewport shield. */
export function bindNativeIosStatusArea(
  root: HTMLElement,
  view = root.ownerDocument.defaultView as Window | null,
): () => void {
  const viewport = view?.visualViewport;
  if (
    !view ||
    !viewport ||
    !root.matches(".native-mobile:not(.native-android)")
  )
    return () => {};
  const previous = root.getAttribute(shieldAttribute);
  const previousStyles = [
    topProperty,
    heightProperty,
    limitProperty,
    originLimitProperty,
  ].map((property) => ({
    property,
    value: root.style.getPropertyValue(property),
    priority: root.style.getPropertyPriority(property),
  }));
  let baseline = 0;
  let width = 0;
  let pending: number | undefined;
  let detached = false;
  let shielded = false;
  let rootScrolled = false;
  let lastViewport = "";
  const restore = () => {
    shielded = false;
    if (previous === null) root.removeAttribute(shieldAttribute);
    else root.setAttribute(shieldAttribute, previous);
    for (const { property, value, priority } of previousStyles) {
      if (value) root.style.setProperty(property, value, priority);
      else root.style.removeProperty(property);
    }
  };
  const sync = () => {
    pending = undefined;
    const pageScrolled = rootScrolled;
    rootScrolled = false;
    if (detached || !root.isConnected) return;
    const { width: nextWidth, height, offsetTop, scale } = viewport;
    const geometry = `${nextWidth}:${height}:${offsetTop}:${scale}`;
    // Native viewport pan/rotation can itself trigger a scroll; only suppress
    // correction for a page scroll with unchanged viewport geometry.
    const preserveScroll = pageScrolled && geometry === lastViewport;
    lastViewport = geometry;
    if (
      ![nextWidth, height, offsetTop, scale].every(Number.isFinite) ||
      nextWidth <= 0 ||
      height <= 0 ||
      Math.abs(scale - 1) > 0.01
    ) {
      restore();
      width = 0;
      baseline = 0;
      return;
    }
    const active = root.ownerDocument.activeElement;
    if (active?.closest('[aria-modal="true"]')) {
      // The modal owns its keyboard geometry and painted background branches.
      restore();
      return;
    }
    const field =
      active &&
      root.contains(active) &&
      active.matches(editableField) &&
      !active.matches(':disabled, [readonly], [inputmode="none"]')
        ? active
        : null;
    const top = Math.max(0, offsetTop);
    if (!width || Math.abs(nextWidth - width) > 2) {
      // Rotation invalidates the old height baseline. A focused field with
      // continuing viewport pan is still evidence of the native keyboard.
      width = nextWidth;
      baseline = height;
      restore();
      if (!field || top <= 1) return;
    }
    if (!field && !shielded) {
      baseline = height;
      restore();
      return;
    }
    baseline = Math.max(baseline, height);
    const keyboard =
      baseline - height > Math.max(80, baseline * 0.15) || top > 1;
    if (!keyboard) {
      restore();
      return;
    }
    shielded = true;
    const exclusion = Math.min(64, height / 4);
    root.style.setProperty(topProperty, `${top}px`);
    root.style.setProperty(heightProperty, `${exclusion}px`);
    // Resolve the actual CSS maximum of safe-area-inset and the preferred
    // exclusion in the same frame; the final limit may be smaller if a field
    // cannot be moved below it. A zero-height pseudo-element cannot intercept.
    root.style.setProperty(limitProperty, `${height}px`);
    root.style.setProperty(originLimitProperty, `${height}px`);
    root.setAttribute(shieldAttribute, "true");
    const resolved = Number.parseFloat(
      view.getComputedStyle(root, "::before").height,
    );
    const painted =
      Number.isFinite(resolved) && resolved >= 0
        ? Math.min(height, resolved)
        : exclusion;
    // Do not move the body or fight an intentional page scroll. On keyboard
    // geometry changes only, scroll the focused field out of the paint band.
    // Re-measure after clamping: at scrollTop zero the requested movement
    // may be impossible. In that case preserve the field, not the shield.
    if (field) {
      const rect = field.getBoundingClientRect();
      const safeTop = top + painted + 8;
      if (rect.height > 0 && rect.top < safeTop) {
        if (!preserveScroll) {
          const next = Math.max(
            0,
            Math.min(
              root.scrollHeight - root.clientHeight,
              root.scrollTop + rect.top - safeTop,
            ),
          );
          if (root.scrollTop !== next) root.scrollTop = next;
        }
        const remaining = field.getBoundingClientRect();
        if (remaining.height > 0 && remaining.top < safeTop) {
          const limit = Math.max(0, Math.min(painted, remaining.top - top - 8));
          root.style.setProperty(limitProperty, `${limit}px`);
        }
      }
      // WKWebView can paint fixed elements at the physical viewport origin
      // even while reporting a nonzero visualViewport.offsetTop. Preserve the
      // old panned band but also cover origin zero. Bound its independent
      // height against the current field, never fill the entire pan gap.
      const remaining = field.getBoundingClientRect();
      if (remaining.height > 0) {
        const originLimit = Math.max(0, Math.min(height, remaining.top - 8));
        root.style.setProperty(originLimitProperty, `${originLimit}px`);
      }
    }
  };
  const schedule = () => {
    if (!detached && pending === undefined)
      pending = view.requestAnimationFrame(sync);
  };
  const onRootScroll = () => {
    if (shielded) {
      rootScrolled = true;
      schedule();
    }
  };
  root.addEventListener("scroll", onRootScroll);
  viewport.addEventListener("resize", schedule);
  viewport.addEventListener("scroll", schedule);
  view.addEventListener("resize", schedule);
  root.addEventListener("focusin", schedule);
  root.addEventListener("focusout", schedule);
  sync();
  return () => {
    if (detached) return;
    detached = true;
    if (pending !== undefined) view.cancelAnimationFrame(pending);
    root.removeEventListener("scroll", onRootScroll);
    viewport.removeEventListener("resize", schedule);
    viewport.removeEventListener("scroll", schedule);
    view.removeEventListener("resize", schedule);
    root.removeEventListener("focusin", schedule);
    root.removeEventListener("focusout", schedule);
    restore();
  };
}
