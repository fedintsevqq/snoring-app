import assert from "node:assert/strict";
import { after, test } from "node:test";
import React from "react";
import { JSDOM } from "jsdom";
import { IDBDatabase, IDBIndex, IDBKeyRange, indexedDB } from "fake-indexeddb";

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
      fireEvent: typeof import("@testing-library/react").fireEvent;
      act: typeof import("@testing-library/react").act;
      userEvent: typeof import("@testing-library/user-event").default;
      within: typeof import("@testing-library/react").within;
      Home: typeof import("../src/app/page").default;
      JournalEditor: typeof import("../src/app/page").JournalEditor;
      ProfileSetupDialog: typeof import("../src/app/page").ProfileSetupDialog;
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
    fireEvent: testing.fireEvent,
    act: testing.act,
    userEvent: user.default,
    within: testing.within,
    Home: app.default,
    JournalEditor: app.JournalEditor,
    ProfileSetupDialog: app.ProfileSetupDialog,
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
    assert.ok(screen.getByText("Браузер пометил хранилище как постоянное")),
  );
};

const prepareSettings = async (store: typeof import("../src/lib/recordings")) =>
  store.saveSettings({
    ...store.DEFAULT_SETTINGS,
    profile: { ...store.DEFAULT_SETTINGS.profile, setupComplete: true },
  });

test("journal editor cannot dismiss while its save is pending", async () => {
  const { render, screen, userEvent, fireEvent, act, JournalEditor } =
    await ui();
  const night = makeNight("journal-save", Date.now(), "ready");
  const initial = {
    recordingId: night.id,
    alcohol: false,
    caffeine: false,
    lateMeal: false,
    congestion: false,
    position: "unknown" as const,
    rested: 3,
    note: "",
    updatedAt: Date.now(),
  };
  let resolveSave!: () => void;
  const savePending = new Promise<void>((resolve) => {
    resolveSave = resolve;
  });
  let closeCalls = 0;
  const view = render(
    React.createElement(JournalEditor, {
      night,
      initial,
      onClose: () => closeCalls++,
      onSave: () => savePending,
    }),
  );
  try {
    const user = userEvent.setup();
    assert.ok(screen.getByRole("group", { name: "Что было вечером?" }));
    const alcoholToggle = screen.getByRole("button", { name: "Алкоголь" });
    assert.equal(alcoholToggle.getAttribute("aria-pressed"), "false");
    assert.equal(
      screen
        .getByRole("button", { name: "Никотин / курение" })
        .getAttribute("aria-pressed"),
      "false",
      "legacy diary fields should be exposed as unpressed toggles to assistive technology",
    );
    await user.click(alcoholToggle);
    assert.equal(alcoholToggle.getAttribute("aria-pressed"), "true");
    await user.click(screen.getByRole("button", { name: "Сохранить заметку" }));
    await screen.findByRole("button", { name: "Сохраняем…" });
    assert.equal(
      alcoholToggle.hasAttribute("disabled"),
      true,
      "journal controls must not accept edits that would land outside the in-flight save snapshot",
    );
    const closeButton = screen.getByRole("button", { name: "Закрыть" });
    assert.equal(closeButton.getAttribute("aria-disabled"), "true");
    await user.click(closeButton);
    fireEvent.keyDown(window, { key: "Escape" });
    fireEvent.mouseDown(screen.getByRole("dialog").parentElement!);
    assert.equal(closeCalls, 0);
    await act(async () => {
      resolveSave();
      await savePending;
    });
    await screen.findByRole("button", { name: "Сохранить заметку" });
    await user.click(closeButton);
    assert.equal(closeCalls, 1);
  } finally {
    view.unmount();
  }
});

test("Escape closes only the topmost dialog when multiple modals are open", async () => {
  const { render, screen, fireEvent, JournalEditor } = await ui();
  const firstNight = makeNight("first-modal", Date.now(), "ready");
  const secondNight = makeNight("second-modal", Date.now() + 1, "ready");
  const journalFor = (recordingId: string) => ({
    recordingId,
    alcohol: false,
    caffeine: false,
    lateMeal: false,
    congestion: false,
    position: "unknown" as const,
    rested: 3,
    note: "",
    updatedAt: Date.now(),
  });
  const closed: string[] = [];
  const view = render(
    React.createElement(
      React.Fragment,
      null,
      React.createElement(JournalEditor, {
        night: firstNight,
        initial: journalFor(firstNight.id),
        onClose: () => closed.push(firstNight.id),
        onSave: async () => undefined,
      }),
      React.createElement(JournalEditor, {
        night: secondNight,
        initial: journalFor(secondNight.id),
        onClose: () => closed.push(secondNight.id),
        onSave: async () => undefined,
      }),
    ),
  );
  try {
    assert.equal(screen.getAllByRole("dialog").length, 2);
    fireEvent.keyDown(window, { key: "Escape" });
    assert.deepEqual(
      closed,
      [secondNight.id],
      "Escape must be handled by the modal that currently owns focus only",
    );
  } finally {
    view.unmount();
  }
});

test("nested modal focus trapping keeps Tab navigation inside the top dialog", async () => {
  const { render, screen, userEvent, within, JournalEditor } = await ui();
  const firstNight = makeNight("outer-modal", Date.now(), "ready");
  const secondNight = makeNight("inner-modal", Date.now() + 1, "ready");
  const journalFor = (recordingId: string) => ({
    recordingId,
    alcohol: false,
    caffeine: false,
    lateMeal: false,
    congestion: false,
    position: "unknown" as const,
    rested: 3,
    note: "",
    updatedAt: Date.now(),
  });
  const view = render(
    React.createElement(
      React.Fragment,
      null,
      React.createElement(JournalEditor, {
        night: firstNight,
        initial: journalFor(firstNight.id),
        onClose: () => undefined,
        onSave: async () => undefined,
      }),
      React.createElement(JournalEditor, {
        night: secondNight,
        initial: journalFor(secondNight.id),
        onClose: () => undefined,
        onSave: async () => undefined,
      }),
    ),
  );
  try {
    const user = userEvent.setup();
    const dialogs = screen.getAllByRole("dialog");
    const topDialog = dialogs[dialogs.length - 1];
    await user.tab();
    assert.ok(
      document.activeElement === within(topDialog).getByLabelText("Утро — SYS"),
      "Tab should advance to the next control in the top dialog, not reset to the first control",
    );
  } finally {
    view.unmount();
  }
});

test("batched diary edits to separate flags preserve both values", async () => {
  const { render, screen, fireEvent, act, JournalEditor } = await ui();
  const night = makeNight("journal-batched-flags", Date.now(), "ready");
  const initial = {
    recordingId: night.id,
    alcohol: false,
    caffeine: false,
    lateMeal: false,
    congestion: false,
    position: "unknown" as const,
    rested: 3,
    note: "",
    updatedAt: Date.now(),
  };
  let saved: import("../src/lib/recordings").NightJournal | undefined;
  const view = render(
    React.createElement(JournalEditor, {
      night,
      initial,
      onClose: () => undefined,
      onSave: async (journal) => {
        saved = journal;
      },
    }),
  );
  try {
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Алкоголь" }));
      fireEvent.click(screen.getByRole("button", { name: "Кофеин" }));
    });
    await act(async () => {
      fireEvent.click(
        screen.getByRole("button", { name: "Сохранить заметку" }),
      );
    });
    assert.equal(saved?.alcohol, true);
    assert.equal(saved?.caffeine, true);
  } finally {
    view.unmount();
  }
});

test("journal editor refreshes untouched entries without discarding a local draft", async () => {
  const { render, screen, waitFor, userEvent, JournalEditor } = await ui();
  const night = makeNight("journal-live-refresh", Date.now(), "ready");
  const initial = {
    recordingId: night.id,
    alcohol: false,
    caffeine: false,
    lateMeal: false,
    congestion: false,
    position: "unknown" as const,
    rested: 3,
    note: "Saved in this tab",
    updatedAt: 100,
  };
  const onSave = async () => undefined;
  const view = render(
    React.createElement(JournalEditor, {
      night,
      initial,
      onClose: () => undefined,
      onSave,
    }),
  );
  try {
    const note = screen.getByLabelText("Заметка для себя");
    view.rerender(
      React.createElement(JournalEditor, {
        night,
        initial: { ...initial, note: "Updated in another tab", updatedAt: 200 },
        onClose: () => undefined,
        onSave,
      }),
    );
    await waitFor(() =>
      assert.equal(
        (note as HTMLTextAreaElement).value,
        "Updated in another tab",
      ),
    );

    const user = userEvent.setup();
    await user.clear(note);
    await user.type(note, "My unsaved change");
    view.rerender(
      React.createElement(JournalEditor, {
        night,
        initial: { ...initial, note: "A newer remote note", updatedAt: 300 },
        onClose: () => undefined,
        onSave,
      }),
    );
    assert.equal((note as HTMLTextAreaElement).value, "My unsaved change");
  } finally {
    view.unmount();
  }
});

test("journal confirms before discarding an edited draft", async () => {
  const { render, screen, userEvent, JournalEditor } = await ui();
  const night = makeNight("dirty-diary", Date.now(), "ready");
  const initial = {
    recordingId: night.id,
    alcohol: false,
    caffeine: false,
    lateMeal: false,
    congestion: false,
    position: "unknown" as const,
    rested: 3,
    note: "",
    updatedAt: 1,
  };
  const user = userEvent.setup();
  let closeCount = 0;
  let confirmCount = 0;
  let accept = false;
  const oldConfirm = dom.window.confirm;
  dom.window.confirm = () => {
    confirmCount++;
    return accept;
  };
  const view = render(
    React.createElement(JournalEditor, {
      night,
      initial,
      onSave: async () => {},
      onClose: () => {
        closeCount++;
      },
    }),
  );
  try {
    await user.click(screen.getByRole("button", { name: "Алкоголь" }));
    await user.click(screen.getByRole("button", { name: "Закрыть" }));
    assert.equal(closeCount, 0);
    assert.equal(confirmCount, 1);
    assert.equal(
      screen
        .getByRole("button", { name: "Алкоголь" })
        .getAttribute("aria-pressed"),
      "true",
    );
    accept = true;
    await user.click(screen.getByRole("button", { name: "Закрыть" }));
    assert.equal(closeCount, 1);
    assert.equal(confirmCount, 2);
  } finally {
    view.unmount();
    dom.window.confirm = oldConfirm;
  }
});

test("profile setup locks its fields and prevents duplicate saves while persistence is pending", async () => {
  const { render, screen, userEvent, act, ProfileSetupDialog, store } =
    await ui();
  const initial = {
    ...store.DEFAULT_SETTINGS.profile,
    setupComplete: false,
  };
  let resolveSave!: () => void;
  const pendingSave = new Promise<void>((resolve) => {
    resolveSave = resolve;
  });
  let saveCalls = 0;
  let skipCalls = 0;
  const view = render(
    React.createElement(ProfileSetupDialog, {
      initial,
      today: "2026-12-18",
      onSave: () => {
        saveCalls += 1;
        return pendingSave;
      },
      onSkip: () => {
        skipCalls += 1;
      },
    }),
  );
  try {
    assert.equal(
      document.activeElement?.id,
      "profile-onboarding-title",
      "initial focus must not trigger the iOS keyboard or input zoom",
    );
    const user = userEvent.setup();
    await user.type(screen.getByLabelText("Имя или обращение"), "Ирина");
    const saveButton = screen.getByRole("button", {
      name: "Сохранить профиль",
    });
    await user.click(saveButton);
    await screen.findByRole("button", { name: "Сохраняем профиль…" });
    assert.equal(
      (screen.getByLabelText("Имя или обращение") as HTMLInputElement).disabled,
      true,
    );
    assert.equal(
      screen
        .getByRole("button", { name: "Пропустить" })
        .hasAttribute("disabled"),
      true,
    );
    await user.click(saveButton);
    await user.click(screen.getByRole("button", { name: "Пропустить" }));
    assert.equal(saveCalls, 1);
    assert.equal(skipCalls, 0);
    await act(async () => {
      resolveSave();
      await pendingSave;
    });
    assert.equal(
      (screen.getByLabelText("Имя или обращение") as HTMLInputElement).disabled,
      false,
    );
  } finally {
    view.unmount();
  }
});

