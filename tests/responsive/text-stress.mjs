/** Apply one temporary text-only scale relative to the real unscaled layout.
 * Keep test styling out of inline attributes: a replaced/cloned DOM subtree
 * must not carry a previously enlarged font into the next baseline. */
export function applyDocumentTextStress(scale) {
  if (!Number.isFinite(scale) || scale < 1 || scale > 3)
    throw new Error("Invalid text stress scale");
  const styleId = "xrapa-qa-font-stress";
  const marker = "data-xrapa-qa-font-stress";
  // A stylesheet is removable even when React has replaced its target nodes.
  // Remove copied markers too before computing any new baseline sizes.
  const priorStyles = document.querySelectorAll("#" + styleId).length;
  const priorMarkers = document.querySelectorAll("[" + marker + "]").length;
  document.getElementById(styleId)?.remove();
  for (const element of document.querySelectorAll("[" + marker + "]"))
    element.removeAttribute(marker);
  const nodes = [...document.querySelectorAll("body *")].filter(
    (element) =>
      element instanceof HTMLElement &&
      !["SCRIPT", "STYLE", "NOSCRIPT"].includes(element.tagName) &&
      (["INPUT", "SELECT", "BUTTON", "TEXTAREA"].includes(element.tagName) ||
        [...element.childNodes].some(
          (node) => node.nodeType === 3 && node.textContent.trim(),
        )),
  );
  const measured = nodes
    .map((element) => ({
      element,
      size: parseFloat(getComputedStyle(element).fontSize),
    }))
    .filter(({ size }) => Number.isFinite(size) && size > 0);
  const rules = measured.map(({ element, size }, i) => {
    element.setAttribute(marker, String(i));
    // :is supplies ID specificity without matching any real application ID.
    // The marker is generated here, never from content.
    return `html body :is(#xrapa-qa-font-stress-never, [${marker}="${i}"]) { font-size: ${size * scale}px !important; }`;
  });
  const style = document.createElement("style");
  style.id = styleId;
  style.textContent = rules.join("\n");
  document.head.append(style);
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
          `html body :is(#xrapa-qa-font-stress-never, [${marker}="${markerValue}"])`,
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
