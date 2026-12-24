import assert from "node:assert/strict";
import { afterEach, beforeEach, test } from "node:test";
import React, { useState } from "react";
import { JSDOM } from "jsdom";
import { IDBKeyRange, indexedDB } from "fake-indexeddb";
import type { AlarmSettings } from "../src/lib/recordings";

const dom = new JSDOM(
  '<!doctype html><html lang="ru"><head></head><body></body></html>',
  { pretendToBeVisual: true, url: "https://alarm.test/" },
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
  IS_REACT_ACT_ENVIRONMENT: true,
});
Object.defineProperty(globalThis, "navigator", {
  configurable: true,
  value: dom.window.navigator,
});
Object.defineProperty(globalThis, "indexedDB", {
  value: indexedDB,
  configurable: true,
  writable: true,
});
Object.defineProperty(globalThis, "IDBKeyRange", {
  value: IDBKeyRange,
  configurable: true,
  writable: true,
});

const clearAlarmDatabase = () =>
  new Promise<void>((resolve, reject) => {
    const request = indexedDB.deleteDatabase("hrapnet-local");
    request.onsuccess = () => resolve();
    request.onerror = () => reject(request.error);
    request.onblocked = () => reject(new Error("Alarm test database is open"));
  });
beforeEach(clearAlarmDatabase);
afterEach(async () => {
  await new Promise((resolve) => setTimeout(resolve, 5));
  await clearAlarmDatabase();
});

const initialSettings: AlarmSettings = {
  enabled: true,
  time: "07:01",
  bedtime: "23:00",
  repeatDays: [1, 2, 3, 4, 5, 6, 0],
  wakeWindowMinutes: 0,
  volume: 0.7,
  sound: "soft-chime",
  fadeSeconds: 5,
  stopRecordingAtAlarm: false,
  extraSchedules: [],
};

test("browser alarm settings use platform-neutral device wording", async () => {
  const { render, screen } = await import("@testing-library/react");
  const { AlarmPanel } = await import("../src/app/sleep-tools");
  const view = render(
    <AlarmPanel
      settings={initialSettings}
      recordingActive={false}
      currentLevel={0}
      audioMeterAvailable={false}
      motionSensorStatus="unavailable"
      motionEvents={[]}
      open
      startAfterSave={false}
      onClose={() => undefined}
      onStartRecording={() => undefined}
      onAlarmStart={() => undefined}
      onRinging={() => undefined}
      onSave={async () => true}
    />,
  );
  try {
    assert.ok(
      screen.getByRole("checkbox", {
        name: "Включить будильник на этом устройстве",
      }),
    );
  } finally {
    view.unmount();
  }
});

test("saved alarm summary names each schedule, repeat days, and enabled state", async () => {
  const { render, screen } = await import("@testing-library/react");
  const { AlarmPanel } = await import("../src/app/sleep-tools");
  const view = render(
    <AlarmPanel
      settings={{
        ...initialSettings,
        extraSchedules: [
          {
            id: "weekday-shift",
            label: "Рабочие дни",
            enabled: false,
            time: "06:30",
            bedtime: "22:00",
            repeatDays: [1, 2, 3, 4, 5],
            wakeWindowMinutes: 0,
          },
        ],
      }}
      recordingActive={false}
      currentLevel={0}
      audioMeterAvailable={false}
      motionSensorStatus="unavailable"
      motionEvents={[]}
      open
      startAfterSave={false}
      onClose={() => undefined}
      onStartRecording={() => undefined}
      onAlarmStart={() => undefined}
      onRinging={() => undefined}
      onSave={async () => true}
    />,
  );
  try {
    const list = screen.getByRole("list", { name: "Расписание будильников" });
    const rows = screen.getAllByRole("listitem");
    assert.equal(rows.length, 2);
    assert.match(rows[0].textContent ?? "", /07:01.*Основной будильник/);
    assert.match(rows[0].textContent ?? "", /Включён/);
    assert.match(rows[1].textContent ?? "", /06:30.*Рабочие дни/);
    assert.match(rows[1].textContent ?? "", /Пн · Вт · Ср · Чт · Пт/);
    assert.match(rows[1].textContent ?? "", /Выключен/);
    assert.equal(list.contains(rows[0]), true);
    assert.equal(list.contains(rows[1]), true);
  } finally {
    view.unmount();
  }
});

test("saving the alarm persists it and reports that it was saved", async () => {
  const { render, screen, act, fireEvent, waitFor } =
    await import("@testing-library/react");
  const { AlarmPanel } = await import("../src/app/sleep-tools");
  let saveCount = 0;
  const view = render(
    <AlarmPanel
      settings={initialSettings}
      recordingActive={false}
      currentLevel={0}
      audioMeterAvailable={false}
      motionSensorStatus="unavailable"
      motionEvents={[]}
      open
      startAfterSave={false}
      onClose={() => undefined}
      onStartRecording={() => undefined}
      onAlarmStart={() => undefined}
      onRinging={() => undefined}
      onSave={async () => {
        saveCount += 1;
        return true;
      }}
    />,
  );
  try {
    await act(async () => {
      fireEvent.click(
        screen.getByRole("button", { name: "Сохранить будильник" }),
      );
    });
    await waitFor(() =>
      assert.equal(
        saveCount,
        1,
        "the save action reaches the persistence handler",
      ),
    );
    assert.ok(screen.getByText(/Сохранено на этом устройстве/));
    assert.ok(screen.getByRole("heading", { name: "Сохранённые будильники" }));
    assert.ok(screen.getByText("Основной будильник"));
    assert.ok(screen.getByText(/Это сводка сохранённых расписаний/));
  } finally {
    view.unmount();
  }
});

test("a settings refresh after a delayed alarm tick does not skip the due occurrence", async () => {
  const RealDate = globalThis.Date;
  let now = new RealDate(2027, 0, 4, 7, 0, 0, 0).getTime();
  class FakeDate extends RealDate {
    constructor(...args: ConstructorParameters<typeof Date>) {
      if (args.length) super(...args);
      else super(now);
    }
    static now() {
      return now;
    }
  }
  Object.defineProperty(globalThis, "Date", {
    configurable: true,
    value: FakeDate,
  });
  const callbacks = new Map<number, () => void>();
  let nextTimerId = 1;
  const originalSetInterval = dom.window.setInterval;
  const originalClearInterval = dom.window.clearInterval;
  Object.defineProperty(dom.window, "setInterval", {
    configurable: true,
    value: (callback: () => void) => {
      const id = nextTimerId++;
      callbacks.set(id, callback);
      return id;
    },
  });
  Object.defineProperty(dom.window, "clearInterval", {
    configurable: true,
    value: (id: number) => callbacks.delete(id),
  });

  const { render, screen, act, fireEvent } =
    await import("@testing-library/react");
  const { AlarmPanel } = await import("../src/app/sleep-tools");
  let refreshSettings: () => void = () => {};
  let ringCount = 0;
  function Harness() {
    const [settings, setSettings] = useState({
      ...initialSettings,
      time: "07:01",
    });
    refreshSettings = () => setSettings((current) => ({ ...current }));
    return (
      <>
        <button onClick={refreshSettings}>refresh same settings</button>
        <AlarmPanel
          settings={settings}
          recordingActive={false}
          currentLevel={0}
          audioMeterAvailable={false}
          motionSensorStatus="unavailable"
          motionEvents={[]}
          open
          startAfterSave={false}
          onClose={() => undefined}
          onStartRecording={() => undefined}
          onAlarmStart={() => undefined}
          onRinging={() => ringCount++}
          onSave={async () => true}
        />
      </>
    );
  }
  const view = render(<Harness />);
  try {
    now += 2 * 60_000;
    await act(async () => {
      fireEvent.click(
        screen.getByRole("button", { name: "refresh same settings" }),
      );
    });
    await act(async () => {
      callbacks.forEach((callback) => callback());
    });
    assert.equal(
      ringCount,
      1,
      "reloading identical settings after a delayed timer tick must not move an already-due alarm to tomorrow",
    );
  } finally {
    view.unmount();
    Object.defineProperty(globalThis, "Date", {
      configurable: true,
      value: RealDate,
    });
    Object.defineProperty(dom.window, "setInterval", {
      configurable: true,
      value: originalSetInterval,
    });
    Object.defineProperty(dom.window, "clearInterval", {
      configurable: true,
      value: originalClearInterval,
    });
    callbacks.clear();
  }
});