test("profile skip disables duplicate actions and displays a failed persistence attempt", async () => {
  const { render, screen, userEvent, act, ProfileSetupDialog, store } =
    await ui();
  let resolve!: (value: boolean) => void;
  let calls = 0;
  const pending = new Promise<boolean>((done) => {
    resolve = done;
  });
  const view = render(
    React.createElement(ProfileSetupDialog, {
      initial: store.DEFAULT_SETTINGS.profile,
      today: "2026-12-27",
      onSave: () => {
        throw new Error("unexpected save");
      },
      onSkip: () => {
        calls += 1;
        return pending;
      },
    }),
  );
  try {
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: "Пропустить" }));
    const busy = await screen.findByRole("button", {
      name: "Сохраняем пропуск…",
    });
    assert.equal(busy.hasAttribute("disabled"), true);
    assert.equal(
      screen
        .getByRole("button", { name: "Сохранить профиль" })
        .hasAttribute("disabled"),
      true,
    );
    await user.click(busy);
    assert.equal(calls, 1);
    await act(async () => {
      resolve(false);
      await pending;
    });
    assert.match(
      screen.getByRole("alert").textContent ?? "",
      /Не удалось сохранить/,
    );
    assert.equal(
      screen
        .getByRole("button", { name: "Пропустить" })
        .hasAttribute("disabled"),
      false,
    );
  } finally {
    view.unmount();
  }
});

test("first launch can save a local profile and proceed into the app", async () => {
  await clearTestDatabase();
  const { render, screen, waitFor, userEvent, act, Home, store } = await ui();
  const user = userEvent.setup();
  const view = render(React.createElement(Home));
  try {
    await screen.findByRole("dialog", { name: "Настроить профиль" });
    const nameInput = screen.getByLabelText(
      "Имя или обращение",
    ) as HTMLInputElement;
    await user.type(nameInput, "Алексей");
    await waitFor(() => assert.equal(nameInput.value, "Алексей"));
    const saveButton = screen.getByRole("button", {
      name: "Сохранить профиль",
    });
    await waitFor(() =>
      assert.equal(saveButton.hasAttribute("disabled"), false),
    );
    await act(async () => {
      await user.click(saveButton);
    });
    await waitFor(() => assert.equal(screen.queryByRole("dialog"), null));
    const saved = await store.getSettings();
    assert.equal(saved.profile.name, "Алексей");
    assert.equal(saved.profile.setupComplete, true);
  } finally {
    view.unmount();
    await clearTestDatabase();
  }
});

test("skipping onboarding recovers from an invalid legacy birth date", async () => {
  await clearTestDatabase();
  const { render, screen, waitFor, userEvent, Home, store } = await ui();
  await store.saveSettings({
    ...store.DEFAULT_SETTINGS,
    profile: {
      ...store.DEFAULT_SETTINGS.profile,
      birthDate: "not-a-date",
      setupComplete: false,
    },
  });
  const user = userEvent.setup();
  const view = render(React.createElement(Home));
  try {
    await screen.findByRole("dialog", { name: "Настроить профиль" });
    await user.click(screen.getByRole("button", { name: "Пропустить" }));
    await waitFor(() => assert.equal(screen.queryByRole("dialog"), null));
    const saved = await store.getSettings();
    assert.equal(saved.profile.setupComplete, true);
    assert.equal(saved.profile.birthDate, "");
  } finally {
    view.unmount();
    await clearTestDatabase();
  }
});

test("Vox shows an honest empty state and no extra recording action", async () => {
  await clearTestDatabase();
  const { render, screen, waitFor, Home, store } = await ui();
  await prepareSettings(store);
  const view = render(React.createElement(Home));
  try {
    await waitForStorageInit(screen, waitFor);
    const card = screen.getByRole("region", {
      name: "Локальный помощник Вокс",
    });
    assert.match(card.textContent ?? "", /после первой ночи/);
    assert.match(card.textContent ?? "", /не диагноз/);
    assert.equal(card.querySelector("button"), null);
    assert.ok(card.querySelector("details:not([open])"));
  } finally {
    view.unmount();
    await clearTestDatabase();
  }
});
test("Vox opens the latest saved night and exposes only descriptive observations", async () => {
  await clearTestDatabase();
  const { render, screen, waitFor, userEvent, Home, store } = await ui();
  await prepareSettings(store);
  await store.createRecording({
    ...makeNight("vox-fixture", Date.now(), "ready"),
    snoreAnalysisStatus: "ready",
    snoreEvents: [],
  });
  const view = render(React.createElement(Home));
  try {
    await waitForStorageInit(screen, waitFor);
    const card = screen.getByRole("region", {
      name: "Локальный помощник Вокс",
    });
    await waitFor(() =>
      assert.match(card.textContent ?? "", /удалось заметить/),
    );
    assert.match(card.textContent ?? "", /не исключает/);
    const user = userEvent.setup();
    await user.click(screen.getByText("Посмотреть наблюдения"));
    assert.ok(card.querySelector("details[open]"));
    await user.click(
      screen.getByRole("button", { name: "Открыть запись ночи" }),
    );
    await screen.findByRole("dialog");
  } finally {
    view.unmount();
    await clearTestDatabase();
  }
});

test("week chart updates its guide scale when a night exceeds eight hours", async () => {
  await clearTestDatabase();
  const { render, screen, waitFor, Home, store } = await ui();
  await store.createRecording({
    ...makeNight("long-night-chart", Date.now(), "ready"),
    duration: 10 * 60 * 60,
  });
  await prepareSettings(store);
  const view = render(React.createElement(Home));
  try {
    await waitForStorageInit(screen, waitFor);
    assert.ok(screen.getByText("12 ч"));
    assert.ok(screen.getByText("6 ч"));
  } finally {
    view.unmount();
    await clearTestDatabase();
  }
});

test("medical recommendations remain available before the first recorded night", async () => {
  await clearTestDatabase();
  const { render, screen, waitFor, userEvent, Home, store } = await ui();
  await prepareSettings(store);
  const view = render(React.createElement(Home));
  try {
    await waitForStorageInit(screen, waitFor);
    await userEvent
      .setup()
      .click(screen.getByRole("button", { name: "Динамика" }));
    await screen.findByRole("heading", { name: "Медицинские рекомендации" });
    assert.ok(
      screen.getByText(/Приложение не может подтвердить или исключить апноэ/),
    );
    assert.ok(screen.getByText(/Пока недостаточно данных для сравнения/));
  } finally {
    view.unmount();
    await clearTestDatabase();
  }
});

test("sleep trends show diary device context and cautious medical guidance", async () => {
  await clearTestDatabase();
  const { render, screen, waitFor, userEvent, Home, store } = await ui();
  const night = {
    ...makeNight("health-analytics-night", Date.now() - 60_000, "ready"),
    snoreAnalysisStatus: "ready" as const,
    snoreAnalysisCoverage: 0.98,
    snoreEvents: [
      {
        id: "analytics-marker",
        startSecond: 20,
        endSecond: 22,
        score: 0.6,
        model: "test-model",
      },
    ],
  };
  await store.createRecording(night);
  await store.saveJournal({
    recordingId: night.id,
    alcohol: false,
    caffeine: false,
    lateMeal: false,
    congestion: false,
    witnessedBreathingPause: true,
    gaspingOrChoking: true,
    daytimeSleepiness: false,
    morningHeadache: false,
    position: "side",
    devicesUsed: ["dental_appliance"],
    rested: 4,
    note: "",
    updatedAt: night.startedAt,
  });
  await prepareSettings(store);
  const user = userEvent.setup();
  const view = render(React.createElement(Home));
  try {
    await waitForStorageInit(screen, waitFor);
    await user.click(screen.getByRole("button", { name: "Динамика" }));
    await screen.findByRole("heading", { name: "Аналитика сна" });
    assert.ok(screen.getByRole("heading", { name: "Ваши следующие шаги" }));
    assert.ok(
      screen.getByRole("heading", { name: "Медицинские рекомендации" }),
    );
    assert.ok(
      screen.getByText(
        /повод обсудить симптомы с врачом или специалистом по сну/,
      ),
    );
    assert.ok(screen.getByText("Капа, подобранная стоматологом / врачом"));
    assert.ok(screen.getByText(/Модельные метки\/час записи: 0\.1/));
    assert.ok(screen.getByText(/не подтверждают храп|не подтверждают апноэ/));
  } finally {
    view.unmount();
    await clearTestDatabase();
  }
});

test("support form previews and copies a local report without attaching profile or audio data", async () => {
  await clearTestDatabase();
  const { render, screen, waitFor, userEvent, Home, store } = await ui();
  await store.saveSettings({
    ...store.DEFAULT_SETTINGS,
    profile: {
      ...store.DEFAULT_SETTINGS.profile,
      setupComplete: true,
      knownConditions: "PRIVATE-PROFILE-SECRET",
    },
  });
  const user = userEvent.setup();
  const view = render(React.createElement(Home));
  try {
    await waitForStorageInit(screen, waitFor);
    await user.click(
      screen.getByRole("button", { name: "Справка и обратная связь" }),
    );
    await screen.findByRole("dialog", { name: "Справка и обратная связь" });
    await user.type(
      screen.getByLabelText("Описание проблемы"),
      "Экспорт не открывает окно",
    );
    await user.type(
      screen.getByLabelText("Шаги для воспроизведения (необязательно)"),
      "Открыл настройки; нажал экспорт",
    );
    const preview = screen.getByLabelText("Предварительный просмотр отчёта");
    assert.match(
      (preview as HTMLTextAreaElement).value,
      /Экспорт не открывает окно/,
    );
    assert.doesNotMatch(
      (preview as HTMLTextAreaElement).value,
      /PRIVATE-PROFILE-SECRET/,
    );
    await user.click(screen.getByRole("button", { name: "Скопировать отчёт" }));
    await screen.findByText(
      "Отчёт скопирован. Вы сами решаете, куда его отправить.",
    );
    await user.type(screen.getByLabelText("Описание проблемы"), "!");
    assert.equal(
      screen.queryByText(
        "Отчёт скопирован. Вы сами решаете, куда его отправить.",
      ),
      null,
      "editing the report invalidates the previous copy confirmation",
    );
    await user.keyboard("{Escape}");
    await waitFor(() => assert.equal(screen.queryByRole("dialog"), null));
  } finally {
    view.unmount();
    await clearTestDatabase();
  }
});

test("settings refuse to save profile values outside the validated ranges", async () => {
  await clearTestDatabase();
  const { render, screen, waitFor, userEvent, Home, store } = await ui();
  await prepareSettings(store);
  const user = userEvent.setup();
  const view = render(React.createElement(Home));
  try {
    await waitForStorageInit(screen, waitFor);
    const menuButton = screen.getByRole("button", { name: "Открыть меню" });
    assert.equal(menuButton.getAttribute("aria-expanded"), "false");
    await user.click(menuButton);
    assert.equal(menuButton.getAttribute("aria-label"), "Закрыть меню");
    assert.equal(menuButton.getAttribute("aria-expanded"), "true");
    const sidebar = document.querySelector("aside.sidebar")!;
    const sidebarFocusable = Array.from(
      sidebar.querySelectorAll<HTMLElement>("a[href], button:not([disabled])"),
    );
    assert.equal(document.activeElement, sidebarFocusable[0]);
    await user.keyboard("{Shift>}{Tab}{/Shift}");
    assert.equal(document.activeElement, sidebarFocusable.at(-1));
    await user.keyboard("{Tab}");
    assert.equal(document.activeElement, sidebarFocusable[0]);
    const firstMenuItem = document.querySelector<HTMLButtonElement>(
      "#primary-navigation button",
    );
    assert.ok(firstMenuItem);
    firstMenuItem.focus();
    await user.keyboard("{Escape}");
    assert.equal(
      screen
        .getByRole("button", { name: "Открыть меню" })
        .getAttribute("aria-expanded"),
      "false",
    );
    assert.equal(document.activeElement, menuButton);
    await user.click(menuButton);
    await user.click(screen.getByRole("button", { name: /Личный профиль/ }));
    await screen.findByRole("heading", { name: "Настройки." });
    assert.equal(menuButton.getAttribute("aria-expanded"), "false");
    const weight = screen.getByLabelText("Вес, кг (необязательно)");
    await user.type(weight, "501");
    assert.ok(screen.getByRole("alert"));
    assert.equal(
      screen
        .getByRole("button", { name: "Сохранить профиль" })
        .hasAttribute("disabled"),
      true,
    );
    assert.equal((await store.getSettings()).profile.weightKg, null);
    await user.click(
      screen.getByRole("switch", { name: "Не давать устройству уснуть" }),
    );
    await screen.findByText(
      "Сохранённые настройки записаны. Новые изменения остались в черновике — сохраните их отдельно.",
    );
    const savedSettings = await store.getSettings();
    assert.equal(savedSettings.keepAwake, false);
    assert.equal(
      savedSettings.profile.weightKg,
      null,
      "saving another preference must not bypass invalid profile validation",
    );
  } finally {
    view.unmount();
    await clearTestDatabase();
  }
});

