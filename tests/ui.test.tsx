import assert from "node:assert/strict";
import { after, test } from "node:test";
import React from "react";
import { JSDOM } from "jsdom";
import { IDBKeyRange, indexedDB } from "fake-indexeddb";

const dom = new JSDOM(
  '<!doctype html><html lang="ru"><head><title>ХрапаНет</title></head><body></body></html>',
  { pretendToBeVisual: true, url: "https://xrapa.test/" },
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
    createObjectURL: () => "blob:https://xrapa.test/report",
    revokeObjectURL: () => undefined,
  }),
});
dom.window.HTMLAnchorElement.prototype.click = function click() {};
dom.window.confirm = () => true;

let uiImports:
  | Promise<{
      render: typeof import("@testing-library/react").render;
      screen: typeof import("@testing-library/react").screen;
      waitFor: typeof import("@testing-library/react").waitFor;
      userEvent: typeof import("@testing-library/user-event").default;
      within: typeof import("@testing-library/react").within;
      Home: typeof import("../src/app/page").default;
      store: typeof import("../src/lib/recordings");
    }>
  | undefined;
async function ui() {
  uiImports ??= Promise.all([
    import("@testing-library/react"),
    import("@testing-library/user-event"),
    import("../src/app/page"),
    import("../src/lib/recordings"),
  ]).then(([testing, user, app, store]) => ({
    render: testing.render,
    screen: testing.screen,
    waitFor: testing.waitFor,
    userEvent: user.default,
    within: testing.within,
    Home: app.default,
    store,
  }));
  return uiImports;
}

function clearTestDatabase() {
  return new Promise<void>((resolve, reject) => {
    const request = indexedDB.deleteDatabase("hrapnet-local");
    request.onsuccess = () => resolve();
    request.onerror = () => reject(request.error);
    request.onblocked = () =>
      reject(new Error("UI test database remained open"));
  });
}

function makeNight(
  id: string,
  startedAt: number,
  status: "ready" | "interrupted",
) {
  return {
    id,
    startedAt,
    endedAt: startedAt + 7 * 60 * 60 * 1000,
    duration: 7 * 60 * 60,
    size: 128_000,
    mimeType: "audio/webm",
    status,
    samples: [{ second: 10, rms: 0.08, peak: 0.2 }],
  };
}

const waitForStorageInit = async (
  screen: typeof import("@testing-library/react").screen,
  waitFor: typeof import("@testing-library/react").waitFor,
) => {
  await waitFor(() =>
    assert.ok(screen.getByText("Локальное хранилище защищено")),
  );
};

const prepareSettings = async (store: typeof import("../src/lib/recordings")) =>
  store.saveSettings({
    ...store.DEFAULT_SETTINGS,
    profile: { ...store.DEFAULT_SETTINGS.profile, setupComplete: true },
  });

test("first launch can save a local profile and proceed into the app", async () => {
  await clearTestDatabase();
  const { render, screen, waitFor, userEvent, Home, store } = await ui();
  const user = userEvent.setup();
  const view = render(React.createElement(Home));
  try {
    await screen.findByRole("dialog", { name: "Настроить профиль" });
    await user.type(screen.getByLabelText("Имя или обращение"), "Алексей");
    await user.click(screen.getByRole("button", { name: "Сохранить профиль" }));
    await waitFor(() => assert.equal(screen.queryByRole("dialog"), null));
    const saved = await store.getSettings();
    assert.equal(saved.profile.name, "Алексей");
    assert.equal(saved.profile.setupComplete, true);
  } finally {
    view.unmount();
    await clearTestDatabase();
  }
});

