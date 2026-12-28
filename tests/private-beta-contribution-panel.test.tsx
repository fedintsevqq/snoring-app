import assert from "node:assert/strict";
import { after, test } from "node:test";
import React from "react";
import { JSDOM } from "jsdom";
import { makeNightWavHeader } from "../src/lib/mobile-night-recorder";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { receivePrivateBetaContribution } from "../scripts/snore-training/receive-private-beta";

const dom = new JSDOM('<!doctype html><html lang="ru"><body></body></html>', {
  pretendToBeVisual: true,
  url: "https://private-beta.test/",
});
Object.assign(globalThis, {
  window: dom.window,
  document: dom.window.document,
  HTMLElement: dom.window.HTMLElement,
  Node: dom.window.Node,
  Event: dom.window.Event,
  MouseEvent: dom.window.MouseEvent,
  getComputedStyle: dom.window.getComputedStyle.bind(dom.window),
  IS_REACT_ACT_ENVIRONMENT: true,
});
Object.defineProperty(globalThis, "navigator", {
  configurable: true,
  value: dom.window.navigator,
});
const revoked: string[] = [];
let urls = 0;
Object.defineProperty(globalThis.URL, "createObjectURL", {
  configurable: true,
  value: () => `blob:synthetic-${++urls}`,
});
Object.defineProperty(globalThis.URL, "revokeObjectURL", {
  configurable: true,
  value: (url: string) => revoked.push(url),
});
dom.window.HTMLMediaElement.prototype.pause = function () {};
dom.window.HTMLMediaElement.prototype.load = function () {};
after(() => dom.window.close());
const night = {
  id: "native-night-panel-synthetic",
  status: "ready" as const,
  mimeType: "audio/wav",
  size: 44 + 32000 * 20,
  duration: 20,
};
const clip = new Blob(
  [makeNightWavHeader(32000 * 5), new Uint8Array(32000 * 5).fill(17)],
  { type: "audio/wav" },
);
async function ui() {
  const [testing, { default: userEvent }, { PrivateBetaContributionPanel }] =
    await Promise.all([
      import("@testing-library/react"),
      import("@testing-library/user-event"),
      import("../src/components/PrivateBetaContributionPanel"),
    ]);
  return { ...testing, userEvent, PrivateBetaContributionPanel };
}