test("a second alarm that becomes due while another is ringing is not skipped", async () => {
  const RealDate = globalThis.Date;
  let now = new RealDate(2027, 0, 4, 7, 0, 0, 0).getTime();
  class FakeDate extends RealDate {
    constructor(...args: ConstructorParameters<typeof Date>) {
      if (args.length) super(...args);
      else super(now);
    }
    static now() {
      return now;
    }
  }
  Object.defineProperty(globalThis, "Date", {
    configurable: true,
    value: FakeDate,
  });
  const callbacks = new Map<number, () => void>();
  let nextTimerId = 1;
  const originalSetInterval = dom.window.setInterval;
  const originalClearInterval = dom.window.clearInterval;
  Object.defineProperty(dom.window, "setInterval", {
    configurable: true,
    value: (callback: () => void) => {
      const id = nextTimerId++;
      callbacks.set(id, callback);
      return id;
    },
  });
  Object.defineProperty(dom.window, "clearInterval", {
    configurable: true,
    value: (id: number) => callbacks.delete(id),
  });
  const { render, screen, act, fireEvent } =
    await import("@testing-library/react");
  const { AlarmPanel } = await import("../src/app/sleep-tools");
  let ringCount = 0;
  const settings: AlarmSettings = {
    ...initialSettings,
    time: "07:01",
    extraSchedules: [
      {
        id: "second-alarm",
        label: "Второй будильник",
        enabled: true,
        time: "07:02",
        bedtime: "23:00",
        repeatDays: [1, 2, 3, 4, 5, 6, 0],
        wakeWindowMinutes: 0,
      },
    ],
  };
  const view = render(
    <AlarmPanel
      settings={settings}
      recordingActive={false}
      currentLevel={0}
      audioMeterAvailable={false}
      motionSensorStatus="unavailable"
      motionEvents={[]}
      open
      startAfterSave={false}
      onClose={() => undefined}
      onStartRecording={() => undefined}
      onAlarmStart={() => undefined}
      onRinging={() => ringCount++}
      onSave={async () => true}
    />,
  );
  try {
    now += 60_000;
    await act(async () => callbacks.forEach((callback) => callback()));
    assert.equal(ringCount, 1);
    now += 60_000;
    await act(async () => {
      fireEvent.click(
        screen.getByRole("button", { name: "Остановить будильник" }),
      );
    });
    await act(async () => callbacks.forEach((callback) => callback()));
    await act(async () => callbacks.forEach((callback) => callback()));
    assert.equal(
      ringCount,
      2,
      "stopping one alarm must leave another occurrence that became due while it was ringing available to fire",
    );
  } finally {
    view.unmount();
    Object.defineProperty(globalThis, "Date", {
      configurable: true,
      value: RealDate,
    });
    Object.defineProperty(dom.window, "setInterval", {
      configurable: true,
      value: originalSetInterval,
    });
    Object.defineProperty(dom.window, "clearInterval", {
      configurable: true,
      value: originalClearInterval,
    });
    callbacks.clear();
  }
});

test("re-enabling an alarm after its occurrence has passed schedules the next one", async () => {
  const RealDate = globalThis.Date;
  let now = new RealDate(2027, 0, 4, 7, 0, 0, 0).getTime();
  class FakeDate extends RealDate {
    constructor(...args: ConstructorParameters<typeof Date>) {
      if (args.length) super(...args);
      else super(now);
    }
    static now() {
      return now;
    }
  }
  Object.defineProperty(globalThis, "Date", {
    configurable: true,
    value: FakeDate,
  });
  const callbacks = new Map<number, () => void>();
  let nextTimerId = 1;
  const originalSetInterval = dom.window.setInterval;
  const originalClearInterval = dom.window.clearInterval;
  Object.defineProperty(dom.window, "setInterval", {
    configurable: true,
    value: (callback: () => void) => {
      const id = nextTimerId++;
      callbacks.set(id, callback);
      return id;
    },
  });
  Object.defineProperty(dom.window, "clearInterval", {
    configurable: true,
    value: (id: number) => callbacks.delete(id),
  });
  const { render, screen, act, fireEvent } =
    await import("@testing-library/react");
  const { AlarmPanel } = await import("../src/app/sleep-tools");
  let setEnabled: (enabled: boolean) => void = () => {};
  let ringCount = 0;
  function Harness() {
    const [settings, setSettings] = useState({
      ...initialSettings,
      time: "07:01",
    });
    setEnabled = (enabled) =>
      setSettings((current) => ({ ...current, enabled }));
    return (
      <>
        <button onClick={() => setEnabled(false)}>disable alarm</button>
        <button onClick={() => setEnabled(true)}>enable alarm</button>
        <AlarmPanel
          settings={settings}
          recordingActive={false}
          currentLevel={0}
          audioMeterAvailable={false}
          motionSensorStatus="unavailable"
          motionEvents={[]}
          open
          startAfterSave={false}
          onClose={() => undefined}
          onStartRecording={() => undefined}
          onAlarmStart={() => undefined}
          onRinging={() => ringCount++}
          onSave={async () => true}
        />
      </>
    );
  }
  const view = render(<Harness />);
  try {
    now += 2 * 60_000;
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "disable alarm" }));
    });
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "enable alarm" }));
    });
    await act(async () => callbacks.forEach((callback) => callback()));
    assert.equal(
      ringCount,
      0,
      "an alarm re-enabled after its scheduled time must not reuse the canceled past occurrence",
    );
  } finally {
    view.unmount();
    Object.defineProperty(globalThis, "Date", {
      configurable: true,
      value: RealDate,
    });
    Object.defineProperty(dom.window, "setInterval", {
      configurable: true,
      value: originalSetInterval,
    });
    Object.defineProperty(dom.window, "clearInterval", {
      configurable: true,
      value: originalClearInterval,
    });
    callbacks.clear();
  }
});

test("disabling a queued alarm while another rings cancels its old occurrence", async () => {
  const RealDate = globalThis.Date;
  let now = new RealDate(2027, 0, 4, 7, 0, 0, 0).getTime();
  class FakeDate extends RealDate {
    constructor(...args: ConstructorParameters<typeof Date>) {
      if (args.length) super(...args);
      else super(now);
    }
    static now() {
      return now;
    }
  }
  Object.defineProperty(globalThis, "Date", {
    configurable: true,
    value: FakeDate,
  });
  const callbacks = new Map<number, () => void>();
  let nextTimerId = 1;
  const originalSetInterval = dom.window.setInterval;
  const originalClearInterval = dom.window.clearInterval;
  Object.defineProperty(dom.window, "setInterval", {
    configurable: true,
    value: (callback: () => void) => {
      const id = nextTimerId++;
      callbacks.set(id, callback);
      return id;
    },
  });
  Object.defineProperty(dom.window, "clearInterval", {
    configurable: true,
    value: (id: number) => callbacks.delete(id),
  });
  const { render, screen, act, fireEvent } =
    await import("@testing-library/react");
  const { AlarmPanel } = await import("../src/app/sleep-tools");
  let updateSecondAlarm: (enabled: boolean) => void = () => {};
  let ringCount = 0;
  function Harness() {
    const [settings, setSettings] = useState<AlarmSettings>({
      ...initialSettings,
      time: "07:01",
      extraSchedules: [
        {
          id: "second-alarm",
          label: "Второй будильник",
          enabled: true,
          time: "07:03",
          bedtime: "23:00",
          repeatDays: [1, 2, 3, 4, 5, 6, 0],
          wakeWindowMinutes: 0,
        },
      ],
    });
    updateSecondAlarm = (enabled) =>
      setSettings((current) => ({
        ...current,
        extraSchedules: current.extraSchedules?.map((schedule) => ({
          ...schedule,
          enabled,
        })),
      }));
    return (
      <AlarmPanel
        settings={settings}
        recordingActive={false}
        currentLevel={0}
        audioMeterAvailable={false}
        motionSensorStatus="unavailable"
        motionEvents={[]}
        open
        startAfterSave={false}
        onClose={() => undefined}
        onStartRecording={() => undefined}
        onAlarmStart={() => undefined}
        onRinging={() => ringCount++}
        onSave={async () => true}
      />
    );
  }
  const view = render(<Harness />);
  try {
    now += 60_000;
    await act(async () => callbacks.forEach((callback) => callback()));
    assert.equal(ringCount, 1);
    await act(async () => updateSecondAlarm(false));
    now += 3 * 60_000;
    await act(async () => updateSecondAlarm(true));
    await act(async () => {
      fireEvent.click(
        screen.getByRole("button", { name: "Остановить будильник" }),
      );
    });
    await act(async () => callbacks.forEach((callback) => callback()));
    assert.equal(
      ringCount,
      1,
      "a queued occurrence disabled while another alarm is ringing must not be resurrected when re-enabled after its time",
    );
  } finally {
    view.unmount();
    Object.defineProperty(globalThis, "Date", {
      configurable: true,
      value: RealDate,
    });
    Object.defineProperty(dom.window, "setInterval", {
      configurable: true,
      value: originalSetInterval,
    });
    Object.defineProperty(dom.window, "clearInterval", {
      configurable: true,
      value: originalClearInterval,
    });
    callbacks.clear();
  }
});

test("batched alarm edits to separate repeat days preserve both selections", async () => {
  const { render, screen, act } = await import("@testing-library/react");
  const { AlarmPanel } = await import("../src/app/sleep-tools");
  let saved: AlarmSettings | undefined;
  const view = render(
    <AlarmPanel
      settings={{ ...initialSettings, repeatDays: [1] }}
      recordingActive={false}
      currentLevel={0}
      audioMeterAvailable={false}
      motionSensorStatus="unavailable"
      motionEvents={[]}
      open
      startAfterSave={false}
      onClose={() => undefined}
      onStartRecording={() => undefined}
      onAlarmStart={() => undefined}
      onRinging={() => undefined}
      onSave={async (settings) => {
        saved = settings;
        return true;
      }}
    />,
  );
  try {
    await act(async () => {
      screen.getByRole("button", { name: "Вт" }).click();
      screen.getByRole("button", { name: "Ср" }).click();
    });
    await act(async () => {
      screen.getByRole("button", { name: "Сохранить будильник" }).click();
    });
    assert.deepEqual(saved?.repeatDays, [1, 2, 3]);
  } finally {
    view.unmount();
  }
});

