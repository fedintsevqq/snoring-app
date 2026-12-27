import assert from "node:assert/strict";
import { after, afterEach, before, beforeEach, test } from "node:test";
import React from "react";
import { JSDOM } from "jsdom";
import { indexedDB, IDBKeyRange } from "fake-indexeddb";
import type { NativeNightStatus } from "../src/lib/mobile-night-recorder";

const dom = new JSDOM("<!doctype html><html lang='ru'><body></body></html>", {
  pretendToBeVisual: true,
  url: "https://mobile-recorder.test/",
});
Object.assign(globalThis, {
  window: dom.window,
  document: dom.window.document,
  HTMLElement: dom.window.HTMLElement,
  Node: dom.window.Node,
  Event: dom.window.Event,
  MouseEvent: dom.window.MouseEvent,
  getComputedStyle: dom.window.getComputedStyle.bind(dom.window),
  indexedDB,
  IDBKeyRange,
  IS_REACT_ACT_ENVIRONMENT: true,
});
Object.defineProperty(globalThis, "navigator", {
  configurable: true,
  value: dom.window.navigator,
});
let visibility: DocumentVisibilityState = "visible";
Object.defineProperty(document, "visibilityState", {
  configurable: true,
  get: () => visibility,
});

type Testing = typeof import("@testing-library/react");
let render: Testing["render"];
let screen: Testing["screen"];
let fireEvent: Testing["fireEvent"];
let waitFor: Testing["waitFor"];
let act: Testing["act"];
let cleanup: Testing["cleanup"];
let MobileNightRecorder: typeof import("../src/components/MobileNightRecorder").MobileNightRecorder;
let MobileNightAnalysisPanel: typeof import("../src/components/MobileNightAnalysisPanel").MobileNightAnalysisPanel;
let lib: typeof import("../src/lib/mobile-night-recorder");
let store: typeof import("../src/lib/recordings");
before(async () => {
  ({ render, screen, fireEvent, waitFor, act, cleanup } =
    await import("@testing-library/react"));
  ({ MobileNightRecorder } =
    await import("../src/components/MobileNightRecorder"));
  ({ MobileNightAnalysisPanel } =
    await import("../src/components/MobileNightAnalysisPanel"));
  lib = await import("../src/lib/mobile-night-recorder");
  store = await import("../src/lib/recordings");
});

const STATUS = "plugin:night-recorder|status";
const START = "plugin:night-recorder|start";
const STOP = "plugin:night-recorder|stop";
const READ = "plugin:night-recorder|read_chunk";
const DISCARD = "plugin:night-recorder|discard";
const idle: NativeNightStatus = {
  sessionId: null,
  state: "idle",
  chunks: 0,
  durationMs: 0,
};
const recording: NativeNightStatus = {
  sessionId: "fixture",
  state: "recording",
  chunks: 1,
  durationMs: 1,
};
const stopped: NativeNightStatus = { ...recording, state: "stopped" };
const interrupted: NativeNightStatus = {
  ...stopped,
  state: "error",
  error: "recording_interrupted",
};
const empty: NativeNightStatus = { ...interrupted, chunks: 0, durationMs: 0 };

type Reply = (command: string, args: Record<string, unknown>) => unknown;
const calls: [string, Record<string, unknown>][] = [];
let reply: Reply = () => assert.fail("Unexpected unconfigured IPC");
Object.defineProperty(dom.window, "__TAURI_INTERNALS__", {
  configurable: true,
  value: {
    invoke: async (command: string, args: Record<string, unknown> = {}) => {
      calls.push([command, args]);
      return reply(command, args);
    },
  },
});

