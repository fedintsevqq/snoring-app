import assert from "node:assert/strict";
import { after, afterEach, before, beforeEach, test } from "node:test";
import React from "react";
import { JSDOM } from "jsdom";
import { indexedDB, IDBKeyRange } from "fake-indexeddb";
import type { Recording } from "../src/lib/recordings";
import type { HealthDeviceProvider } from "../src/lib/health-device-sync";

const dom = new JSDOM("<html lang='ru'><body></body></html>", {
  url: "https://health-qa.invalid",
  pretendToBeVisual: true,
});
Object.assign(globalThis, {
  window: dom.window,
  document: dom.window.document,
  HTMLElement: dom.window.HTMLElement,
  Node: dom.window.Node,
  Event: dom.window.Event,
  MouseEvent: dom.window.MouseEvent,
  indexedDB,
  IDBKeyRange,
  IS_REACT_ACT_ENVIRONMENT: true,
});
Object.defineProperty(globalThis, "navigator", {
  configurable: true,
  value: dom.window.navigator,
});
let ui: typeof import("@testing-library/react");
let HealthDeviceSync: typeof import("../src/components/HealthDeviceSync").HealthDeviceSync;
let storage: typeof import("../src/lib/recordings");
before(async () => {
  ui = await import("@testing-library/react");
  ({ HealthDeviceSync } = await import("../src/components/HealthDeviceSync"));
  storage = await import("../src/lib/recordings");
});
const reset = () =>
  new Promise<void>((resolve, reject) => {
    const req = indexedDB.deleteDatabase("hrapnet-local");
    req.onsuccess = () => resolve();
    req.onerror = () => reject(req.error);
    req.onblocked = () => reject(new Error("blocked"));
  });
beforeEach(reset);
afterEach(async () => {
  ui.cleanup();
  await reset();
});
after(() => dom.window.close());
const night: Recording = {
  id: "ui-health",
  startedAt: 1700000000000,
  endedAt: 1700000060000,
  duration: 60,
  size: 0,
  status: "ready",
  mimeType: "audio/wav",
  samples: [],
};
const response = {
  state: "available",
  truncated: false,
  failedKinds: [],
  samples: [
    {
      kind: "heartRate",
      value: 61,
      startMs: night.startedAt,
      endMs: night.startedAt,
      source: "apple-health",
      origin: "watch",
    },
  ],
};

test("native provider checks availability only, explicit read previews, separate save persists once", async () => {
  await storage.createRecording(night);
  let readCalls = 0,
    saves = 0;
  const provider: HealthDeviceProvider = {
    source: "apple-health",
    availability: async () => "available",
    read: async (w, extra) => {
      readCalls++;
      assert.equal(w.startMs, night.startedAt);
      assert.equal(extra, false);
      return response;
    },
  };
  ui.render(
    <HealthDeviceSync
      night={night}
      provider={provider}
      onSaved={() => {
        saves++;
      }}
    />,
  );
  const button = await ui.screen.findByRole("button", {
    name: "Прочитать данные за эту ночь",
  });
  assert.equal(readCalls, 0);
  ui.fireEvent.click(button);
  await ui.screen.findByText("Предпросмотр · ещё не сохранено");
  assert.deepEqual(await storage.getHealthDeviceImports(night), []);
  assert.equal(readCalls, 1);
  ui.fireEvent.click(
    ui.screen.getByRole("button", { name: "Сохранить наблюдения" }),
  );
  await ui.screen.findByText("Наблюдения сохранены только на этом устройстве.");
  assert.equal(
    (await storage.getHealthDeviceImports(night))[0].samples.length,
    1,
  );
  assert.equal(saves, 1);
});

test("cancel pending native read discards late result and blocks overlap", async () => {
  await storage.createRecording(night);
  let complete: (r: unknown) => void = () => {};
  let readCalls = 0;
  const provider: HealthDeviceProvider = {
    source: "apple-health",
    availability: async () => "available",
    read: async () => {
      readCalls++;
      return new Promise((resolve) => {
        complete = resolve;
      });
    },
  };
  ui.render(<HealthDeviceSync night={night} provider={provider} />);
  const read = (await ui.screen.findByRole("button", {
    name: "Прочитать данные за эту ночь",
  })) as HTMLButtonElement;
  ui.fireEvent.click(read);
  await ui.waitFor(() => assert.equal(readCalls, 1));
  ui.fireEvent.click(
    ui.screen.getByRole("button", { name: "Отменить импорт" }),
  );
  assert.ok(read.disabled);
  ui.fireEvent.click(read);
  assert.equal(readCalls, 1);
  await ui.act(async () => complete(response));
  await ui.waitFor(() => assert.equal(read.disabled, false));
  assert.ok(ui.screen.queryByText("Предпросмотр · ещё не сохранено") === null);
  assert.deepEqual(await storage.getHealthDeviceImports(night), []);
});