test("alarm save keeps unrelated settings merged from another tab while it was pending", async () => {
  const { render, screen, act } = await import("@testing-library/react");
  const userEvent = (await import("@testing-library/user-event")).default;
  const { AlarmPanel } = await import("../src/app/sleep-tools");
  let updateSettings!: (settings: AlarmSettings) => void;
  let finishSave!: (saved: boolean) => void;
  const saveResult = new Promise<boolean>((resolve) => {
    finishSave = resolve;
  });
  function Harness() {
    const [settings, setSettings] = useState(initialSettings);
    updateSettings = setSettings;
    return (
      <AlarmPanel
        settings={settings}
        recordingActive={false}
        currentLevel={0}
        audioMeterAvailable={false}
        motionSensorStatus="unavailable"
        motionEvents={[]}
        open
        startAfterSave={false}
        onClose={() => undefined}
        onStartRecording={() => undefined}
        onAlarmStart={() => undefined}
        onRinging={() => undefined}
        onSave={() => saveResult}
      />
    );
  }
  const view = render(<Harness />);
  try {
    const user = userEvent.setup();
    const { fireEvent } = await import("@testing-library/react");
    fireEvent.change(screen.getByLabelText("Время отхода ко сну"), {
      target: { value: "23:30" },
    });
    await user.click(
      screen.getByRole("button", { name: "Сохранить будильник" }),
    );
    await act(async () => {
      updateSettings({ ...initialSettings, time: "06:45" });
      await Promise.resolve();
    });
    await act(async () => {
      finishSave(true);
      await saveResult;
    });
    await screen.findByRole("button", { name: "Будильник сохранён" });
    assert.equal(
      screen.getByRole("button", { name: "Выбрать час" }).textContent,
      "06",
      "a successful local save must not roll back an unrelated concurrent update from another tab",
    );
  } finally {
    view.unmount();
  }
});

test("alarm controls stay locked during a save and expose later draft changes", async () => {
  const { render, screen, act } = await import("@testing-library/react");
  const userEvent = (await import("@testing-library/user-event")).default;
  const { AlarmPanel } = await import("../src/app/sleep-tools");
  let finishSave!: (saved: boolean) => void;
  const saveResult = new Promise<boolean>((resolve) => {
    finishSave = resolve;
  });
  const settings = { ...initialSettings, enabled: false };
  const view = render(
    <AlarmPanel
      settings={settings}
      recordingActive={false}
      currentLevel={0}
      audioMeterAvailable={false}
      motionSensorStatus="unavailable"
      motionEvents={[]}
      open
      startAfterSave
      onClose={() => undefined}
      onStartRecording={() => undefined}
      onAlarmStart={() => undefined}
      onRinging={() => undefined}
      onSave={() => saveResult}
    />,
  );
  try {
    const user = userEvent.setup();
    await user.click(
      screen.getByRole("button", { name: "Сохранить будильник" }),
    );
    const continueWithoutChanges = screen.getByRole("button", {
      name: "Продолжить без изменения будильника",
    });
    assert.equal(continueWithoutChanges.matches(":disabled"), true);
    assert.equal(
      screen.getByRole("button", { name: "AM" }).getAttribute("aria-pressed"),
      "true",
    );
    assert.equal(
      screen.getByRole("button", { name: "PM" }).getAttribute("aria-pressed"),
      "false",
    );
    assert.equal(
      screen
        .getByRole("button", { name: "7 часов" })
        .getAttribute("aria-pressed"),
      "true",
    );
    const closeButton = screen.getByRole("button", {
      name: "Закрыть настройки будильника",
    });
    assert.equal(closeButton.getAttribute("aria-disabled"), "true");
    await user.click(closeButton);
    assert.ok(screen.getByRole("dialog", { name: "Будильник" }));
    assert.equal(
      screen.getByLabelText("Звук будильника").matches(":disabled"),
      true,
    );
    const outside = document.createElement("button");
    outside.textContent = "Outside modal";
    document.body.append(outside);
    outside.focus();
    await act(async () => {
      document.dispatchEvent(
        new dom.window.KeyboardEvent("keydown", {
          key: "Tab",
          shiftKey: true,
          bubbles: true,
          cancelable: true,
        }),
      );
    });
    assert.equal(
      document.activeElement,
      screen.getByRole("button", { name: "Закрыть настройки будильника" }),
      "focus must return to an enabled control when a modal disables its fieldset",
    );
    outside.remove();
    await act(async () => {
      finishSave(true);
      await saveResult;
    });
    await screen.findByRole("button", { name: "Будильник сохранён" });
    assert.equal(continueWithoutChanges.matches(":disabled"), false);
    await user.selectOptions(screen.getByLabelText("Звук будильника"), "rain");
    assert.ok(screen.getByRole("button", { name: "Сохранить будильник" }));
  } finally {
    view.unmount();
  }
});

