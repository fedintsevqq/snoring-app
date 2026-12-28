/** Wait for two real animation-frame samples with a stable, unobscured
 * center. This is diagnostic actionability, not a forced click. */
export async function settledActionability(
  element,
  {
    timeoutMs = 1500,
    allowCenterScroll = true,
    requireFocus = false,
    includeSuccessDiagnostics = false,
  } = {},
) {
  const deadlineMs = Math.max(1, Math.min(2000, timeoutMs));
  const identity = (node) => ({
    tag: node?.tagName ?? null,
    id: node?.id?.slice(0, 100) ?? null,
    classes:
      typeof node?.className === "string" ? node.className.slice(0, 140) : null,
    role: node?.getAttribute?.("role") ?? null,
  });
  const rectOf = (node) => {
    const r = node.getBoundingClientRect();
    return { x: r.x, y: r.y, width: r.width, height: r.height };
  };
  const sample = () => {
    const rect = rectOf(element);
    const x = rect.x + rect.width / 2;
    const y = rect.y + rect.height / 2;
    const viewport = { width: window.innerWidth, height: window.innerHeight };
    const inside =
      x >= 0 && y >= 0 && x < viewport.width && y < viewport.height;
    const target = inside ? document.elementFromPoint(x, y) : null;
    const sidebar = element.closest(".sidebar");
    return {
      rect,
      x,
      y,
      viewport,
      inside,
      focused: document.activeElement === element,
      sidebarRect: sidebar ? rectOf(sidebar) : null,
      hit:
        element.isConnected &&
        !!target &&
        (target === element || element.contains(target)),
    };
  };
  const initial = sample();
  let centeredIn = null;
  if (!initial.hit && allowCenterScroll) {
    const dialog = element.closest('[role="dialog"], dialog[open]');
    let scroller = null;
    if (dialog) {
      for (
        let node = element.parentElement;
        node && dialog.contains(node);
        node = node.parentElement
      ) {
        const style = getComputedStyle(node);
        if (
          /^(auto|scroll|overlay)$/.test(style.overflowY) &&
          node.scrollHeight > node.clientHeight
        ) {
          scroller = node;
          break;
        }
      }
    }
    if (scroller) {
      const container = rectOf(scroller);
      scroller.scrollTop += initial.y - (container.y + container.height / 2);
      centeredIn = identity(scroller);
    } else {
      element.scrollIntoView({
        block: "center",
        inline: "nearest",
        behavior: "instant",
      });
      centeredIn = { mode: "nearest scroll ancestors" };
    }
  }
  const started = performance.now();
  let previous = null;
  let frames = 0;
  const frameTimesMs = [];
  const stable = (a, b) =>
    ["x", "y", "width", "height"].every(
      (key) => Math.abs(a[key] - b[key]) <= 0.25,
    );
  return await new Promise((resolve) => {
    let frameId;
    let done = false;
    const finish = (current, passed) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      cancelAnimationFrame(frameId);
      if (passed && !includeSuccessDiagnostics) {
        resolve({
          ...current,
          passed,
          frames,
          elapsedMs: Math.round(performance.now() - started),
          centeredIn,
        });
        return;
      }
      const ancestry = [];
      for (
        let node = element;
        node && ancestry.length < 8;
        node = node.parentElement
      ) {
        const style = getComputedStyle(node);
        const animations = (node.getAnimations?.() ?? [])
          .slice(0, 4)
          .map((a) => ({
            state: a.playState,
            time: typeof a.currentTime === "number" ? a.currentTime : null,
          }));
        ancestry.push({
          ...identity(node),
          rect: rectOf(node),
          scrollTop: node.scrollTop,
          scrollHeight: node.scrollHeight,
          clientHeight: node.clientHeight,
          overflowY: style.overflowY,
          transform: style.transform,
          animations,
        });
      }
      const hits = current.inside
        ? (document.elementsFromPoint?.(current.x, current.y) ?? [])
            .slice(0, 5)
            .map(identity)
        : [];
      const visual = window.visualViewport;
      resolve({
        ...current,
        passed,
        frames,
        elapsedMs: Math.round(performance.now() - started),
        centeredIn,
        frameBudgetMs: deadlineMs,
        frameTimesMs,
        visibilityState: document.visibilityState ?? null,
        failureReason: passed
          ? null
          : frames < 2
            ? "frame-starved"
            : !current.hit
              ? "occluded-or-offscreen"
              : requireFocus && !current.focused
                ? "focus-missing"
                : "not-stable-before-deadline",
        occluders: hits,
        ancestry,
        visualViewport: visual
          ? {
              width: visual.width,
              height: visual.height,
              offsetTop: visual.offsetTop,
              offsetLeft: visual.offsetLeft,
              scale: visual.scale,
            }
          : null,
      });
    };
    const frame = () => {
      const current = sample();
      frames++;
      if (frameTimesMs.length < 8)
        frameTimesMs.push(Math.round(performance.now() - started));
      if (performance.now() - started >= deadlineMs)
        return finish(current, false);
      if (
        previous?.hit &&
        current.hit &&
        (!requireFocus || (previous.focused && current.focused)) &&
        stable(previous.rect, current.rect)
      )
        return finish(current, true);
      previous = current;
      frameId = requestAnimationFrame(frame);
    };
    const timer = setTimeout(() => finish(sample(), false), deadlineMs);
    frameId = requestAnimationFrame(frame);
  });
}