test("closing the panel while native read is pending cannot persist or reopen preview", async () => {
  await storage.createRecording(night);
  let complete: (r: unknown) => void = () => {};
  let calls = 0;
  const provider: HealthDeviceProvider = {
    source: "apple-health",
    availability: async () => "available",
    read: async () => {
      calls++;
      return new Promise((resolve) => {
        complete = resolve;
      });
    },
  };
  const view = ui.render(
    <HealthDeviceSync night={night} provider={provider} />,
  );
  ui.fireEvent.click(
    await ui.screen.findByRole("button", {
      name: "Прочитать данные за эту ночь",
    }),
  );
  await ui.waitFor(() => assert.equal(calls, 1));
  view.unmount();
  await ui.act(async () => complete(response));
  assert.deepEqual(await storage.getHealthDeviceImports(night), []);
  assert.ok(ui.screen.queryByText("Предпросмотр · ещё не сохранено") === null);
});

test("web fallback is invisible, unsupported native status does not request health data", async () => {
  await storage.createRecording(night);
  let calls = 0;
  const provider: HealthDeviceProvider = {
    source: "health-connect",
    availability: async () => "unavailable",
    read: async () => {
      calls++;
      return response;
    },
  };
  const v = ui.render(<HealthDeviceSync night={night} provider={null} />);
  assert.equal(
    ui.screen.queryByRole("region", { name: "Данные здоровья с устройства" }),
    null,
  );
  v.rerender(<HealthDeviceSync night={night} provider={provider} />);
  await ui.screen.findByText(/Автоматический импорт недоступен/);
  assert.equal(
    ui.screen.queryByRole("button", { name: "Прочитать данные за эту ночь" }),
    null,
  );
  assert.equal(calls, 0);
});

test("saved source has explicit two-step local remove, cancel preserves data", async () => {
  await storage.createRecording(night);
  const provider: HealthDeviceProvider = {
    source: "apple-health",
    availability: async () => "available",
    read: async () => response,
  };
  const removed: string[] = [];
  ui.render(
    <HealthDeviceSync
      night={night}
      provider={provider}
      onRemoved={(source) => {
        removed.push(source);
      }}
    />,
  );
  ui.fireEvent.click(
    await ui.screen.findByRole("button", {
      name: "Прочитать данные за эту ночь",
    }),
  );
  await ui.screen.findByText("Предпросмотр · ещё не сохранено");
  ui.fireEvent.click(
    ui.screen.getByRole("button", { name: "Сохранить наблюдения" }),
  );
  await ui.screen.findByText("Наблюдения сохранены только на этом устройстве.");
  ui.fireEvent.click(
    ui.screen.getByRole("button", {
      name: "Удалить наблюдения этого источника",
    }),
  );
  assert.equal((await storage.getHealthDeviceImports(night)).length, 1);
  ui.fireEvent.click(
    ui.screen.getByRole("button", { name: "Отмена удаления" }),
  );
  assert.equal((await storage.getHealthDeviceImports(night)).length, 1);
  ui.fireEvent.click(
    ui.screen.getByRole("button", {
      name: "Удалить наблюдения этого источника",
    }),
  );
  ui.fireEvent.click(
    ui.screen.getByRole("button", { name: "Удалить локальную копию" }),
  );
  await ui.screen.findByText("Локальные наблюдения этого источника удалены.");
  assert.deepEqual(await storage.getHealthDeviceImports(night), []);
  assert.deepEqual(removed, ["apple-health"]);
  assert.ok(await storage.getRecording(night.id));
});

function setVisibility(state: "visible" | "hidden") {
  Object.defineProperty(document, "visibilityState", {
    configurable: true,
    value: state,
  });
  document.dispatchEvent(new Event("visibilitychange"));
}

const immediateProvider: HealthDeviceProvider = {
  source: "apple-health",
  availability: async () => "available",
  read: async () => response,
};