test("no auto read or export: review, label and all fresh consent required; save displays key only locally", async () => {
  const { render, screen, userEvent, fireEvent, PrivateBetaContributionPanel } =
    await ui();
  const user = userEvent.setup();
  let reads = 0,
    saves = 0;
  let saved: Blob | undefined;
  const view = render(
    <PrivateBetaContributionPanel
      night={night}
      readClip={async (_row, start, duration) => {
        reads++;
        assert.equal(start, 0);
        assert.equal(duration, 5);
        return clip;
      }}
      saveContribution={async (blob, name) => {
        saves++;
        saved = blob;
        assert.match(name, /\.xrc$/);
        return "saved";
      }}
    />,
  );
  try {
    assert.equal(reads, 0);
    assert.equal(saves, 0);
    await user.click(screen.getByText("Добровольная приватная бета"));
    const exportButton = screen.getByRole("button", {
      name: "Сохранить защищённый архив",
    });
    assert.equal((exportButton as HTMLButtonElement).disabled, true);
    await user.click(
      screen.getByRole("button", {
        name: "Подготовить фрагмент для прослушивания",
      }),
    );
    const player = await screen.findByLabelText(
      "Прослушать выбранный фрагмент",
    );
    assert.equal(reads, 1);
    assert.equal(saves, 0);
    fireEvent.ended(player);
    await user.selectOptions(
      screen.getByLabelText("Метка выбранного фрагмента"),
      "snore",
    );
    for (const checkbox of screen.getAllByRole("checkbox"))
      await user.click(checkbox);
    assert.equal((exportButton as HTMLButtonElement).disabled, false);
    await user.click(exportButton);
    await screen.findByText(/Защищённый архив сохранён/);
    const key = screen.getByLabelText("Одноразовый ключ").textContent;
    assert.match(key ?? "", /^[a-f0-9]{64}$/);
    assert.equal(saves, 1);
    assert.ok(saved && saved.size > 0);
    assert.doesNotMatch(
      JSON.stringify(dom.window.localStorage),
      new RegExp(key!),
    );
    assert.equal(screen.queryByText(/Получено и проверено/), null);
    await user.click(screen.getByRole("button", { name: "Скрыть ключ" }));
    assert.equal(screen.queryByLabelText("Одноразовый ключ"), null);
  } finally {
    view.unmount();
  }
});
test("changing selection clears preview and consent, canceled save never displays key or delivery confirmation", async () => {
  const { render, screen, userEvent, fireEvent, PrivateBetaContributionPanel } =
    await ui();
  const user = userEvent.setup();
  let saves = 0;
  const view = render(
    <PrivateBetaContributionPanel
      night={night}
      readClip={async () => clip}
      saveContribution={async () => {
        saves++;
        return "cancelled";
      }}
    />,
  );
  try {
    await user.click(screen.getByText("Добровольная приватная бета"));
    const prepare = screen.getByRole("button", {
      name: "Подготовить фрагмент для прослушивания",
    });
    await user.click(prepare);
    fireEvent.ended(
      await screen.findByLabelText("Прослушать выбранный фрагмент"),
    );
    await user.selectOptions(
      screen.getByLabelText("Метка выбранного фрагмента"),
      "uncertain",
    );
    for (const checkbox of screen.getAllByRole("checkbox"))
      await user.click(checkbox);
    const start = screen.getByLabelText("Начало фрагмента, секунды");
    fireEvent.change(start, { target: { value: "1" } });
    assert.equal(
      screen.queryByLabelText("Прослушать выбранный фрагмент"),
      null,
    );
    assert.ok(
      screen
        .getAllByRole("checkbox")
        .every((box) => !(box as HTMLInputElement).checked),
    );
    assert.equal(
      (
        screen.getByRole("button", {
          name: "Сохранить защищённый архив",
        }) as HTMLButtonElement
      ).disabled,
      true,
    );
    await user.click(prepare);
    fireEvent.ended(
      await screen.findByLabelText("Прослушать выбранный фрагмент"),
    );
    await user.selectOptions(
      screen.getByLabelText("Метка выбранного фрагмента"),
      "uncertain",
    );
    for (const checkbox of screen.getAllByRole("checkbox"))
      await user.click(checkbox);
    await user.click(
      screen.getByRole("button", { name: "Сохранить защищённый архив" }),
    );
    await screen.findByText(/Сохранение отменено/);
    assert.equal(saves, 1);
    assert.equal(screen.queryByLabelText("Одноразовый ключ"), null);
    assert.equal(screen.queryByText(/Получено и проверено/), null);
    assert.ok(revoked.length >= 1);
  } finally {
    view.unmount();
  }
});
test("non-native or interrupted audio cannot be selected by this panel", async () => {
  const { render, PrivateBetaContributionPanel } = await ui();
  for (const candidate of [
    { ...night, id: "browser-night" },
    { ...night, status: "interrupted" as const },
  ]) {
    const view = render(
      <PrivateBetaContributionPanel
        night={candidate}
        readClip={async () => assert.fail("no reads")}
        saveContribution={async () => assert.fail("no saves")}
      />,
    );
    assert.equal(view.container.textContent, "");
    view.unmount();
  }
});

test("browser download is not delivery; manually selected real synthetic receipt verifies only exact package", async () => {
  const { render, screen, userEvent, fireEvent, PrivateBetaContributionPanel } =
    await ui();
  const user = userEvent.setup();
  let saved: Blob | undefined;
  const inbox = await mkdtemp(join(tmpdir(), "private-beta-ui-receipt-"));
  const view = render(
    <PrivateBetaContributionPanel
      night={night}
      readClip={async () => clip}
      saveContribution={async (blob) => {
        saved = blob;
        return "download-requested";
      }}
    />,
  );
  try {
    await user.click(screen.getByText("Добровольная приватная бета"));
    await user.click(
      screen.getByRole("button", {
        name: "Подготовить фрагмент для прослушивания",
      }),
    );
    fireEvent.ended(
      await screen.findByLabelText("Прослушать выбранный фрагмент"),
    );
    await user.selectOptions(
      screen.getByLabelText("Метка выбранного фрагмента"),
      "other",
    );
    for (const checkbox of screen.getAllByRole("checkbox"))
      await user.click(checkbox);
    await user.click(
      screen.getByRole("button", { name: "Сохранить защищённый архив" }),
    );
    await screen.findByText(/Скачивание защищённого архива запрошено/);
    const key = screen.getByLabelText("Одноразовый ключ").textContent!;
    assert.equal(screen.queryByText(/Получено и проверено/), null);
    const receipt = await receivePrivateBetaContribution(
      inbox,
      new Uint8Array(await saved!.arrayBuffer()),
      key,
    );
    const input = screen.getByLabelText(
      "Проверить полученную квитанцию (JSON)",
    );
    const file = new File([JSON.stringify(receipt)], "receipt.json", {
      type: "application/json",
    });
    fireEvent.change(input, { target: { files: [file] } });
    await screen.findByText(/Получено и проверено/);
    const wrong = new File(
      [JSON.stringify({ ...receipt, envelopeSha256: "0".repeat(64) })],
      "receipt.json",
      { type: "application/json" },
    );
    fireEvent.change(input, { target: { files: [wrong] } });
    await screen.findByText(/Получение не подтверждено/);
    assert.equal(screen.queryByText(/Получено и проверено/), null);
  } finally {
    view.unmount();
    await rm(inbox, { recursive: true, force: true });
  }
});

