import assert from "node:assert/strict";
import { after, test } from "node:test";
import React from "react";
import { JSDOM } from "jsdom";

const dom = new JSDOM(
  '<!doctype html><html lang="ru"><head></head><body></body></html>',
  { pretendToBeVisual: true, url: "https://bedtime.test/" },
);
Object.assign(globalThis, {
  window: dom.window,
  document: dom.window.document,
  HTMLElement: dom.window.HTMLElement,
  Node: dom.window.Node,
  Event: dom.window.Event,
  getComputedStyle: dom.window.getComputedStyle.bind(dom.window),
  requestAnimationFrame: dom.window.requestAnimationFrame.bind(dom.window),
  cancelAnimationFrame: dom.window.cancelAnimationFrame.bind(dom.window),
  IS_REACT_ACT_ENVIRONMENT: true,
});
Object.defineProperty(globalThis, "navigator", {
  configurable: true,
  value: dom.window.navigator,
});

test("bedtime scene stays inactive when microphone recording fails to start", async () => {
  const { render, screen } = await import("@testing-library/react");
  const userEvent = (await import("@testing-library/user-event")).default;
  const { BedtimeScene } = await import("../src/app/sleep-tools");
  let startCalls = 0;
  const view = render(
    <BedtimeScene
      onClose={() => undefined}
      onStartRecording={async () => {
        startCalls += 1;
        return false;
      }}
    />,
  );
  try {
    await userEvent
      .setup()
      .click(
        screen.getByRole("button", { name: "Начать запись и тихую сцену" }),
      );
    assert.equal(startCalls, 1);
    assert.ok(
      await screen.findByRole("button", {
        name: "Начать запись и тихую сцену",
      }),
      "the scene should return to its start controls rather than showing the active-night state",
    );
    assert.ok(
      screen.getByText(
        "Запись не началась. Исправьте проблему и попробуйте снова.",
      ),
    );
  } finally {
    view.unmount();
  }
});

test("bedtime scene prevents a second recording start while the first is pending", async () => {
  const { act, fireEvent, render, screen } =
    await import("@testing-library/react");
  const { BedtimeScene } = await import("../src/app/sleep-tools");
  let resolveStart!: (started: boolean) => void;
  const startPromise = new Promise<boolean>((resolve) => {
    resolveStart = resolve;
  });
  let startCalls = 0;
  const view = render(
    <BedtimeScene
      onClose={() => undefined}
      onStartRecording={() => {
        startCalls += 1;
        return startPromise;
      }}
    />,
  );
  try {
    const beginButton = screen.getByRole("button", {
      name: "Начать запись и тихую сцену",
    });
    act(() => {
      fireEvent.click(beginButton);
      fireEvent.click(beginButton);
    });
    await screen.findByText(
      "Подготавливаем запись. Дождитесь завершения подготовки.",
    );
    assert.equal(startCalls, 1, "one bedtime start must request one recording");
    await act(async () => {
      resolveStart(true);
      await startPromise;
    });
  } finally {
    view.unmount();
  }
});

test("bedtime scene cannot close while an uncancellable recording start is pending", async () => {
  const { act, render, screen } = await import("@testing-library/react");
  const userEvent = (await import("@testing-library/user-event")).default;
  const { BedtimeScene } = await import("../src/app/sleep-tools");
  let resolveStart!: (started: boolean) => void;
  const startPromise = new Promise<boolean>((resolve) => {
    resolveStart = resolve;
  });
  let closeCalls = 0;
  const view = render(
    <BedtimeScene
      onClose={() => closeCalls++}
      onStartRecording={() => startPromise}
    />,
  );
  try {
    const user = userEvent.setup();
    await user.click(
      screen.getByRole("button", { name: "Начать запись и тихую сцену" }),
    );
    const closeButton = screen.getByRole("button", { name: "Закрыть" });
    assert.equal(closeButton.hasAttribute("disabled"), true);
    await user.keyboard("{Escape}");
    assert.equal(
      closeCalls,
      0,
      "Escape must not hide a pending recording start",
    );
    assert.ok(
      screen.getByText(
        "Подготавливаем запись. Дождитесь завершения подготовки.",
      ),
    );

    await act(async () => {
      resolveStart(true);
      await startPromise;
    });
    assert.equal(closeButton.hasAttribute("disabled"), false);
    assert.ok(
      screen.getByText(
        "Запись началась. Не удалось удержать экран активным; проверьте настройки энергосбережения.",
      ),
    );
    await user.click(closeButton);
    assert.equal(closeCalls, 1);
  } finally {
    view.unmount();
  }
});