// Drive only the recorder's 2s poll explicitly; no wall-clock sleeps.
const polls = new Map<number, () => void>();
let nextPoll = 0;
const ownSetInterval = dom.window.setInterval.bind(dom.window);
const ownClearInterval = dom.window.clearInterval.bind(dom.window);
dom.window.setInterval = ((
  handler: TimerHandler,
  delay?: number,
  ...args: unknown[]
) => {
  if (delay === 2000 && typeof handler === "function") {
    const id = -++nextPoll;
    polls.set(id, () => handler(...args));
    return id;
  }
  return ownSetInterval(handler, delay, ...args);
}) as typeof dom.window.setInterval;
dom.window.clearInterval = ((id?: number) => {
  if (typeof id === "number" && id < 0) polls.delete(id);
  else ownClearInterval(id);
}) as typeof dom.window.clearInterval;
const poll = async () => {
  await act(async () => {
    for (const fn of polls.values()) fn();
  });
};
const commands = () => calls.map(([command]) => command);
const nonStatus = () => calls.filter(([command]) => command !== STATUS);
const button = (name: string) =>
  screen.getByRole("button", { name }) as HTMLButtonElement;
const ready = async () => {
  const control = await screen.findByRole("button", { name: "Начать запись" });
  await waitFor(() =>
    assert.equal((control as HTMLButtonElement).disabled, false),
  );
  return control;
};
const renderRecorder = (onImported = async () => {}) =>
  render(<MobileNightRecorder threshold={0.7} onImported={onImported} />);
const deferred = <T,>() => {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((yes) => {
    resolve = yes;
  });
  return { promise, resolve };
};
const wav = () => {
  const pcm = new Uint8Array(32).fill(7);
  const bytes = new Uint8Array(44 + pcm.length);
  bytes.set(lib.makeNightWavHeader(pcm.length));
  bytes.set(pcm, 44);
  return { wavBase64: Buffer.from(bytes).toString("base64"), durationMs: 1 };
};
const clear = () =>
  new Promise<void>((resolve, reject) => {
    const req = indexedDB.deleteDatabase("hrapnet-local");
    req.onsuccess = () => resolve();
    req.onerror = () => reject(req.error);
    req.onblocked = () => reject(new Error("fake database blocked"));
  });

beforeEach(async () => {
  await clear();
  calls.length = 0;
  visibility = "visible";
  assert.equal(lib.getNativeNightBusy(), false);
});
afterEach(async () => {
  cleanup();
  assert.equal(polls.size, 0);
  await waitFor(() => assert.equal(lib.getNativeNightBusy(), false));
  await clear();
});
after(() => dom.window.close());

test("initial native status pending keeps start disabled, then enables on idle", async () => {
  const pending = deferred<NativeNightStatus>();
  reply = (command) => {
    assert.equal(command, STATUS);
    return pending.promise;
  };
  renderRecorder();
  assert.equal(button("Проверяем службу записи").disabled, true);
  assert.deepEqual(commands(), [STATUS]);
  fireEvent.click(button("Проверяем службу записи"));
  assert.deepEqual(nonStatus(), []);
  await act(async () => pending.resolve(idle));
  await ready();
});

test("transient service unavailable is cleared by successful next poll", async () => {
  let failed = true;
  reply = (command) => {
    assert.equal(command, STATUS);
    if (failed) throw new Error("synthetic status failure");
    return idle;
  };
  renderRecorder();
  await screen.findByText("Мобильная служба записи недоступна.");
  assert.equal(button("Проверяем службу записи").disabled, true);
  failed = false;
  await poll();
  await ready();
  assert.equal(screen.queryByText("Мобильная служба записи недоступна."), null);
});

test("stale idle UI rereads status and refuses duplicate native start", async () => {
  let current = idle;
  reply = (command) => {
    assert.equal(command, STATUS);
    return current;
  };
  renderRecorder();
  await ready();
  current = recording;
  fireEvent.click(button("Начать запись"));
  await screen.findByText("Сначала завершите или сохраните текущую ночь.");
  await screen.findByRole("button", { name: "Остановить и сохранить" });
  assert.deepEqual(nonStatus(), []);
});

test("native microphone permission denied renders actionable text and no import", async () => {
  let current = idle;
  reply = (command, args) => {
    if (command === STATUS) return current;
    assert.equal(command, START);
    assert.deepEqual(args, {});
    current = {
      ...idle,
      state: "error",
      error: "microphone_permission_denied",
    };
    return current;
  };
  renderRecorder();
  fireEvent.click(await ready());
  await waitFor(() =>
    assert.ok(screen.getAllByText(/Нет доступа к микрофону/).length),
  );
  assert.deepEqual(nonStatus(), [[START, {}]]);
  assert.equal((await store.listRecordings()).length, 0);
  await ready();
});

