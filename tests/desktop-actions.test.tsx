import assert from "node:assert/strict";
import { after, test } from "node:test";
import React from "react";
import { JSDOM } from "jsdom";
import { IDBKeyRange, indexedDB } from "fake-indexeddb";

const dom = new JSDOM(
  '<!doctype html><html lang="ru"><head></head><body></body></html>',
  { pretendToBeVisual: true, url: "https://desktop.test/" },
);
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
  isTauri: true,
});
Object.defineProperty(globalThis, "navigator", {
  configurable: true,
  value: dom.window.navigator,
});
Object.defineProperty(dom.window.navigator, "platform", {
  configurable: true,
  value: "MacIntel",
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
    createObjectURL: () => "blob:https://desktop.test/audio",
    revokeObjectURL: () => undefined,
  }),
});
dom.window.confirm = () => true;

let imports:
  | Promise<{
      render: typeof import("@testing-library/react").render;
      screen: typeof import("@testing-library/react").screen;
      waitFor: typeof import("@testing-library/react").waitFor;
      userEvent: typeof import("@testing-library/user-event").default;
      Home: typeof import("../src/app/page").default;
      store: typeof import("../src/lib/recordings");
    }>
  | undefined;
async function ui() {
  imports ??= Promise.all([
    import("@testing-library/react"),
    import("@testing-library/user-event"),
    import("../src/app/page"),
    import("../src/lib/recordings"),
  ]).then(([testing, user, app, store]) => ({
    render: testing.render,
    screen: testing.screen,
    waitFor: testing.waitFor,
    userEvent: user.default,
    Home: app.default,
    store,
  }));
  return imports;
}

async function clearDatabase(store: typeof import("../src/lib/recordings")) {
  await store.clearAllData();
}

test("Mac recording does not confuse browser storage persistence with FileVault", async () => {
  const { render, screen, waitFor, userEvent, Home, store } = await ui();
  await clearDatabase(store);
  await store.saveSettings({
    ...store.DEFAULT_SETTINGS,
    profile: { ...store.DEFAULT_SETTINGS.profile, setupComplete: true },
  });
  let persistenceRequests = 0;
  const originalStorage = Object.getOwnPropertyDescriptor(
    dom.window.navigator,
    "storage",
  );
  Object.defineProperty(dom.window.navigator, "storage", {
    configurable: true,
    value: {
      estimate: async () => ({ usage: 0, quota: 512 * 1024 * 1024 }),
      persisted: async () => true,
      persist: async () => {
        persistenceRequests += 1;
        return true;
      },
    },
  });
  const track = new dom.window.EventTarget() as MediaStreamTrack;
  Object.defineProperty(track, "readyState", { value: "live" });
  track.stop = () => undefined;
  Object.defineProperty(dom.window.navigator, "mediaDevices", {
    configurable: true,
    value: {
      getUserMedia: async () =>
        ({
          getTracks: () => [track],
          getAudioTracks: () => [track],
        }) as MediaStream,
      enumerateDevices: async () => [],
    },
  });
  const originalMediaRecorder = Object.getOwnPropertyDescriptor(
    globalThis,
    "MediaRecorder",
  );
  class MockMediaRecorder {
    static isTypeSupported() {
      return true;
    }
    state: RecordingState = "inactive";
    mimeType = "audio/webm;codecs=opus";
    ondataavailable: ((event: BlobEvent) => void) | null = null;
    onstop: (() => void) | null = null;
    onerror: (() => void) | null = null;
    start() {
      this.state = "recording";
    }
    stop() {
      this.state = "inactive";
      this.onstop?.();
    }
  }
  Object.defineProperty(globalThis, "MediaRecorder", {
    configurable: true,
    value: MockMediaRecorder,
  });
  Object.defineProperty(dom.window, "__TAURI_INTERNALS__", {
    configurable: true,
    value: { invoke: async () => null },
  });
  const user = userEvent.setup();
  const view = render(React.createElement(Home));
  try {
    await waitFor(() =>
      screen.getAllByRole("button", { name: "Записать ночь" }),
    );
    await user.click(
      screen.getAllByRole("button", { name: "Записать ночь" })[0],
    );
    await user.click(screen.getByRole("button", { name: /^Начать запись/ }));
    await screen.findByRole("dialog", { name: "Будильник" });
    await user.click(
      screen.getByRole("button", {
        name: "Продолжить без изменения будильника",
      }),
    );
    await screen.findByRole("button", { name: "Завершить ночь" });
    assert.equal(persistenceRequests, 0);
    await user.click(screen.getByRole("button", { name: "Завершить ночь" }));
    await waitFor(() =>
      screen.getAllByRole("button", { name: "Записать ночь" }),
    );
    await user.click(screen.getByRole("button", { name: "Настройки" }));
    await screen.findByRole("button", { name: "Как защитить данные на Mac" });
  } finally {
    view.unmount();
    delete (dom.window as unknown as { __TAURI_INTERNALS?: unknown })
      .__TAURI_INTERNALS;
    if (originalMediaRecorder)
      Object.defineProperty(globalThis, "MediaRecorder", originalMediaRecorder);
    else Reflect.deleteProperty(globalThis, "MediaRecorder");
    Reflect.deleteProperty(dom.window.navigator, "mediaDevices");
    if (originalStorage)
      Object.defineProperty(dom.window.navigator, "storage", originalStorage);
    await clearDatabase(store);
  }
});