test("an unavailable storage estimate is shown as unknown rather than zero usage", async () => {
  await clearTestDatabase();
  const originalStorage = Object.getOwnPropertyDescriptor(
    dom.window.navigator,
    "storage",
  );
  Object.defineProperty(dom.window.navigator, "storage", {
    configurable: true,
    value: {
      estimate: async () => {
        throw new Error("storage estimate unavailable");
      },
      persisted: async () => true,
      persist: async () => true,
    },
  });
  const { render, screen, waitFor, userEvent, Home, store } = await ui();
  await prepareSettings(store);
  const view = render(React.createElement(Home));
  try {
    await waitForStorageInit(screen, waitFor);
    await userEvent
      .setup()
      .click(screen.getByRole("button", { name: "Настройки" }));
    await screen.findByText("оценка хранилища недоступна");
    assert.ok(screen.getByText("—"));
  } finally {
    view.unmount();
    if (originalStorage)
      Object.defineProperty(dom.window.navigator, "storage", originalStorage);
    else Reflect.deleteProperty(dom.window.navigator, "storage");
    await clearTestDatabase();
  }
});

test("overview lists every enabled alarm when multiple schedules are active", async () => {
  await clearTestDatabase();
  const { render, screen, waitFor, Home, store } = await ui();
  await store.saveSettings({
    ...store.DEFAULT_SETTINGS,
    profile: { ...store.DEFAULT_SETTINGS.profile, setupComplete: true },
    alarm: {
      ...store.DEFAULT_SETTINGS.alarm,
      enabled: true,
      time: "07:30",
      extraSchedules: [
        {
          id: "early-shift",
          label: "Ранняя смена",
          enabled: true,
          time: "06:00",
          bedtime: "22:00",
          repeatDays: [1, 2, 3, 4, 5],
          wakeWindowMinutes: 0,
        },
      ],
    },
  });
  const view = render(React.createElement(Home));
  try {
    await waitForStorageInit(screen, waitFor);
    const alarmCard = screen.getByRole("button", {
      name: /Расписания: 07:30 · 06:00/,
    });
    assert.match(alarmCard.textContent ?? "", /2 активных расписания/);
  } finally {
    view.unmount();
    await clearTestDatabase();
  }
});

test("settings refresh from another tab when the application regains focus", async () => {
  await clearTestDatabase();
  const { act } = await import("@testing-library/react");
  const { render, screen, waitFor, userEvent, Home, store } = await ui();
  await prepareSettings(store);
  const user = userEvent.setup();
  const view = render(React.createElement(Home));
  try {
    await waitForStorageInit(screen, waitFor);
    await store.saveSettings({
      keepAwake: false,
      alarm: {
        ...store.DEFAULT_SETTINGS.alarm,
        enabled: true,
        time: "06:15",
      },
    });
    await act(async () => {
      window.dispatchEvent(new dom.window.Event("focus"));
    });
    await waitFor(() => {
      assert.equal(
        screen
          .getByRole("button", { name: /Подъём в 06:15/ })
          .textContent?.includes("06:15"),
        true,
      );
    });
    await user.click(screen.getByRole("button", { name: "Настройки" }));
    assert.equal(
      screen
        .getByRole("switch", { name: "Не давать устройству уснуть" })
        .getAttribute("aria-checked"),
      "false",
    );
  } finally {
    view.unmount();
    await clearTestDatabase();
  }
});

test("saving a profile preserves alarm settings changed in another tab", async () => {
  await clearTestDatabase();
  const { render, screen, waitFor, userEvent, Home, store } = await ui();
  await prepareSettings(store);
  const user = userEvent.setup();
  const view = render(React.createElement(Home));
  try {
    await waitForStorageInit(screen, waitFor);
    const otherTabAlarm = {
      ...store.DEFAULT_SETTINGS.alarm,
      enabled: true,
      time: "06:15",
    };
    await store.saveSettings({ alarm: otherTabAlarm });
    await user.click(screen.getByRole("button", { name: "Настройки" }));
    await user.type(screen.getByLabelText("Имя или обращение"), "Алексей");
    await user.click(screen.getByRole("button", { name: "Сохранить профиль" }));
    await screen.findByText("Настройки сохранены на этом устройстве.");
    assert.ok(screen.getByRole("button", { name: "Профиль сохранён" }));
    await user.type(screen.getByLabelText("Имя или обращение"), " Смирнов");
    assert.ok(screen.getByRole("button", { name: "Сохранить профиль" }));
    const stored = await store.getSettings();
    assert.equal(stored.profile.name, "Алексей");
    assert.equal(stored.alarm.time, "06:15");
    assert.equal(stored.alarm.enabled, true);
    await user.click(screen.getByRole("button", { name: "Обзор" }));
    await user.click(screen.getByRole("button", { name: /Подъём в 06:15/ }));
    await screen.findByRole("dialog", { name: "Будильник" });
    assert.equal(
      (screen.getByLabelText("Время подъёма") as HTMLInputElement).value,
      "06:15",
      "the current tab should reflect alarm settings merged from another tab",
    );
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
    assert.equal(
      screen
        .getByRole("button", { name: "Настройки" })
        .getAttribute("aria-current"),
      "page",
    );
    assert.equal(
      screen
        .getByRole("switch", { name: "Не давать устройству уснуть" })
        .getAttribute("aria-checked"),
      "true",
    );
    const settingsAxe = (await import("axe-core")).default;
    const settingsAccessibility = await settingsAxe.run(document);
    assert.deepEqual(
      settingsAccessibility.violations.map(({ id, impact, help, nodes }) => ({
        id,
        impact,
        help,
        nodes: nodes.map(({ html, target }) => ({ html, target })),
      })),
      [],
      "The settings screen should have no automated structural accessibility violations",
    );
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
        name: "Включить будильник на этом устройстве",
      }),
    );
    const { fireEvent } = await import("@testing-library/react");
    fireEvent.change(screen.getByLabelText("Время подъёма"), {
      target: { value: "08:25" },
    });
    await user.click(screen.getByRole("button", { name: "Звук будильника" }));
    await user.click(screen.getByRole("radio", { name: "Лесные переливы" }));
    await user.click(screen.getByRole("button", { name: "Готово" }));
    await user.click(screen.getByRole("button", { name: "Вт" }));
    await user.click(screen.getByRole("button", { name: /Добавить/ }));
    assert.ok(screen.getByLabelText("Время подъёма Будильник 2"));
    await user.click(
      screen.getByRole("button", { name: "Сохранить будильник" }),
    );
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

test("an in-progress recording cannot be deleted and history refreshes after another tab finishes it", async () => {
  await clearTestDatabase();
  const { act } = await import("@testing-library/react");
  const { render, screen, waitFor, userEvent, Home, store } = await ui();
  const active = {
    ...makeNight("active-recording", Date.now(), "ready"),
    status: "recording" as const,
  };
  await store.createRecording(active);
  await prepareSettings(store);
  const user = userEvent.setup();
  const view = render(React.createElement(Home));
  try {
    await waitForStorageInit(screen, waitFor);
    await user.click(screen.getByRole("button", { name: /История ночей/ }));
    await screen.findByRole("heading", { name: "Ночи." });
    const deleteButton = screen.getByRole("button", {
      name: /Удалить запись/,
    });
    assert.equal(deleteButton.hasAttribute("disabled"), true);
    await user.click(deleteButton);
    assert.equal((await store.listRecordings()).length, 1);

    await store.finishRecording({
      ...active,
      status: "ready",
      endedAt: Date.now(),
    });
    await act(async () => {
      window.dispatchEvent(new dom.window.Event("focus"));
    });
    await screen.findByText("Запись завершена");
    assert.equal(deleteButton.hasAttribute("disabled"), false);
  } finally {
    view.unmount();
    await clearTestDatabase();
  }
});

test("history audio preparation serializes repeated requests through modal close and reopen", async () => {
  await clearTestDatabase();
  const { render, screen, waitFor, userEvent, Home, store, act, within } =
    await ui();
  const night = makeNight("prepare-race", Date.now(), "ready");
  const part = new Blob(["synthetic audio"], { type: night.mimeType });
  await store.createRecording({ ...night, status: "recording", size: 0 });
  await store.savePart(night.id, 0, part, night.duration / 2);
  await store.savePart(night.id, 1, part, night.duration);
  await store.finishRecording({ ...night, size: part.size * 2 });
  await prepareSettings(store);
  const originalTransaction = IDBDatabase.prototype.transaction;
  const originalGetAll = IDBIndex.prototype.getAll;
  const originalCreate = URL.createObjectURL;
  let allPartReads = 0;
  let created = 0;
  const completions: Array<() => void> = [];
  IDBIndex.prototype.getAll = function (...args) {
    if (this.objectStore.name === "parts") allPartReads += 1;
    return originalGetAll.apply(this, args);
  };
  IDBDatabase.prototype.transaction = function (...args) {
    const tx = originalTransaction.apply(this, args);
    if (
      tx.mode === "readonly" &&
      ["parts", "recordings", "journal"].every((name) =>
        tx.objectStoreNames.contains(name),
      )
    ) {
      // Hold only the app's completion callback; the actual synthetic IDB
      // transaction is allowed to finish, including all part reads.
      let handler: IDBTransaction["oncomplete"] = null;
      Object.defineProperty(tx, "oncomplete", {
        configurable: true,
        set(value: IDBTransaction["oncomplete"]) {
          handler = value;
        },
        get() {
          return function (event: Event) {
            completions.push(() => handler?.call(tx, event));
          };
        },
      });
    }
    return tx;
  };
  URL.createObjectURL = (blob: Blob | MediaSource) => {
    created += 1;
    return originalCreate(blob);
  };
  const user = userEvent.setup();
  const view = render(<Home />);
  const open = async () => {
    await user.click(
      screen.getAllByRole("button", { name: "Открыть запись" })[0],
    );
    return await screen.findByRole("dialog");
  };
  const prepare = (dialog: HTMLElement) =>
    within(dialog).getByRole("button", { name: "Подготовить аудио" });
  try {
    await waitForStorageInit(screen, waitFor);
    let dialog = await open();
    const button = prepare(dialog);
    await act(async () => {
      button.dispatchEvent(
        new dom.window.MouseEvent("click", { bubbles: true }),
      );
      button.dispatchEvent(
        new dom.window.MouseEvent("click", { bubbles: true }),
      );
    });
    await waitFor(() => assert.ok(completions.length >= 1));
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 50));
    });
    assert.equal(allPartReads, 1, "same-turn activations must allocate once");
    assert.equal(completions.length, 1);
    assert.equal(created, 0);

    // Keep the first completion pending while explicitly closing/reopening.
    await user.click(within(dialog).getByRole("button", { name: "Закрыть" }));
    dialog = await open();
    await user.click(prepare(dialog));
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 50));
    });
    assert.equal(
      allPartReads,
      1,
      "a prior unfinished allocation must remain exclusive",
    );
    await act(async () => {
      completions.shift()!();
    });
    assert.equal(
      created,
      0,
      "stale completion must not publish into the reopened dialog",
    );

    // After stale completion, a fresh explicit request may proceed once.
    await user.click(prepare(dialog));
    await waitFor(() => assert.equal(completions.length, 1));
    assert.equal(allPartReads, 2);
    await act(async () => {
      completions.shift()!();
    });
    await waitFor(() => assert.equal(created, 1));
    assert.ok(within(dialog).getByRole("button", { name: "Воспроизвести" }));
  } finally {
    view.unmount();
    while (completions.length) completions.shift()!();
    IDBDatabase.prototype.transaction = originalTransaction;
    IDBIndex.prototype.getAll = originalGetAll;
    URL.createObjectURL = originalCreate;
    await clearTestDatabase();
  }
});

