import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { after, test } from "node:test";
import React from "react";
import { JSDOM } from "jsdom";
import { IDBDatabase, IDBKeyRange, indexedDB } from "fake-indexeddb";
import { saveMobileBlob } from "../src/lib/mobile-file-export";

const dom = new JSDOM('<!doctype html><html lang="ru"><body></body></html>', {
  pretendToBeVisual: true,
  url: "https://support.test/",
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

const hash = (value: string | Buffer) =>
  createHash("sha256").update(value).digest("hex");
const openName = "Паспорт версии для поддержки";
const saveName = "Сохранить JSON";
const regionName = "Предпросмотр паспорта версии";

async function ui() {
  const testing = await import("@testing-library/react");
  const userEvent = (await import("@testing-library/user-event")).default;
  const { SupportCapsulePanel, SUPPORT_CAPSULE_SAVE_FAILURE } =
    await import("../src/components/SupportCapsulePanel");
  return {
    ...testing,
    userEvent,
    SupportCapsulePanel,
    SUPPORT_CAPSULE_SAVE_FAILURE,
  };
}

test("preview is explicit; keyboard focus and Escape restore opener without picker", async () => {
  const { render, screen, userEvent, SupportCapsulePanel } = await ui();
  let calls = 0;
  const view = render(
    <SupportCapsulePanel
      platform="web"
      onSave={async () => {
        calls++;
        return true;
      }}
    />,
  );
  try {
    const user = userEvent.setup();
    const opener = screen.getByRole("button", { name: openName });
    assert.equal(screen.queryByRole("region", { name: regionName }), null);
    await user.tab();
    assert.equal(document.activeElement, opener);
    await user.keyboard("{Enter}");
    assert.equal(
      document.activeElement,
      screen.getByRole("heading", { name: regionName }),
    );
    assert.ok(screen.getByText(/не подтверждает работоспособность модели/));
    await user.keyboard("{Escape}");
    assert.equal(screen.queryByRole("region", { name: regionName }), null);
    assert.equal(document.activeElement, opener);
    assert.equal(calls, 0);
    await user.click(opener);
    await user.click(screen.getByRole("button", { name: "Отмена" }));
    assert.equal(calls, 0);
    assert.equal(document.activeElement, opener);
  } finally {
    view.unmount();
  }
});

test("same immutable preview survives prop change, double click and picker delay; exact SHA", async () => {
  const {
    render,
    screen,
    fireEvent,
    userEvent,
    act,
    waitFor,
    SupportCapsulePanel,
  } = await ui();
  let release!: (saved: boolean) => void;
  const pending = new Promise<boolean>((resolve) => {
    release = resolve;
  });
  let calls = 0;
  let received: Blob | undefined;
  const save = async (blob: Blob, name: string) => {
    calls++;
    received = blob;
    assert.equal(name, "snorvox-support.json");
    return pending;
  };
  const view = render(<SupportCapsulePanel platform="macos" onSave={save} />);
  try {
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: openName }));
    const exactPreview = screen.getByLabelText("Содержимое JSON").textContent!;
    assert.equal(JSON.parse(exactPreview).platform, "macos");
    view.rerender(<SupportCapsulePanel platform="windows" onSave={save} />);
    assert.equal(
      screen.getByLabelText("Содержимое JSON").textContent,
      exactPreview,
    );
    const submit = screen.getByRole("button", { name: saveName });
    act(() => {
      fireEvent.click(submit);
      fireEvent.click(submit);
    });
    assert.equal(calls, 1);
    assert.ok(received);
    assert.equal(
      hash(Buffer.from(await received!.arrayBuffer())),
      hash(exactPreview),
    );
    assert.equal(await received!.text(), exactPreview);
    assert.equal(
      (screen.getByRole("button", { name: "Отмена" }) as HTMLButtonElement)
        .disabled,
      true,
    );
    await act(async () => release(false));
    await waitFor(() =>
      assert.ok(screen.getByRole("button", { name: saveName })),
    );
    assert.equal(screen.queryByRole("alert"), null);
  } finally {
    view.unmount();
  }
});

for (const failingOperation of [
  "short-write",
  "close",
  "picker-denied",
] as const) {
  test(`synthetic mobile ${failingOperation} shows neutral partial-file warning without raw exception`, async () => {
    const {
      render,
      screen,
      userEvent,
      SupportCapsulePanel,
      SUPPORT_CAPSULE_SAVE_FAILURE,
    } = await ui();
    let closes = 0;
    const view = render(
      <SupportCapsulePanel
        platform="android"
        onSave={(blob, fileName) =>
          saveMobileBlob(blob, fileName, {
            choose: async () => {
              if (failingOperation === "picker-denied")
                throw new Error("C:\\Users\\PATIENT\\secret.log");
              return "file:///chosen";
            },
            open: async () => ({
              write: async (bytes) =>
                failingOperation === "short-write"
                  ? bytes.length - 1
                  : bytes.length,
              close: async () => {
                closes++;
                if (failingOperation === "close")
                  throw new Error("PRIVATE_TOKEN");
              },
            }),
          })
        }
      />,
    );
    try {
      const user = userEvent.setup();
      await user.click(screen.getByRole("button", { name: openName }));
      await user.click(screen.getByRole("button", { name: saveName }));
      const alert = await screen.findByRole("alert");
      assert.equal(alert.textContent, SUPPORT_CAPSULE_SAVE_FAILURE);
      assert.doesNotMatch(
        document.body.textContent ?? "",
        /PATIENT|PRIVATE_TOKEN|secret\.log|успешно сохранён/i,
      );
      assert.equal(closes, failingOperation === "picker-denied" ? 0 : 1);
    } finally {
      view.unmount();
    }
  });
}

