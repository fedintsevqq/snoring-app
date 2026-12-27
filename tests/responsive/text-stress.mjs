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
  let matched = 0;
  let oversized = 0;
  let undersized = 0;
  for (const { element, size } of measured) {
    const target = size * scale;
    const actual = parseFloat(getComputedStyle(element).fontSize);
    const tolerance = Math.max(0.1, target * 0.005);
    if (!Number.isFinite(actual) || actual < target - tolerance) undersized++;
    else if (actual > target + tolerance) oversized++;
    else matched++;
  }
  return { total: measured.length, matched, oversized, undersized };
}