test("an open night closes and releases its audio URL when another tab deletes it", async () => {
  await clearTestDatabase();
  const { act } = await import("@testing-library/react");
  const { render, screen, waitFor, userEvent, Home, store } = await ui();
  const night = makeNight("deleted-in-another-tab", Date.now(), "ready");
  const fixture = new Blob(["synthetic audio for URL lifecycle"], {
    type: "audio/webm",
  });
  await store.createRecording({ ...night, status: "recording", size: 0 });
  await store.savePart(night.id, 0, fixture, night.duration / 2);
  await store.savePart(night.id, 1, fixture, night.duration);
  await store.finishRecording({ ...night, size: fixture.size * 2 });
  const revoked: string[] = [];
  const created: string[] = [];
  const originalRevoke = URL.revokeObjectURL;
  const originalCreate = URL.createObjectURL;
  const originalGetAll = IDBIndex.prototype.getAll;
  let allPartReads = 0;
  IDBIndex.prototype.getAll = function (...args) {
    if (this.objectStore.name === "parts") allPartReads += 1;
    return originalGetAll.apply(this, args);
  };
  URL.revokeObjectURL = (url: string) => revoked.push(url);
  URL.createObjectURL = (blob: Blob | MediaSource) => {
    const url = originalCreate(blob);
    created.push(url);
    return url;
  };
  await prepareSettings(store);
  const user = userEvent.setup();
  const view = render(React.createElement(Home));
  try {
    await waitForStorageInit(screen, waitFor);
    await user.click(
      screen.getAllByRole("button", { name: "Открыть запись" })[0],
    );
    const dialog = await screen.findByRole("dialog");
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 50));
    });
    assert.equal(
      allPartReads,
      0,
      "Opening details must not read the entire audio index",
    );
    assert.deepEqual(created, []);
    await user.click(
      (await import("@testing-library/react"))
        .within(dialog)
        .getByRole("button", { name: "Подготовить аудио" }),
    );
    await waitFor(() =>
      assert.deepEqual(created, ["blob:https://xrapa.test/report"]),
    );
    assert.equal(allPartReads, 1);
    await store.removeRecording(night.id);
    await act(async () => {
      window.dispatchEvent(new dom.window.Event("focus"));
    });
    await waitFor(() =>
      assert.ok(screen.getByText(/удалена в другой вкладке/)),
    );
    assert.deepEqual(revoked, ["blob:https://xrapa.test/report"]);
  } finally {
    view.unmount();
    URL.revokeObjectURL = originalRevoke;
    URL.createObjectURL = originalCreate;
    IDBIndex.prototype.getAll = originalGetAll;
    await clearTestDatabase();
  }
});

test("bulk deletion is blocked while another tab has a live recording", async () => {
  await clearTestDatabase();
  const { render, screen, waitFor, userEvent, Home, store } = await ui();
  await store.createRecording({
    id: "remote-live-recording",
    startedAt: Date.now(),
    duration: 10,
    size: 0,
    mimeType: "audio/webm",
    status: "recording",
    samples: [],
  });
  await prepareSettings(store);
  const user = userEvent.setup();
  const view = render(React.createElement(Home));
  try {
    await waitForStorageInit(screen, waitFor);
    await user.click(screen.getByRole("button", { name: "Настройки" }));
    const deleteAll = screen.getByRole("button", {
      name: "Удалить все данные",
    });
    assert.equal(deleteAll.hasAttribute("disabled"), true);
    assert.match(deleteAll.getAttribute("title") ?? "", /другой вкладке/);
  } finally {
    view.unmount();
    await clearTestDatabase();
  }
});

test("bulk deletion explains when another tab starts recording during confirmation", async () => {
  await clearTestDatabase();
  const { render, screen, waitFor, userEvent, Home, store } = await ui();
  await prepareSettings(store);
  const user = userEvent.setup();
  const view = render(React.createElement(Home));
  const originalConfirm = window.confirm;
  try {
    await waitForStorageInit(screen, waitFor);
    await user.click(screen.getByRole("button", { name: "Настройки" }));
    window.confirm = () => {
      void store.createRecording({
        id: "recording-started-during-confirm",
        startedAt: Date.now(),
        duration: 0,
        size: 0,
        mimeType: "audio/webm",
        status: "recording",
        samples: [],
      });
      return true;
    };
    await user.click(
      screen.getByRole("button", { name: "Удалить все данные" }),
    );
    await waitFor(() =>
      assert.ok(screen.getByText(/Завершите запись в другой вкладке/)),
    );
  } finally {
    window.confirm = originalConfirm;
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
    witnessedBreathingPause: true,
    daytimeSleepiness: true,
    morningHeadache: true,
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
    await screen.findByText(/Показано 2 из 2/);
    assert.ok(
      screen.getByRole("option", { name: "Любое" }),
      "mobile status text must fit its compact selector",
    );
    assert.ok(screen.getByRole("option", { name: "7 дней" }));
    assert.ok(screen.getByText("14.0 ч"));
    assert.ok(
      screen.getByText(/Экспериментальная модель может отмечать звуки/),
    );
    assert.equal(screen.queryByText(/Храп не распознаётся/), null);

    const axe = (await import("axe-core")).default;
    const accessibility = await axe.run(document);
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
      screen.getByText(/Запись завершена/).textContent?.trim(),
      "Запись завершена",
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

    await user.click(screen.getByRole("button", { name: "Дневник" }));
    await screen.findByRole("heading", { name: "Дневник привычек." });
    assert.ok(screen.getByText("Паузы дыхания"));
    assert.ok(screen.getByText("Дневная сонливость"));
    assert.ok(screen.getByText("Головная боль утром"));
  } finally {
    view.unmount();
    await clearTestDatabase();
  }
});

test("unified acoustic timeline shows all five colors and zooms without a second graph", async () => {
  const { render, screen, userEvent } = await ui();
  const { AudioPeakTimeline } =
    await import("../src/components/AudioPeakTimeline");
  const start = Date.now();
  const samples = [0.002, 0.01, 0.07, 0.5, 0.9].map((peak, i) => ({
    second: 60 + i * 120,
    rms: peak / 2,
    peak,
  }));
  const night = {
    ...makeNight("synthetic-color-qa", start, "ready"),
    duration: 3600,
    endedAt: start + 3_600_000,
    samples: [...samples, { second: 61, rms: 0.45, peak: 0.9 }],
    snoreEvents: samples.slice(0, 4).map((sample, i) => ({
      id: `event-${i}`,
      startSecond: sample.second,
      endSecond: sample.second + 1,
      score: 0.8,
      model: "synthetic-qa",
    })),
  };
  const clips: { startSecond: number; endSecond: number }[] = [];
  const view = render(
    React.createElement(
      AudioPeakTimeline,
      {
        night,
        current: 0,
        enabled: true,
        onPlay: (next) => {
          clips.push(next);
        },
      },
      React.createElement("button", {}, "Плеер"),
    ),
  );
  try {
    const graph = screen.getByRole("group", {
      name: "Интерактивный график уровня звука",
    });
    for (const tone of ["quiet", "light", "loud", "very-loud", "noise"])
      assert.ok(
        graph.querySelector(`.peak-timeline-bin.${tone}`),
        `missing ${tone} severity`,
      );
    const quiet = graph.querySelector(".peak-timeline-bin.quiet")!;
    const soundBed = quiet.querySelector<HTMLElement>(".timeline-sound-bed")!;
    const snoreMark = quiet.querySelector<HTMLElement>(".timeline-snore-mark")!;
    assert.ok(
      soundBed && snoreMark,
      "same bin must show background and snore separately",
    );
    assert.ok(
      parseFloat(soundBed.style.height) > parseFloat(snoreMark.style.height),
      "unrelated loud noise must not inflate the colored snore peak",
    );
    const user = userEvent.setup();
    const loud = graph.querySelector<HTMLButtonElement>(
      ".peak-timeline-bin.very-loud",
    )!;
    await user.click(loud);
    assert.ok(clips[0]);
    assert.ok(clips[0].endSecond - clips[0].startSecond <= 12);
    await user.click(screen.getByRole("button", { name: "Увеличить график" }));
    assert.equal(document.querySelectorAll(".peak-timeline-bars").length, 1);
    assert.ok(screen.getByText("Выбранный участок"));
    await user.click(
      screen.getByRole("button", { name: "Следующий участок таймлайна" }),
    );
    assert.ok(
      screen.getByRole("button", { name: "Показать всю запись" }),
      "empty zoom window cannot trap the user",
    );
    await user.click(
      screen.getByRole("button", { name: "Показать всю запись" }),
    );
    assert.ok(screen.getByText("Вся запись"));
  } finally {
    view.unmount();
  }
});