test("real settings component entry point in JSDOM downloads only preview bytes and performs no additional network, IDB or microphone operations", async () => {
  const { render, screen, waitFor, userEvent } = await ui();
  const { default: Home } = await import("../src/app/page");
  const store = await import("../src/lib/recordings");
  await store.saveSettings({
    ...store.DEFAULT_SETTINGS,
    profile: {
      ...store.DEFAULT_SETTINGS.profile,
      setupComplete: true,
      name: "PATIENT-CANARY",
    },
  });
  const view = render(<Home />);
  const captured: Blob[] = [];
  let downloaded: string | undefined;
  let db = 0,
    network = 0,
    mic = 0;
  const oldFetch = globalThis.fetch;
  const oldOpen = indexedDB.open;
  const oldTransaction = IDBDatabase.prototype.transaction;
  const mediaDescriptor = Object.getOwnPropertyDescriptor(
    navigator,
    "mediaDevices",
  );
  const oldCreate = URL.createObjectURL;
  const oldRevoke = URL.revokeObjectURL;
  const oldClick = dom.window.HTMLAnchorElement.prototype.click;
  try {
    await waitFor(() =>
      assert.ok(screen.getByText("Браузер пометил хранилище как постоянное")),
    );
    const user = userEvent.setup();
    // Settings mounts its pre-existing PersonalizationSettings component,
    // which independently reads two local stores before the capsule is used.
    // Await those exact transactions before measuring the capsule's effects.
    // No DB calls after this barrier are excluded from the zero-call assertion.
    let completedPersonalizationReads = 0;
    IDBDatabase.prototype.transaction = function (...args) {
      const tx = oldTransaction.apply(this, args);
      if (this.name === "hrapanet-personalization" && args[1] === "readonly")
        tx.addEventListener("complete", () => completedPersonalizationReads++);
      return tx;
    };
    await user.click(screen.getByRole("button", { name: "Настройки" }));
    const opener = await screen.findByRole("button", { name: openName });
    await screen.findByText(
      /0 из максимум 100 явно размеченных пограничных окон/,
    );
    await waitFor(() => assert.equal(completedPersonalizationReads, 2));
    globalThis.fetch = async () => {
      network++;
      throw new Error("unexpected fetch");
    };
    indexedDB.open = function (...args) {
      db++;
      return oldOpen.apply(this, args);
    };
    IDBDatabase.prototype.transaction = function (...args) {
      db++;
      return oldTransaction.apply(this, args);
    };
    Object.defineProperty(navigator, "mediaDevices", {
      configurable: true,
      value: {
        getUserMedia: async () => {
          mic++;
          throw new Error("unexpected mic");
        },
      },
    });
    URL.createObjectURL = (blob) => {
      assert.ok(blob instanceof Blob);
      captured.push(blob);
      return "blob:https://support.test/capsule";
    };
    URL.revokeObjectURL = () => undefined;
    dom.window.HTMLAnchorElement.prototype.click = function () {
      downloaded = this.download;
    };
    await user.click(opener);
    assert.equal(captured.length, 0);
    const preview = screen.getByLabelText("Содержимое JSON").textContent!;
    assert.doesNotMatch(preview, /PATIENT-CANARY/);
    await user.click(screen.getByRole("button", { name: saveName }));
    await screen.findByText(/Скачивание паспорта версии начато/);
    assert.equal(downloaded, "snorvox-support.json");
    assert.equal(captured.length, 1);
    const created = captured[0];
    assert.equal(created.type, "application/json;charset=utf-8");
    assert.equal(
      hash(Buffer.from(await created!.arrayBuffer())),
      hash(preview),
    );
    assert.equal(await created!.text(), preview);
    assert.deepEqual({ db, network, mic }, { db: 0, network: 0, mic: 0 });
  } finally {
    globalThis.fetch = oldFetch;
    indexedDB.open = oldOpen;
    IDBDatabase.prototype.transaction = oldTransaction;
    if (mediaDescriptor)
      Object.defineProperty(navigator, "mediaDevices", mediaDescriptor);
    else Reflect.deleteProperty(navigator, "mediaDevices");
    URL.createObjectURL = oldCreate;
    URL.revokeObjectURL = oldRevoke;
    dom.window.HTMLAnchorElement.prototype.click = oldClick;
    view.unmount();
  }
});

after(() => dom.window.close());

test("single flight survives leaving settings and reopening while picker is pending", async () => {
  const { render, screen, userEvent, act, SupportCapsulePanel } = await ui();
  const user = userEvent.setup();
  let release!: () => void;
  const pending = new Promise<void>((resolve) => {
    release = resolve;
  });
  let calls = 0;
  const first = render(
    <SupportCapsulePanel
      platform="ios"
      onSave={async () => {
        calls++;
        await pending;
        return true;
      }}
    />,
  );
  await user.click(screen.getByRole("button", { name: openName }));
  await user.click(screen.getByRole("button", { name: saveName }));
  assert.equal(calls, 1);
  first.unmount();
  const second = render(
    <SupportCapsulePanel
      platform="ios"
      onSave={async () => {
        calls++;
        return true;
      }}
    />,
  );
  try {
    await user.click(screen.getByRole("button", { name: openName }));
    await user.click(screen.getByRole("button", { name: saveName }));
    assert.equal(calls, 1);
    await act(async () => release());
    await user.click(screen.getByRole("button", { name: saveName }));
    assert.equal(calls, 2);
  } finally {
    release();
    second.unmount();
  }
});
