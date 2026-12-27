import { test, after, afterEach } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import React from "react";
import { JSDOM } from "jsdom";
import type { Recording } from "../src/lib/recordings";
import type { HealthDeviceImport } from "../src/lib/health-device-sync";

const dom = new JSDOM("<!doctype html><html lang='ru'><body></body></html>", {
  url: "https://vitals-timeline.test",
  pretendToBeVisual: true,
});
Object.assign(globalThis, {
  window: dom.window,
  document: dom.window.document,
  Node: dom.window.Node,
  HTMLElement: dom.window.HTMLElement,
  IS_REACT_ACT_ENVIRONMENT: true,
});
Object.defineProperty(globalThis, "navigator", {
  configurable: true,
  value: dom.window.navigator,
});
const ui = Promise.all([
  import("@testing-library/react"),
  import("../src/components/UnifiedVitalsTimeline"),
]).then(([a, b]) => ({ ...a, ...b }));
afterEach(async () => (await ui).cleanup());
after(() => dom.window.close());
const start = Date.parse("2026-10-25T00:00:00Z"),
  end = start + 7200000;
const night: Recording = {
  id: "fixture",
  startedAt: start,
  endedAt: end,
  duration: 7200,
  size: 0,
  mimeType: "audio/wav",
  status: "ready",
  samples: [],
  bedroomMode: "partner",
  snoreEvents: [
    {
      id: "fixture-event",
      startSecond: 2,
      endSecond: 3,
      score: 0.8,
      model: "v6.2",
      speakerLabel: "partner",
    },
  ],
};
const native: (
  source: "apple-health" | "health-connect",
  samples: HealthDeviceImport["samples"],
) => HealthDeviceImport = (source, samples) => ({
  version: 1,
  recordingId: night.id,
  source,
  window: { startMs: start, endMs: end, approximate: false },
  includeExtra: true,
  state: "available",
  failedKinds: [],
  samples,
  truncated: false,
  importedAt: end,
});
const hr = (
  source: "apple-health" | "health-connect",
  offset: number,
  value: number,
) => ({
  source,
  kind: "heartRate" as const,
  origin: "watch" as const,
  startMs: start + offset,
  endMs: start + offset,
  value,
});
async function open(n = night, imports: HealthDeviceImport[] | null = null) {
  const { render, screen, fireEvent, UnifiedVitalsTimeline } = await ui;
  const view = render(
    <UnifiedVitalsTimeline
      night={n}
      healthImports={imports}
      asOfMs={end + 10000}
      displayZone="Europe/Berlin"
    />,
  );
  fireEvent.click(
    screen.getByRole("button", { name: /Показатели устройств на шкале ночи/ }),
  );
  return view;
}
test("no authorized observations: no placeholder graph or permission action", async () => {
  const { render, UnifiedVitalsTimeline } = await ui;
  const v = render(
    <UnifiedVitalsTimeline
      night={night}
      healthImports={null}
      asOfMs={end + 10000}
      displayZone="UTC"
    />,
  );
  assert.equal(v.container.textContent, "");
});
test("source-separated observed points, no line connections or personal attribution, list progressive", async () => {
  const { screen, within, fireEvent } = await ui;
  const v = await open(night, [
    native("apple-health", [
      hr("apple-health", 1000, 72),
      hr("apple-health", 2000, 75),
    ]),
    native("health-connect", [hr("health-connect", 1000, 82)]),
  ]);
  const apple = screen.getByRole("region", { name: /Apple Health · Пульс/ }),
    android = screen.getByRole("region", { name: /Health Connect · Пульс/ });
  assert.equal(apple.querySelectorAll("circle.unified-vitals-point").length, 2);
  assert.equal(
    android.querySelectorAll("circle.unified-vitals-point").length,
    1,
  );
  assert.equal(apple.querySelectorAll("polyline,path").length, 0);
  assert.ok(screen.getByText(/принадлежность человеку не подтверждена/));
  assert.ok(v.container.querySelector(".unified-vitals-marker-strip"));
  assert.equal(apple.querySelector("ul"), null);
  const details = apple.querySelector("details")!;
  details.open = true;
  fireEvent(details, new dom.window.Event("toggle", { bubbles: true }));
  assert.ok(within(apple).getByText("72 уд/мин"));
  assert.ok(within(apple).getByText("75 уд/мин"));
  assert.ok(!within(apple).queryByText("82 уд/мин"));
  assert.equal(apple.querySelectorAll("time").length, 2);
});
test("interrupted timeline is separate, no visual acoustic join", async () => {
  const n = {
    ...night,
    status: "interrupted" as const,
    biometrics: [{ timestamp: start, heartRate: 70 }],
  };
  const v = await open(n);
  const { screen } = await ui;
  assert.ok(screen.getByText(/Показатели устройств показаны отдельно/));
  assert.equal(v.container.querySelector(".unified-vitals-marker-strip"), null);
  assert.ok(
    screen.getByRole("region", {
      name: /Ручной JSON-импорт · Пульс · происхождение неизвестно/,
    }),
  );
});
test("bounded graphic and paginated accessible list expose actual points only", async () => {
  const { screen, within, fireEvent } = await ui;
  await open(night, [
    native(
      "apple-health",
      Array.from({ length: 201 }, (_, i) =>
        hr("apple-health", i * 1000, 60 + i / 100),
      ),
    ),
  ]);
  const lane = screen.getByRole("region", { name: /Apple Health · Пульс/ });
  assert.equal(
    lane.querySelectorAll("circle.unified-vitals-point").length,
    160,
  );
  assert.ok(within(lane).getByText(/160 из 201 фактических/));
  const details = lane.querySelector("details")!;
  details.open = true;
  fireEvent(details, new dom.window.Event("toggle", { bubbles: true }));
  assert.equal(lane.querySelectorAll("li").length, 20);
  const next = within(lane).getByRole("button", {
    name: /Следующие наблюдения/,
  });
  fireEvent.click(next);
  assert.ok(within(lane).getByText("Страница 2 из 11"));
  assert.equal(lane.querySelectorAll("li").length, 20);
  assert.equal(
    lane.querySelector("time")?.dateTime,
    new Date(start + 20000).toISOString(),
  );
});
test("narrow layout reflows and preserves accessible controls without font shrink/hiding", () => {
  const css = readFileSync(
    new URL("../src/app/unified-vitals-timeline.css", import.meta.url),
    "utf8",
  );
  assert.match(
    css,
    /\.unified-vitals-timeline,[\s\S]*?min-width:\s*0;[\s\S]*?max-width:\s*100%;/,
  );
  assert.match(css, /overflow-wrap:\s*anywhere/);
  assert.match(
    css,
    /@media\s*\(max-width: 480px\)\s*\{\s*\.unified-vitals-axis\s*\{\s*grid-template-columns:\s*minmax\(0,\s*1fr\)/,
  );
  assert.match(
    css,
    /\.unified-vitals-data summary\s*\{[^}]*min-height:\s*44px/,
  );
  assert.match(
    css,
    /\.unified-vitals-pagination \.outline-button\s*\{[^}]*min-height:\s*44px/,
  );
  assert.doesNotMatch(
    css,
    /overflow(?:-x)?:\s*(?:hidden|clip)|text-overflow|line-clamp/,
  );
});