test("history shows model-marked events and plays only their nearby audio interval", async () => {
  await clearTestDatabase();
  const { render, screen, waitFor, userEvent, Home, store } = await ui();
  const { act, fireEvent } = await import("@testing-library/react");
  const night = {
    ...makeNight("night-with-events", Date.now() - 86_400_000, "ready"),
    samples: [
      { second: 10, rms: 0.08, peak: 0.2 },
      { second: 7 * 60 * 60 + 10, rms: 0.9, peak: 0.95 },
    ],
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
      {
        id: "event-after-audio",
        startSecond: 7 * 60 * 60,
        endSecond: 7 * 60 * 60 + 3,
        score: 0.65,
        model: "yamnet-tfjs-v1",
      },
    ],
  };
  await store.createRecording({ ...night, size: 0 });
  await store.savePart(
    night.id,
    0,
    new Blob(["mock-night-audio"], { type: night.mimeType }),
  );
  let playCalls = 0;
  let pauseCalls = 0;
  let deferMetadata = false;
  dom.window.HTMLMediaElement.prototype.play = function play() {
    playCalls += 1;
    return Promise.resolve();
  };
  dom.window.HTMLMediaElement.prototype.pause = function pause() {
    pauseCalls += 1;
    this.dispatchEvent(new dom.window.Event("pause"));
  };
  dom.window.HTMLMediaElement.prototype.load = function load() {
    if (deferMetadata) return;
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
    assert.equal(
      document.querySelectorAll(".peak-timeline-bin[data-has-signal=true]")
        .length,
      1,
      "samples beyond the saved duration must not distort the waveform timeline",
    );
    const singleTimeline = screen.getByRole("group", {
      name: "Интерактивный график уровня звука",
    });
    assert.equal(document.querySelectorAll(".peak-timeline-bars").length, 1);
    assert.equal(
      document.querySelectorAll(".peak-timeline-overview, .snore-timeline")
        .length,
      0,
      "one acoustic timeline without duplicate charts",
    );
    await user.click(screen.getByRole("button", { name: "Подготовить аудио" }));
    const timelinePlayer = await screen.findByRole("button", {
      name: "Воспроизвести",
    });
    assert.ok(
      singleTimeline.compareDocumentPosition(timelinePlayer) &
        Node.DOCUMENT_POSITION_FOLLOWING,
      "player must follow the graph",
    );
    assert.ok(screen.getByRole("button", { name: "Увеличить график" }));
    assert.ok(screen.getByText("Вся запись"));
    const clinicSections = [
      "Дневник и акустические признаки",
      "Данные часов и СМАД · нет данных",
      "Сопоставление звука и показателей",
    ];
    for (const name of clinicSections) {
      const section = screen.getByRole("button", { name });
      assert.equal(section.getAttribute("aria-expanded"), "false");
      const panel = document.getElementById(
        section.getAttribute("aria-controls")!,
      );
      assert.ok(panel?.hidden);
      await user.click(section);
      assert.equal(panel?.hidden, false);
      await user.click(section);
      assert.ok(panel?.hidden);
    }
    const axe = (await import("axe-core")).default;
    const accessibility = await axe.run(document);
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
    assert.equal(
      screen.queryByRole("button", {
        name: /Прослушать фрагмент предполагаемого храпа около .*\+07:00:00/,
      }),
      null,
      "events at or beyond the saved audio duration must not be shown as playable",
    );
    const audio = document.querySelector("audio")!;
    Object.defineProperty(audio, "readyState", {
      configurable: true,
      value: 0,
    });
    deferMetadata = true;
    const playButton = screen.getByRole("button", { name: "Воспроизвести" });
    await user.click(playButton);
    assert.equal(
      playButton.hasAttribute("disabled"),
      true,
      "playback controls must lock while metadata is loading to prevent overlapping play requests",
    );
    await user.click(playButton);
    assert.equal(playCalls, 0);
    const timelineMarkers = screen.getAllByRole("button", {
      name: /Прослушать предполагаемый эпизод/,
    });
    assert.ok(
      timelineMarkers.every((marker) => marker.hasAttribute("disabled")),
      "timeline markers must not start overlapping playback while audio loads",
    );
    deferMetadata = false;
    await act(async () => {
      Object.defineProperty(audio, "readyState", {
        configurable: true,
        value: 1,
      });
      Object.defineProperty(audio, "duration", {
        configurable: true,
        value: 120,
      });
      audio.dispatchEvent(new dom.window.Event("loadedmetadata"));
    });
    await waitFor(() => assert.equal(playCalls, 1));
    const eventButton = screen.getByRole("button", {
      name: /Прослушать фрагмент предполагаемого храпа/,
    });
    await waitFor(() =>
      assert.equal(eventButton.hasAttribute("disabled"), false),
    );
    // The clip waits for metadata, so seeking must not race the queued clip start.
    Object.defineProperty(audio, "readyState", {
      configurable: true,
      value: 0,
    });
    deferMetadata = true;
    await user.click(eventButton);
    await screen.findByText("Подготавливаем аудио…");
    const seekSlider = screen.getByRole("slider", {
      name: "Позиция воспроизведения",
    }) as HTMLInputElement;
    assert.ok(
      seekSlider.disabled,
      "seek is locked while the clip waits for metadata",
    );
    const beforePendingSeek = audio.currentTime;
    fireEvent.change(seekSlider, { target: { value: "70" } });
    assert.equal(
      audio.currentTime,
      beforePendingSeek,
      "pending seek cannot race the clip",
    );
    deferMetadata = false;
    await act(async () => {
      Object.defineProperty(audio, "readyState", {
        configurable: true,
        value: 1,
      });
      audio.dispatchEvent(new dom.window.Event("loadedmetadata"));
    });
    await waitFor(() =>
      assert.equal(document.querySelector("audio")?.currentTime, 10.5),
    );
    await waitFor(() => assert.equal(seekSlider.disabled, false));
    await waitFor(() => assert.equal(playCalls, 2));
    await user.click(screen.getByRole("button", { name: "Пауза" }));
    await user.click(screen.getByRole("button", { name: "Воспроизвести" }));
    await waitFor(() => assert.equal(playCalls, 3));
    const pausesBeforeClipEnd = pauseCalls;
    await act(async () => {
      audio.currentTime = 17;
      audio.dispatchEvent(new dom.window.Event("timeupdate"));
    });
    assert.equal(
      pauseCalls,
      pausesBeforeClipEnd + 1,
      "pausing and resuming an event preview must retain its clip boundary",
    );

    await user.click(eventButton);
    await waitFor(() => assert.equal(playCalls, 4));

    const pausesBeforeSeek = pauseCalls;
    fireEvent.change(screen.getByLabelText("Позиция воспроизведения"), {
      target: { value: "30" },
    });
    await act(async () => {
      audio.dispatchEvent(new dom.window.Event("timeupdate"));
    });
    assert.equal(audio.currentTime, 30);
    assert.equal(
      pauseCalls,
      pausesBeforeSeek,
      "manual seeking outside an event clip should resume normal full-recording playback",
    );

    await user.selectOptions(
      screen.getByLabelText("Ваша оценка"),
      "sounds_like_snore",
    );
    await user.type(
      screen.getByLabelText("Личная заметка к фрагменту"),
      "Проверено вручную",
    );
    await user.click(screen.getByRole("button", { name: "Сохранить оценку" }));
    await screen.findByText("Ваша оценка сохранена на этом устройстве.");
    const reviewed = await store.getRecording(night.id);
    assert.equal(reviewed?.snoreEvents?.[0]?.userReview, "sounds_like_snore");
    assert.equal(reviewed?.snoreEvents?.[0]?.userNote, "Проверено вручную");
    await user.type(
      screen.getByLabelText("Личная заметка к фрагменту"),
      " ещё уточнение",
    );
    assert.equal(
      screen.queryByText("Ваша оценка сохранена на этом устройстве."),
      null,
    );

    await user.click(screen.getByRole("button", { name: "Закрыть" }));
    await user.click(screen.getByRole("button", { name: "Динамика" }));
    await screen.findByRole("heading", { name: "Динамика." });
    assert.ok(screen.getByText("Модельных меток за период"));
    assert.ok(screen.getByText("Модельные метки по ночам за выбранный период"));
    assert.ok(screen.getByText("1.5 с"));
    assert.ok(screen.getByText("Предыдущие 14 дней:"));
    assert.ok(screen.getByRole("heading", { name: "Календарь анализа" }));
    const trendPeriod = screen.getByRole("combobox", {
      name: "Период динамики звуков",
    });
    await user.selectOptions(trendPeriod, "7");
    assert.ok(screen.getByText("Предыдущие 7 дней:"));
    assert.ok(
      screen.getByText("В предыдущем периоде нет результатов для сравнения"),
    );
    const trendAxe = (await import("axe-core")).default;
    const trendAccessibility = await trendAxe.run(document);
    assert.deepEqual(
      trendAccessibility.violations.map(({ id, impact, help }) => ({
        id,
        impact,
        help,
      })),
      [],
      "The trend calendar and comparison controls should have no automated structural violations",
    );
    deferMetadata = true;
    await user.click(
      screen.getByRole("button", {
        name: /1 запись с анализом, 1 модельная метка.*Открыть запись/,
      }),
    );
    const delayedDetail = await screen.findByRole("dialog");
    await user.click(screen.getByRole("button", { name: "Подготовить аудио" }));
    const delayedPlay = await (
      await import("@testing-library/react")
    )
      .within(delayedDetail)
      .findByRole("button", { name: "Воспроизвести" });
    const delayedAudio = document.querySelector("audio")!;
    Object.defineProperty(delayedAudio, "readyState", {
      configurable: true,
      value: 0,
    });
    const callsBeforeDismiss = playCalls;
    await user.click(delayedPlay);
    await screen.findByText("Подготавливаем аудио…");
    await user.click(screen.getByRole("button", { name: "Закрыть" }));
    deferMetadata = false;
    await act(async () => {
      Object.defineProperty(delayedAudio, "readyState", {
        configurable: true,
        value: 1,
      });
      delayedAudio.dispatchEvent(new dom.window.Event("loadedmetadata"));
      await Promise.resolve();
    });
    assert.equal(
      playCalls,
      callsBeforeDismiss,
      "closing the detail must cancel a pending metadata wait before playback can start",
    );
  } finally {
    view.unmount();
    await clearTestDatabase();
  }
});

