/** Apply one temporary text-only scale relative to the real unscaled layout.
 * Keep test styling out of inline attributes: a replaced/cloned DOM subtree
 * must not carry a previously enlarged font into the next baseline. */
export async function applyDocumentTextStress(scale, reapplied = false) {
  if (!Number.isFinite(scale) || scale < 1 || scale > 3)
    throw new Error("Invalid text stress scale");
  const styleId = "xrapa-qa-font-stress";
  const marker = "data-xrapa-qa-font-stress";
  const generationMarker = "data-xrapa-qa-font-generation";
  const sentinelId = "xrapa-qa-font-baseline-sentinel";
  const sentinelStyleId = sentinelId + "-rule";
  const baseFont = 13;
  // Real browser frames, not a synchronous computed-style read or timer pretending
  // to be a frame. Failure to render is a harness failure, never a successful scale.
  const waitFrames = (phase) =>
    new Promise((resolve, reject) => {
      let count = 0;
      let lastFrame;
      const frame = () => {
        if (++count === 2) {
          clearTimeout(timer);
          resolve();
        } else {
          lastFrame = requestAnimationFrame(frame);
        }
      };
      const timer = setTimeout(() => {
        cancelAnimationFrame(lastFrame);
        reject(
          new Error(
            `Text stress ${phase}: only ${count}/2 render frames; visibility=${document.visibilityState}`,
          ),
        );
      }, 2000);
      lastFrame = requestAnimationFrame(frame);
    });

  // A stylesheet is removable even when React has replaced its target nodes.
  // Remove copied markers too before computing any new baseline sizes.
  const priorStyles = document.querySelectorAll("#" + styleId).length;
  const priorMarkers = document.querySelectorAll("[" + marker + "]").length;
  const oldStyle = document.getElementById(styleId);
  const generation = String(
    (Number(oldStyle?.getAttribute(generationMarker)) || 0) + 1,
  );
  oldStyle?.remove();
  for (const element of document.querySelectorAll(
    `[${marker}], [${generationMarker}]`,
  )) {
    element.removeAttribute(marker);
    element.removeAttribute(generationMarker);
  }
  // An isolated known-size sentinel checks that the previous QA scale really
  // disappeared. It has no text, layout contribution or application semantics.
  let sentinel = document.getElementById(sentinelId);
  if (!sentinel) {
    sentinel = document.createElement("span");
    sentinel.id = sentinelId;
    sentinel.hidden = true;
    sentinel.setAttribute("aria-hidden", "true");
    document.body.append(sentinel);
  }
  if (!document.getElementById(sentinelStyleId)) {
    const base = document.createElement("style");
    base.id = sentinelStyleId;
    base.textContent = `#${sentinelId} { font-size: ${baseFont}px !important; }`;
    document.head.append(base);
  }
  void document.documentElement.offsetWidth;
  await waitFrames("reset");
  const baselineSentinel = parseFloat(getComputedStyle(sentinel).fontSize);
  if (
    !Number.isFinite(baselineSentinel) ||
    Math.abs(baselineSentinel - baseFont) > 0.05
  )
    throw new Error(
      `Text stress reset sentinel: expected ${baseFont}px, got ${baselineSentinel}px`,
    );
  const eligibleNodes = () =>
    [...document.querySelectorAll("body *")].filter(
      (element) =>
        element instanceof HTMLElement &&
        !["SCRIPT", "STYLE", "NOSCRIPT"].includes(element.tagName) &&
        (["INPUT", "SELECT", "BUTTON", "TEXTAREA"].includes(element.tagName) ||
          [...element.childNodes].some(
            (node) => node.nodeType === 3 && node.textContent.trim(),
          )),
    );
  const nodes = eligibleNodes();
  const measured = nodes
    .map((element) => ({
      element,
      size: parseFloat(getComputedStyle(element).fontSize),
    }))
    .filter(({ size }) => Number.isFinite(size) && size > 0);
  const rules = measured.map(({ element, size }, i) => {
    element.setAttribute(marker, String(i));
    element.setAttribute(generationMarker, generation);
    // :is supplies ID specificity without matching any real application ID.
    // The marker is generated here, never from content.
    return `html body :is(#xrapa-qa-font-stress-never, [${marker}="${i}"][${generationMarker}="${generation}"]) { font-size: ${size * scale}px !important; }`;
  });
  const style = document.createElement("style");
  style.id = styleId;
  style.setAttribute(generationMarker, generation);
  rules.push(
    `html body #${sentinelId} { font-size: ${baseFont * scale}px !important; }`,
  );
  style.textContent = rules.join("\n");
  document.head.append(style);
  void document.documentElement.offsetWidth;
  await waitFrames("apply");
  const stressedSentinel = parseFloat(getComputedStyle(sentinel).fontSize);
  if (
    !Number.isFinite(stressedSentinel) ||
    Math.abs(stressedSentinel - baseFont * scale) > 0.05
  )
    throw new Error(
      `Text stress apply sentinel: expected ${baseFont * scale}px, got ${stressedSentinel}px`,
    );
  // React may insert/replace nodes during the two apply frames. A successful
  // measurement must describe the live subtree, not a detached snapshot.
  // Retry once from a clean baseline; continual churn is explicit failure.
  const currentNodes = eligibleNodes();
  const membershipMatches =
    currentNodes.length === nodes.length &&
    currentNodes.every(
      (element, index) => element === nodes[index] && element.isConnected,
    );
  const generationMatches =
    style.isConnected &&
    document.getElementById(styleId) === style &&
    document.getElementById(sentinelId) === sentinel &&
    measured.every(
      ({ element }, index) =>
        element.isConnected &&
        element.getAttribute(marker) === String(index) &&
        element.getAttribute(generationMarker) === generation,
    );
  if (!membershipMatches || !generationMatches) {
    if (!reapplied) return applyDocumentTextStress(scale, true);
    throw new Error(
      `Text stress eligible membership changed after bounded reapply: before=${nodes.length}, current=${currentNodes.length}, measured=${measured.length}, generationMatches=${generationMatches}`,
    );
  }
  // Failure-only, bounded diagnostics; never include rendered text or values.
  const mismatchExamples = [];
  const matchingFontRules = (element) => {
    const matches = [];
    let scanned = 0;
    const walk = (rules, source) => {
      for (const rule of rules) {
        if (++scanned > 4000 || matches.length >= 8) break;
        if (
          rule.media &&
          typeof matchMedia === "function" &&
          !matchMedia(rule.media.mediaText).matches
        )
          continue;
        if (rule.cssRules) walk(rule.cssRules, source);
        if (!rule.selectorText || !rule.style) continue;
        const font =
          rule.style.getPropertyValue("font-size") ||
          rule.style.getPropertyValue("font");
        if (!font) continue;
        try {
          if (element.matches(rule.selectorText))
            matches.push({
              source,
              selector: rule.selectorText.slice(0, 160),
              font: font.slice(0, 100),
              priority:
                rule.style.getPropertyPriority("font-size") ||
                rule.style.getPropertyPriority("font"),
            });
        } catch {
          /* selector may use a browser-only pseudo */
        }
      }
    };
    for (const sheet of document.styleSheets) {
      if (scanned > 4000 || matches.length >= 8) break;
      try {
        walk(sheet.cssRules, sheet === style.sheet ? "qa" : "author");
      } catch {
        /* inaccessible sheet */
      }
    }
    return { matches, scanned };
  };
  let matched = 0;
  let oversized = 0;
  let undersized = 0;
  for (const { element, size } of measured) {
    const target = size * scale;
    const actual = parseFloat(getComputedStyle(element).fontSize);
    const tolerance = Math.max(0.1, target * 0.005);
    if (!Number.isFinite(actual) || actual < target - tolerance) undersized++;
    else if (actual > target + tolerance) oversized++;
    else {
      matched++;
      continue;
    }
    if (mismatchExamples.length < 8) {
      const markerValue = element.getAttribute(marker);
      const computed = getComputedStyle(element);
      let qaRule = null;
      try {
        qaRule =
          style.sheet?.cssRules[Number(markerValue)]?.cssText?.slice(0, 200) ??
          null;
      } catch {
        /* inaccessible stylesheet */
      }
      const parent = element.parentElement;
      mismatchExamples.push({
        tag: element.tagName,
        classes:
          typeof element.className === "string"
            ? element.className.slice(0, 120)
            : null,
        baseline: size,
        target,
        actual: Number.isFinite(actual) ? actual : null,
        marker: markerValue,
        connected: element.isConnected,
        qaRule,
        display: computed.display,
        visibility: computed.visibility,
        textSizeAdjust:
          computed.textSizeAdjust ?? computed.webkitTextSizeAdjust ?? null,
        zoom: computed.zoom ?? null,
        qaSelectorMatches: element.matches(
          `html body :is(#xrapa-qa-font-stress-never, [${marker}="${markerValue}"][${generationMarker}="${generation}"])`,
        ),
        inlineFont: element.style.getPropertyValue("font-size"),
        inlinePriority: element.style.getPropertyPriority("font-size"),
        parentTag: parent?.tagName ?? null,
        parentFont: parent ? getComputedStyle(parent).fontSize : null,
        declarations: matchingFontRules(element),
      });
    }
  }
  const result = { total: measured.length, matched, oversized, undersized };
  if (oversized || undersized || !measured.length) {
    let sheetRules = null;
    try {
      sheetRules = style.sheet?.cssRules.length ?? null;
    } catch {
      /* inaccessible stylesheet */
    }
    result.diagnostics = {
      priorStyles,
      priorMarkers,
      generation,
      baselineSentinel,
      stressedSentinel,
      currentStyles: document.querySelectorAll("#" + styleId).length,
      currentMarkers: document.querySelectorAll("[" + marker + "]").length,
      sheetRules,
      sheetDisabled: style.sheet?.disabled ?? null,
      styleConnected: style.isConnected,
      examples: mismatchExamples,
    };
  }
  return result;
}
