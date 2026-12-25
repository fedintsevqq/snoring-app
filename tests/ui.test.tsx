import assert from "node:assert/strict";
import { after, test } from "node:test";
import { createRequire } from "node:module";
import React from "react";

const testRequire = createRequire(import.meta.url);
testRequire.extensions[".css"] = () => undefined;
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
      fireEvent: typeof import("@testing-library/react").fireEvent;
      act: typeof import("@testing-library/react").act;
      userEvent: typeof import("@testing-library/user-event").default;
      within: typeof import("@testing-library/react").within;
      Home: typeof import("../src/app/page").default;
      JournalEditor: typeof import("../src/app/journal-editor").JournalEditor;
      ProfileSetupDialog: typeof import("../src/app/profile-setup-dialog").ProfileSetupDialog;
      store: typeof import("../src/lib/recordings");
    }>
  | undefined;
async function ui() {
  uiImports ??= Promise.all([
    import("@testing-library/react"),
    import("@testing-library/user-event"),
    import("../src/app/page"),
    import("../src/lib/recordings"),
    import("../src/app/profile-setup-dialog"),
    import("../src/app/journal-editor"),
  ]).then(([testing, user, app, store, profile, journal]) => ({
    render: testing.render,
    screen: testing.screen,
    waitFor: testing.waitFor,
    fireEvent: testing.fireEvent,
    act: testing.act,
    userEvent: user.default,
    within: testing.within,
    Home: app.default,
    JournalEditor: journal.JournalEditor,
    ProfileSetupDialog: profile.ProfileSetupDialog,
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
    factorDataVersion: 1 as const,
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
    const alcoholField = screen.getByRole("combobox", { name: "Алкоголь" });
    assert.equal((alcoholField as HTMLSelectElement).value, "no");
    assert.equal(
      (
        screen.getByRole("combobox", {
          name: "Курение перед сном",
        }) as HTMLSelectElement
      ).value,
      "",
      "unset tri-state diary fields should remain explicitly unknown",
    );
    await user.selectOptions(alcoholField, "yes");
    assert.equal((alcoholField as HTMLSelectElement).value, "yes");
    await user.click(screen.getByRole("button", { name: "Сохранить заметку" }));
    await screen.findByRole("button", { name: "Сохраняем…" });
    assert.equal(
      alcoholField.hasAttribute("disabled"),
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
    assert.equal(
      document.activeElement,
      within(topDialog).getByRole("combobox", { name: "Алкоголь" }),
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
      fireEvent.change(screen.getByRole("combobox", { name: "Алкоголь" }), {
        target: { value: "yes" },
      });
      fireEvent.change(screen.getByRole("combobox", { name: "Кофеин" }), {
        target: { value: "yes" },
      });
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
    await waitFor(async () => {
      const saved = await store.getSettings();
      assert.equal(saved.profile.setupComplete, true);
      assert.equal(saved.profile.birthDate, "");
    });
    assert.equal(document.querySelector(".profile-onboarding"), null);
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
    const markerRate = screen.getByText(/Модельные метки\/час записи:/);
    assert.match(markerRate.textContent ?? "", /0\.1/);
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
      screen.getByRole("button", { name: "Выбрать минуты" }).textContent,
      "15",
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
    await screen.findByText("Аудио готово");
    assert.equal(deleteButton.hasAttribute("disabled"), false);
  } finally {
    view.unmount();
    await clearTestDatabase();
  }
});

test("an open night closes and releases its audio URL when another tab deletes it", async () => {
  await clearTestDatabase();
  const { act } = await import("@testing-library/react");
  const { render, screen, waitFor, userEvent, Home, store } = await ui();
  const night = makeNight("deleted-in-another-tab", Date.now(), "ready");
  await store.createRecording({ ...night, status: "recording" });
  await store.savePart(
    night.id,
    0,
    new Blob(["synthetic-night-audio"], { type: night.mimeType }),
  );
  await store.finishRecording({ ...night, status: "ready" });
  const revoked: string[] = [];
  const originalRevoke = URL.revokeObjectURL;
  URL.revokeObjectURL = (url: string) => revoked.push(url);
  await prepareSettings(store);
  const user = userEvent.setup();
  const view = render(React.createElement(Home));
  try {
    await waitForStorageInit(screen, waitFor);
    await user.click(
      screen.getAllByRole("button", { name: "Открыть запись" })[0],
    );
    await screen.findByRole("dialog");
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
    assert.ok(screen.getByText("14.0 ч"));
    assert.ok(
      screen.getByText(/Экспериментальная модель может отмечать звуки/),
    );
    assert.equal(screen.queryByText(/Храп не распознаётся/), null);

    const axe = (await import("axe-core")).default;
    const accessibility = await axe.run(document);
    assert.deepEqual(
      accessibility.violations.map(({ id, impact, help, nodes }) => ({
        id,
        impact,
        help,
        nodes: nodes.map(({ html, failureSummary }) => ({
          html,
          failureSummary,
        })),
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

    await user.click(screen.getByRole("button", { name: "Дневник" }));
    await screen.findByRole("heading", { name: "Дневник привычек." });
    assert.ok(screen.getByText(/Паузы дыхания: да/));
    assert.ok(screen.getByText(/Дневная сонливость: да/));
    assert.ok(screen.getByText(/Головная боль утром: да/));
  } finally {
    view.unmount();
    await clearTestDatabase();
  }
});

test("history shows model-marked events and plays only their nearby audio interval", async () => {
  await clearTestDatabase();
  const { render, screen, waitFor, userEvent, Home, store, within } =
    await ui();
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
  await store.createRecording({ ...night, status: "recording" });
  await store.savePart(
    night.id,
    0,
    new Blob(["mock-night-audio"], { type: night.mimeType }),
  );
  await store.finishRecording({ ...night, status: "ready" });
  assert.equal((await store.getRecording(night.id))?.samples.length, 1);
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
    await waitFor(() =>
      assert.equal(
        document.querySelectorAll(
          ".waveform .waveform-segment.wave-peak, .waveform .waveform-segment.wave-calm",
        ).length,
        1,
        "samples beyond the saved duration must not distort the waveform timeline",
      ),
    );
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
        name: "Прослушать фрагмент предполагаемого храпа около 420:00",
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
    const timelineMarker = screen.getByRole("button", {
      name: /Прослушать предполагаемый эпизод/,
    });
    assert.equal(
      timelineMarker.hasAttribute("disabled"),
      true,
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
    await user.click(eventButton);
    await waitFor(() =>
      assert.equal(document.querySelector("audio")?.currentTime, 10.5),
    );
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
    const peakSegment = screen.getByRole("button", {
      name: /00:10: повышенный уровень сигнала/,
    });
    const playsBeforeHover = playCalls;
    await act(async () => {
      fireEvent.focus(peakSegment);
      fireEvent.mouseEnter(peakSegment);
    });
    assert.equal(
      playCalls,
      playsBeforeHover,
      "hovering or focusing a waveform segment must not play a private recording",
    );
    await user.click(peakSegment);
    await waitFor(() => assert.equal(playCalls, 5));
    await waitFor(() => assert.equal(audio.currentTime, 9));
    await user.click(
      screen.getByRole("button", { name: "Остановить воспроизведение" }),
    );
    assert.equal(audio.currentTime, 0);
    assert.equal(
      pauseCalls,
      pausesBeforeSeek + 1,
      "the explicit stop control must pause and reset the shared audio element",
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
    await user.click(
      within(
        screen.getByRole("navigation", { name: "Основная навигация" }),
      ).getByRole("button", { name: "Динамика" }),
    );
    await screen.findByRole("heading", { name: "Динамика." });
    assert.ok(screen.getByText("Модельных меток за период"));
    assert.ok(screen.getByText("Модельные метки по ночам за выбранный период"));
    assert.ok(screen.getAllByText("1,5 с").length > 0);
    assert.ok(screen.getByText("Предыдущие 14 дней:"));
    assert.ok(screen.getByRole("heading", { name: "Календарь анализа" }));
    const trendPeriod = screen.getByRole("combobox", {
      name: "Период динамики звуков",
    });
    await user.selectOptions(trendPeriod, "d7");
    assert.ok(screen.getByText("Предыдущие 7 дней:"));
    assert.ok(
      screen.getByText(/нужно минимум две готовые ночи с покрытием от 95%/),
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
    await screen.findByRole("dialog");
    const delayedAudio = document.querySelector("audio")!;
    Object.defineProperty(delayedAudio, "readyState", {
      configurable: true,
      value: 0,
    });
    const callsBeforeDismiss = playCalls;
    await user.click(screen.getByRole("button", { name: "Воспроизвести" }));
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
  const track = { stop: () => stoppedTracks++ };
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

test("a MediaRecorder start failure releases the microphone and removes its empty placeholder", async () => {
  await clearTestDatabase();
  const { render, screen, waitFor, userEvent, within, Home, store } =
    await ui();
  const originalMediaRecorder = Object.getOwnPropertyDescriptor(
    globalThis,
    "MediaRecorder",
  );
  const originalAudioContext = Object.getOwnPropertyDescriptor(
    globalThis,
    "AudioContext",
  );
  let stoppedTracks = 0;
  const track = new dom.window.EventTarget() as MediaStreamTrack;
  Object.defineProperty(track, "readyState", { value: "live" });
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
  Object.defineProperty(globalThis, "MediaRecorder", {
    configurable: true,
    value: class {
      static isTypeSupported() {
        return true;
      }
      mimeType = "audio/webm;codecs=opus";
      state: RecordingState = "inactive";
      start() {
        throw new Error("Injected MediaRecorder start failure");
      }
      stop() {
        this.state = "inactive";
      }
    },
  });
  Object.defineProperty(globalThis, "AudioContext", {
    configurable: true,
    value: class {
      constructor() {
        throw new Error("Injected audio context unavailable");
      }
    },
  });
  await prepareSettings(store);
  const view = render(React.createElement(Home));
  try {
    await waitForStorageInit(screen, waitFor);
    const navigation = screen.getByRole("navigation", {
      name: "Основная навигация",
    });
    await userEvent
      .setup()
      .click(within(navigation).getByRole("button", { name: /Записать ночь/ }));
    await userEvent
      .setup()
      .click(screen.getByRole("button", { name: /Начать запись/ }));
    await screen.findByRole("dialog", { name: "Будильник" });
    await userEvent.setup().click(
      screen.getByRole("button", {
        name: /Продолжить без изменения будильника/,
      }),
    );
    await screen.findByText("Injected MediaRecorder start failure");
    await waitFor(async () =>
      assert.deepEqual(await store.listRecordings(), []),
    );
    assert.equal(stoppedTracks, 1);
  } finally {
    if (originalMediaRecorder)
      Object.defineProperty(globalThis, "MediaRecorder", originalMediaRecorder);
    else Reflect.deleteProperty(globalThis, "MediaRecorder");
    if (originalAudioContext)
      Object.defineProperty(globalThis, "AudioContext", originalAudioContext);
    else Reflect.deleteProperty(globalThis, "AudioContext");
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
        "Нет доступа к микрофону. Разрешите запись в настройках системы или браузера.",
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

test("recording survives 100 pause/resume cycles before finalizing audio locally", async () => {
  await clearTestDatabase();
  const { render, screen, waitFor, userEvent, fireEvent, within, Home, store } =
    await ui();
  const { act } = await import("@testing-library/react");
  let stoppedTracks = 0;
  const track = new dom.window.EventTarget() as MediaStreamTrack;
  Object.defineProperty(track, "readyState", { value: "live" });
  track.stop = () => stoppedTracks++;
  const stream = {
    getTracks: () => [track],
    getAudioTracks: () => [track],
  } as unknown as MediaStream;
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
        return stream;
      },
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
    for (let cycle = 0; cycle < 100; cycle += 1) {
      fireEvent.click(screen.getByRole("button", { name: /Пауза/ }));
      await screen.findByText("Запись приостановлена");
      fireEvent.click(screen.getByRole("button", { name: /Продолжить/ }));
      await screen.findByText("Ночь под наблюдением");
    }
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 1_100));
    });
    await user.click(screen.getByRole("button", { name: /Завершить ночь/ }));
    await screen.findByText(/Ночь сохранена на этом устройстве/);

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
    const audioExport = await store.exportRecording(night.id);
    assert.equal(audioExport.audioIntegrity.sizeMismatch, false);
    assert.equal(audioExport.audioIntegrity.durationMismatch, false);
    assert.equal(audioExport.audioIntegrity.missingPartCount, 0);
    assert.ok(night.duration >= 0);
    assert.equal(stoppedTracks, 1);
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

test("trends distinguish no detector results and no signal samples from real zero values", async () => {
  await clearTestDatabase();
  const { render, screen, waitFor, userEvent, Home, store } = await ui();
  const noSamples = {
    ...makeNight("no-signal-samples", Date.now() - 86_400_000, "ready"),
    samples: [],
    snoreAnalysisStatus: "unavailable" as const,
  };
  const someSamples = {
    ...makeNight("one-signal-sample", Date.now() - 2 * 86_400_000, "ready"),
    samples: [{ second: 10, rms: 0.1, peak: 0.2 }],
    snoreAnalysisStatus: "unavailable" as const,
  };
  await store.createRecording(noSamples);
  await store.createRecording(someSamples);
  await prepareSettings(store);
  const user = userEvent.setup();
  const view = render(React.createElement(Home));
  try {
    await waitForStorageInit(screen, waitFor);
    await user.click(screen.getByRole("button", { name: "Динамика" }));
    await screen.findByRole("heading", { name: "Динамика." });
    assert.equal(
      screen.getByText("Модельных меток за период").parentElement?.textContent,
      "Модельных меток за период—",
    );
    assert.equal(
      screen.getByText("Отмеченная длительность").parentElement?.textContent,
      "Отмеченная длительность—",
    );
    assert.ok(
      screen.getByText(/За выбранный период нет ночей с результатом анализа/),
    );
    assert.ok(
      screen.getByTitle(/измерения уровня сигнала не сохранены/),
      "a recording with no saved signal points must not be drawn as 0% signal",
    );
    assert.ok(
      screen.getByTitle(/активность сигнала 10%/),
      "the history chart should render the stored transient summary without loading all raw samples",
    );
  } finally {
    view.unmount();
    await clearTestDatabase();
  }
});

test("bedtime reminders still fire on other pages and fall back when OS notifications fail", async () => {
  await clearTestDatabase();
  const { render, screen, waitFor, act, Home, store } = await ui();
  const realNow = Date.now;
  const originalNotification = Object.getOwnPropertyDescriptor(
    globalThis,
    "Notification",
  );
  const target = new Date(realNow());
  target.setMinutes(target.getMinutes() + 2, 0, 0);
  const targetTimestamp = target.getTime();
  const reminderTime = `${String(target.getHours()).padStart(2, "0")}:${String(target.getMinutes()).padStart(2, "0")}`;
  Date.now = () => targetTimestamp - 1_000;
  Object.defineProperty(globalThis, "Notification", {
    configurable: true,
    value: class {
      static permission = "granted";
      constructor() {
        throw new Error("OS notifications unavailable");
      }
    },
  });
  let view: ReturnType<typeof render> | undefined;
  try {
    await store.saveSettings({
      ...store.DEFAULT_SETTINGS,
      profile: { ...store.DEFAULT_SETTINGS.profile, setupComplete: true },
      nightAutomation: {
        ...store.DEFAULT_SETTINGS.nightAutomation,
        reminderEnabled: true,
        reminderTime,
        reminderDays: [target.getDay()],
      },
    });
    view = render(React.createElement(Home));
    await waitForStorageInit(screen, waitFor);
    await act(async () => {
      Date.now = () => targetTimestamp;
      document.dispatchEvent(new dom.window.Event("visibilitychange"));
    });
    await screen.findByText(
      "Напоминание о подготовке ко сну. Микрофон не запускается автоматически.",
    );
  } finally {
    view?.unmount();
    Date.now = realNow;
    if (originalNotification)
      Object.defineProperty(globalThis, "Notification", originalNotification);
    else Reflect.deleteProperty(globalThis, "Notification");
    await clearTestDatabase();
  }
});

test("night automation edits autosave locally and show a saved confirmation", async () => {
  await clearTestDatabase();
  const { render, screen, waitFor, userEvent, Home, store } = await ui();
  await prepareSettings(store);
  const user = userEvent.setup();
  const view = render(React.createElement(Home));
  try {
    await waitForStorageInit(screen, waitFor);
    await user.click(screen.getByRole("button", { name: "Настройки" }));
    await user.selectOptions(
      screen.getByRole("combobox", { name: "Качество аудио" }),
      "32000",
    );
    await user.click(
      screen.getByRole("checkbox", {
        name: "Минимальный тёмный экран во время записи",
      }),
    );
    await screen.findByText("✓ Настройки сохранены на этом устройстве");
    const persisted = await store.getSettings();
    assert.equal(persisted.nightAutomation.nightModeEnabled, true);
    assert.equal(
      persisted.bitrate,
      store.DEFAULT_SETTINGS.bitrate,
      "night automation autosave must not commit a separate unsaved audio-quality draft",
    );
    assert.equal(
      (
        screen.getByRole("combobox", {
          name: "Качество аудио",
        }) as HTMLSelectElement
      ).value,
      "32000",
      "the separate unsaved draft should remain visible after the night settings save",
    );
  } finally {
    view.unmount();
    await clearTestDatabase();
  }
});

test("night automation controls persist choices, keep stop mode explicit, and never start microphone capture", async () => {
  const { render, screen, userEvent, act } = await ui();
  const { NightAutomationPanel } =
    await import("../src/app/night-automation-panel");
  const store = await import("../src/lib/recordings");
  let current = store.DEFAULT_SETTINGS.nightAutomation;
  const onChange = (next: typeof current) => {
    current = next;
  };
  const user = userEvent.setup();
  const originalMediaDevices = Object.getOwnPropertyDescriptor(
    navigator,
    "mediaDevices",
  );
  const originalPermissions = Object.getOwnPropertyDescriptor(
    navigator,
    "permissions",
  );
  let microphoneRequests = 0;
  Object.defineProperty(navigator, "mediaDevices", {
    configurable: true,
    value: {
      getUserMedia: async () => {
        microphoneRequests += 1;
        throw new Error("Unexpected microphone request");
      },
    },
  });
  let microphonePermissionState: PermissionState = "denied";
  let notifyMicrophonePermissionChange: (() => void) | undefined;
  Object.defineProperty(navigator, "permissions", {
    configurable: true,
    value: {
      query: async () => ({
        get state() {
          return microphonePermissionState;
        },
        addEventListener: (_type: string, listener: () => void) => {
          notifyMicrophonePermissionChange = listener;
        },
        removeEventListener: () => {
          notifyMicrophonePermissionChange = undefined;
        },
      }),
    },
  });
  const props = () => ({
    settings: current,
    alarm: store.DEFAULT_SETTINGS.alarm,
    onChange,
    recordings: [],
    now: new Date(2026, 5, 12, 20, 0).getTime(),
  });
  const view = render(React.createElement(NightAutomationPanel, props()));
  try {
    await screen.findByText(/Разрешение микрофона: запрещено/);
    await act(async () => {
      microphonePermissionState = "granted";
      notifyMicrophonePermissionChange?.();
    });
    await screen.findByText(/Разрешение микрофона: разрешено/);
    const mode = screen.getByRole("combobox", { name: "Автоостановка" });
    await user.selectOptions(mode, "duration");
    assert.equal(current.autoStopMode, "duration");
    view.rerender(React.createElement(NightAutomationPanel, props()));
    await user.selectOptions(
      screen.getByRole("combobox", { name: "Автоостановка" }),
      "time",
    );
    assert.equal(current.autoStopMode, "time");
    view.rerender(React.createElement(NightAutomationPanel, props()));
    await user.click(
      screen.getByLabelText(
        "Блокировать паузу и второстепенные кнопки во время записи",
      ),
    );
    assert.equal(current.lockControls, true);
    view.rerender(React.createElement(NightAutomationPanel, props()));
    await user.click(
      screen.getByLabelText("Напоминать, пока приложение открыто"),
    );
    assert.equal(current.reminderEnabled, true);
    view.rerender(React.createElement(NightAutomationPanel, props()));
    await user.click(
      screen.getByRole("button", { name: "Пропустить сегодня" }),
    );
    assert.match(current.skippedReminderDate ?? "", /^\d{4}-\d{2}-\d{2}$/);
    assert.ok(screen.getByText(/Микрофон не запускается автоматически/));
    assert.ok(
      screen.getByText(/При закрытом приложении напоминание не гарантируется/),
    );
    assert.equal(microphoneRequests, 0);
    await act(async () => {
      await Promise.resolve();
    });
  } finally {
    view.unmount();
    if (originalMediaDevices)
      Object.defineProperty(navigator, "mediaDevices", originalMediaDevices);
    else Reflect.deleteProperty(navigator, "mediaDevices");
    if (originalPermissions)
      Object.defineProperty(navigator, "permissions", originalPermissions);
    else Reflect.deleteProperty(navigator, "permissions");
  }
});

after(() => dom.window.close());