test("settings and local-storage actions show a visible success result", async () => {
  await clearTestDatabase();
  const { render, screen, waitFor, userEvent, Home, store } = await ui();
  await prepareSettings(store);
  const user = userEvent.setup();
  const view = render(React.createElement(Home));
  try {
    await waitForStorageInit(screen, waitFor);
    await user.click(screen.getByRole("button", { name: "Настройки" }));
    await screen.findByRole("heading", { name: "Настройки." });
    await user.click(
      screen.getByRole("button", { name: "Сохранить настройки" }),
    );
    await screen.findByText("Настройки сохранены на этом устройстве.");
    await user.click(
      screen.getByRole("button", { name: "Постоянное хранение включено" }),
    );
    await screen.findByText(
      "Браузер будет стараться сохранять локальные данные. Это не шифрование: скачивайте резервные копии.",
    );
    await user.click(
      screen.getByRole("button", { name: "Закрыть уведомление" }),
    );
    await user.click(screen.getByRole("button", { name: "Обзор" }));
    await user.click(
      screen.getByRole("button", { name: /Настроить будильник/ }),
    );
    await screen.findByRole("dialog", { name: "Будильник" });
    await user.click(
      screen.getByRole("checkbox", {
        name: "Включить будильник на этом Mac",
      }),
    );
    await user.click(screen.getByRole("button", { name: "8 часов" }));
    await user.click(screen.getByRole("button", { name: "25 минут" }));
    await user.selectOptions(
      screen.getByLabelText("Звук будильника"),
      "wood-bird",
    );
    await user.click(screen.getByRole("button", { name: "Вт" }));
    await user.click(screen.getByRole("button", { name: /Добавить/ }));
    assert.ok(screen.getByLabelText("Время подъёма Будильник 2"));
    await user.click(
      screen.getByRole("button", { name: "Сохранить будильник" }),
    );
    await screen.findByText("Настройки сохранены на этом устройстве.");
    const savedAlarm = (await store.getSettings()).alarm;
    assert.equal(savedAlarm.enabled, true);
    assert.equal(savedAlarm.sound, "wood-bird");
    assert.equal(savedAlarm.time, "08:25");
    assert.equal(savedAlarm.repeatDays.includes(2), false);
    assert.equal(savedAlarm.bedtime, "23:00");
    assert.equal(savedAlarm.stopRecordingAtAlarm, true);
    assert.equal(savedAlarm.extraSchedules?.length, 1);
    assert.deepEqual(
      savedAlarm.extraSchedules?.[0].repeatDays,
      [1, 2, 3, 4, 5],
    );
  } finally {
    view.unmount();
    await clearTestDatabase();
  }
});

test("history search, date/status filters and CSV export work together", async () => {
  await clearTestDatabase();
  const { render, screen, waitFor, userEvent, Home, store } = await ui();
  const recent = makeNight("recent", Date.now() - 2 * 86_400_000, "ready");
  const older = makeNight("older", Date.now() - 45 * 86_400_000, "interrupted");
  await store.createRecording(recent);
  await store.createRecording(older);
  await store.saveJournal({
    recordingId: recent.id,
    alcohol: false,
    caffeine: false,
    lateMeal: false,
    congestion: false,
    position: "side",
    rested: 3,
    note: "Тихий вечер",
    updatedAt: recent.startedAt,
  });
  const clickedDownloads: string[] = [];
  dom.window.HTMLAnchorElement.prototype.click = function click() {
    clickedDownloads.push(this.download);
  };

  await prepareSettings(store);
  const user = userEvent.setup();
  const view = render(React.createElement(Home));
  try {
    await waitForStorageInit(screen, waitFor);
    await user.click(screen.getByRole("button", { name: /История ночей/ }));
    await screen.findByRole("heading", { name: "Ночи." });

    const axe = (await import("axe-core")).default;
    const accessibility = await axe.run(document, {
      rules: { "color-contrast": { enabled: false } },
    });
    assert.deepEqual(
      accessibility.violations.map(({ id, impact, help }) => ({
        id,
        impact,
        help,
      })),
      [],
      "The rendered history view should have no automated WCAG structural violations",
    );

    const search = screen.getByRole("searchbox", {
      name: "Поиск по дате или заметке",
    });
    await user.type(search, "тихий");
    await screen.findByText(/Показано 1 из 2/);
    assert.equal(
      screen.getByText(/Аудио готово/).textContent?.trim(),
      "Аудио готово",
    );
    assert.equal(screen.queryByText(/Восстановлена/), null);

    await user.clear(search);
    await user.selectOptions(
      screen.getByLabelText("Состояние записи"),
      "interrupted",
    );
    await screen.findByText(/Показано 1 из 2/);
    assert.ok(screen.getByText(/Восстановлена/));

    await user.selectOptions(screen.getByLabelText("Состояние записи"), "all");
    await user.selectOptions(screen.getByLabelText("Период"), "7");
    await screen.findByText(/Показано 1 из 2/);
    await user.click(screen.getByRole("button", { name: /Сбросить/ }));
    await screen.findByText(/Показано 2 из 2/);

    await user.selectOptions(screen.getByLabelText("Период"), "7");
    await user.click(screen.getByRole("button", { name: /CSV · 1/ }));
    await waitFor(() => assert.equal(clickedDownloads.length, 1));
    assert.match(clickedDownloads[0], /xrapa-net-night-report-.*\.csv/);
    assert.ok(screen.getByText(/В нём нет аудио и текста личных заметок/));
  } finally {
    view.unmount();
    await clearTestDatabase();
  }
});

