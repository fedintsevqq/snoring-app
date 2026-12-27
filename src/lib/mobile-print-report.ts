import { invoke } from "@tauri-apps/api/core";
import { isNativeMobile } from "./mobile-night-recorder";
const allowed = new Set([
  "article",
  "section",
  "footer",
  "header",
  "div",
  "h1",
  "h2",
  "h3",
  "h4",
  "p",
  "b",
  "strong",
  "em",
  "span",
  "small",
  "table",
  "thead",
  "tbody",
  "tfoot",
  "tr",
  "th",
  "td",
  "ul",
  "ol",
  "li",
  "dl",
  "dt",
  "dd",
  "br",
  "hr",
]);
const blocked = new Set([
  "script",
  "style",
  "img",
  "iframe",
  "object",
  "embed",
  "video",
  "audio",
  "svg",
  "link",
  "form",
  "input",
  "button",
  "meta",
]);
/** Recreate only formatted report text/tables; no images, scripts, external URLs, or UI state. */
export function serializePrintReport(element: HTMLElement): string {
  const doc =
    element.ownerDocument.implementation.createHTMLDocument("ХрапаНет — отчёт");
  function copy(node: Node, target: Node) {
    if (node.nodeType === 3) {
      target.appendChild(doc.createTextNode(node.textContent ?? ""));
      return;
    }
    if (node.nodeType !== 1) return;
    const source = node as HTMLElement;
    const tag = source.tagName.toLowerCase();
    if (blocked.has(tag)) return;
    const dest = allowed.has(tag) ? doc.createElement(tag) : target;
    if (dest !== target) {
      if (tag === "td" || tag === "th")
        for (const attr of ["colspan", "rowspan"]) {
          const n = Number(source.getAttribute(attr));
          if (Number.isInteger(n) && n >= 1 && n <= 100)
            (dest as Element).setAttribute(attr, String(n));
        }
      target.appendChild(dest);
    }
    for (const child of source.childNodes) copy(child, dest);
  }
  copy(element, doc.body);
  const style =
    "@page{size:A4;margin:12mm}body{font:10pt/1.35 -apple-system,Arial,sans-serif;color:#111;background:#fff}h1{font-size:16pt}h2{font-size:12pt}h3{font-size:11pt}table{width:100%;border-collapse:collapse;font-size:8pt;table-layout:auto}th,td{border:1px solid #999;padding:3px;overflow-wrap:anywhere;vertical-align:top}thead{display:table-header-group}tr{break-inside:avoid}p{margin:5pt 0}";
  return `<!doctype html><html lang="ru"><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src &apos;none&apos;; style-src &apos;unsafe-inline&apos;"><style>${style}</style></head>${doc.body.outerHTML}</html>`;
}
export async function printLocalMobileReport(selector: string) {
  if (!isNativeMobile()) return false;
  const el = document.querySelector<HTMLElement>(selector);
  if (!el) throw new Error("Отчёт ещё не готов");
  const html = serializePrintReport(el);
  if (new TextEncoder().encode(html).length > 1024 * 1024)
    throw new Error("Отчёт слишком большой");
  await invoke("plugin:night-recorder|print_report", { payload: { html } });
  return true;
}
