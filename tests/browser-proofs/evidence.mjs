// Pure helpers: no actual medical values or browser actions.
export function restorationVerdict({
  sameDocument,
  pagehidePersisted,
  pageshowPersisted,
  beforeClean,
  afterClean,
}) {
  if (!sameDocument || !pagehidePersisted || !pageshowPersisted)
    return "BLOCKED";
  return beforeClean && afterClean ? "PASS" : "FAIL";
}

export const expectedTimes = Object.freeze([
  "01:30:17 GMT-04:00",
  "01:30:17 GMT-05:00",
  "01:59:30 GMT-04:00",
  "01:00:30 GMT-05:00",
]);

export function pdfTextChecks(text) {
  const normalized = text.replace(/\s+/gu, " ");
  return {
    distinctOffsets: expectedTimes.every(
      (value, index) =>
        normalized.split(value).length - 1 >= (index < 2 ? 2 : 1),
    ),
    rhythmInterval: normalized.includes("1753–1813"),
    deviceZone: normalized.includes("America/New_York"),
    unknownSourceZone: normalized.includes(
      "Часовой пояс источника не определяется",
    ),
    medicalDisclaimer:
      normalized.includes("не диагностикой апноэ") &&
      normalized.includes("Отсутствие отметок не исключает нарушений") &&
      normalized.includes("не являются медицинскими вероятностями"),
    privacy:
      !/qa-synthetic-private-report-id|QA_SYNTHETIC_PRIVATE_NOTE_MUST_NOT_PRINT/u.test(
        normalized.replace(/\s+/gu, ""),
      ),
  };
}

// Poppler bbox XML contains physical PDF page dimensions and word bounding
// boxes. Fail closed if dimensions/boxes missing, malformed or out of bounds.
export function pdfGeometryChecks(xml) {
  const pages = [
    ...xml.matchAll(
      /<page width="([\d.]+)" height="([\d.]+)">([\s\S]*?)<\/page>/gu,
    ),
  ];
  let words = 0;
  let bounded =
    pages.length > 0 &&
    pages.length <= 20 &&
    pages.length === [...xml.matchAll(/<page\b/gu)].length;
  for (const [, w, h, body] of pages) {
    const width = Number(w);
    const height = Number(h);
    const boxes = [
      ...body.matchAll(
        /<word xMin="([-\d.]+)" yMin="([-\d.]+)" xMax="([-\d.]+)" yMax="([-\d.]+)"[^>]*>/gu,
      ),
    ];
    const total = [...body.matchAll(/<word\b/gu)].length;
    if (
      !Number.isFinite(width) ||
      !Number.isFinite(height) ||
      width <= 0 ||
      height <= 0 ||
      boxes.length === 0 ||
      boxes.length !== total
    )
      bounded = false;
    words += boxes.length;
    for (const [, ...box] of boxes) {
      const [x0, y0, x1, y1] = box.map(Number);
      if (
        ![x0, y0, x1, y1].every(Number.isFinite) ||
        !(
          0 <= x0 &&
          x0 < x1 &&
          x1 <= width &&
          0 <= y0 &&
          y0 < y1 &&
          y1 <= height
        )
      )
        bounded = false;
    }
  }
  return { pages: pages.length, words, bounded };
}
