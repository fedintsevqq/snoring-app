import assert from "node:assert/strict";
import { after, test } from "node:test";
import React from "react";
import { JSDOM } from "jsdom";
import { indexedDB, IDBKeyRange } from "fake-indexeddb";
import { readFileSync } from "node:fs";

const dom = new JSDOM('<!doctype html><html lang="ru"><body></body></html>', {
  pretendToBeVisual: true,
  url: "https://native-profile.test/",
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
Object.defineProperty(dom.window.navigator, "storage", {
  configurable: true,
  value: { estimate: async () => ({ usage: 1024 }) },
});
Object.defineProperty(dom.window.navigator, "mediaDevices", {
  configurable: true,
  value: {
    enumerateDevices: async () => [],
    getUserMedia: async () => {
      throw new Error("Synthetic tests must never acquire microphone");
    },
  },
});
Object.defineProperty(dom.window, "__TAURI_INTERNALS__", {
  configurable: true,
  value: { invoke: async () => null },
});
after(() => dom.window.close());

const ui = Promise.all([
  import("@testing-library/react"),
  import("@testing-library/user-event"),
  import("../src/app/page"),
  import("../src/lib/recordings"),
]);

test("onboarding does not expose a fabricated native date before explicit activation or after cancel", async () => {
  const [
    { render, screen },
    { default: userEvent },
    { ProfileSetupDialog },
    store,
  ] = await ui;
  const user = userEvent.setup();
  const saved: (typeof store.DEFAULT_SETTINGS.profile)[] = [];
  const view = render(
    <ProfileSetupDialog
      initial={store.DEFAULT_SETTINGS.profile}
      today="2026-12-27"
      onSkip={() => true}
      onSave={(x) => {
        saved.push(x);
        return true;
      }}
    />,
  );
  try {
    assert.ok(!view.container.querySelector('input[type="date"]'));
    const empty = screen.getByRole("button", {
      name: /Дата рождения.*не указана.*указать/i,
    });
    await user.click(empty);
    const input =
      view.container.querySelector<HTMLInputElement>('input[type="date"]');
    assert.ok(input);
    assert.equal(input.value, "");
    assert.equal(input.max, "2026-12-27");
    assert.ok(document.activeElement === input);
    assert.ok(screen.getByText(/Дата ещё не указана/));
    await user.click(
      screen.getByRole("button", { name: "Отменить ввод даты рождения" }),
    );
    assert.ok(!view.container.querySelector('input[type="date"]'));
    assert.ok(
      document.activeElement ===
        screen.getByRole("button", {
          name: /Дата рождения.*не указана.*указать/i,
        }),
    );
    await user.click(screen.getByRole("button", { name: "Сохранить профиль" }));
    assert.equal(saved[0]?.birthDate, "");
  } finally {
    view.unmount();
  }
});

test("onboarding selects a real date and clear removes it with focus restored", async () => {
  const [
    { render, screen, fireEvent },
    { default: userEvent },
    { ProfileSetupDialog },
    store,
  ] = await ui;
  const user = userEvent.setup();
  const saved: string[] = [];
  const view = render(
    <ProfileSetupDialog
      initial={store.DEFAULT_SETTINGS.profile}
      today="2026-12-27"
      onSkip={() => true}
      onSave={(x) => {
        saved.push(x.birthDate);
        return true;
      }}
    />,
  );
  try {
    await user.click(
      screen.getByRole("button", {
        name: /Дата рождения.*не указана.*указать/i,
      }),
    );
    const input =
      view.container.querySelector<HTMLInputElement>('input[type="date"]')!;
    fireEvent.change(input, { target: { value: "1997-02-01" } });
    assert.equal(input.value, "1997-02-01");
    assert.ok(!screen.queryByText(/Дата ещё не указана/));
    await user.click(screen.getByRole("button", { name: "Сохранить профиль" }));
    assert.deepEqual(saved, ["1997-02-01"]);
    await user.click(
      screen.getByRole("button", { name: "Очистить дату рождения" }),
    );
    assert.ok(!view.container.querySelector('input[type="date"]'));
    assert.ok(
      document.activeElement ===
        screen.getByRole("button", {
          name: /Дата рождения.*не указана.*указать/i,
        }),
    );
    await user.click(screen.getByRole("button", { name: "Сохранить профиль" }));
    assert.deepEqual(saved, ["1997-02-01", ""]);
  } finally {
    view.unmount();
  }
});

test("native Mac settings show truthful empty date and local app storage/backup wording", async () => {
  const [
    { render, screen, waitFor, within, fireEvent },
    { default: userEvent },
    { default: Home },
    store,
  ] = await ui;
  await store.clearAllData();
  await store.saveSettings({
    ...store.DEFAULT_SETTINGS,
    profile: { ...store.DEFAULT_SETTINGS.profile, setupComplete: true },
  });
  const user = userEvent.setup();
  const view = render(<Home />);
  try {
    await user.click(await screen.findByRole("button", { name: "Настройки" }));
    const section = screen
      .getByRole("heading", { name: "Локальный профиль" })
      .closest("section")!;
    const profile = within(section);
    await waitFor(() =>
      assert.ok(
        profile.getByRole("button", {
          name: /Дата рождения.*не указана.*указать/i,
        }),
      ),
    );
    const empty = profile.getByRole("button", {
      name: /Дата рождения.*не указана.*указать/i,
    });
    assert.equal(empty.id, "profile-birth");
    assert.ok(!section.querySelector('input[type="date"]'));
    assert.ok(
      await screen.findByText(
        "Звук хранится локально в приложении на устройстве.",
      ),
    );
    const storage = screen
      .getByRole("heading", { name: "Хранилище устройства" })
      .closest("section")!;
    assert.doesNotMatch(storage.textContent ?? "", /браузер/i);
    assert.ok(
      screen.getByText(/Удаление данных приложения или смена устройства/),
    );
    assert.ok(
      screen.getByRole("button", { name: "Как защитить данные на Mac" }),
    );
    await user.click(empty);
    fireEvent.change(section.querySelector('input[type="date"]')!, {
      target: { value: "1990-04-15" },
    });
    await user.click(
      profile.getByRole("button", { name: "Сохранить профиль" }),
    );
    await waitFor(async () =>
      assert.equal((await store.getSettings()).profile.birthDate, "1990-04-15"),
    );
    await user.click(
      profile.getByRole("button", { name: "Очистить дату рождения" }),
    );
    await user.click(
      profile.getByRole("button", {
        name: /Сохранить профиль|Профиль сохранён/,
      }),
    );
    await waitFor(async () =>
      assert.equal((await store.getSettings()).profile.birthDate, ""),
    );
  } finally {
    view.unmount();
    await store.clearAllData();
  }
});

test("profile form CSS explicitly removes WebKit intrinsic select sizing and establishes a 44px target", () => {
  const css = readFileSync(
    new URL("../src/app/globals.css", import.meta.url),
    "utf8",
  );
  const rule = css.match(
    /\.profile-settings\s+\.profile-grid\s+\.settings-control\s+select,\s*\.profile-onboarding\s+\.journal-fields\s*>\s*label\s+select\s*\{([^}]+)\}/,
  );
  assert.ok(rule, "dedicated native profile select sizing rule");
  assert.match(rule[1], /-webkit-appearance:\s*none/);
  assert.match(rule[1], /min-height:\s*44px/);
  assert.match(rule[1], /height:\s*44px/);
});

test("Mac recording notice warns about closing the application and sleep, not a browser tab", async () => {
  const [{ render, screen }, { default: userEvent }, { default: Home }, store] =
    await ui;
  await store.clearAllData();
  await store.saveSettings({
    ...store.DEFAULT_SETTINGS,
    profile: { ...store.DEFAULT_SETTINGS.profile, setupComplete: true },
  });
  const view = render(<Home />);
  try {
    await userEvent
      .setup()
      .click(
        (await screen.findAllByRole("button", { name: "Записать ночь" }))[0],
      );
    const notice = await screen.findByText(
      /не закрывайте приложение, не выключайте устройство/,
    );
    assert.match(
      notice.textContent ?? "",
      /переходе устройства в сон запись может прерваться/,
    );
    assert.doesNotMatch(notice.textContent ?? "", /браузер/i);
    assert.ok(screen.getByText(/старается не дать устройству уснуть/));
    assert.equal(screen.queryByText(/Mac не уснёт/), null);
  } finally {
    view.unmount();
    await store.clearAllData();
  }
});

test("browser version retains browser-specific storage and record warnings", async () => {
  const [{ render, screen }, { default: userEvent }, { default: Home }, store] =
    await ui;
  const user = userEvent.setup();
  Object.assign(globalThis, { isTauri: false });
  await store.clearAllData();
  await store.saveSettings({
    ...store.DEFAULT_SETTINGS,
    profile: { ...store.DEFAULT_SETTINGS.profile, setupComplete: true },
  });
  const view = render(<Home />);
  try {
    await user.click(await screen.findByRole("button", { name: "Настройки" }));
    assert.ok(
      await screen.findByText("Звук хранится локально в профиле браузера."),
    );
    assert.ok(screen.getByText(/Очистка данных браузера или смена устройства/));
    await user.click(
      (await screen.findAllByRole("button", { name: "Записать ночь" }))[0],
    );
    assert.ok(await screen.findByText(/не закрывайте вкладку браузера/));
  } finally {
    view.unmount();
    await store.clearAllData();
    Object.assign(globalThis, { isTauri: true });
  }
});