for (const lifecycle of ["visibilitychange", "pagehide"] as const) {
  test(`${lifecycle} discards raw preview and requires a fresh read`, async () => {
    await storage.createRecording(night);
    ui.render(<HealthDeviceSync night={night} provider={immediateProvider} />);
    try {
      ui.fireEvent.click(
        await ui.screen.findByRole("button", {
          name: "Прочитать данные за эту ночь",
        }),
      );
      await ui.screen.findByText("Предпросмотр · ещё не сохранено");
      await ui.act(async () => {
        if (lifecycle === "visibilitychange") setVisibility("hidden");
        else dom.window.dispatchEvent(new Event("pagehide"));
      });
      assert.ok(
        ui.screen.queryByText("Предпросмотр · ещё не сохранено") === null,
      );
      assert.deepEqual(await storage.getHealthDeviceImports(night), []);
      await ui.act(async () => {
        setVisibility("visible");
        dom.window.dispatchEvent(new Event("pageshow"));
      });
      assert.ok(
        ui.screen.queryByRole("button", { name: "Сохранить наблюдения" }) ===
          null,
      );
      ui.fireEvent.click(
        await ui.screen.findByRole("button", {
          name: "Прочитать данные за эту ночь",
        }),
      );
      await ui.screen.findByText("Предпросмотр · ещё не сохранено");
    } finally {
      await ui.act(async () => setVisibility("visible"));
    }
  });
}

for (const returnBeforeResult of [false, true]) {
  test(`permission sheet: native result ${returnBeforeResult ? "after visible return may preview" : "while hidden is discarded"}`, async () => {
    await storage.createRecording(night);
    let complete: (result: unknown) => void = () => {};
    let calls = 0;
    const provider: HealthDeviceProvider = {
      ...immediateProvider,
      read: async () => {
        calls++;
        return new Promise((resolve) => {
          complete = resolve;
        });
      },
    };
    ui.render(<HealthDeviceSync night={night} provider={provider} />);
    try {
      ui.fireEvent.click(
        await ui.screen.findByRole("button", {
          name: "Прочитать данные за эту ночь",
        }),
      );
      await ui.waitFor(() => assert.equal(calls, 1));
      await ui.act(async () => setVisibility("hidden"));
      if (returnBeforeResult)
        await ui.act(async () => setVisibility("visible"));
      await ui.act(async () => complete(response));
      if (returnBeforeResult)
        await ui.screen.findByText("Предпросмотр · ещё не сохранено");
      else {
        await ui.act(async () => setVisibility("visible"));
        assert.ok(
          ui.screen.queryByText("Предпросмотр · ещё не сохранено") === null,
        );
      }
      assert.deepEqual(await storage.getHealthDeviceImports(night), []);
    } finally {
      await ui.act(async () => setVisibility("visible"));
    }
  });
}

test("hide while save is pending aborts storage and clears preview", async () => {
  await storage.createRecording(night);
  let callbacks = 0;
  ui.render(
    <HealthDeviceSync
      night={night}
      provider={immediateProvider}
      onSaved={() => {
        callbacks++;
      }}
    />,
  );
  try {
    ui.fireEvent.click(
      await ui.screen.findByRole("button", {
        name: "Прочитать данные за эту ночь",
      }),
    );
    await ui.screen.findByText("Предпросмотр · ещё не сохранено");
    await ui.act(async () => {
      ui.fireEvent.click(
        ui.screen.getByRole("button", { name: "Сохранить наблюдения" }),
      );
      setVisibility("hidden");
    });
    await ui.act(async () => setVisibility("visible"));
    await ui.waitFor(() =>
      assert.equal(
        (
          ui.screen.getByRole("button", {
            name: "Прочитать данные за эту ночь",
          }) as HTMLButtonElement
        ).disabled,
        false,
      ),
    );
    assert.deepEqual(await storage.getHealthDeviceImports(night), []);
    assert.equal(callbacks, 0);
    assert.ok(
      ui.screen.queryByText("Предпросмотр · ещё не сохранено") === null,
    );
  } finally {
    await ui.act(async () => setVisibility("visible"));
  }
});

test("pagehide aborts pending local deletion and clears confirmation", async () => {
  await storage.createRecording(night);
  let callbacks = 0;
  ui.render(
    <HealthDeviceSync
      night={night}
      provider={immediateProvider}
      onRemoved={() => {
        callbacks++;
      }}
    />,
  );
  ui.fireEvent.click(
    await ui.screen.findByRole("button", {
      name: "Прочитать данные за эту ночь",
    }),
  );
  await ui.screen.findByText("Предпросмотр · ещё не сохранено");
  ui.fireEvent.click(
    ui.screen.getByRole("button", { name: "Сохранить наблюдения" }),
  );
  await ui.screen.findByText("Наблюдения сохранены только на этом устройстве.");
  ui.fireEvent.click(
    ui.screen.getByRole("button", {
      name: "Удалить наблюдения этого источника",
    }),
  );
  await ui.act(async () => {
    ui.fireEvent.click(
      ui.screen.getByRole("button", { name: "Удалить локальную копию" }),
    );
    dom.window.dispatchEvent(new Event("pagehide"));
  });
  await ui.act(async () => dom.window.dispatchEvent(new Event("pageshow")));
  await ui.waitFor(() =>
    assert.equal(
      (
        ui.screen.getByRole("button", {
          name: "Удалить наблюдения этого источника",
        }) as HTMLButtonElement
      ).disabled,
      false,
    ),
  );
  assert.equal((await storage.getHealthDeviceImports(night)).length, 1);
  assert.equal(callbacks, 0);
});