test("a scheduled alarm opens its hidden panel so it can be stopped or snoozed", async () => {
  const RealDate = globalThis.Date;
  const RealFileReader = globalThis.FileReader;
  const originalAudioContext = Object.getOwnPropertyDescriptor(
    globalThis,
    "AudioContext",
  );
  const originalCanPlayType = Object.getOwnPropertyDescriptor(
    dom.window.HTMLMediaElement.prototype,
    "canPlayType",
  );
  const initialNow = new RealDate(2027, 0, 4, 7, 0, 0, 0);
  let now = initialNow.getTime();
  class FakeDate extends RealDate {
    constructor(...args: ConstructorParameters<typeof Date>) {
      if (args.length) super(...args);
      else super(now);
    }
    static now() {
      return now;
    }
  }
  Object.defineProperty(globalThis, "Date", {
    configurable: true,
    value: FakeDate,
  });

  const callbacks = new Map<number, () => void>();
  let nextTimerId = 1;
  const originalSetInterval = dom.window.setInterval;
  const originalClearInterval = dom.window.clearInterval;
  Object.defineProperty(dom.window, "setInterval", {
    configurable: true,
    value: (callback: () => void) => {
      const id = nextTimerId++;
      callbacks.set(id, callback);
      return id;
    },
  });
  Object.defineProperty(dom.window, "clearInterval", {
    configurable: true,
    value: (id: number) => callbacks.delete(id),
  });

  const { render, screen, act } = await import("@testing-library/react");
  const userEvent = (await import("@testing-library/user-event")).default;
  const user = userEvent.setup();
  const { AlarmPanel } = await import("../src/app/sleep-tools");
  let setHarnessMotionEvents: (events: number[]) => void = () => undefined;
  let stopCalls = 0;
  const alarmSettings = { ...initialSettings, stopRecordingAtAlarm: true };
  function Harness() {
    const [open, setOpen] = useState(false);
    const [motionEvents, setMotionEvents] = useState<number[]>([]);
    setHarnessMotionEvents = setMotionEvents;
    return (
      <>
        <button onClick={() => setOpen(true)}>open alarm settings</button>
        <AlarmPanel
          settings={alarmSettings}
          recordingActive={false}
          recordingInProgress
          currentLevel={0}
          audioMeterAvailable={false}
          motionSensorStatus="unavailable"
          motionEvents={motionEvents}
          open={open}
          startAfterSave={false}
          onClose={() => setOpen(false)}
          onStartRecording={() => undefined}
          onAlarmStart={() => stopCalls++}
          onRinging={() => setOpen(true)}
          onSave={async () => true}
        />
      </>
    );
  }

  const view = render(<Harness />);
  try {
    assert.equal(callbacks.size, 1);
    now += 60_000;
    await act(async () => {
      setHarnessMotionEvents([now]);
    });
    await act(async () => {
      callbacks.forEach((callback) => callback());
    });
    assert.ok(
      await screen.findByRole("dialog", { name: "Пора просыпаться" }),
      "the ring callback must reveal the alarm dialog even when it was closed",
    );
    assert.equal(
      stopCalls,
      1,
      "a paused but still-active recording session must stop when the alarm rings",
    );
    assert.match(
      screen.getByRole("alert").textContent ?? "",
      /Будильник звонит/,
    );
    assert.ok(document.querySelector(".alarm-panel-fieldset.is-ringing"));
    assert.equal(
      screen
        .getByRole("button", { name: "Остановить будильник" })
        .classList.contains("button-primary"),
      true,
    );
    const closeButton = screen.getByRole("button", {
      name: "Закрыть настройки будильника",
    });
    assert.equal(document.activeElement, closeButton);
    await user.tab({ shift: true });
    assert.equal(
      document.activeElement,
      screen.getByRole("button", { name: /Ещё 5 минут/ }),
      "keyboard focus should wrap to the last control instead of leaving the modal",
    );
    assert.ok(screen.getByRole("button", { name: /Остановить/ }));
    assert.ok(screen.getByRole("button", { name: /Ещё 5 минут/ }));
    await user.click(
      screen.getByRole("button", { name: "Остановить будильник" }),
    );
    await screen.findByRole("dialog", { name: "Будильник" });
    assert.equal(screen.queryByRole("alert"), null);
    await user.click(screen.getByRole("button", { name: "Выбрать минуты" }));
    await user.selectOptions(
      screen.getByRole("combobox", { name: "Точная минута будильника" }),
      "13",
    );
    assert.equal(
      screen.getByRole("button", { name: "Выбрать минуты" }).textContent,
      "13",
    );
    await user.click(
      screen.getByRole("button", { name: "Закрыть настройки будильника" }),
    );
    assert.equal(screen.queryByRole("dialog", { name: "Будильник" }), null);
    await user.click(
      screen.getByRole("button", { name: "open alarm settings" }),
    );
    await screen.findByRole("dialog", { name: "Будильник" });
    assert.equal(
      screen.getByRole("button", { name: "Выбрать минуты" }).textContent,
      "01",
      "closing without saving should discard the edited alarm time",
    );
    await user.selectOptions(screen.getByLabelText("Звук будильника"), "rain");
    await user.click(
      screen.getByRole("button", { name: "Сохранить будильник" }),
    );
    await screen.findByRole("button", { name: "Будильник сохранён" });
    await user.selectOptions(screen.getByLabelText("Звук будильника"), "piano");
    assert.ok(screen.getByRole("button", { name: "Сохранить будильник" }));

    type DeferredReader = {
      result: string | null;
      onload: ((event: ProgressEvent<FileReader>) => void) | null;
      onerror: ((event: ProgressEvent<FileReader>) => void) | null;
      readAsDataURL: (file: Blob) => void;
    };
    const readers: DeferredReader[] = [];
    class FakeFileReader implements DeferredReader {
      result: string | null = null;
      onload: DeferredReader["onload"] = null;
      onerror: DeferredReader["onerror"] = null;
      readAsDataURL() {
        readers.push(this);
      }
    }
    let deferAudioDecode = false;
    let resolveAudioDecode!: (buffer: AudioBuffer) => void;
    const audioDecode = new Promise<AudioBuffer>((resolve) => {
      resolveAudioDecode = resolve;
    });
    let gainDisconnections = 0;
    let startedSources = 0;
    class UploadAudioContext {
      state = "running";
      currentTime = 0;
      destination = {};
      async decodeAudioData(): Promise<AudioBuffer> {
        return deferAudioDecode
          ? audioDecode
          : ({ duration: 1 } as AudioBuffer);
      }
      createGain() {
        return {
          gain: {
            setValueAtTime() {},
            linearRampToValueAtTime() {},
          },
          connect() {},
          disconnect() {
            gainDisconnections += 1;
          },
        };
      }
      createBufferSource() {
        startedSources += 1;
        return {};
      }
      async close() {}
    }
    Object.defineProperty(globalThis, "AudioContext", {
      configurable: true,
      value: UploadAudioContext,
    });
    Object.defineProperty(
      dom.window.HTMLMediaElement.prototype,
      "canPlayType",
      {
        configurable: true,
        value: () => "",
      },
    );
    Object.defineProperty(globalThis, "FileReader", {
      configurable: true,
      value: FakeFileReader,
    });
    const upload = screen.getByLabelText("Загрузить свой звук будильника");
    await user.upload(
      upload,
      new dom.window.File(["first"], "first.mp3", { type: "audio/mpeg" }),
    );
    await user.upload(
      upload,
      new dom.window.File(["second"], "second.mp3", { type: "audio/mpeg" }),
    );
    await user.click(screen.getByRole("button", { name: "Выбрать минуты" }));
    await user.selectOptions(
      screen.getByRole("combobox", { name: "Точная минута будильника" }),
      "23",
    );
    assert.equal(readers.length, 2);
    readers[0].result = "data:audio/mpeg;base64,Zmlyc3Q=";
    readers[1].result = "data:audio/mpeg;base64,c2Vjb25k";
    await act(async () => {
      readers[0].onload?.(
        new dom.window.ProgressEvent(
          "load",
        ) as unknown as ProgressEvent<FileReader>,
      );
      readers[1].onload?.(
        new dom.window.ProgressEvent(
          "load",
        ) as unknown as ProgressEvent<FileReader>,
      );
    });
    assert.ok(await screen.findByText("Выбрано: second.mp3"));
    assert.equal(
      screen.getByRole("button", { name: "Выбрать минуты" }).textContent,
      "23",
      "finishing asynchronous file reading must not overwrite newer alarm edits",
    );

    await user.upload(
      upload,
      new dom.window.File(["discarded"], "discarded.mp3", {
        type: "audio/mpeg",
      }),
    );
    const discardedReader = readers[2];
    await user.selectOptions(screen.getByLabelText("Звук будильника"), "rain");
    discardedReader.result = "data:audio/mpeg;base64,ZGlzY2FyZGVk";
    await act(async () => {
      discardedReader.onload?.(
        new dom.window.ProgressEvent(
          "load",
        ) as unknown as ProgressEvent<FileReader>,
      );
    });
    assert.equal(
      (screen.getByLabelText("Звук будильника") as HTMLSelectElement).value,
      "rain",
      "a late file read must not override a newer sound selection",
    );
    assert.equal(screen.queryByText("Выбрано: discarded.mp3"), null);

    await user.upload(
      upload,
      new dom.window.File(["late"], "late.mp3", { type: "audio/mpeg" }),
    );
    const lateReader = readers[3];
    await user.click(
      screen.getByRole("button", { name: "Закрыть настройки будильника" }),
    );
    await user.click(
      screen.getByRole("button", { name: "open alarm settings" }),
    );
    await screen.findByRole("dialog", { name: "Будильник" });
    assert.equal(screen.queryByText("Выбрано: second.mp3"), null);
    lateReader.result = "data:audio/mpeg;base64,bGF0ZQ==";
    lateReader.onload?.(
      new dom.window.ProgressEvent(
        "load",
      ) as unknown as ProgressEvent<FileReader>,
    );
    assert.equal(screen.queryByText("Выбрано: late.mp3"), null);

    await user.upload(
      screen.getByLabelText("Загрузить свой звук будильника"),
      new dom.window.File(["preview"], "preview.mp3", {
        type: "audio/mpeg",
      }),
    );
    const previewReader = readers[4];
    previewReader.result = "data:audio/mpeg;base64,cHJldmlldw==";
    await act(async () => {
      previewReader.onload?.(
        new dom.window.ProgressEvent(
          "load",
        ) as unknown as ProgressEvent<FileReader>,
      );
    });
    deferAudioDecode = true;
    await user.click(screen.getByRole("button", { name: "Прослушать" }));
    await user.click(
      screen.getByRole("button", { name: "Закрыть настройки будильника" }),
    );
    await act(async () => {
      resolveAudioDecode({ duration: 1 } as AudioBuffer);
      await audioDecode;
      await Promise.resolve();
    });
    assert.equal(startedSources, 0, "closing cancels pending preview playback");
    assert.equal(
      gainDisconnections,
      1,
      "cancelled decoding releases its gain node",
    );
  } finally {
    view.unmount();
    Object.defineProperty(globalThis, "Date", {
      configurable: true,
      value: RealDate,
    });
    Object.defineProperty(globalThis, "FileReader", {
      configurable: true,
      value: RealFileReader,
    });
    if (originalAudioContext)
      Object.defineProperty(globalThis, "AudioContext", originalAudioContext);
    else Reflect.deleteProperty(globalThis, "AudioContext");
    if (originalCanPlayType)
      Object.defineProperty(
        dom.window.HTMLMediaElement.prototype,
        "canPlayType",
        originalCanPlayType,
      );
    else
      Reflect.deleteProperty(
        dom.window.HTMLMediaElement.prototype,
        "canPlayType",
      );
    Object.defineProperty(dom.window, "setInterval", {
      configurable: true,
      value: originalSetInterval,
    });
    Object.defineProperty(dom.window, "clearInterval", {
      configurable: true,
      value: originalClearInterval,
    });
    callbacks.clear();
  }
});

test("a later alarm with an earlier smart-wake window is not skipped", async () => {
  const RealDate = globalThis.Date;
  const start = new RealDate(2027, 0, 4, 7, 0, 0, 0).getTime();
  let now = start;
  class FakeDate extends RealDate {
    constructor(...args: ConstructorParameters<typeof Date>) {
      if (args.length) super(...args);
      else super(now);
    }
    static now() {
      return now;
    }
  }
  Object.defineProperty(globalThis, "Date", {
    configurable: true,
    value: FakeDate,
  });
  const callbacks = new Map<number, () => void>();
  let nextTimerId = 1;
  const originalSetInterval = dom.window.setInterval;
  const originalClearInterval = dom.window.clearInterval;
  Object.defineProperty(dom.window, "setInterval", {
    configurable: true,
    value: (callback: () => void) => {
      const id = nextTimerId++;
      callbacks.set(id, callback);
      return id;
    },
  });
  Object.defineProperty(dom.window, "clearInterval", {
    configurable: true,
    value: (id: number) => callbacks.delete(id),
  });
  const { render, screen, act } = await import("@testing-library/react");
  const { AlarmPanel } = await import("../src/app/sleep-tools");
  let ringCount = 0;
  const settings: AlarmSettings = {
    ...initialSettings,
    enabled: false,
    extraSchedules: [
      {
        id: "early-deadline",
        label: "Ближайший подъём",
        enabled: true,
        time: "07:10",
        bedtime: "23:00",
        repeatDays: [1, 2, 3, 4, 5, 6, 0],
        wakeWindowMinutes: 5,
      },
      {
        id: "earlier-window",
        label: "Раннее окно",
        enabled: true,
        time: "07:20",
        bedtime: "23:00",
        repeatDays: [1, 2, 3, 4, 5, 6, 0],
        wakeWindowMinutes: 20,
      },
    ],
  };
  const panel = (motionEvents: number[]) => (
    <AlarmPanel
      settings={settings}
      recordingActive
      currentLevel={0.5}
      audioMeterAvailable={false}
      motionSensorStatus="ready"
      motionEvents={motionEvents}
      open
      startAfterSave={false}
      onClose={() => undefined}
      onStartRecording={() => undefined}
      onAlarmStart={() => undefined}
      onRinging={() => {
        ringCount += 1;
      }}
      onSave={async () => true}
    />
  );
  const view = render(panel([]));
  try {
    const timerIds = [...callbacks.keys()];
    view.rerender(panel([start + 45_000, start + 60_000]));
    assert.deepEqual(
      [...callbacks.keys()],
      timerIds,
      "motion updates must not restart the alarm timer",
    );
    now += 60_000;
    await act(async () => {
      callbacks.forEach((callback) => callback());
    });
    assert.equal(
      ringCount,
      1,
      "the schedule whose wake window has opened should be evaluated, even when another alarm has an earlier target time",
    );
    assert.match(
      screen.getByRole("status").textContent ?? "",
      /датчик заметил повторные движения/i,
      "the earlier active wake window should trigger on valid motion bursts",
    );
  } finally {
    view.unmount();
    Object.defineProperty(globalThis, "Date", {
      configurable: true,
      value: RealDate,
    });
    Object.defineProperty(dom.window, "setInterval", {
      configurable: true,
      value: originalSetInterval,
    });
    Object.defineProperty(dom.window, "clearInterval", {
      configurable: true,
      value: originalClearInterval,
    });
    callbacks.clear();
  }
});