test("history shows model-marked events and plays only their nearby audio interval", async () => {
  await clearTestDatabase();
  const { render, screen, waitFor, userEvent, Home, store } = await ui();
  const night = {
    ...makeNight("night-with-events", Date.now() - 86_400_000, "ready"),
    snoreAnalysisStatus: "ready" as const,
    snoreAnalysisCoverage: 1,
    snoreEvents: [
      {
        id: "event-1",
        startSecond: 12.5,
        endSecond: 14,
        score: 0.42,
        model: "yamnet-tfjs-v1",
      },
    ],
  };
  await store.createRecording(night);
  await store.savePart(
    night.id,
    0,
    new Blob(["mock-night-audio"], { type: night.mimeType }),
  );
  let playCalls = 0;
  dom.window.HTMLMediaElement.prototype.play = function play() {
    playCalls += 1;
    return Promise.resolve();
  };
  dom.window.HTMLMediaElement.prototype.pause = function pause() {};
  dom.window.HTMLMediaElement.prototype.load = function load() {
    Object.defineProperty(this, "readyState", { configurable: true, value: 1 });
    Object.defineProperty(this, "duration", { configurable: true, value: 120 });
    this.dispatchEvent(new dom.window.Event("loadedmetadata"));
  };
  await prepareSettings(store);
  const user = userEvent.setup();
  const view = render(React.createElement(Home));
  try {
    await waitForStorageInit(screen, waitFor);
    await user.click(screen.getByRole("button", { name: "Открыть запись" }));
    await screen.findByRole("dialog");
    const axe = (await import("axe-core")).default;
    const accessibility = await axe.run(document, {
      rules: { "color-contrast": { enabled: false } },
    });
    assert.deepEqual(
      accessibility.violations.map(({ id, impact, help }) => ({
        id,
        impact,
        help,
      })),
      [],
      "The audio detail and snore timeline should have no automated structural accessibility violations",
    );
    assert.ok(screen.getByText("Предполагаемый храп"));
    assert.ok(screen.getByText("Оценка модели 0.42"));
    await user.click(screen.getByRole("button", { name: "Воспроизвести" }));
    await waitFor(() => assert.equal(playCalls, 1));
    const eventButton = screen.getByRole("button", {
      name: /Прослушать фрагмент предполагаемого храпа/,
    });
    await waitFor(() =>
      assert.equal(eventButton.hasAttribute("disabled"), false),
    );
    await user.click(eventButton);
    await waitFor(() =>
      assert.equal(document.querySelector("audio")?.currentTime, 10.5),
    );
    await waitFor(() => assert.equal(playCalls, 2));
  } finally {
    view.unmount();
    await clearTestDatabase();
  }
});

test("microphone preflight captures a live meter then releases the device without saving audio", async () => {
  await clearTestDatabase();
  const { render, screen, waitFor, userEvent, Home, store } = await ui();
  let stoppedTracks = 0;
  const track = { stop: () => stoppedTracks++ };
  const stream = {
    getTracks: () => [track],
    getAudioTracks: () => [track],
  } as unknown as MediaStream;
  Object.defineProperty(dom.window.navigator, "mediaDevices", {
    configurable: true,
    value: {
      getUserMedia: async () => stream,
      enumerateDevices: async () => [],
    },
  });
  class MockAudioContext {
    state = "running";
    createAnalyser() {
      return {
        fftSize: 512,
        frequencyBinCount: 256,
        getByteTimeDomainData(values: Uint8Array) {
          values.fill(130);
        },
      } as unknown as AnalyserNode;
    }
    createMediaStreamSource() {
      return {
        connect: () => undefined,
      } as unknown as MediaStreamAudioSourceNode;
    }
    async close() {}
    async resume() {}
  }
  Object.defineProperty(globalThis, "AudioContext", {
    configurable: true,
    value: MockAudioContext,
  });

  await prepareSettings(store);
  const user = userEvent.setup();
  const view = render(React.createElement(Home));
  try {
    await waitForStorageInit(screen, waitFor);
    await user.click(screen.getByRole("button", { name: /Настройки/ }));
    await screen.findByRole("heading", { name: "Микрофон" });
    await user.click(
      screen.getByRole("button", {
        name: /Проверить микрофон без сохранения звука/,
      }),
    );
    await screen.findByText(/Проверяем уровень сигнала/);
    assert.ok(
      screen.getByRole("meter", { name: "Текущий уровень входного сигнала" }),
    );

    await user.click(
      screen.getByRole("button", { name: "Остановить тест микрофона" }),
    );
    await waitFor(() => assert.equal(stoppedTracks, 1));
    assert.ok(screen.getByText(/Тест остановлен/));
    assert.deepEqual(await store.listRecordings(), []);
  } finally {
    view.unmount();
    await clearTestDatabase();
  }
});

