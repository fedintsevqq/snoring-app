import { test } from "node:test";
import assert from "node:assert/strict";
import { JSDOM } from "jsdom";
import { serializePrintReport } from "../src/lib/mobile-print-report";
test("native print HTML is text-only; report disclaimers and tables survive without external content", () => {
  const doc = new JSDOM(
    `<article><h1>Отчёт</h1><p>Не диагноз</p><table><tr><td colspan="2">Тест</td></tr></table><img src="https://example.test/x"><script>alert(1)</script><a href="https://example.test/private" onclick="alert(2)">Текст</a></article>`,
  ).window.document;
  const html = serializePrintReport(doc.querySelector("article")!);
  assert.match(html, /Не диагноз/);
  assert.match(html, /colspan="2"/);
  assert.match(html, /Текст/);
  assert.doesNotMatch(html, /example\.test|alert\(|<script|<img|onclick/);
  assert.match(html, /default-src &apos;none&apos;/);
});