after(() => dom.window.close());

test("native bedtime display lock is released; failed IPC falls back to browser wake lock", async () => {
  const { render, screen, waitFor } = await import("@testing-library/react");
  const userEvent = (await import("@testing-library/user-event")).default;
  const { BedtimeScene } = await import("../src/app/sleep-tools");
  for (const nativeFails of [false, true]) {
    const calls: string[] = [];
    let screenRequests = 0,
      screenReleases = 0;
    const sentinel = new dom.window.EventTarget();
    Object.defineProperty(sentinel, "release", {
      value: async () => {
        screenReleases++;
      },
    });
    Object.defineProperty(globalThis, "isTauri", {
      configurable: true,
      value: true,
    });
    Object.defineProperty(dom.window, "__TAURI_INTERNALS__", {
      configurable: true,
      value: {
        invoke: async (command: string) => {
          calls.push(command);
          if (nativeFails && command === "prevent_display_sleep")
            throw new Error("native unavailable");
          return null;
        },
      },
    });
    Object.defineProperty(dom.window.navigator, "wakeLock", {
      configurable: true,
      value: {
        request: async (kind: string) => {
          assert.equal(kind, "screen");
          screenRequests++;
          return sentinel;
        },
      },
    });
    const view = render(
      <BedtimeScene
        onClose={() => undefined}
        onStartRecording={async () => true}
      />,
    );
    try {
      await userEvent
        .setup()
        .click(
          screen.getByRole("button", { name: "Начать запись и тихую сцену" }),
        );
      await screen.findByText(
        "Запись началась. Экран приглушится через выбранное время.",
      );
      assert.deepEqual(calls, ["prevent_display_sleep"]);
      assert.equal(screenRequests, nativeFails ? 1 : 0);
      view.unmount();
      await waitFor(() =>
        assert.equal(
          nativeFails
            ? screenReleases
            : calls.filter((c) => c === "allow_display_sleep").length,
          1,
        ),
      );
    } finally {
      view.unmount();
      Reflect.deleteProperty(globalThis, "isTauri");
      Reflect.deleteProperty(dom.window, "__TAURI_INTERNALS__");
      Reflect.deleteProperty(dom.window.navigator, "wakeLock");
    }
  }
});

test("quiet scene Aurora radio groups select animation and duration without starting recording", async () => {
  const { render, screen, within } = await import("@testing-library/react");
  const user = (await import("@testing-library/user-event")).default.setup();
  const { BedtimeScene } = await import("../src/app/sleep-tools");
  let starts = 0;
  const view = render(
    <BedtimeScene
      onClose={() => undefined}
      onStartRecording={async () => {
        starts++;
        return false;
      }}
    />,
  );
  try {
    const dialog = screen.getByRole("dialog", { name: "Пора замедлиться" });
    assert.ok(!dialog.querySelector("select"));
    const animation = within(dialog).getByRole("radiogroup", {
      name: "Вид расслабляющей анимации",
    });
    const duration = within(dialog).getByRole("radiogroup", {
      name: "Время спокойной сцены",
    });
    assert.equal(
      (
        within(animation).getByRole("radio", {
          checked: true,
        }) as HTMLInputElement
      ).value,
      "aurora",
    );
    assert.equal(
      (
        within(duration).getByRole("radio", {
          checked: true,
        }) as HTMLInputElement
      ).value,
      "20",
    );
    await user.click(
      within(animation).getByRole("radio", { name: "Тихий океан" }),
    );
    assert.ok(dialog.classList.contains("scene-ocean"));
    const ten = within(duration).getByRole("radio", {
      name: "10 минут",
    }) as HTMLInputElement;
    await user.click(ten);
    assert.equal(ten.checked, true);
    await user.keyboard("{ArrowRight}");
    assert.equal(
      (
        within(duration).getByRole("radio", {
          checked: true,
        }) as HTMLInputElement
      ).value,
      "20",
    );
    assert.equal(starts, 0);
  } finally {
    view.unmount();
  }
});