test("pagehide invalidates pending native request even if result arrives after pageshow", async () => {
  await storage.createRecording(night);
  let complete: (result: unknown) => void = () => {};
  let calls = 0;
  const provider: HealthDeviceProvider = {
    ...immediateProvider,
    read: async () => {
      calls++;
      return new Promise((resolve) => {
        complete = resolve;
      });
    },
  };
  ui.render(<HealthDeviceSync night={night} provider={provider} />);
  const read = await ui.screen.findByRole<HTMLButtonElement>("button", {
    name: "Прочитать данные за эту ночь",
  });
  ui.fireEvent.click(read);
  await ui.waitFor(() => assert.equal(calls, 1));
  await ui.act(async () => {
    dom.window.dispatchEvent(new Event("pagehide"));
    dom.window.dispatchEvent(new Event("pageshow"));
  });
  assert.ok(read.disabled);
  await ui.act(async () => complete(response));
  await ui.waitFor(() => assert.equal(read.disabled, false));
  assert.ok(ui.screen.queryByText("Предпросмотр · ещё не сохранено") === null);
  assert.deepEqual(await storage.getHealthDeviceImports(night), []);
});

test("selected night crossing midnight and DST labels current device zone and preserves absolute repeated local readings", async () => {
  const previous = process.env.TZ;
  process.env.TZ = "Europe/Berlin"; // process-local test fixture, not device settings
  try {
    const startedAt = Date.parse("2024-10-26T21:30:00Z");
    const endedAt = Date.parse("2024-10-27T03:30:00Z");
    const first = Date.parse("2024-10-27T00:30:00Z");
    const second = Date.parse("2024-10-27T01:30:00Z");
    const selected = {
      ...night,
      id: "dst-night",
      startedAt,
      endedAt,
      duration: (endedAt - startedAt) / 1000,
    };
    await storage.createRecording(selected);
    let readCalls = 0;
    const provider: HealthDeviceProvider = {
      source: "apple-health",
      availability: async () => "available",
      read: async (w) => {
        readCalls++;
        assert.deepEqual(w, {
          startMs: startedAt,
          endMs: endedAt,
          approximate: false,
        });
        return {
          ...response,
          samples: [first, second, endedAt].map((at) => ({
            ...response.samples[0],
            startMs: at,
            endMs: at,
          })),
        };
      },
    };
    ui.render(<HealthDeviceSync night={selected} provider={provider} />);
    const button = await ui.screen.findByRole("button", {
      name: "Прочитать данные за эту ночь",
    });
    assert.equal(readCalls, 0);
    assert.ok(ui.screen.getByText(/Время устройства: Europe\/Berlin/));
    assert.ok(ui.screen.getByText(/Часовой пояс источника не определяется/));
    assert.ok(
      ui.screen.getByText(
        /26\.10\.2024, 23:30 GMT\+02:00.*27\.10\.2024, 04:30 GMT\+01:00/,
      ),
    );
    ui.fireEvent.click(button);
    await ui.screen.findByText("Предпросмотр · ещё не сохранено");
    assert.equal(readCalls, 1);
    assert.deepEqual(await storage.getHealthDeviceImports(selected), []);
    assert.ok(
      ui.screen.getByText(/Наблюдения с .*02:30 GMT\+02:00.*02:30 GMT\+01:00/),
    );
    assert.ok(ui.screen.getByText(/Выборка неполная/));
    ui.fireEvent.click(
      ui.screen.getByRole("button", { name: "Сохранить наблюдения" }),
    );
    await ui.screen.findByText(
      "Наблюдения сохранены только на этом устройстве.",
    );
    const [saved] = await storage.getHealthDeviceImports(selected);
    assert.deepEqual(saved.window, {
      startMs: startedAt,
      endMs: endedAt,
      approximate: false,
    });
    assert.deepEqual(
      saved.samples.map((sample) => sample.startMs),
      [first, second],
    );
  } finally {
    if (previous === undefined) delete process.env.TZ;
    else process.env.TZ = previous;
  }
});