test("recording can pause, resume, finalize and persist audio locally", async () => {
  await clearTestDatabase();
  const { render, screen, waitFor, userEvent, within, Home, store } =
    await ui();
  let stoppedTracks = 0;
  const track = new dom.window.EventTarget() as MediaStreamTrack;
  track.stop = () => stoppedTracks++;
  const stream = {
    getTracks: () => [track],
    getAudioTracks: () => [track],
  } as unknown as MediaStream;
  Object.defineProperty(dom.window.navigator, "mediaDevices", {
    configurable: true,
    value: {
      getUserMedia: async () => stream,
      enumerateDevices: async () => [],
    },
  });
  class MockMediaRecorder {
    static isTypeSupported() {
      return true;
    }
    mimeType = "audio/webm;codecs=opus";
    state: RecordingState = "inactive";
    ondataavailable: ((event: BlobEvent) => void) | null = null;
    onerror: (() => void) | null = null;
    onstop: (() => void) | null = null;
    start() {
      this.state = "recording";
    }
    pause() {
      this.state = "paused";
    }
    resume() {
      this.state = "recording";
    }
    stop() {
      if (this.state === "inactive") return;
      this.state = "inactive";
      this.ondataavailable?.({
        data: new Blob(["night-audio"], { type: this.mimeType }),
      } as BlobEvent);
      this.onstop?.();
    }
  }
  Object.defineProperty(globalThis, "MediaRecorder", {
    configurable: true,
    value: MockMediaRecorder,
  });
  class QuietAudioContext {
    state = "running";
    createAnalyser() {
      return {
        fftSize: 512,
        frequencyBinCount: 256,
        getByteTimeDomainData(values: Uint8Array) {
          values.fill(128);
        },
      } as unknown as AnalyserNode;
    }
    createMediaStreamSource() {
      return {
        connect: () => undefined,
      } as unknown as MediaStreamAudioSourceNode;
    }
    async close() {}
    async resume() {}
    async suspend() {}
  }
  Object.defineProperty(globalThis, "AudioContext", {
    configurable: true,
    value: QuietAudioContext,
  });

  const user = userEvent.setup();
  const originalStorage = dom.window.navigator.storage;
  const view = render(React.createElement(Home));
  try {
    await waitForStorageInit(screen, waitFor);
    let releaseEstimate!: (value: { usage: number; quota: number }) => void;
    let holdEstimate = true;
    Object.defineProperty(dom.window.navigator, "storage", {
      configurable: true,
      value: {
        estimate: () =>
          holdEstimate
            ? new Promise<{ usage: number; quota: number }>((resolve) => {
                releaseEstimate = resolve;
              })
            : Promise.resolve({ usage: 0, quota: 512 * 1024 * 1024 }),
        persisted: async () => true,
        persist: async () => true,
      },
    });
    const navigation = screen.getByRole("navigation", {
      name: "Основная навигация",
    });
    await user.click(
      within(navigation).getByRole("button", { name: /Записать ночь/ }),
    );
    await user.click(screen.getByRole("button", { name: /Начать запись/ }));
    await screen.findByRole("dialog", { name: "Будильник" });
    await user.click(
      screen.getByRole("button", {
        name: /Продолжить без изменения будильника/,
      }),
    );
    await screen.findByRole("button", { name: /Подготовка…/ });
    assert.ok(
      screen.getByText(/Проверяем хранилище и готовим локальную модель/),
    );
    holdEstimate = false;
    releaseEstimate({ usage: 0, quota: 512 * 1024 * 1024 });
    await screen.findByText("ИДЁТ ЗАПИСЬ");

    await user.click(screen.getByRole("button", { name: /Пауза/ }));
    await screen.findByText("Запись приостановлена");
    await user.click(screen.getByRole("button", { name: /Продолжить/ }));
    await screen.findByText("Ночь под наблюдением");
    await user.click(screen.getByRole("button", { name: /Завершить ночь/ }));
    await screen.findByText(/Ночь сохранена на этом устройстве/);

    const [night] = await store.listRecordings();
    assert.ok(night);
    assert.equal(night.status, "ready");
    assert.equal(night.snoreAnalysisStatus, "unavailable");
    assert.deepEqual(night.snoreEvents, []);
    assert.equal(night.size, 11);
    assert.equal(
      await (await store.getRecordingBlob(night.id)).text(),
      "night-audio",
    );
    assert.equal(stoppedTracks, 1);
  } finally {
    Object.defineProperty(dom.window.navigator, "storage", {
      configurable: true,
      value: originalStorage,
    });
    view.unmount();
    await clearTestDatabase();
  }
});

after(() => dom.window.close());