test("when several alarms are overdue, the earliest scheduled occurrence rings first", async () => {
  const RealDate = globalThis.Date;
  let now = new RealDate(2027, 0, 4, 7, 0, 0, 0).getTime();
  class FakeDate extends RealDate {
    constructor(...args: ConstructorParameters<typeof Date>) {
      if (args.length) super(...args);
      else super(now);
    }
    static now() {
      return now;
    }
  }
  Object.defineProperty(globalThis, "Date", {
    configurable: true,
    value: FakeDate,
  });
  const callbacks = new Map<number, () => void>();
  let nextTimerId = 1;
  const originalSetInterval = dom.window.setInterval;
  const originalClearInterval = dom.window.clearInterval;
  Object.defineProperty(dom.window, "setInterval", {
    configurable: true,
    value: (callback: () => void) => {
      const id = nextTimerId++;
      callbacks.set(id, callback);
      return id;
    },
  });
  Object.defineProperty(dom.window, "clearInterval", {
    configurable: true,
    value: (id: number) => callbacks.delete(id),
  });
  const { render, screen, act } = await import("@testing-library/react");
  const { AlarmPanel } = await import("../src/app/sleep-tools");
  const settings: AlarmSettings = {
    ...initialSettings,
    time: "07:02",
    extraSchedules: [
      {
        id: "earlier-alarm",
        label: "Ранний будильник",
        enabled: true,
        time: "07:01",
        bedtime: "23:00",
        repeatDays: [1, 2, 3, 4, 5, 6, 0],
        wakeWindowMinutes: 0,
      },
    ],
  };
  const view = render(
    <AlarmPanel
      settings={settings}
      recordingActive={false}
      currentLevel={0}
      audioMeterAvailable={false}
      motionSensorStatus="unavailable"
      motionEvents={[]}
      open
      startAfterSave={false}
      onClose={() => undefined}
      onStartRecording={() => undefined}
      onAlarmStart={() => undefined}
      onRinging={() => undefined}
      onSave={async () => true}
    />,
  );
  try {
    now += 3 * 60_000;
    await act(async () => callbacks.forEach((callback) => callback()));
    assert.match(
      screen.getByRole("status").textContent ?? "",
      /Ранний будильник: наступило выбранное время/,
      "a delayed timer should ring the earliest missed alarm rather than the first enabled row",
    );
  } finally {
    view.unmount();
    Object.defineProperty(globalThis, "Date", {
      configurable: true,
      value: RealDate,
    });
    Object.defineProperty(dom.window, "setInterval", {
      configurable: true,
      value: originalSetInterval,
    });
    Object.defineProperty(dom.window, "clearInterval", {
      configurable: true,
      value: originalClearInterval,
    });
    callbacks.clear();
  }
});

test("overlapping smart-wake windows choose the alarm with the nearest scheduled time", async () => {
  const RealDate = globalThis.Date;
  const start = new RealDate(2027, 0, 4, 7, 0, 0, 0).getTime();
  let now = start;
  class FakeDate extends RealDate {
    constructor(...args: ConstructorParameters<typeof Date>) {
      if (args.length) super(...args);
      else super(now);
    }
    static now() {
      return now;
    }
  }
  Object.defineProperty(globalThis, "Date", {
    configurable: true,
    value: FakeDate,
  });
  const callbacks = new Map<number, () => void>();
  let nextTimerId = 1;
  const originalSetInterval = dom.window.setInterval;
  const originalClearInterval = dom.window.clearInterval;
  Object.defineProperty(dom.window, "setInterval", {
    configurable: true,
    value: (callback: () => void) => {
      const id = nextTimerId++;
      callbacks.set(id, callback);
      return id;
    },
  });
  Object.defineProperty(dom.window, "clearInterval", {
    configurable: true,
    value: (id: number) => callbacks.delete(id),
  });
  const { render, screen, act } = await import("@testing-library/react");
  const { AlarmPanel } = await import("../src/app/sleep-tools");
  const settings: AlarmSettings = {
    ...initialSettings,
    enabled: false,
    extraSchedules: [
      {
        id: "later-deadline",
        label: "Поздний подъём",
        enabled: true,
        time: "07:20",
        bedtime: "23:00",
        repeatDays: [1, 2, 3, 4, 5, 6, 0],
        wakeWindowMinutes: 20,
      },
      {
        id: "near-deadline",
        label: "Ближайший подъём",
        enabled: true,
        time: "07:10",
        bedtime: "23:00",
        repeatDays: [1, 2, 3, 4, 5, 6, 0],
        wakeWindowMinutes: 5,
      },
    ],
  };
  const view = render(
    <AlarmPanel
      settings={settings}
      recordingActive
      currentLevel={0.5}
      audioMeterAvailable={false}
      motionSensorStatus="ready"
      motionEvents={[start + 5 * 60_000 + 15_000, start + 5 * 60_000 + 45_000]}
      open
      startAfterSave={false}
      onClose={() => undefined}
      onStartRecording={() => undefined}
      onAlarmStart={() => undefined}
      onRinging={() => undefined}
      onSave={async () => true}
    />,
  );
  try {
    now += 6 * 60_000;
    await act(async () => callbacks.forEach((callback) => callback()));
    const statuses = screen
      .getAllByRole("status")
      .map((element) => element.textContent ?? "")
      .join("\n");
    assert.match(
      statuses,
      /Ближайший подъём: датчик заметил повторные движения/,
      `when windows overlap, motion should select the active alarm whose scheduled time comes first; statuses: ${statuses}`,
    );
  } finally {
    view.unmount();
    Object.defineProperty(globalThis, "Date", {
      configurable: true,
      value: RealDate,
    });
    Object.defineProperty(dom.window, "setInterval", {
      configurable: true,
      value: originalSetInterval,
    });
    Object.defineProperty(dom.window, "clearInterval", {
      configurable: true,
      value: originalClearInterval,
    });
    callbacks.clear();
  }
});

test("snoozing one alarm does not suppress a different scheduled alarm", async () => {
  const RealDate = globalThis.Date;
  const start = new RealDate(2027, 0, 4, 7, 0, 0, 0).getTime();
  let now = start;
  class FakeDate extends RealDate {
    constructor(...args: ConstructorParameters<typeof Date>) {
      if (args.length) super(...args);
      else super(now);
    }
    static now() {
      return now;
    }
  }
  Object.defineProperty(globalThis, "Date", {
    configurable: true,
    value: FakeDate,
  });

  const callbacks = new Map<number, () => void>();
  let nextTimerId = 1;
  const originalSetInterval = dom.window.setInterval;
  const originalClearInterval = dom.window.clearInterval;
  Object.defineProperty(dom.window, "setInterval", {
    configurable: true,
    value: (callback: () => void) => {
      const id = nextTimerId++;
      callbacks.set(id, callback);
      return id;
    },
  });
  Object.defineProperty(dom.window, "clearInterval", {
    configurable: true,
    value: (id: number) => callbacks.delete(id),
  });

  const { render, screen, act } = await import("@testing-library/react");
  const userEvent = (await import("@testing-library/user-event")).default;
  const { AlarmPanel } = await import("../src/app/sleep-tools");
  let ringCount = 0;
  const settings: AlarmSettings = {
    ...initialSettings,
    enabled: false,
    extraSchedules: [
      {
        id: "first-alarm",
        label: "Первый будильник",
        enabled: true,
        time: "07:01",
        bedtime: "23:00",
        repeatDays: [1, 2, 3, 4, 5, 6, 0],
        wakeWindowMinutes: 0,
      },
      {
        id: "later-alarm",
        label: "Другой будильник",
        enabled: true,
        time: "07:03",
        bedtime: "23:00",
        repeatDays: [1, 2, 3, 4, 5, 6, 0],
        wakeWindowMinutes: 0,
      },
    ],
  };
  const view = render(
    <AlarmPanel
      settings={settings}
      recordingActive={false}
      currentLevel={0}
      audioMeterAvailable={false}
      motionSensorStatus="unavailable"
      motionEvents={[]}
      open
      startAfterSave={false}
      onClose={() => undefined}
      onStartRecording={() => undefined}
      onAlarmStart={() => undefined}
      onRinging={() => {
        ringCount += 1;
      }}
      onSave={async () => true}
    />,
  );
  const tick = async () => {
    await act(async () => {
      callbacks.forEach((callback) => callback());
    });
  };
  try {
    const user = userEvent.setup();
    now += 60_000;
    await tick();
    assert.equal(ringCount, 1);
    await user.click(screen.getByRole("button", { name: /Ещё 5 минут/ }));

    now += 120_000;
    await tick();
    assert.equal(
      ringCount,
      2,
      "the separate 07:03 schedule should ring while 07:01 is snoozed",
    );
    await user.click(screen.getByRole("button", { name: /Ещё 5 минут/ }));

    now += 180_000;
    await tick();
    assert.equal(
      ringCount,
      3,
      "the first alarm's snooze must still ring while the second alarm has its own snooze",
    );
    await user.click(screen.getByRole("button", { name: /Остановить/ }));

    now += 120_000;
    await tick();
    assert.equal(
      ringCount,
      4,
      "stopping the first alarm should not cancel the second alarm's pending snooze",
    );
  } finally {
    view.unmount();
    Object.defineProperty(globalThis, "Date", {
      configurable: true,
      value: RealDate,
    });
    Object.defineProperty(dom.window, "setInterval", {
      configurable: true,
      value: originalSetInterval,
    });
    Object.defineProperty(dom.window, "clearInterval", {
      configurable: true,
      value: originalClearInterval,
    });
    callbacks.clear();
  }
});