test("Mac security help opens FileVault and audio export uses native save-dialog commands", async () => {
  const { render, screen, waitFor, userEvent, Home, store } = await ui();
  await clearDatabase(store);
  await store.saveSettings({
    ...store.DEFAULT_SETTINGS,
    profile: { ...store.DEFAULT_SETTINGS.profile, setupComplete: true },
  });
  const night = {
    id: "desktop-export-night",
    startedAt: Date.now() - 86_400_000,
    duration: 60,
    size: 16,
    mimeType: "audio/webm",
    status: "ready" as const,
    samples: [],
    snoreEvents: [],
  };
  await store.createRecording(night);
  await store.savePart(
    night.id,
    0,
    new Blob(["local-audio"], { type: "audio/webm" }),
  );

  const calls: Array<{ command: string; args: Record<string, unknown> }> = [];
  let cancelNextExport = false;
  let failNextChunk = false;
  const exportedChunks: number[][] = [];
  Object.defineProperty(dom.window, "__TAURI_INTERNALS__", {
    configurable: true,
    value: {
      invoke: async (command: string, args: Record<string, unknown> = {}) => {
        calls.push({ command, args });
        if (command === "begin_export_file") {
          if (cancelNextExport) {
            cancelNextExport = false;
            return null;
          }
          exportedChunks.length = 0;
          return "test-export-session";
        }
        if (command === "write_export_chunk" && failNextChunk) {
          failNextChunk = false;
          throw new Error("simulated write failure");
        }
        if (command === "write_export_chunk")
          exportedChunks.push(args.bytes as number[]);
        return null;
      },
    },
  });
  const user = userEvent.setup();
  const view = render(React.createElement(Home));
  try {
    await waitFor(() => screen.getByRole("button", { name: "Настройки" }));
    await user.click(screen.getByRole("button", { name: "Настройки" }));
    await user.click(
      screen.getByRole("button", { name: "Как защитить данные на Mac" }),
    );
    assert.ok(screen.getByRole("dialog", { name: "Включите FileVault" }));
    await user.click(screen.getByRole("button", { name: "Открыть FileVault" }));
    await waitFor(() =>
      assert.ok(
        calls.some((call) => call.command === "open_filevault_settings"),
      ),
    );

    cancelNextExport = true;
    await user.click(
      screen.getByRole("button", { name: "Скачать дневник (.json)" }),
    );
    await screen.findByText("Сохранение отменено.");
    assert.equal(
      calls.filter((call) => call.command === "write_export_chunk").length,
      0,
    );

    failNextChunk = true;
    await user.click(
      screen.getByRole("button", { name: "Скачать дневник (.json)" }),
    );
    await screen.findByText(
      /Не удалось сохранить резервную копию: simulated write failure/,
    );
    assert.ok(calls.some((call) => call.command === "cancel_export_file"));

    await store.saveSettings({
      profile: {
        ...store.DEFAULT_SETTINGS.profile,
        name: "updated from another tab",
        setupComplete: true,
      },
    });
    const addedAfterRefresh = {
      ...night,
      id: "added-after-ui-refresh",
      startedAt: Date.now(),
    };
    await store.createRecording(addedAfterRefresh);
    await store.saveJournal({
      recordingId: addedAfterRefresh.id,
      alcohol: false,
      caffeine: true,
      lateMeal: false,
      congestion: false,
      position: "side",
      rested: 4,
      note: "fresh journal note",
      updatedAt: Date.now(),
    });
    const backupStart = calls.length;
    await user.click(
      screen.getByRole("button", { name: "Скачать дневник (.json)" }),
    );
    await waitFor(() =>
      assert.ok(
        calls
          .slice(backupStart)
          .some((call) => call.command === "finish_export_file"),
      ),
    );
    const exportedBackup = JSON.parse(
      new TextDecoder().decode(Uint8Array.from(exportedChunks.flat())),
    );
    const exportedLateEntry = exportedBackup.recordings.find(
      (entry: { recording: { id: string } }) =>
        entry.recording.id === addedAfterRefresh.id,
    );
    assert.equal(exportedLateEntry?.journal?.note, "fresh journal note");
    assert.equal(exportedBackup.profile.name, "updated from another tab");

    await user.click(screen.getByRole("button", { name: /^История ночей/ }));
    await user.click(
      await screen.findByRole("button", { name: "Открыть запись" }),
    );
    await screen.findByRole("dialog");
    const audioExportStart = calls.length;
    await user.click(screen.getByRole("button", { name: "Скачать аудио" }));
    await waitFor(() =>
      assert.ok(
        calls
          .slice(audioExportStart)
          .some((call) => call.command === "finish_export_file"),
      ),
    );
    const audioExportCalls = calls.slice(audioExportStart);
    assert.deepEqual(
      audioExportCalls.map((call) => call.command),
      ["begin_export_file", "write_export_chunk", "finish_export_file"],
    );
    assert.match(
      String(
        audioExportCalls.find((call) => call.command === "begin_export_file")
          ?.args.defaultName,
      ),
      /\.webm$/,
    );
    assert.ok(screen.getByText("Аудиофайл сохранён в выбранную папку."));
  } finally {
    view.unmount();
    await clearDatabase(store);
    delete (dom.window as unknown as { __TAURI_INTERNALS?: unknown })
      .__TAURI_INTERNALS;
    Reflect.deleteProperty(globalThis, "isTauri");
  }
});

