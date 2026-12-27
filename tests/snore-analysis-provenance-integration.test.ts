import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { after, test } from "node:test";
import React from "react";
import { JSDOM } from "jsdom";
import { IDBKeyRange, indexedDB } from "fake-indexeddb";

const dom = new JSDOM('<!doctype html><html lang="ru"><body></body></html>', {
  pretendToBeVisual: true,
  url: "https://attribution.test/",
});
Object.assign(globalThis, {
  window: dom.window,
  document: dom.window.document,
  HTMLElement: dom.window.HTMLElement,
  Node: dom.window.Node,
  Event: dom.window.Event,
  MouseEvent: dom.window.MouseEvent,
  getComputedStyle: dom.window.getComputedStyle.bind(dom.window),
  requestAnimationFrame: dom.window.requestAnimationFrame.bind(dom.window),
  cancelAnimationFrame: dom.window.cancelAnimationFrame.bind(dom.window),
  indexedDB,
  IDBKeyRange,
  IS_REACT_ACT_ENVIRONMENT: true,
});
Object.defineProperty(globalThis, "navigator", {
  configurable: true,
  value: dom.window.navigator,
});
Object.defineProperty(dom.window, "isSecureContext", {
  configurable: true,
  value: true,
});
Object.defineProperty(dom.window.navigator, "storage", {
  configurable: true,
  value: {
    estimate: async () => ({ usage: 0, quota: 512 * 1024 * 1024 }),
    persisted: async () => true,
    persist: async () => true,
  },
});
Object.defineProperty(globalThis, "URL", {
  configurable: true,
  value: Object.assign(dom.window.URL, {
    createObjectURL: () => "blob:https://attribution.test/synthetic",
    revokeObjectURL: () => undefined,
  }),
});
dom.window.HTMLMediaElement.prototype.load = function load() {};
dom.window.HTMLMediaElement.prototype.pause = function pause() {};
after(() => dom.window.close());

test("desktop recording captures runtime version before the ready checkpoint and finalizes that metadata even with zero events", () => {
  const page = readFileSync("src/app/page.tsx", "utf8");
  assert.match(
    page,
    /meta\.snoreAnalysisModelVersion =\s*snoreDetectorRef\.current\.modelVersion/,
  );
  assert.match(
    page,
    /updateSnoreAnalysisStatus\(\s*id,\s*"ready",\s*meta\.snoreAnalysisModelVersion,?\s*\)/,
  );
  assert.match(page, /const finalRecord: Recording = \{\s*\.\.\.meta,/);
});

for (const fixture of [
  {
    version: "v6.2",
    rhythm: true,
    modelLabel: "AST v6.2",
    credit: false,
    rhythmText: /менее 60 секунд.*не выполнен/,
  },
  {
    version: "yamnet-audioset-fallback",
    rhythm: false,
    modelLabel: "YAMNet · yamnet-audioset-fallback",
    credit: true,
    rhythmText: /не была доступна/,
  },
  {
    version: undefined,
    rhythm: undefined,
    modelLabel: "ВЕРСИЯ НЕИЗВЕСТНА",
    credit: false,
    rhythmText: /доступность контекстной модели ритма.*неизвестна/i,
  },
]) {
  test(
    "night detail displays persisted actual runtime provenance for " +
      (fixture.version ?? "legacy missing version"),
    async () => {
      const [
        { render, screen, waitFor, within },
        { default: userEvent },
        { default: Home },
        store,
      ] = await Promise.all([
        import("@testing-library/react"),
        import("@testing-library/user-event"),
        import("../src/app/page"),
        import("../src/lib/recordings"),
      ]);
      await store.clearAllData();
      await store.saveSettings({
        ...store.DEFAULT_SETTINGS,
        profile: { ...store.DEFAULT_SETTINGS.profile, setupComplete: true },
      });
      const startedAt = Date.now() - 9_000;
      const night: import("../src/lib/recordings").Recording = {
        id: "synthetic-provenance",
        startedAt,
        endedAt: startedAt + 9_000,
        duration: 9,
        size: 9,
        mimeType: "audio/webm;codecs=opus",
        status: "ready",
        samples: [{ second: 0, rms: 0.1, peak: 0.2 }],
        snoreEvents: [],
        snoreAnalysisStatus: "ready",
        snoreAnalysisCoverage: 1,
        snoreAnalysisModelVersion: fixture.version,
        rhythmModelAvailable: fixture.rhythm,
      };
      await store.createRecording(night);
      await store.savePart(
        night.id,
        0,
        new Blob(["synthetic"], { type: night.mimeType }),
      );
      const view = render(React.createElement(Home));
      try {
        await waitFor(() =>
          assert.ok(
            screen.getByText("Браузер пометил хранилище как постоянное"),
          ),
        );
        const user = userEvent.setup();
        await user.click(
          screen.getByRole("button", { name: "Открыть запись" }),
        );
        const dialog = await screen.findByRole("dialog");
        const results = within(dialog).getByRole("region", {
          name: "Предполагаемые звуки храпа",
        });
        const heading = results.querySelector(
          ".snore-results-heading .modal-kicker",
        );
        assert.ok(heading?.textContent?.includes(fixture.modelLabel));
        // The clinical summary and hidden printable report can intentionally
        // repeat the same provenance. Verify the actual model-results panel.
        const modelResults = within(results);
        assert.ok(modelResults.getByText(fixture.rhythmText));
        assert.equal(
          !!modelResults.queryByText(/YAMNet by Google/),
          fixture.credit,
        );
        assert.ok(modelResults.getByText(/не диагностика апноэ/));
        const clinical = within(dialog).getByRole("region", {
          name: "Скрининг нарушений дыхания во сне",
        });
        await user.click(
          within(clinical).getByRole("button", {
            name: "Наблюдения для врача-сомнолога",
          }),
        );
        assert.ok(within(clinical).getByText(fixture.rhythmText));
      } finally {
        view.unmount();
      }
    },
  );
}