test("snoozing an early smart-wake alarm delays its scheduled-time fallback", async () => {
  const RealDate = globalThis.Date;
  const start = new RealDate(2027, 0, 4, 7, 0, 0, 0).getTime();
  let now = start;
  class FakeDate extends RealDate {
    constructor(...args: ConstructorParameters<typeof Date>) {
      if (args.length) super(...args);
      else super(now);
    }
    static now() {
      return now;
    }
  }
  Object.defineProperty(globalThis, "Date", {
    configurable: true,
    value: FakeDate,
  });
  const callbacks = new Map<number, () => void>();
  let nextTimerId = 1;
  const originalSetInterval = dom.window.setInterval;
  const originalClearInterval = dom.window.clearInterval;
  Object.defineProperty(dom.window, "setInterval", {
    configurable: true,
    value: (callback: () => void) => {
      const id = nextTimerId++;
      callbacks.set(id, callback);
      return id;
    },
  });
  Object.defineProperty(dom.window, "clearInterval", {
    configurable: true,
    value: (id: number) => callbacks.delete(id),
  });
  const { render, screen, act } = await import("@testing-library/react");
  const userEvent = (await import("@testing-library/user-event")).default;
  const { AlarmPanel } = await import("../src/app/sleep-tools");
  let ringCount = 0;
  const view = render(
    <AlarmPanel
      settings={{ ...initialSettings, wakeWindowMinutes: 10 }}
      recordingActive
      currentLevel={0}
      audioMeterAvailable={false}
      motionSensorStatus="ready"
      motionEvents={[now - 10_000, now - 5_000]}
      open
      startAfterSave={false}
      onClose={() => undefined}
      onStartRecording={() => undefined}
      onAlarmStart={() => undefined}
      onRinging={() => {
        ringCount += 1;
      }}
      onSave={async () => true}
    />,
  );
  const tick = async () => {
    await act(async () => {
      callbacks.forEach((callback) => callback());
    });
  };
  try {
    const user = userEvent.setup();
    await tick();
    assert.equal(ringCount, 1, "movement should trigger the early wake");
    await user.click(screen.getByRole("button", { name: /Ещё 5 минут/ }));

    now += 60_000;
    await tick();
    assert.equal(
      ringCount,
      1,
      "the scheduled-time fallback must not interrupt the five-minute snooze",
    );

    now += 4 * 60_000;
    await tick();
    assert.equal(
      ringCount,
      2,
      "the snoozed alarm should ring after five minutes",
    );
  } finally {
    view.unmount();
    Object.defineProperty(globalThis, "Date", {
      configurable: true,
      value: RealDate,
    });
    Object.defineProperty(dom.window, "setInterval", {
      configurable: true,
      value: originalSetInterval,
    });
    Object.defineProperty(dom.window, "clearInterval", {
      configurable: true,
      value: originalClearInterval,
    });
    callbacks.clear();
  }
});

test("stopping an early smart-wake alarm prevents stale motion from ringing it again", async () => {
  const RealDate = globalThis.Date;
  const start = new RealDate(2027, 0, 4, 7, 0, 0, 0).getTime();
  let now = start;
  class FakeDate extends RealDate {
    constructor(...args: ConstructorParameters<typeof Date>) {
      if (args.length) super(...args);
      else super(now);
    }
    static now() {
      return now;
    }
  }
  Object.defineProperty(globalThis, "Date", {
    configurable: true,
    value: FakeDate,
  });
  const callbacks = new Map<number, () => void>();
  let nextTimerId = 1;
  const originalSetInterval = dom.window.setInterval;
  const originalClearInterval = dom.window.clearInterval;
  Object.defineProperty(dom.window, "setInterval", {
    configurable: true,
    value: (callback: () => void) => {
      const id = nextTimerId++;
      callbacks.set(id, callback);
      return id;
    },
  });
  Object.defineProperty(dom.window, "clearInterval", {
    configurable: true,
    value: (id: number) => callbacks.delete(id),
  });
  const { render, screen, act } = await import("@testing-library/react");
  const userEvent = (await import("@testing-library/user-event")).default;
  const { AlarmPanel } = await import("../src/app/sleep-tools");
  let ringCount = 0;
  const view = render(
    <AlarmPanel
      settings={{ ...initialSettings, wakeWindowMinutes: 10 }}
      recordingActive
      currentLevel={0}
      audioMeterAvailable={false}
      motionSensorStatus="ready"
      motionEvents={[now - 10_000, now - 5_000]}
      open
      startAfterSave={false}
      onClose={() => undefined}
      onStartRecording={() => undefined}
      onAlarmStart={() => undefined}
      onRinging={() => {
        ringCount += 1;
      }}
      onSave={async () => true}
    />,
  );
  const tick = async () => {
    await act(async () => {
      callbacks.forEach((callback) => callback());
    });
  };
  try {
    const user = userEvent.setup();
    await tick();
    assert.equal(ringCount, 1);
    await user.click(screen.getByRole("button", { name: /Остановить/ }));
    await tick();
    now += 60_000;
    await tick();
    assert.equal(
      ringCount,
      1,
      "the dismissed early wake must not retrigger from the same movement events or at the scheduled fallback",
    );
    now += 24 * 60 * 60_000;
    await tick();
    assert.equal(
      ringCount,
      2,
      "dismissing an early wake must suppress only that occurrence, not future days",
    );
  } finally {
    view.unmount();
    Object.defineProperty(globalThis, "Date", {
      configurable: true,
      value: RealDate,
    });
    Object.defineProperty(dom.window, "setInterval", {
      configurable: true,
      value: originalSetInterval,
    });
    Object.defineProperty(dom.window, "clearInterval", {
      configurable: true,
      value: originalClearInterval,
    });
    callbacks.clear();
  }
});

test("alarm settings cannot be saved before a selected custom sound finishes loading", async () => {
  const originalFileReader = Object.getOwnPropertyDescriptor(
    globalThis,
    "FileReader",
  );
  const originalAudioContext = Object.getOwnPropertyDescriptor(
    globalThis,
    "AudioContext",
  );
  type DeferredReader = {
    result: string | null;
    onload: ((event: ProgressEvent<FileReader>) => void) | null;
    onerror: ((event: ProgressEvent<FileReader>) => void) | null;
    readAsDataURL: (file: Blob) => void;
  };
  const readers: DeferredReader[] = [];
  class FakeFileReader implements DeferredReader {
    result: string | null = null;
    onload: DeferredReader["onload"] = null;
    onerror: DeferredReader["onerror"] = null;
    readAsDataURL() {
      readers.push(this);
    }
  }
  Object.defineProperty(globalThis, "FileReader", {
    configurable: true,
    value: FakeFileReader,
  });
  class MockAudioContext {
    state = "running";
    async decodeAudioData() {
      return { duration: 1 } as AudioBuffer;
    }
    async close() {}
  }
  Object.defineProperty(globalThis, "AudioContext", {
    configurable: true,
    value: MockAudioContext,
  });
  const { render, screen, act, waitFor } =
    await import("@testing-library/react");
  const userEvent = (await import("@testing-library/user-event")).default;
  const { AlarmPanel } = await import("../src/app/sleep-tools");
  let savedAlarm: AlarmSettings | undefined;
  const view = render(
    <AlarmPanel
      settings={initialSettings}
      recordingActive={false}
      currentLevel={0}
      audioMeterAvailable={false}
      motionSensorStatus="unavailable"
      motionEvents={[]}
      open
      startAfterSave={false}
      onClose={() => undefined}
      onStartRecording={() => undefined}
      onAlarmStart={() => undefined}
      onRinging={() => undefined}
      onSave={async (alarm) => {
        savedAlarm = alarm;
        return true;
      }}
    />,
  );
  try {
    const user = userEvent.setup();
    const soundFile = new dom.window.File(["audio"], "wake.mp3", {
      type: "audio/mpeg",
    });
    const upload = screen.getByLabelText("Загрузить свой звук будильника");
    await user.upload(upload, soundFile);
    const saveButton = screen.getByRole("button", {
      name: "Сохранить будильник",
    });
    assert.equal(saveButton.matches(":disabled"), true);
    assert.ok(screen.getByText("Загружаем мелодию…"));

    readers[0].result = "data:audio/mpeg;base64,d2FrZQ==";
    await act(async () => {
      readers[0].onload?.(
        new dom.window.ProgressEvent(
          "load",
        ) as unknown as ProgressEvent<FileReader>,
      );
    });
    await waitFor(() => assert.equal(saveButton.matches(":disabled"), false));
    await user.click(saveButton);
    await screen.findByRole("button", { name: "Будильник сохранён" });
    assert.equal(savedAlarm?.sound, "custom");
    assert.equal(savedAlarm?.customAudioName, "wake.mp3");

    await user.upload(upload, soundFile);
    assert.equal(
      readers.length,
      2,
      "the same path can be selected again to reload a replaced audio file",
    );
  } finally {
    view.unmount();
    if (originalFileReader)
      Object.defineProperty(globalThis, "FileReader", originalFileReader);
    else Reflect.deleteProperty(globalThis, "FileReader");
    if (originalAudioContext)
      Object.defineProperty(globalThis, "AudioContext", originalAudioContext);
    else Reflect.deleteProperty(globalThis, "AudioContext");
  }
});