test("microphone preflight captures a live meter then releases the device without saving audio", async () => {
  await clearTestDatabase();
  const { act } = await import("@testing-library/react");
  const { render, screen, waitFor, userEvent, Home, store } = await ui();
  let stoppedTracks = 0;
  let trackState: MediaStreamTrackState = "live";
  const track = {
    get readyState() {
      return trackState;
    },
    stop() {
      stoppedTracks += 1;
      trackState = "ended";
    },
  };
  const stream = {
    getTracks: () => [track],
    getAudioTracks: () => [track],
  } as unknown as MediaStream;
  let microphonePermissionGranted = false;
  let availableDeviceId = "alternate-mic";
  let deferEnumerations = false;
  const pendingEnumerations: Array<
    (devices: { kind: string; deviceId: string; label: string }[]) => void
  > = [];
  const deviceChangeListeners = new Set<() => void>();
  Object.defineProperty(dom.window.navigator, "mediaDevices", {
    configurable: true,
    value: {
      getUserMedia: async () => {
        microphonePermissionGranted = true;
        return stream;
      },
      enumerateDevices: () => {
        if (deferEnumerations)
          return new Promise((resolve) => pendingEnumerations.push(resolve));
        return Promise.resolve(
          microphonePermissionGranted
            ? [
                {
                  kind: "audioinput",
                  deviceId: availableDeviceId,
                  label: availableDeviceId,
                },
              ]
            : [],
        );
      },
      addEventListener: (_type: string, listener: () => void) =>
        deviceChangeListeners.add(listener),
      removeEventListener: (_type: string, listener: () => void) =>
        deviceChangeListeners.delete(listener),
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
    assert.equal(
      screen.queryByRole("option", { name: "Alternate mic" }),
      null,
      "the unpermissioned device is intentionally hidden by the browser",
    );
    await user.click(
      screen.getByRole("button", {
        name: /Проверить микрофон без сохранения звука/,
      }),
    );
    await screen.findByText(/Проверяем уровень сигнала/);
    assert.ok(
      screen.getByRole("meter", { name: "Текущий уровень входного сигнала" }),
    );
    assert.equal(
      (screen.getByLabelText("Устройство ввода") as HTMLSelectElement).disabled,
      true,
      "the microphone selection must stay aligned with the device currently being tested",
    );

    await user.click(
      screen.getByRole("button", { name: "Остановить тест микрофона" }),
    );
    await waitFor(() => assert.equal(stoppedTracks, 1));
    assert.equal(
      (screen.getByLabelText("Устройство ввода") as HTMLSelectElement).disabled,
      false,
    );
    assert.ok(screen.getByText(/Тест остановлен/));
    assert.ok(
      await screen.findByRole("option", { name: "alternate-mic" }),
      "available input devices should become selectable as soon as microphone permission is granted",
    );
    availableDeviceId = "new-mic";
    await act(async () => {
      deviceChangeListeners.forEach((listener) => listener());
    });
    assert.ok(
      await screen.findByRole("option", { name: "new-mic" }),
      "connecting or disconnecting a microphone should refresh the selectable device list",
    );
    assert.equal(screen.queryByRole("option", { name: "alternate-mic" }), null);

    deferEnumerations = true;
    availableDeviceId = "older-result";
    await act(async () => {
      deviceChangeListeners.forEach((listener) => listener());
    });
    availableDeviceId = "latest-result";
    await act(async () => {
      deviceChangeListeners.forEach((listener) => listener());
    });
    assert.equal(pendingEnumerations.length, 2);
    await act(async () => {
      pendingEnumerations[1]([
        {
          kind: "audioinput",
          deviceId: "latest-result",
          label: "latest-result",
        },
      ]);
    });
    await screen.findByRole("option", { name: "latest-result" });
    await act(async () => {
      pendingEnumerations[0]([
        {
          kind: "audioinput",
          deviceId: "older-result",
          label: "older-result",
        },
      ]);
      await Promise.resolve();
    });
    assert.ok(screen.getByRole("option", { name: "latest-result" }));
    assert.equal(screen.queryByRole("option", { name: "older-result" }), null);
    assert.deepEqual(await store.listRecordings(), []);
  } finally {
    view.unmount();
    await clearTestDatabase();
  }
});

test("optional evening pressure starts collapsed and cannot hide invalid inputs", async () => {
  await clearTestDatabase();
  const { render, screen, waitFor, userEvent, within, Home, store } =
    await ui();
  await prepareSettings(store);
  const user = userEvent.setup();
  const view = render(React.createElement(Home));
  try {
    await waitForStorageInit(screen, waitFor);
    await user.click(
      within(
        screen.getByRole("navigation", { name: "Основная навигация" }),
      ).getByRole("button", { name: /Записать ночь/ }),
    );
    const section = screen.getByRole("button", { name: /Вечерние АД и пульс/ });
    const panel = document.getElementById(
      section.getAttribute("aria-controls")!,
    );
    assert.ok(panel?.hidden);
    assert.equal(section.getAttribute("aria-expanded"), "false");
    assert.equal(
      screen.queryByRole("spinbutton", { name: "Вечер — SYS" }),
      null,
    );
    section.focus();
    await user.tab();
    assert.ok(!panel?.contains(document.activeElement));
    section.focus();
    await user.keyboard("{Enter}");
    assert.equal(section.getAttribute("aria-expanded"), "true");
    const sys = screen.getByRole("spinbutton", { name: "Вечер — SYS" });
    await user.tab();
    assert.equal(document.activeElement, sys);
    await user.type(sys, "120");
    assert.equal(section.getAttribute("aria-disabled"), "true");
    assert.ok(screen.getByText(/Проверьте вечерние измерения/));
    section.focus();
    await user.keyboard("{Enter}");
    assert.equal(section.getAttribute("aria-expanded"), "true");
    assert.equal(panel?.hidden, false);
    await user.type(
      screen.getByRole("spinbutton", { name: "Вечер — DIA" }),
      "80",
    );
    assert.equal(section.getAttribute("aria-disabled"), null);
    await user.click(section);
    assert.equal(section.getAttribute("aria-expanded"), "false");
    assert.equal(
      screen.queryByRole("spinbutton", { name: "Вечер — SYS" }),
      null,
    );
    await user.click(section);
    assert.equal(
      (
        screen.getByRole("spinbutton", {
          name: "Вечер — SYS",
        }) as HTMLInputElement
      ).value,
      "120",
    );
  } finally {
    view.unmount();
    await clearTestDatabase();
  }
});
test("microphone permission denial is explained and never creates an empty recording", async () => {
  await clearTestDatabase();
  const { render, screen, waitFor, userEvent, within, Home, store } =
    await ui();
  let mediaRequests = 0;
  Object.defineProperty(dom.window.navigator, "mediaDevices", {
    configurable: true,
    value: {
      getUserMedia: async () => {
        mediaRequests += 1;
        throw new DOMException("Permission denied", "NotAllowedError");
      },
      enumerateDevices: async () => [],
    },
  });
  Object.defineProperty(globalThis, "MediaRecorder", {
    configurable: true,
    value: class {
      static isTypeSupported() {
        return true;
      }
    },
  });
  await prepareSettings(store);
  const user = userEvent.setup();
  const view = render(React.createElement(Home));
  try {
    await waitForStorageInit(screen, waitFor);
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

    assert.ok(
      await screen.findByText(
        "Нет доступа к микрофону. Разрешите доступ в настройках браузера и проверьте настройки системы.",
      ),
    );
    assert.equal(mediaRequests, 1);
    assert.deepEqual(await store.listRecordings(), []);
    assert.equal(
      (
        screen.getByRole("button", {
          name: "Начать запись",
        }) as HTMLButtonElement
      ).disabled,
      false,
    );
  } finally {
    view.unmount();
    await clearTestDatabase();
  }
});

test("recording can pause, resume, finalize and persist audio locally", async () => {
  await clearTestDatabase();
  const { render, screen, waitFor, userEvent, within, Home, store } =
    await ui();
  const { act } = await import("@testing-library/react");
  let stoppedTracks = 0;
  let mediaRequests = 0;
  Object.defineProperty(dom.window.navigator, "mediaDevices", {
    configurable: true,
    value: {
      getUserMedia: async (constraints: MediaStreamConstraints) => {
        mediaRequests += 1;
        if ((constraints.audio as MediaTrackConstraints).deviceId)
          throw new DOMException(
            "Device is disconnected",
            "OverconstrainedError",
          );
        // Each successful device request gets a new track. Per Media Capture
        // and Streams, stop() transitions readyState to ended without an ended event.
        const track = new dom.window.EventTarget() as MediaStreamTrack;
        let trackState: MediaStreamTrackState = "live";
        Object.defineProperty(track, "readyState", { get: () => trackState });
        track.stop = () => {
          stoppedTracks += 1;
          trackState = "ended";
        };
        return {
          getTracks: () => [track],
          getAudioTracks: () => [track],
        } as unknown as MediaStream;
      },
      enumerateDevices: async () => [],
    },
  });
  let emitAudio = true;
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
      if (emitAudio)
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
  const audioContexts: { state: string; resumeCalls: number }[] = [];
  class QuietAudioContext {
    state = "running";
    resumeCalls = 0;
    constructor() {
      audioContexts.push(this);
    }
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
    async resume() {
      this.resumeCalls += 1;
      this.state = "running";
    }
    async suspend() {
      this.state = "suspended";
    }
  }
  Object.defineProperty(globalThis, "AudioContext", {
    configurable: true,
    value: QuietAudioContext,
  });
  await prepareSettings(store);
  await store.saveSettings({ deviceId: "disconnected-mic" });

  const originalWakeLock = Object.getOwnPropertyDescriptor(
    dom.window.navigator,
    "wakeLock",
  );
  let resolveWakeLock!: (sentinel: WakeLockSentinel) => void;
  let wakeLockRequests = 0;
  let wakeLockReleases = 0;
  const pendingWakeLock = new Promise<WakeLockSentinel>((resolve) => {
    resolveWakeLock = resolve;
  });
  Object.defineProperty(dom.window.navigator, "wakeLock", {
    configurable: true,
    value: {
      request: () => {
        wakeLockRequests += 1;
        return pendingWakeLock;
      },
    },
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
    const nasalAid = screen.getByRole("button", {
      name: "Назальная полоска / расширитель",
    });
    await user.click(nasalAid);
    assert.equal(nasalAid.getAttribute("aria-pressed"), "true");
    await user.click(
      screen.getByRole("button", {
        name: "CPAP/PAP или другое назначенное устройство",
      }),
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
    assert.equal(
      mediaRequests,
      2,
      "an unavailable saved device should retry once with the default input",
    );
    assert.equal((await store.getSettings()).deviceId, "");
    assert.ok(screen.getByText(/Выбранный микрофон недоступен.*по умолчанию/));

    await store.saveSettings({ bitrate: 32_000 });
    await act(async () => {
      window.dispatchEvent(new dom.window.Event("focus"));
    });
    await user.click(screen.getByRole("button", { name: "Настройки" }));
    await screen.findByRole("heading", { name: "Настройки." });
    await waitFor(() =>
      assert.equal(
        (screen.getByLabelText("Качество аудио") as HTMLSelectElement).value,
        "32000",
        "a successful microphone fallback must not leave a false unsaved-settings diff that blocks cross-tab refresh",
      ),
    );
    await user.click(screen.getByRole("switch"));
    await screen.findByText("Настройки сохранены на этом устройстве.");
    const wakeLockSentinel = {
      addEventListener: () => undefined,
      release: async () => {
        wakeLockReleases += 1;
      },
    } as unknown as WakeLockSentinel;
    await act(async () => {
      resolveWakeLock(wakeLockSentinel);
      await pendingWakeLock;
    });
    await waitFor(() => assert.equal(wakeLockReleases, 1));
    await user.click(screen.getByRole("switch"));
    await screen.findByText("Настройки сохранены на этом устройстве.");
    await waitFor(() => assert.equal(wakeLockRequests, 2));
    await user.click(
      within(
        screen.getByRole("navigation", { name: "Основная навигация" }),
      ).getByRole("button", { name: /Записать ночь/ }),
    );

    await user.click(screen.getByRole("button", { name: /Пауза/ }));
    await screen.findByText("Запись приостановлена");
    const recordingAudioContext = audioContexts.at(-1);
    assert.equal(recordingAudioContext?.state, "suspended");
    await act(async () => {
      document.dispatchEvent(new dom.window.Event("visibilitychange"));
      await Promise.resolve();
    });
    assert.equal(
      recordingAudioContext?.state,
      "suspended",
      "returning to the foreground while paused must not resume microphone processing",
    );
    assert.equal(recordingAudioContext?.resumeCalls, 0);
    await user.click(screen.getByRole("button", { name: /Продолжить/ }));
    await screen.findByText("Ночь под наблюдением");
    await waitFor(() => assert.equal(wakeLockRequests, 3));
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 1_100));
    });
    await user.click(screen.getByRole("button", { name: /Завершить ночь/ }));
    await screen.findByText(/Ночь сохранена на этом устройстве/);

    await waitFor(() =>
      assert.equal(
        view.container.querySelector(".record-clock")?.textContent?.trim(),
        "00:00:00",
      ),
    );
    const [night] = await store.listRecordings();
    assert.ok(night);
    assert.deepEqual(
      (await store.getJournal(night.id))?.devicesUsed,
      ["nasal_aid", "pap_device"],
      "selected pre-sleep devices must be saved with that night's journal",
    );
    assert.equal(night.status, "ready");
    assert.equal(night.snoreAnalysisStatus, "unavailable");
    assert.deepEqual(night.snoreEvents, []);
    assert.equal(night.size, 11);
    assert.ok(
      night.samples.some((sample) => sample.second < night.duration),
      "the final partial signal bucket must be retained inside the saved duration",
    );
    assert.equal(
      await (await store.getRecordingBlob(night.id)).text(),
      "night-audio",
    );
    assert.equal(stoppedTracks, 1);

    // A recorder that emits no nonempty audio chunks must never be shown as ready.
    emitAudio = false;
    await user.click(screen.getByRole("button", { name: /Начать запись/ }));
    await screen.findByRole("dialog", { name: "Будильник" });
    await user.click(
      screen.getByRole("button", {
        name: /Продолжить без изменения будильника/,
      }),
    );
    await screen.findByText("ИДЁТ ЗАПИСЬ");
    await user.click(screen.getByRole("button", { name: /Завершить ночь/ }));
    await screen.findByText(/Запись сохранена не полностью/);
    const records = await store.listRecordings();
    assert.equal(records.length, 2);
    const empty = records.find((r) => r.id !== night.id)!;
    assert.equal(empty.status, "interrupted");
    assert.equal(empty.size, 0);
    assert.equal((await store.getRecordingBlob(night.id)).size, 11);
    assert.equal(stoppedTracks, 2);
  } finally {
    Object.defineProperty(dom.window.navigator, "storage", {
      configurable: true,
      value: originalStorage,
    });
    if (originalWakeLock)
      Object.defineProperty(dom.window.navigator, "wakeLock", originalWakeLock);
    else Reflect.deleteProperty(dom.window.navigator, "wakeLock");
    view.unmount();
    await clearTestDatabase();
  }
});

test("bedroom mode explicitly saves partner consent without activating microphone", async () => {
  await clearTestDatabase();
  const { render, screen, waitFor, userEvent, Home, store } = await ui();
  await prepareSettings(store);
  const user = userEvent.setup();
  const view = render(React.createElement(Home));
  try {
    await waitForStorageInit(screen, waitFor);
    await user.click(screen.getByRole("button", { name: "Настройки" }));
    const select = (await screen.findByLabelText(
      "Кто спит в комнате",
    )) as HTMLSelectElement;
    assert.equal(select.value, "solo");
    await user.selectOptions(select, "partner");
    await user.click(
      screen.getByRole("button", { name: "Сохранить настройки" }),
    );
    await waitFor(async () =>
      assert.equal((await store.getSettings()).bedroomMode, "partner"),
    );
    assert.deepEqual(await store.listRecordings(), []);
    await user.selectOptions(select, "solo");
    await user.click(
      screen.getByRole("button", {
        name: /Сохранить настройки|Настройки сохранены/,
      }),
    );
    await waitFor(async () =>
      assert.equal((await store.getSettings()).bedroomMode, "solo"),
    );
  } finally {
    view.unmount();
    await clearTestDatabase();
  }
});

test("print report shows only selected night acoustic intervals and no sensitive payload", async () => {
  const { render, screen, userEvent } = await ui();
  const { PrintNightReportButton } =
    await import("../src/app/night-print-report");
  const night: import("../src/lib/recordings").Recording = {
    ...makeNight("private-id-do-not-print", Date.UTC(2026, 0, 1, 1), "ready"),
    note: "private note do not print",
    bedroomMode: "partner",
    rhythmModelAvailable: true,
    respiratoryAcousticEvents: [
      {
        id: "private-rhythm-id",
        kind: "rhythm-cycle",
        startSecond: 60,
        endSecond: 150,
        score: 0.91,
        model: "v7.2-rhythm",
      },
    ],
    snoreEvents: [
      {
        id: "private-snore-id",
        startSecond: 5,
        endSecond: 10,
        score: 0.95,
        model: "v6.2",
        speakerLabel: "likely_user",
        partnerEmbedding: [123456789],
      },
    ],
  };
  const oldPrint = dom.window.print;
  let prints = 0;
  dom.window.print = () => {
    prints++;
  };
  const view = render(React.createElement(PrintNightReportButton, { night }));
  try {
    const report = document.body.querySelector(".night-print-report")!;
    assert.ok(report.textContent?.includes("60–150"));
    assert.ok(report.textContent?.includes("0.91"));
    assert.match(report.textContent ?? "", /не диагностикой апноэ/);
    assert.doesNotMatch(
      report.textContent ?? "",
      /private-|private note|123456789/,
    );
    await userEvent
      .setup()
      .click(
        screen.getByRole("button", { name: "Печатный отчёт для сомнолога" }),
      );
    assert.equal(prints, 1);
    view.rerender(
      React.createElement(PrintNightReportButton, {
        night: {
          ...night,
          respiratoryAcousticEvents: [],
          rhythmModelAvailable: false,
        },
      }),
    );
    assert.equal(
      document.body.querySelectorAll(".night-print-report").length,
      1,
    );
    assert.doesNotMatch(
      document.body.querySelector(".night-print-report")?.textContent ?? "",
      /60–150/,
    );
  } finally {
    view.unmount();
    dom.window.print = oldPrint;
  }
});

function cardioJournal(recordingId: string) {
  return {
    recordingId,
    alcohol: false,
    caffeine: false,
    lateMeal: false,
    congestion: false,
    position: "unknown" as const,
    rested: 3,
    note: "личные заметки",
    updatedAt: 0,
  };
}