test("start then stop imports original synthetic PCM and discards only after durable IDB verification", async () => {
  let current = idle;
  let imported = 0;
  reply = async (command, args) => {
    switch (command) {
      case STATUS:
        return current;
      case START:
        assert.deepEqual(args, {});
        current = recording;
        return current;
      case STOP:
        assert.deepEqual(args, {});
        current = stopped;
        return current;
      case READ:
        assert.deepEqual(args, { payload: { sessionId: "fixture", index: 0 } });
        return wav();
      case DISCARD:
        assert.deepEqual(args, { payload: { sessionId: "fixture" } });
        const row = await store.getRecording("native-night-fixture");
        assert.ok(row);
        assert.equal(row.size, 76);
        assert.equal((await store.getRecordingBlob(row.id))?.size, 76);
        current = idle;
        return {};
      default:
        assert.fail("Unexpected IPC " + command);
    }
  };
  renderRecorder(async () => {
    imported++;
  });
  fireEvent.click(await ready());
  const stop = await screen.findByRole("button", {
    name: "Остановить и сохранить",
  });
  await waitFor(() =>
    assert.equal((stop as HTMLButtonElement).disabled, false),
  );
  fireEvent.click(stop);
  await screen.findByText(
    "Запись сохранена в истории. Можно запустить локальный анализ.",
  );
  await ready();
  assert.equal(imported, 1);
  assert.deepEqual(
    nonStatus().map(([c]) => c),
    [START, STOP, READ, DISCARD],
  );
  assert.equal(
    (await store.getRecording("native-night-fixture"))?.status,
    "ready",
  );
  assert.equal(button("Анализировать локально").disabled, true);
});

test("stop that is still recording cannot read or discard the active session", async () => {
  reply = (command) => {
    assert.ok([STATUS, STOP].includes(command));
    return recording;
  };
  renderRecorder();
  fireEvent.click(
    await screen.findByRole("button", { name: "Остановить и сохранить" }),
  );
  await screen.findByText("Запись ещё не остановлена.");
  assert.deepEqual(nonStatus(), [[STOP, {}]]);
  assert.equal((await store.listRecordings()).length, 0);
});

test("recovered nonempty interruption imports without Stop and remains interrupted", async () => {
  let current = interrupted;
  reply = (command, args) => {
    if (command === STATUS) return current;
    if (command === READ) {
      assert.deepEqual(args, { payload: { sessionId: "fixture", index: 0 } });
      return wav();
    }
    assert.equal(command, DISCARD);
    assert.deepEqual(args, { payload: { sessionId: "fixture" } });
    current = idle;
    return {};
  };
  renderRecorder();
  fireEvent.click(
    await screen.findByRole("button", { name: "Восстановить и сохранить" }),
  );
  await screen.findByText(
    "Запись сохранена в истории. Можно запустить локальный анализ.",
  );
  assert.deepEqual(
    nonStatus().map(([c]) => c),
    [READ, DISCARD],
  );
  assert.equal(
    (await store.getRecording("native-night-fixture"))?.status,
    "interrupted",
  );
});

test("empty discard rereads native state and never removes newly recovered audio", async () => {
  let current = empty;
  reply = (command) => {
    assert.equal(command, STATUS);
    return current;
  };
  renderRecorder();
  const discard = await screen.findByRole("button", {
    name: "Очистить пустую сессию",
  });
  current = interrupted;
  fireEvent.click(discard);
  await screen.findByText("Сессия не пустая или ещё записывается.");
  assert.deepEqual(nonStatus(), []);
  assert.ok(
    await screen.findByRole("button", { name: "Восстановить и сохранить" }),
  );
});