test("editing an alarm time cancels its pending snooze for the old occurrence", async () => {
  const RealDate = globalThis.Date;
  const start = new RealDate(2027, 0, 4, 7, 0, 0, 0).getTime();
  let now = start;
  class FakeDate extends RealDate {
    constructor(...args: ConstructorParameters<typeof Date>) {
      if (args.length) super(...args);
      else super(now);
    }
    static now() {
      return now;
    }
  }
  Object.defineProperty(globalThis, "Date", {
    configurable: true,
    value: FakeDate,
  });
  const callbacks = new Map<number, () => void>();
  let nextTimerId = 1;
  const originalSetInterval = dom.window.setInterval;
  const originalClearInterval = dom.window.clearInterval;
  Object.defineProperty(dom.window, "setInterval", {
    configurable: true,
    value: (callback: () => void) => {
      const id = nextTimerId++;
      callbacks.set(id, callback);
      return id;
    },
  });
  Object.defineProperty(dom.window, "clearInterval", {
    configurable: true,
    value: (id: number) => callbacks.delete(id),
  });
  const { render, screen, act } = await import("@testing-library/react");
  const userEvent = (await import("@testing-library/user-event")).default;
  const { AlarmPanel } = await import("../src/app/sleep-tools");
  let ringCount = 0;
  function Harness() {
    const [settings, setSettings] = useState({
      ...initialSettings,
      wakeWindowMinutes: 10,
    });
    return (
      <>
        <button onClick={() => setSettings({ ...settings, time: "07:10" })}>
          change alarm time
        </button>
        <AlarmPanel
          settings={settings}
          recordingActive
          currentLevel={0}
          audioMeterAvailable={false}
          motionSensorStatus="ready"
          motionEvents={[now - 10_000, now - 5_000]}
          open
          startAfterSave={false}
          onClose={() => undefined}
          onStartRecording={() => undefined}
          onAlarmStart={() => undefined}
          onRinging={() => {
            ringCount += 1;
          }}
          onSave={async () => true}
        />
      </>
    );
  }
  const view = render(<Harness />);
  const tick = async () => {
    await act(async () => {
      callbacks.forEach((callback) => callback());
    });
  };
  try {
    const user = userEvent.setup();
    await tick();
    assert.equal(ringCount, 1);
    await user.click(screen.getByRole("button", { name: /Ещё 5 минут/ }));
    await user.click(screen.getByRole("button", { name: "change alarm time" }));
    now += 5 * 60_000;
    await tick();
    assert.equal(
      ringCount,
      1,
      "an edited alarm must not fire an obsolete snooze from the previous target time",
    );
  } finally {
    view.unmount();
    Object.defineProperty(globalThis, "Date", {
      configurable: true,
      value: RealDate,
    });
    Object.defineProperty(dom.window, "setInterval", {
      configurable: true,
      value: originalSetInterval,
    });
    Object.defineProperty(dom.window, "clearInterval", {
      configurable: true,
      value: originalClearInterval,
    });
    callbacks.clear();
  }
});

test("an unreadable saved custom alarm sound falls back to a tone instead of staying silent", async () => {
  const originalAudioContext = Object.getOwnPropertyDescriptor(
    globalThis,
    "AudioContext",
  );
  let oscillatorStarts = 0;
  class MockAudioContext {
    state = "running";
    currentTime = 0;
    destination = {};
    async decodeAudioData(): Promise<AudioBuffer> {
      throw new Error("custom audio codec no longer decodes");
    }
    createGain() {
      return {
        gain: {
          cancelScheduledValues() {},
          setTargetAtTime() {},
          setValueAtTime() {},
          linearRampToValueAtTime() {},
        },
        connect() {},
        disconnect() {},
      } as unknown as GainNode;
    }
    createOscillator() {
      return {
        type: "sine",
        frequency: { value: 0, setTargetAtTime() {} },
        connect() {},
        disconnect() {},
        start() {
          oscillatorStarts += 1;
        },
        stop() {},
        onended: null,
      } as unknown as OscillatorNode;
    }
    async resume() {}
    async close() {}
  }
  Object.defineProperty(globalThis, "AudioContext", {
    configurable: true,
    value: MockAudioContext,
  });
  const { render, screen, waitFor } = await import("@testing-library/react");
  const userEvent = (await import("@testing-library/user-event")).default;
  const { AlarmPanel } = await import("../src/app/sleep-tools");
  const customAlarm: AlarmSettings = {
    ...initialSettings,
    sound: "custom",
    customAudioData: "data:audio/mpeg;base64,bm90IGF1ZGlv",
    customAudioName: "old-phone.mp3",
  };
  const view = render(
    <AlarmPanel
      settings={customAlarm}
      recordingActive={false}
      currentLevel={0}
      audioMeterAvailable={false}
      motionSensorStatus="unavailable"
      motionEvents={[]}
      open
      startAfterSave={false}
      onClose={() => undefined}
      onStartRecording={() => undefined}
      onAlarmStart={() => undefined}
      onRinging={() => undefined}
      onSave={async () => true}
    />,
  );
  try {
    await userEvent
      .setup()
      .click(screen.getByRole("button", { name: "Прослушать" }));
    await screen.findByText(
      "Своя мелодия недоступна. Включён резервный сигнал будильника.",
    );
    await waitFor(() => assert.equal(oscillatorStarts, 1));
  } finally {
    view.unmount();
    if (originalAudioContext)
      Object.defineProperty(globalThis, "AudioContext", originalAudioContext);
    else Reflect.deleteProperty(globalThis, "AudioContext");
  }
});

test("unreadable custom audio is rejected instead of replacing the alarm sound", async () => {
  const originalFileReader = Object.getOwnPropertyDescriptor(
    globalThis,
    "FileReader",
  );
  const originalAudioContext = Object.getOwnPropertyDescriptor(
    globalThis,
    "AudioContext",
  );
  type DeferredReader = {
    result: string | null;
    onload: ((event: ProgressEvent<FileReader>) => void) | null;
    onerror: ((event: ProgressEvent<FileReader>) => void) | null;
    onabort: ((event: ProgressEvent<FileReader>) => void) | null;
    readAsDataURL: (file: Blob) => void;
  };
  const readers: DeferredReader[] = [];
  class FakeFileReader implements DeferredReader {
    result: string | null = null;
    onload: DeferredReader["onload"] = null;
    onerror: DeferredReader["onerror"] = null;
    onabort: DeferredReader["onabort"] = null;
    readAsDataURL() {
      readers.push(this);
    }
  }
  let rejectDecode = true;
  class MockAudioContext {
    state = "running";
    async decodeAudioData(): Promise<AudioBuffer> {
      if (rejectDecode) throw new Error("unsupported or corrupt audio");
      return { duration: 1 } as AudioBuffer;
    }
    async close() {}
  }
  Object.defineProperty(globalThis, "FileReader", {
    configurable: true,
    value: FakeFileReader,
  });
  Object.defineProperty(globalThis, "AudioContext", {
    configurable: true,
    value: MockAudioContext,
  });
  const { act, render, screen, waitFor } =
    await import("@testing-library/react");
  const userEvent = (await import("@testing-library/user-event")).default;
  const { AlarmPanel } = await import("../src/app/sleep-tools");
  let savedAlarm: AlarmSettings | undefined;
  const view = render(
    <AlarmPanel
      settings={initialSettings}
      recordingActive={false}
      currentLevel={0}
      audioMeterAvailable={false}
      motionSensorStatus="unavailable"
      motionEvents={[]}
      open
      startAfterSave={false}
      onClose={() => undefined}
      onStartRecording={() => undefined}
      onAlarmStart={() => undefined}
      onRinging={() => undefined}
      onSave={async (alarm) => {
        savedAlarm = alarm;
        return true;
      }}
    />,
  );
  try {
    const user = userEvent.setup();
    await user.upload(
      screen.getByLabelText("Загрузить свой звук будильника"),
      new dom.window.File(["not audio"], "broken.mp3", {
        type: "audio/mpeg",
      }),
    );
    const invalidReader = readers.at(-1);
    assert.ok(invalidReader);
    invalidReader.result = "data:audio/mpeg;base64,bm90IGF1ZGlv";
    await act(async () => {
      invalidReader.onload?.(
        new dom.window.ProgressEvent(
          "load",
        ) as unknown as ProgressEvent<FileReader>,
      );
      await Promise.resolve();
    });
    assert.ok(
      await screen.findByText(
        "Не удалось декодировать аудио. Выберите файл MP3, M4A или WAV, поддерживаемый этим устройством.",
      ),
    );
    await waitFor(() =>
      assert.equal(
        screen
          .getByRole("button", { name: "Сохранить будильник" })
          .matches(":disabled"),
        false,
      ),
    );
    await user.click(
      screen.getByRole("button", { name: "Сохранить будильник" }),
    );
    await screen.findByRole("button", { name: "Будильник сохранён" });
    assert.equal(savedAlarm?.sound, "soft-chime");
    assert.equal(savedAlarm?.customAudioData, undefined);

    rejectDecode = false;
    await user.upload(
      screen.getByLabelText("Загрузить свой звук будильника"),
      new dom.window.File(["valid audio"], "valid.mp3", {
        type: "audio/mpeg",
      }),
    );
    const validReader = readers.at(-1);
    assert.ok(validReader);
    validReader.result = "data:audio/mpeg;base64,dmFsaWQ=";
    await act(async () => {
      validReader.onload?.(
        new dom.window.ProgressEvent(
          "load",
        ) as unknown as ProgressEvent<FileReader>,
      );
      await Promise.resolve();
    });
    await screen.findByText("Выбрано: valid.mp3");
    assert.equal(
      screen.queryByText(
        "Не удалось декодировать аудио. Выберите файл MP3, M4A или WAV, поддерживаемый этим устройством.",
      ),
      null,
      "a successful retry should clear the previous decode error",
    );

    await user.upload(
      screen.getByLabelText("Загрузить свой звук будильника"),
      new dom.window.File(["cancelled"], "cancelled.mp3", {
        type: "audio/mpeg",
      }),
    );
    const abortedReader = readers.at(-1);
    assert.ok(abortedReader);
    await act(async () => {
      abortedReader.onabort?.(
        new dom.window.ProgressEvent(
          "abort",
        ) as unknown as ProgressEvent<FileReader>,
      );
    });
    await screen.findByText("Чтение аудиофайла было отменено.");
    assert.equal(
      screen
        .getByRole("button", { name: "Сохранить будильник" })
        .matches(":disabled"),
      false,
      "an aborted file read must not leave alarm saving blocked forever",
    );
  } finally {
    view.unmount();
    if (originalFileReader)
      Object.defineProperty(globalThis, "FileReader", originalFileReader);
    else Reflect.deleteProperty(globalThis, "FileReader");
    if (originalAudioContext)
      Object.defineProperty(globalThis, "AudioContext", originalAudioContext);
    else Reflect.deleteProperty(globalThis, "AudioContext");
  }
});

