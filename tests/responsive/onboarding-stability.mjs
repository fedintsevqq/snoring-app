/** Prerequisite failure must remain a genuine failure. Do not execute actions
 * against the still-inert background, but continue the privacy checks. */
export function onboardingDependencyBlock(name, dismissed) {
  return dismissed || name === "onboarding" || name === "privacy-console"
    ? null
    : { name, reason: "ONBOARDING_NOT_DISMISSED", dependsOn: "onboarding" };
}

export function summarizeStabilityFrames(frames) {
  const fields = ["x", "y", "width", "height"];
  return {
    frameCount: frames.length,
    changedRectTransitions: frames
      .slice(1)
      .filter((frame, i) =>
        fields.some((key) => frame.rect?.[key] !== frames[i].rect?.[key]),
      ).length,
    firstMs: frames[0]?.at ?? null,
    lastMs: frames.at(-1)?.at ?? null,
  };
}

/** Serialized by Playwright. Observe only geometry and computed animation
 * state. Never scroll, focus, write DOM/styles or read form values/text. */
export function startOnboardingStabilitySample(element) {
  const view = element.ownerDocument.defaultView;
  view.__qaOnboardingStability?.stop();
  const start = view.performance.now();
  const frames = [];
  let request;
  let stopped = false;
  let last = -Infinity;
  const rect = (node) => {
    const { x, y, width, height } = node.getBoundingClientRect();
    return { x, y, width, height };
  };
  const stop = () => {
    stopped = true;
    if (request !== undefined) view.cancelAnimationFrame(request);
    request = undefined;
  };
  const sample = () => {
    if (stopped) return;
    const at = Math.round(view.performance.now() - start);
    if (at > 4800 || frames.length >= 50) return stop();
    if (at - last >= 100) {
      last = at;
      const ancestry = [];
      for (
        let node = element;
        node && ancestry.length < 10;
        node = node.parentElement
      ) {
        const style = view.getComputedStyle(node);
        ancestry.push({
          tag: node.tagName,
          rect: rect(node),
          scrollTop: node.scrollTop,
          scrollLeft: node.scrollLeft,
          scrollHeight: node.scrollHeight,
          clientHeight: node.clientHeight,
          overflowY: style.overflowY,
          transform: style.transform,
          animations: (node.getAnimations?.() ?? [])
            .slice(0, 4)
            .map((animation) => ({
              state: animation.playState,
              currentTime:
                typeof animation.currentTime === "number"
                  ? animation.currentTime
                  : null,
            })),
        });
      }
      const viewport = view.visualViewport;
      frames.push({
        at,
        connected: element.isConnected,
        rect: rect(element),
        ancestry,
        viewport: viewport
          ? {
              width: viewport.width,
              height: viewport.height,
              offsetTop: viewport.offsetTop,
              offsetLeft: viewport.offsetLeft,
              scale: viewport.scale,
            }
          : null,
      });
    }
    request = view.requestAnimationFrame(sample);
  };
  view.__qaOnboardingStability = { frames, stop };
  sample();
}

/** Serialized by Playwright. Stop the observer even after failed action. */
export function finishOnboardingStabilitySample() {
  const sample = window.__qaOnboardingStability;
  if (!sample) return [];
  sample.stop();
  delete window.__qaOnboardingStability;
  return sample.frames;
}