test("confirmed still-empty session discards exact session ID only", async () => {
  let current = empty;
  reply = (command, args) => {
    if (command === STATUS) return current;
    assert.equal(command, DISCARD);
    assert.deepEqual(args, { payload: { sessionId: "fixture" } });
    current = idle;
    return {};
  };
  renderRecorder();
  fireEvent.click(
    await screen.findByRole("button", { name: "Очистить пустую сессию" }),
  );
  await ready();
  assert.deepEqual(nonStatus(), [
    [DISCARD, { payload: { sessionId: "fixture" } }],
  ]);
  assert.equal((await store.listRecordings()).length, 0);
});

test("double click plus recorder remount keeps one native Start and shared operation guard", async () => {
  const started = deferred<NativeNightStatus>();
  let current = idle;
  reply = (command) => {
    if (command === STATUS) return current;
    assert.equal(command, START);
    return started.promise.then((value) => {
      current = value;
      return value;
    });
  };
  const first = renderRecorder();
  const start = await ready();
  act(() => {
    fireEvent.click(start);
    fireEvent.click(start);
  });
  await waitFor(() =>
    assert.deepEqual(
      nonStatus().map(([c]) => c),
      [START],
    ),
  );
  first.unmount();
  renderRecorder();
  assert.equal(button("Проверяем службу записи").disabled, true);
  assert.equal(lib.getNativeNightBusy(), true);
  await act(async () => started.resolve(recording));
  await waitFor(() => assert.equal(lib.getNativeNightBusy(), false));
  await poll();
  await screen.findByRole("button", { name: "Остановить и сохранить" });
  assert.deepEqual(
    nonStatus().map(([c]) => c),
    [START],
  );
});

const syntheticNight = {
  id: "native-night-fixture",
  startedAt: 1,
  duration: 0.001,
  size: 76,
  mimeType: "audio/wav" as const,
  status: "ready" as const,
  samples: [],
  snoreAnalysisStatus: "unavailable" as const,
};

test("analysis panel hidden for non-native/already analyzed recording; consent gates operation", async () => {
  let updated = 0;
  const view = render(
    <MobileNightAnalysisPanel
      night={{ ...syntheticNight, id: "local" }}
      threshold={0.7}
      onUpdated={() => {
        updated++;
      }}
    />,
  );
  assert.equal(
    screen.queryByRole("button", { name: "Анализировать локально" }),
    null,
  );
  view.rerender(
    <MobileNightAnalysisPanel
      night={{ ...syntheticNight, snoreAnalysisStatus: "ready" }}
      threshold={0.7}
      onUpdated={() => {
        updated++;
      }}
    />,
  );
  assert.equal(
    screen.queryByRole("button", { name: "Анализировать локально" }),
    null,
  );
  view.rerender(
    <MobileNightAnalysisPanel
      night={syntheticNight}
      threshold={0.7}
      onUpdated={() => {
        updated++;
      }}
    />,
  );
  assert.equal(button("Анализировать локально").disabled, true);
  fireEvent.change(screen.getByRole("combobox"), { target: { value: "solo" } });
  assert.equal(button("Анализировать локально").disabled, false);
  visibility = "hidden";
  fireEvent.click(button("Анализировать локально"));
  assert.equal(
    screen.queryByText("Нет записи для анализа или результаты уже сохранены"),
    null,
  );
  visibility = "visible";
  fireEvent.click(button("Анализировать локально"));
  await screen.findByText(
    "Нет записи для анализа или результаты уже сохранены",
  );
  assert.equal(updated, 0);
  assert.equal(button("Анализировать локально").disabled, false);
});

test("visible analysis cancelled immediately by visibility change preserves synthetic imported audio", async () => {
  const row = await lib.importNativeNight(stopped, {
    status: async () => idle,
    start: async () => idle,
    stop: async () => stopped,
    read: async () => wav(),
    discard: async () => {},
  });
  let updated = 0;
  render(
    <MobileNightAnalysisPanel
      night={row}
      threshold={0.7}
      onUpdated={() => {
        updated++;
      }}
    />,
  );
  fireEvent.change(screen.getByRole("combobox"), {
    target: { value: "partner" },
  });
  // Abort in same turn before IndexedDB yields a row or model is imported.
  act(() => {
    fireEvent.click(button("Анализировать локально"));
    visibility = "hidden";
    document.dispatchEvent(new dom.window.Event("visibilitychange"));
  });
  await screen.findByText("Анализ отменён. Аудио сохранено.");
  assert.equal(updated, 0);
  assert.equal((await store.getRecording(row.id))?.size, 76);
  assert.equal(
    (await store.getRecording(row.id))?.snoreAnalysisStatus,
    "unavailable",
  );
});