test("a newer successful alarm save cancels the older saved-status timer", async () => {
  const originalSetTimeout = window.setTimeout;
  const originalClearTimeout = window.clearTimeout;
  const savedTimers: number[] = [];
  const clearedSavedTimers: number[] = [];
  window.setTimeout = ((...args: Parameters<typeof window.setTimeout>) => {
    const timer = originalSetTimeout(...args);
    if (args[1] === 2_500) savedTimers.push(timer);
    return timer;
  }) as typeof window.setTimeout;
  window.clearTimeout = ((timer) => {
    if (savedTimers.includes(Number(timer)))
      clearedSavedTimers.push(Number(timer));
    originalClearTimeout(timer);
  }) as typeof window.clearTimeout;

  const { fireEvent, render, screen } = await import("@testing-library/react");
  const userEvent = (await import("@testing-library/user-event")).default;
  const { AlarmPanel } = await import("../src/app/sleep-tools");
  const view = render(
    <AlarmPanel
      settings={initialSettings}
      recordingActive={false}
      currentLevel={0}
      audioMeterAvailable={false}
      motionSensorStatus="unavailable"
      motionEvents={[]}
      open
      startAfterSave={false}
      onClose={() => undefined}
      onStartRecording={() => undefined}
      onAlarmStart={() => undefined}
      onRinging={() => undefined}
      onSave={async () => true}
    />,
  );
  try {
    const user = userEvent.setup();
    await user.click(
      screen.getByRole("button", { name: "Сохранить будильник" }),
    );
    await screen.findByRole("button", { name: "Будильник сохранён" });
    fireEvent.change(screen.getByLabelText("Время отхода ко сну"), {
      target: { value: "22:30" },
    });
    await user.click(
      screen.getByRole("button", { name: "Сохранить будильник" }),
    );
    await screen.findByRole("button", { name: "Будильник сохранён" });
    assert.equal(savedTimers.length, 2);
    assert.deepEqual(clearedSavedTimers, [savedTimers[0]]);
  } finally {
    view.unmount();
    window.setTimeout = originalSetTimeout;
    window.clearTimeout = originalClearTimeout;
  }
});

test("invalid bedtime values cannot be silently replaced by settings normalization", async () => {
  const { fireEvent, render, screen } = await import("@testing-library/react");
  const userEvent = (await import("@testing-library/user-event")).default;
  const { AlarmPanel } = await import("../src/app/sleep-tools");
  let saveCalls = 0;
  const view = render(
    <AlarmPanel
      settings={{
        ...initialSettings,
        extraSchedules: [
          {
            id: "extra-bedtime",
            label: "Дополнительный",
            enabled: true,
            time: "08:15",
            bedtime: "23:00",
            repeatDays: [1, 2, 3, 4, 5, 6, 0],
            wakeWindowMinutes: 0,
          },
        ],
      }}
      recordingActive={false}
      currentLevel={0}
      audioMeterAvailable={false}
      motionSensorStatus="unavailable"
      motionEvents={[]}
      open
      startAfterSave={false}
      onClose={() => undefined}
      onStartRecording={() => undefined}
      onAlarmStart={() => undefined}
      onRinging={() => undefined}
      onSave={async () => {
        saveCalls += 1;
        return true;
      }}
    />,
  );
  try {
    const user = userEvent.setup();
    const saveButton = screen.getByRole("button", {
      name: "Сохранить будильник",
    });
    fireEvent.change(screen.getByLabelText("Время отхода ко сну"), {
      target: { value: "" },
    });
    await user.click(saveButton);
    assert.equal(saveCalls, 0);
    assert.ok(
      screen.getByText(
        "Укажите корректное время отхода ко сну для всех расписаний.",
      ),
    );

    fireEvent.change(screen.getByLabelText("Время отхода ко сну"), {
      target: { value: "22:00" },
    });
    fireEvent.change(screen.getByLabelText("Время отбоя Дополнительный"), {
      target: { value: "" },
    });
    await user.click(saveButton);
    assert.equal(saveCalls, 0);
    assert.ok(
      screen.getByText(
        "Укажите корректное время отхода ко сну для всех расписаний.",
      ),
    );
  } finally {
    view.unmount();
  }
});

test("invalid extra alarm times cannot be silently dropped by settings normalization", async () => {
  const { fireEvent, render, screen } = await import("@testing-library/react");
  const userEvent = (await import("@testing-library/user-event")).default;
  const { AlarmPanel } = await import("../src/app/sleep-tools");
  let saveCalls = 0;
  const view = render(
    <AlarmPanel
      settings={{
        ...initialSettings,
        extraSchedules: [
          {
            id: "extra",
            label: "Дополнительный",
            enabled: true,
            time: "08:15",
            bedtime: "23:00",
            repeatDays: [1, 2, 3, 4, 5, 6, 0],
            wakeWindowMinutes: 0,
          },
        ],
      }}
      recordingActive={false}
      currentLevel={0}
      audioMeterAvailable={false}
      motionSensorStatus="unavailable"
      motionEvents={[]}
      open
      startAfterSave={false}
      onClose={() => undefined}
      onStartRecording={() => undefined}
      onAlarmStart={() => undefined}
      onRinging={() => undefined}
      onSave={async () => {
        saveCalls += 1;
        return true;
      }}
    />,
  );
  try {
    const user = userEvent.setup();
    fireEvent.change(screen.getByLabelText("Время подъёма Дополнительный"), {
      target: { value: "" },
    });
    await user.click(
      screen.getByRole("button", { name: "Сохранить будильник" }),
    );
    assert.equal(saveCalls, 0);
    assert.ok(
      screen.getByText(
        "Укажите корректное время для каждого дополнительного расписания.",
      ),
    );
  } finally {
    view.unmount();
  }
});

test("AudioContext construction failure is reported instead of silently showing a playing alarm", async () => {
  const original = Object.getOwnPropertyDescriptor(globalThis, "AudioContext");
  class UnavailableAudioContext {
    constructor() {
      throw new Error("Audio output unavailable");
    }
  }
  Object.defineProperty(globalThis, "AudioContext", {
    configurable: true,
    value: UnavailableAudioContext,
  });
  const { render, screen, fireEvent, act } =
    await import("@testing-library/react");
  const { AlarmPanel } = await import("../src/app/sleep-tools");
  const view = render(
    <AlarmPanel
      settings={initialSettings}
      recordingActive={false}
      currentLevel={0}
      audioMeterAvailable={false}
      motionSensorStatus="unavailable"
      motionEvents={[]}
      open
      startAfterSave={false}
      onClose={() => undefined}
      onStartRecording={() => undefined}
      onAlarmStart={() => undefined}
      onRinging={() => undefined}
      onSave={async () => true}
    />,
  );
  try {
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Прослушать" }));
      await Promise.resolve();
    });
    assert.ok(
      await screen.findByText(
        "Не удалось воспроизвести будильник. Проверьте вывод звука на устройстве.",
      ),
    );
  } finally {
    view.unmount();
    if (original) Object.defineProperty(globalThis, "AudioContext", original);
    else Reflect.deleteProperty(globalThis, "AudioContext");
  }
});