async function reviewSyntheticClip() {
  const { screen, userEvent, fireEvent } = await ui();
  const user = userEvent.setup();
  await user.click(screen.getByText("Добровольная приватная бета"));
  await user.click(
    screen.getByRole("button", {
      name: "Подготовить фрагмент для прослушивания",
    }),
  );
  fireEvent.ended(
    await screen.findByLabelText("Прослушать выбранный фрагмент"),
  );
  await user.selectOptions(
    screen.getByLabelText("Метка выбранного фрагмента"),
    "other",
  );
  for (const checkbox of screen.getAllByRole("checkbox"))
    await user.click(checkbox);
  return { user, screen, fireEvent };
}

test("BFCache pagehide/pageshow invalidates reviewed clip and all prior consent", async () => {
  const { render, PrivateBetaContributionPanel } = await ui();
  let saves = 0;
  const view = render(
    <PrivateBetaContributionPanel
      night={night}
      readClip={async () => clip}
      saveContribution={async () => {
        saves++;
        return "saved";
      }}
    />,
  );
  try {
    const { screen, fireEvent } = await reviewSyntheticClip();
    const button = screen.getByRole("button", {
      name: "Сохранить защищённый архив",
    }) as HTMLButtonElement;
    assert.equal(button.disabled, false);
    const oldUrl = screen
      .getByLabelText("Прослушать выбранный фрагмент")
      .getAttribute("src")!;
    fireEvent(
      dom.window,
      new dom.window.PageTransitionEvent("pagehide", { persisted: true }),
    );
    assert.ok(
      !screen.queryByLabelText("Прослушать выбранный фрагмент"),
      "Preview must be gone before pagehide returns",
    );
    assert.ok(revoked.includes(oldUrl));
    fireEvent(
      dom.window,
      new dom.window.PageTransitionEvent("pageshow", { persisted: true }),
    );
    assert.ok(
      !screen.queryByLabelText("Прослушать выбранный фрагмент"),
      "Stale clip remains after page lifecycle",
    );
    assert.ok(revoked.includes(oldUrl));
    assert.equal(
      (screen.getByLabelText("Метка выбранного фрагмента") as HTMLSelectElement)
        .value,
      "",
    );
    assert.ok(
      screen
        .getAllByRole("checkbox")
        .every((box) => !(box as HTMLInputElement).checked),
    );
    assert.equal(button.disabled, true);
    assert.equal(saves, 0);
  } finally {
    view.unmount();
  }
});

test("BFCache pagehide/pageshow erases shown key but retains nonsecret receipt identity", async () => {
  const { render, PrivateBetaContributionPanel } = await ui();
  let saves = 0;
  const view = render(
    <PrivateBetaContributionPanel
      night={night}
      readClip={async () => clip}
      saveContribution={async () => {
        saves++;
        return "saved";
      }}
    />,
  );
  try {
    const { screen, user, fireEvent } = await reviewSyntheticClip();
    await user.click(
      screen.getByRole("button", { name: "Сохранить защищённый архив" }),
    );
    const key = (await screen.findByLabelText("Одноразовый ключ")).textContent!;
    assert.match(key, /^[a-f0-9]{64}$/);
    fireEvent(
      dom.window,
      new dom.window.PageTransitionEvent("pagehide", { persisted: true }),
    );
    assert.ok(
      !screen.queryByLabelText("Одноразовый ключ"),
      "Key must be gone before pagehide returns",
    );
    fireEvent(
      dom.window,
      new dom.window.PageTransitionEvent("pageshow", { persisted: true }),
    );
    assert.ok(
      !screen.queryByLabelText("Одноразовый ключ"),
      "Secret remains after page lifecycle",
    );
    assert.ok(screen.getByText(/ID пакета:/));
    assert.ok(screen.getByLabelText("Проверить полученную квитанцию (JSON)"));
    assert.doesNotMatch(view.container.textContent ?? "", new RegExp(key));
    assert.equal(saves, 1);
  } finally {
    view.unmount();
  }
});