for (const platform of ["Win32", "Linux x86_64"]) {
  test(`${platform} desktop exports use native save-dialog commands without Mac-only help`, async () => {
    const { render, screen, waitFor, userEvent, Home, store } = await ui();
    await clearDatabase(store);
    await store.saveSettings({
      ...store.DEFAULT_SETTINGS,
      profile: { ...store.DEFAULT_SETTINGS.profile, setupComplete: true },
    });
    const night = {
      id: `native-export-${platform}`,
      startedAt: Date.now() - 86400000,
      duration: 60,
      size: 0,
      mimeType: "audio/webm",
      status: "ready" as const,
      samples: [],
      snoreEvents: [],
    };
    await store.createRecording(night);
    await store.savePart(
      night.id,
      0,
      new Blob(["local-audio"], { type: "audio/webm" }),
    );
    const calls: { command: string; args: Record<string, unknown> }[] = [];
    Object.defineProperty(globalThis, "isTauri", {
      configurable: true,
      value: true,
    });
    Object.defineProperty(dom.window.navigator, "platform", {
      configurable: true,
      value: platform,
    });
    Object.defineProperty(dom.window, "__TAURI_INTERNALS__", {
      configurable: true,
      value: {
        invoke: async (command: string, args: Record<string, unknown> = {}) => {
          calls.push({ command, args });
          return command === "begin_export_file" ? "native-session" : null;
        },
      },
    });
    const view = render(React.createElement(Home));
    try {
      const user = userEvent.setup();
      await waitFor(() => screen.getByRole("button", { name: "Настройки" }));
      await user.click(screen.getByRole("button", { name: "Настройки" }));
      assert.equal(
        screen.queryByRole("button", { name: "Как защитить данные на Mac" }),
        null,
      );
      await user.click(screen.getByRole("button", { name: /^История ночей/ }));
      await user.click(
        await screen.findByRole("button", { name: "Открыть запись" }),
      );
      const start = calls.length;
      await user.click(screen.getByRole("button", { name: "Скачать аудио" }));
      await waitFor(() =>
        assert.ok(
          calls.slice(start).some((c) => c.command === "finish_export_file"),
        ),
      );
      assert.deepEqual(
        calls.slice(start).map((c) => c.command),
        ["begin_export_file", "write_export_chunk", "finish_export_file"],
      );
      assert.equal(
        new TextDecoder().decode(
          Uint8Array.from(
            calls.slice(start).find((c) => c.command === "write_export_chunk")
              ?.args.bytes as number[],
          ),
        ),
        "local-audio",
      );
      assert.ok(screen.getByText("Аудиофайл сохранён в выбранную папку."));
      assert.ok(calls.every((c) => c.command !== "open_filevault_settings"));
    } finally {
      view.unmount();
      await clearDatabase(store);
      Reflect.deleteProperty(dom.window, "__TAURI_INTERNALS__");
      Object.defineProperty(dom.window.navigator, "platform", {
        configurable: true,
        value: "MacIntel",
      });
      Reflect.deleteProperty(globalThis, "isTauri");
    }
  });
}

after(() => dom.window.close());