test("post-action status failure still releases Start lock and leaves recording service unavailable", async () => {
  let started = false;
  reply = (command) => {
    if (command === STATUS) {
      if (started) throw new Error("synthetic service loss");
      return idle;
    }
    assert.equal(command, START);
    started = true;
    throw new Error("microphone_permission_denied");
  };
  renderRecorder();
  fireEvent.click(await ready());
  await screen.findByText(/Нет доступа к микрофону/);
  await waitFor(() => assert.equal(lib.getNativeNightBusy(), false));
  assert.equal(button("Проверяем службу записи").disabled, true);
  assert.deepEqual(nonStatus(), [[START, {}]]);
});

test("explicit cancel prevents model start and leaves interrupted analysis available", async () => {
  const row = await lib.importNativeNight(interrupted, {
    status: async () => idle,
    start: async () => idle,
    stop: async () => interrupted,
    read: async () => wav(),
    discard: async () => {},
  });
  let updated = 0;
  render(
    <MobileNightAnalysisPanel
      night={row}
      threshold={0.7}
      onUpdated={() => {
        updated++;
      }}
    />,
  );
  assert.ok(
    screen.getByText(/Запись прервана: анализируется только сохранённый звук/),
  );
  fireEvent.change(screen.getByRole("combobox"), { target: { value: "solo" } });
  fireEvent.click(button("Анализировать локально"));
  fireEvent.click(button("Отменить анализ"));
  await screen.findByText("Анализ отменён. Аудио сохранено.");
  assert.equal(updated, 0);
  assert.equal((await store.getRecording(row.id))?.status, "interrupted");
  assert.equal(button("Анализировать локально").disabled, false);
});

test("empty native prefix with durable staged audio offers recovery instead of discard", async () => {
  let current = { ...interrupted, chunks: 3, durationMs: 3 };
  reply = (command, args) => {
    if (command === STATUS) return current;
    assert.equal(command, READ);
    if ((args.payload as { index: number }).index === 2)
      throw new Error("synthetic retry");
    return wav();
  };
  await assert.rejects(lib.importNativeNight(current), /synthetic retry/);
  current = empty;
  reply = async (command) => {
    if (command === STATUS) return current;
    assert.equal(command, DISCARD);
    assert.ok(await store.getRecording("native-night-fixture"));
    current = idle;
    return {};
  };
  renderRecorder();
  const recover = await screen.findByRole("button", {
    name: "Восстановить и сохранить",
  });
  assert.equal(
    screen.queryByRole("button", { name: "Очистить пустую сессию" }),
    null,
  );
  fireEvent.click(recover);
  await ready();
  const row = await store.getRecording("native-night-fixture");
  assert.equal(row?.status, "interrupted");
  assert.equal(row?.duration, 0.002);
});

test("stale empty action rechecks newly staged data before any native deletion", async () => {
  reply = (command) => {
    assert.equal(command, STATUS);
    return empty;
  };
  renderRecorder();
  const action = await screen.findByRole("button", {
    name: "Очистить пустую сессию",
  });
  await store.saveNativeImportPart(
    "native-night-fixture",
    1,
    new Blob([new Uint8Array(32)]),
  );
  fireEvent.click(action);
  await screen.findByText(
    "Есть локальные фрагменты. Сначала восстановите и сохраните их.",
  );
  await screen.findByRole("button", { name: "Восстановить и сохранить" });
  assert.deepEqual(nonStatus(), []);
  assert.equal(
    (await store.getNativeImportPart("native-night-fixture", 1))?.size,
    32,
  );
});