test("leaving during an encrypted save never resurrects key, review or consent on late completion", async () => {
  const { render, waitFor, act, PrivateBetaContributionPanel } = await ui();
  let finishSave: ((result: "saved") => void) | undefined;
  const view = render(
    <PrivateBetaContributionPanel
      night={night}
      readClip={async () => clip}
      saveContribution={() =>
        new Promise<"saved">((resolve) => {
          finishSave = resolve;
        })
      }
    />,
  );
  try {
    const { screen, user, fireEvent } = await reviewSyntheticClip();
    await user.click(
      screen.getByRole("button", { name: "Сохранить защищённый архив" }),
    );
    await waitFor(() => assert.ok(finishSave));
    fireEvent(
      dom.window,
      new dom.window.PageTransitionEvent("pagehide", { persisted: true }),
    );
    fireEvent(
      dom.window,
      new dom.window.PageTransitionEvent("pageshow", { persisted: true }),
    );
    await act(async () => finishSave!("saved"));
    await waitFor(() =>
      assert.equal(screen.queryByText(/Локальная операция выполняется/), null),
    );
    assert.ok(
      !screen.queryByLabelText("Одноразовый ключ"),
      "Secret remains after page lifecycle",
    );
    assert.ok(
      !screen.queryByLabelText("Прослушать выбранный фрагмент"),
      "Stale clip remains after page lifecycle",
    );
    assert.ok(
      screen
        .getAllByRole("checkbox")
        .every((box) => !(box as HTMLInputElement).checked),
    );
    assert.equal(
      (
        screen.getByRole("button", {
          name: "Сохранить защищённый архив",
        }) as HTMLButtonElement
      ).disabled,
      true,
    );
    assert.equal(screen.queryByText(/Получено и проверено/), null);
  } finally {
    view.unmount();
  }
});

test("ordinary visibility-only native save dialog does not invalidate explicit consent or lose new key", async () => {
  const { render, waitFor, act, PrivateBetaContributionPanel } = await ui();
  let finishSave: ((result: "saved") => void) | undefined;
  const descriptor = Object.getOwnPropertyDescriptor(
    dom.window.document,
    "visibilityState",
  );
  const view = render(
    <PrivateBetaContributionPanel
      night={night}
      readClip={async () => clip}
      saveContribution={() =>
        new Promise<"saved">((resolve) => {
          finishSave = resolve;
        })
      }
    />,
  );
  try {
    const { user, screen, fireEvent } = await reviewSyntheticClip();
    await user.click(
      screen.getByRole("button", { name: "Сохранить защищённый архив" }),
    );
    await waitFor(() => assert.ok(finishSave));
    Object.defineProperty(dom.window.document, "visibilityState", {
      configurable: true,
      value: "hidden",
    });
    fireEvent(dom.window.document, new dom.window.Event("visibilitychange"));
    Object.defineProperty(dom.window.document, "visibilityState", {
      configurable: true,
      value: "visible",
    });
    fireEvent(dom.window.document, new dom.window.Event("visibilitychange"));
    await act(async () => finishSave!("saved"));
    const key = await screen.findByLabelText("Одноразовый ключ");
    assert.match(key.textContent ?? "", /^[a-f0-9]{64}$/);
    assert.ok(screen.getByText(/Защищённый архив сохранён/));
  } finally {
    view.unmount();
    if (descriptor)
      Object.defineProperty(dom.window.document, "visibilityState", descriptor);
    else Reflect.deleteProperty(dom.window.document, "visibilityState");
  }
});

test("persisted pageshow is a second fail-closed guard even without observed pagehide", async () => {
  const { render, PrivateBetaContributionPanel } = await ui();
  const view = render(
    <PrivateBetaContributionPanel
      night={night}
      readClip={async () => clip}
      saveContribution={async () => assert.fail("No save during restoration")}
    />,
  );
  try {
    const { screen, fireEvent } = await reviewSyntheticClip();
    fireEvent(
      dom.window,
      new dom.window.PageTransitionEvent("pageshow", { persisted: false }),
    );
    assert.ok(screen.queryByLabelText("Прослушать выбранный фрагмент"));
    fireEvent(
      dom.window,
      new dom.window.PageTransitionEvent("pageshow", { persisted: true }),
    );
    assert.ok(!screen.queryByLabelText("Прослушать выбранный фрагмент"));
    assert.ok(
      screen
        .getAllByRole("checkbox")
        .every((box) => !(box as HTMLInputElement).checked),
    );
  } finally {
    view.unmount();
  }
});