test("Дневник проверяет давление и сохраняет вечерние и утренние показатели в IndexedDB", async () => {
  const { render, screen, fireEvent, JournalEditor, store, waitFor } =
    await ui();
  await clearTestDatabase();
  const night = makeNight("vitals", Date.now(), "ready");
  await store.createRecording(night);
  const initial = cardioJournal(night.id);
  const view = render(
    React.createElement(JournalEditor, {
      night,
      initial,
      onClose: () => {},
      onSave: (journal) => store.saveJournal(journal),
    }),
  );
  try {
    const change = (name: string, value: string) =>
      fireEvent.change(screen.getByLabelText(name), { target: { value } });
    const save = screen.getByRole("button", { name: "Сохранить заметку" });
    change("Вечер — SYS", "120");
    assert.ok(save.hasAttribute("disabled"));
    assert.ok(screen.getByRole("alert"));
    change("Вечер — DIA", "80");
    change("Вечер — ЧСС", "65");
    change("Вечер — приём назначенных врачом препаратов", "no");
    change("Утро — SYS", "126");
    change("Утро — DIA", "83");
    change("Утро — ЧСС", "221");
    assert.ok(save.hasAttribute("disabled"));
    change("Утро — ЧСС", "72");
    change("Утро — приём назначенных врачом препаратов", "yes");
    assert.equal(save.hasAttribute("disabled"), false);
    fireEvent.click(save);
    await waitFor(() =>
      assert.ok(screen.getByRole("button", { name: "Сохранить заметку" })),
    );
    const saved = await store.getJournal(night.id);
    assert.ok(saved);
    assert.deepEqual(saved.eveningVitals, {
      sys: 120,
      dia: 80,
      hr: 65,
      medication: false,
    });
    assert.deepEqual(saved.morningVitals, {
      sys: 126,
      dia: 83,
      hr: 72,
      medication: true,
    });
    await assert.rejects(
      store.saveJournal({ ...saved, morningVitals: { sys: 100 } }),
      /давление/,
    );
    assert.deepEqual(await store.getJournal(night.id), saved);
  } finally {
    view.unmount();
    await clearTestDatabase();
  }
});

test("Печать отчёта для врача учитывает период и скрывает личные заметки и храп партнёра", async () => {
  const { render, screen, fireEvent } = await ui();
  const { CardioReport } = await import("../src/components/CardioReport");
  const date = (day: number) => new Date(2026, 0, day, 12).getTime();
  const recent = {
    ...makeNight("private-recent", date(17), "ready"),
    bedroomMode: "partner" as const,
    snoreEvents: [
      {
        id: "private-user",
        model: "test",
        score: 0.91,
        startSecond: 10,
        endSecond: 14,
        speakerLabel: "user" as const,
      },
      {
        id: "private-partner",
        model: "test",
        score: 0.99,
        startSecond: 40,
        endSecond: 44,
        speakerLabel: "partner" as const,
      },
    ],
  };
  const older = makeNight("private-older", date(1), "ready");
  const view = render(
    React.createElement(CardioReport, {
      recordings: [
        recent,
        older,
        makeNight("private-expired", date(0), "ready"),
      ],
      journals: {
        [recent.id]: {
          ...cardioJournal(recent.id),
          eveningVitals: { sys: 125, dia: 79, hr: 65, medication: false },
          morningVitals: { sys: 129, dia: 83, hr: 72, medication: true },
        },
      },
      now: date(30),
    }),
  );
  const oldPrint = dom.window.print;
  const reports: Element[] = [];
  dom.window.print = () => {
    const report = document.body.querySelector(
      ":scope > .night-print-report.doctor-report",
    );
    if (report) reports.push(report);
  };
  try {
    const print = screen.getByRole("button", { name: /Отчёт для врача/ });
    const period = screen.getByLabelText("Период отчёта") as HTMLSelectElement;
    assert.equal(period.value, "14");
    fireEvent.click(print);
    assert.equal(reports.length, 1);
    assert.equal(reports[0].querySelectorAll("tbody tr").length, 1);
    assert.equal(document.querySelector(".doctor-report"), null);
    fireEvent.change(period, { target: { value: "30" } });
    fireEvent.click(print);
    assert.equal(reports.length, 2);
    assert.equal(reports[1].querySelectorAll("tbody tr").length, 2);
    const content = reports[1].textContent ?? "";
    assert.match(content, /125\/79 · 65 · нет/);
    assert.match(content, /129\/83 · 72 · да/);
    assert.match(content, /00:00:10–00:00:14/);
    assert.match(content, /не ставит диагнозы/);
    assert.doesNotMatch(
      content,
      /private-|личные заметки|00:00:40|NaN|Infinity/,
    );
    assert.equal(document.querySelector(".doctor-report"), null);
  } finally {
    view.unmount();
    dom.window.print = oldPrint;
  }
});
after(() => dom.window.close());

test("ABPM panel imports CSV locally, validates sleep bounds, saves and deletes", async () => {
  const { render, screen, fireEvent, store, waitFor } = await ui();
  const { AbpmPanel } = await import("../src/components/AbpmPanel");
  await clearTestDatabase();
  const startedAt = Date.parse("2026-03-03T23:00:00Z");
  const night = {
    ...makeNight("abpm-ui", startedAt, "ready"),
    snoreAnalysisStatus: "ready" as const,
  };
  await store.createRecording(night);
  const save = (session: import("../src/lib/abpm").AbpmSession | null) =>
    store.saveRecordingAbpm(night.id, session);
  const view = render(
    React.createElement(AbpmPanel, { recording: night, onSave: save }),
  );
  try {
    const input =
      view.container.querySelector<HTMLInputElement>('input[type="file"]')!;
    const upload = (text: string) =>
      fireEvent.change(input, {
        target: {
          files: [
            {
              name: "synthetic.csv",
              size: text.length,
              text: async () => text,
            },
          ],
        },
      });
    upload("timestamp,sys,dia\n2026-03-03T23:15:00,120,80");
    await waitFor(() =>
      assert.match(screen.getByRole("status").textContent ?? "", /2026-03-03/),
    );
    assert.equal((await store.getRecording(night.id))?.abpm, undefined);
    upload("timestamp,sys,dia,hr\n2026-03-03T23:15:00Z,120,80,68");
    const saveButton = await screen.findByRole("button", {
      name: "Сохранить СМАД",
    });
    const sleepStart =
      view.container.querySelector<HTMLInputElement>('input[type="text"]')!;
    const original = sleepStart.value;
    fireEvent.change(sleepStart, { target: { value: "2000-01-01T01:00" } });
    assert.ok(saveButton.hasAttribute("disabled"));
    fireEvent.change(sleepStart, { target: { value: original } });
    assert.ok(saveButton.hasAttribute("disabled"));
    fireEvent.click(
      view.container.querySelector<HTMLInputElement>('input[type="checkbox"]')!,
    );
    assert.equal(saveButton.hasAttribute("disabled"), false);
    fireEvent.click(saveButton);
    await waitFor(async () =>
      assert.equal(
        (await store.getRecording(night.id))?.abpm?.readings[0].sys,
        120,
      ),
    );
    const saved = await store.getRecording(night.id);
    assert.ok(saved);
    view.rerender(
      React.createElement(AbpmPanel, { recording: saved, onSave: save }),
    );
    fireEvent.click(
      await screen.findByRole("button", { name: "Удалить СМАД" }),
    );
    fireEvent.click(
      screen.getByRole("button", { name: "Подтвердить удаление" }),
    );
    await waitFor(async () =>
      assert.equal((await store.getRecording(night.id))?.abpm, undefined),
    );
  } finally {
    view.unmount();
    await clearTestDatabase();
  }
});

test("paired pressure UI requires minute spacing and persists mean inputs", async () => {
  const { render, screen, fireEvent, JournalEditor, store, waitFor } =
    await ui();
  await clearTestDatabase();
  const night = makeNight("paired-ui", Date.now(), "ready");
  await store.createRecording(night);
  const view = render(
    React.createElement(JournalEditor, {
      night,
      initial: cardioJournal(night.id),
      onClose: () => {},
      onSave: (journal) => store.saveJournal(journal),
    }),
  );
  try {
    const change = (label: string, value: string) =>
      fireEvent.change(screen.getByLabelText(label), { target: { value } });
    const save = screen.getByRole("button", { name: "Сохранить заметку" });
    change("Утро — SYS", "120");
    change("Утро — DIA", "80");
    change("Утро — SYS 2", "124");
    change("Утро — DIA 2", "84");
    change("Утро — время первого замера", "07:00");
    change("Утро — время второго замера", "07:03");
    assert.ok(save.hasAttribute("disabled"));
    change("Утро — время второго замера", "07:01");
    assert.equal(save.hasAttribute("disabled"), false);
    assert.ok(screen.getByText(/122\/82/));
    fireEvent.click(save);
    await waitFor(async () =>
      assert.deepEqual((await store.getJournal(night.id))?.morningVitals, {
        sys: 120,
        dia: 80,
        sys2: 124,
        dia2: 84,
        time: "07:00",
        time2: "07:01",
      }),
    );
  } finally {
    view.unmount();
    await clearTestDatabase();
  }
});

test("cardio report displays measured response and does not invent missing values", async () => {
  const { render, screen, userEvent } = await ui();
  const { CardioReport } = await import("../src/components/CardioReport");
  const startedAt = Date.parse("2026-03-03T22:00:00Z");
  const recording = {
    ...makeNight("response-ui", startedAt, "ready"),
    endedAt: startedAt + 192000,
    duration: 192,
    snoreAnalysisStatus: "ready" as const,
    snoreEvents: [
      {
        id: "snore",
        startSecond: 40,
        endSecond: 42,
        score: 0.9,
        model: "test",
      },
    ],
    cardioRms: Array(192).fill(0.001),
    biometrics: Array.from({ length: 192 }, (_, i) => ({
      timestamp: startedAt + i * 1000,
      heartRate: i >= 42 && i < 102 ? 66 : 60,
      spo2: i >= 52 && i < 72 ? 95 : 98,
      motion: 0,
    })),
  };
  const now = startedAt + 192000;
  const view = render(
    React.createElement(CardioReport, {
      recordings: [recording],
      journals: {},
      now,
    }),
  );
  try {
    const summary = screen.getByRole("button", {
      name: "Сводка данных устройств по ночам",
    });
    assert.equal(summary.getAttribute("aria-expanded"), "false");
    assert.equal(
      view.container.querySelector(".cardio-devices tbody tr"),
      null,
    );
    await userEvent.setup().click(summary);
    assert.equal(summary.getAttribute("aria-expanded"), "true");
    const response = view.container.querySelector(".cardio-devices tbody tr");
    assert.ok(response);
    const cells = Array.from(
      response.querySelectorAll("td"),
      (td) => td.textContent,
    );
    assert.ok(cells.includes("1/1"));
    assert.ok(cells.includes("+6,0"));
    assert.ok(cells.includes("60,0"));
    assert.doesNotMatch(response.textContent ?? "", /NaN|Infinity/);
    view.rerender(
      React.createElement(CardioReport, {
        recordings: [{ ...recording, biometrics: [] }],
        journals: {},
        now,
      }),
    );
    assert.equal(
      view.container.querySelector(".cardio-devices tbody tr"),
      null,
    );
  } finally {
    view.unmount();
  }
});

test("support clipboard copy rejects stale success and failure while pending", async () => {
  const { render, screen, fireEvent, act } =
    await import("@testing-library/react");
  const { FeedbackDialog } = await import("../src/app/feedback-tools");
  const clipboardDescriptor = Object.getOwnPropertyDescriptor(
    navigator,
    "clipboard",
  );
  const pending: { text: string; resolve: () => void; reject: () => void }[] =
    [];
  Object.defineProperty(navigator, "clipboard", {
    configurable: true,
    value: {
      writeText: (text: string) =>
        new Promise<void>((resolve, reject) => {
          pending.push({
            text,
            resolve,
            reject: () => reject(new Error("denied")),
          });
        }),
    },
  });
  const view = render(<FeedbackDialog onClose={() => undefined} />);
  try {
    const [description, steps] = view.container.querySelectorAll("textarea");
    const button = view.container.querySelector<HTMLButtonElement>(
      ".feedback-actions .button-primary",
    )!;
    fireEvent.change(description, { target: { value: "first report" } });
    fireEvent.click(button);
    assert.equal(button.disabled, true);
    fireEvent.click(button);
    assert.equal(pending.length, 1, "pending copy blocks a second request");
    fireEvent.change(steps, { target: { value: "edited steps" } });
    await act(async () => pending[0].resolve());
    assert.equal(
      screen.queryByRole("status"),
      null,
      "stale success must not appear",
    );
    assert.equal(button.disabled, false);

    fireEvent.click(button);
    fireEvent.change(description, { target: { value: "final report" } });
    await act(async () => pending[1].reject());
    assert.equal(
      screen.queryByRole("status"),
      null,
      "stale failure must not appear",
    );
    assert.equal(button.disabled, false);

    fireEvent.click(button);
    assert.match(pending[2].text, /final report/);
    assert.match(pending[2].text, /edited steps/);
    await act(async () => pending[2].resolve());
    assert.ok(screen.getByRole("status"));
    assert.equal(button.disabled, false);
  } finally {
    view.unmount();
    if (clipboardDescriptor)
      Object.defineProperty(navigator, "clipboard", clipboardDescriptor);
    else Reflect.deleteProperty(navigator, "clipboard");
  }
});

test("mobile bottom navigation goes directly to five sections without starting recording", async () => {
  const { render, screen, userEvent } = await ui();
  const { MobileTabBar } = await import("../src/components/MobileTabBar");
  const chosen: string[] = [];
  const view = render(
    React.createElement(MobileTabBar, {
      page: "journal",
      onNavigate: (p) => chosen.push(p),
    }),
  );
  try {
    const nav = screen.getByRole("navigation", {
      name: "Основная мобильная навигация",
    });
    assert.equal(nav.querySelectorAll("button").length, 5);
    assert.equal(
      screen
        .getByRole("button", { name: "История" })
        .getAttribute("aria-current"),
      "page",
    );
    await userEvent
      .setup()
      .click(screen.getByRole("button", { name: "Запись" }));
    assert.deepEqual(chosen, ["record"]);
    await userEvent
      .setup()
      .click(screen.getByRole("button", { name: "Настройки" }));
    assert.deepEqual(chosen, ["record", "settings"]);
  } finally {
    view.unmount();
  }
});

test("night clinical answers are explicit, print current choices and reset on opening another night without persistence", async () => {
  await clearTestDatabase();
  const { render, screen, waitFor, userEvent, Home, store, within } =
    await ui();
  const { CLINICAL_SCREENING_QUESTIONS } =
    await import("../src/lib/clinical-screening");
  const now = Date.now();
  const recent = {
    ...makeNight("clinical-first", now - 7 * 3600000, "ready"),
    size: 0,
  };
  const older = {
    ...makeNight("clinical-second", now - 31 * 3600000, "ready"),
    size: 0,
  };
  await Promise.all([
    store.createRecording(recent),
    store.createRecording(older),
  ]);
  await prepareSettings(store);
  const printOriginal = dom.window.print;
  const printed: string[] = [];
  dom.window.print = () => {
    printed.push(
      document.body.querySelector(".night-print-report:not(.doctor-report)")
        ?.textContent ?? "",
    );
  };
  const user = userEvent.setup();
  const view = render(React.createElement(Home));
  try {
    await waitForStorageInit(screen, waitFor);
    await user.click(screen.getByRole("button", { name: /История ночей/ }));
    await screen.findByRole("heading", { name: "Ночи." });
    const savedSettings = await store.getSettings();
    const savedNights = await store.listRecordings();
    const openNight = async (index: number) => {
      await user.click(
        screen.getAllByRole("button", { name: "Открыть запись" })[index],
      );
      const dialog = await screen.findByRole("dialog");
      const clinical = within(dialog).getByRole("region", {
        name: "Скрининг нарушений дыхания во сне",
      });
      await user.click(
        within(clinical).getByRole("button", { name: "Ответить на вопросы" }),
      );
      return { dialog, clinical };
    };
    const question = (key: string) =>
      CLINICAL_SCREENING_QUESTIONS.find((item) => item.key === key)!.label;
    let { dialog, clinical } = await openNight(0);
    for (const control of within(clinical).getAllByRole("combobox"))
      assert.equal((control as HTMLSelectElement).value, "unknown");
    for (const [key, value] of [
      ["adultConfirmed", "yes"],
      ["excessiveDaytimeSleepiness", "yes"],
      ["habitualLoudSnoring", "yes"],
      ["physicianDiagnosedHypertension", "yes"],
      ["witnessedBreathingPause", "no"],
    ] as const) {
      await user.selectOptions(
        within(clinical).getByRole("combobox", { name: question(key) }),
        value,
      );
    }
    assert.match(
      within(clinical).getByRole("status").textContent ?? "",
      /Обсудите обследование сна с врачом/,
    );
    await user.click(
      within(dialog).getByRole("button", {
        name: "Печатный отчёт для сомнолога",
      }),
    );
    assert.equal(printed.length, 1);
    assert.match(printed[0], /Обсудите обследование сна с врачом/);
    assert.match(
      printed[0],
      /Замечал ли кто-то остановки дыхания во время Вашего сна\?Нет/,
    );
    assert.match(
      printed[0],
      /Характерен ли для Вас регулярный громкий храп\?Да/,
    );
    await user.click(
      within(clinical).getByRole("button", { name: "Очистить ответы" }),
    );
    await user.click(
      within(dialog).getByRole("button", {
        name: "Печатный отчёт для сомнолога",
      }),
    );
    assert.equal(printed.length, 2);
    assert.doesNotMatch(printed[1], /Обсудите обследование сна с врачом/);
    assert.match(
      printed[1],
      /Характерен ли для Вас регулярный громкий храп\?Нет данных/,
    );
    // Leave an explicit response in the first night and ensure it is not carried to the second.
    await user.selectOptions(
      within(clinical).getByRole("combobox", {
        name: question("adultConfirmed"),
      }),
      "yes",
    );
    await user.click(within(dialog).getByRole("button", { name: "Закрыть" }));
    await waitFor(() => assert.equal(screen.queryByRole("dialog"), null));
    ({ dialog, clinical } = await openNight(1));
    for (const control of within(clinical).getAllByRole("combobox"))
      assert.equal((control as HTMLSelectElement).value, "unknown");
    await user.click(
      within(dialog).getByRole("button", {
        name: "Печатный отчёт для сомнолога",
      }),
    );
    assert.equal(printed.length, 3);
    assert.match(printed[2], /Вам 18 лет или больше\?Нет данных/);
    assert.deepEqual(await store.getSettings(), savedSettings);
    assert.deepEqual(await store.listRecordings(), savedNights);
    assert.equal(await store.getJournal(recent.id), undefined);
    assert.equal(await store.getJournal(older.id), undefined);
    await user.click(within(dialog).getByRole("button", { name: "Закрыть" }));
    ({ clinical } = await openNight(0));
    for (const control of within(clinical).getAllByRole("combobox"))
      assert.equal((control as HTMLSelectElement).value, "unknown");
  } finally {
    view.unmount();
    dom.window.print = printOriginal;
    await clearTestDatabase();
  }
});

test("unreadable historical audio retains metadata and reports uncertainty in its passport", async () => {
  await clearTestDatabase();
  const { render, screen, waitFor, within, userEvent, Home, store } =
    await ui();
  const night = {
    ...makeNight("historical-missing-audio", Date.now() - 9_000, "ready"),
    duration: 9,
    endedAt: Date.now(),
    size: 61_000,
  };
  await store.createRecording(night);
  await prepareSettings(store);
  const view = render(React.createElement(Home));
  try {
    await waitForStorageInit(screen, waitFor);
    await userEvent
      .setup()
      .click(screen.getByRole("button", { name: /История ночей/ }));
    await userEvent
      .setup()
      .click(await screen.findByRole("button", { name: "Открыть запись" }));
    const detail = await screen.findByRole("dialog");
    await userEvent
      .setup()
      .click(within(detail).getByRole("button", { name: "Подготовить аудио" }));
    await within(detail).findByText(
      "Не удалось прочитать сохранённые аудиофрагменты. Метаданные сохранены.",
    );
    const passport = within(detail).getByRole("region", {
      name: "Паспорт записи",
    });
    assert.ok(
      within(passport).getByText("Аудиофрагменты недоступны для чтения"),
    );
    assert.equal((await store.getRecording(night.id))?.size, 61_000);
    assert.equal((await store.getRecording(night.id))?.status, "ready");
  } finally {
    view.unmount();
    await clearTestDatabase();
  }
});

test("partial historical audio cannot be played against the complete timeline", async () => {
  await clearTestDatabase();
  const { render, screen, waitFor, within, userEvent, Home, store } =
    await ui();
  const night = {
    ...makeNight("historical-partial-audio", Date.now() - 9_000, "ready"),
    duration: 9,
    endedAt: Date.now(),
    size: 61_000,
  };
  await store.createRecording(night);
  await store.savePart(
    night.id,
    0,
    new Blob(["synthetic partial"], { type: night.mimeType }),
  );
  await prepareSettings(store);
  const view = render(React.createElement(Home));
  try {
    await waitForStorageInit(screen, waitFor);
    await userEvent
      .setup()
      .click(screen.getByRole("button", { name: /История ночей/ }));
    await userEvent
      .setup()
      .click(await screen.findByRole("button", { name: "Открыть запись" }));
    const detail = await screen.findByRole("dialog");
    await userEvent
      .setup()
      .click(within(detail).getByRole("button", { name: "Подготовить аудио" }));
    await within(detail).findByText(/Прослушивание по таймлайну отключено/);
    assert.ok(
      within(detail).getByRole("button", {
        name: "Скачать доступные фрагменты",
      }),
    );
    assert.equal(
      within(detail).queryByRole("button", { name: "Воспроизвести" }),
      null,
    );
    assert.ok(((await store.getRecording(night.id))?.size ?? 0) > 61_000);
  } finally {
    view.unmount();
    await clearTestDatabase();
  }
});

test("Vox doctor action opens the local period report without recording or provider access", async () => {
  await clearTestDatabase();
  const { render, screen, waitFor, within, userEvent, Home, store } =
    await ui();
  const now = Date.now();
  const night = {
    ...makeNight("vox-doctor-action", now - 86_400_000, "ready"),
    endedAt: now - 86_400_000 + 25_200_000,
  };
  await store.createRecording(night);
  await prepareSettings(store);
  const view = render(React.createElement(Home));
  try {
    await waitForStorageInit(screen, waitFor);
    const user = userEvent.setup();
    const vox = screen.getByRole("region", { name: "Локальный помощник Вокс" });
    await user.click(within(vox).getByText("Посмотреть наблюдения"));
    await user.click(
      await within(vox).findByRole("button", {
        name: "Что обсудить с врачом?",
      }),
    );
    await user.click(
      await within(vox).findByRole("button", {
        name: "Открыть отчёт для врача",
      }),
    );
    await screen.findByRole("heading", { name: "Динамика." });
    const report = await screen.findByRole("region", {
      name: "Отчёт для врача за период",
    });
    assert.ok(within(report).getByText("Сводки ещё не загружены в отчёт."));
    assert.equal((await store.listRecordings()).length, 1);
  } finally {
    view.unmount();
    await clearTestDatabase();
  }
});

test("surviving audio with zero-size metadata is offered only as explicit partial download", async () => {
  await clearTestDatabase();
  const { render, screen, waitFor, within, userEvent, Home, store } =
    await ui();
  const night = {
    ...makeNight("zero-metadata-surviving-parts", Date.now() - 9_000, "ready"),
    duration: 9,
    endedAt: Date.now(),
    size: 0,
  };
  await store.createRecording(night);
  await store.saveNativeImportPart(
    night.id,
    0,
    new Blob(["synthetic recoverable bytes"], { type: night.mimeType }),
  );
  await prepareSettings(store);
  const view = render(React.createElement(Home));
  const oldConfirm = dom.window.confirm;
  try {
    await waitForStorageInit(screen, waitFor);
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: /История ночей/ }));
    await user.click(
      await screen.findByRole("button", { name: "Открыть запись" }),
    );
    const detail = await screen.findByRole("dialog");
    await userEvent
      .setup()
      .click(within(detail).getByRole("button", { name: "Подготовить аудио" }));
    const download = await within(detail).findByRole("button", {
      name: "Скачать доступные фрагменты",
    });
    assert.equal(download.hasAttribute("disabled"), false);
    assert.equal(
      within(detail).queryByRole("button", { name: "Воспроизвести" }),
      null,
    );
    let confirmations = 0;
    dom.window.confirm = (message) => {
      assert.match(message ?? "", /без гарантии полноты/);
      confirmations++;
      return false;
    };
    await user.click(download);
    await waitFor(() => assert.equal(confirmations, 1));
    assert.equal((await store.getRecording(night.id))?.size, 0);
  } finally {
    dom.window.confirm = oldConfirm;
    view.unmount();
    await clearTestDatabase();
  }
});
