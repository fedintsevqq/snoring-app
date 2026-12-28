import assert from "node:assert/strict";
import { test } from "node:test";
import React, { useState } from "react";
import { JSDOM } from "jsdom";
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

async function pickAlarmSound(value: string) {
  const { screen, fireEvent, within } = await import("@testing-library/react");
  const trigger = screen.getByRole("button", {
    name: "Звук будильника",
  });
  if (trigger.getAttribute("aria-expanded") !== "true")
    fireEvent.click(trigger);
  const radio = within(
    screen.getByRole("radiogroup", { name: "Звук будильника" }),
  )
    .getAllByRole("radio")
    .find((item) => (item as HTMLInputElement).value === value);
  assert.ok(radio, `missing alarm sound ${value}`);
  fireEvent.click(radio);
  assert.ok((radio as HTMLInputElement).checked);
  fireEvent.click(screen.getByRole("button", { name: "Готово" }));
}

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
      fireEvent.click(screen.getByRole("button", { name: "Остановить" }));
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
      fireEvent.click(screen.getByRole("button", { name: "Остановить" }));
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
      (screen.getByLabelText("Время подъёма") as HTMLInputElement).value,
      "06:45",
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
      screen.getByLabelText("Время подъёма").matches(":disabled"),
      true,
    );
    assert.equal(
      screen
        .getByRole("slider", { name: "Перетащить время подъёма" })
        .matches(":disabled"),
      true,
    );
    assert.equal(
      screen
        .getByRole("slider", { name: "Перетащить время подъёма" })
        .getAttribute("aria-valuetext"),
      "07:01",
    );
    const closeButton = screen.getByRole("button", {
      name: "Закрыть настройки будильника",
    });
    assert.equal(closeButton.getAttribute("aria-disabled"), "true");
    await user.click(closeButton);
    assert.ok(screen.getByRole("dialog", { name: "Будильник" }));
    assert.equal(
      screen
        .getByRole("button", { name: "Звук будильника" })
        .matches(":disabled"),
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
    await pickAlarmSound("rain");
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
      await screen.findByRole("dialog", { name: "Будильник" }),
      "the ring callback must reveal the alarm dialog even when it was closed",
    );
    assert.equal(
      stopCalls,
      1,
      "a paused but still-active recording session must stop when the alarm rings",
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
    const { fireEvent } = await import("@testing-library/react");
    fireEvent.change(screen.getByLabelText("Время подъёма"), {
      target: { value: "07:13" },
    });
    assert.equal(
      (screen.getByLabelText("Время подъёма") as HTMLInputElement).value,
      "07:13",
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
      (screen.getByLabelText("Время подъёма") as HTMLInputElement).value,
      "07:01",
      "closing without saving should discard the edited alarm time",
    );
    await pickAlarmSound("rain");
    await user.click(
      screen.getByRole("button", { name: "Сохранить будильник" }),
    );
    await screen.findByRole("button", { name: "Будильник сохранён" });
    await pickAlarmSound("piano");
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
        return deferAudioDecode ? audioDecode : ({} as AudioBuffer);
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
    fireEvent.change(screen.getByLabelText("Время подъёма"), {
      target: { value: "07:23" },
    });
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
    assert.ok(screen.getByText("Выбрано: second.mp3"));
    assert.equal(
      (screen.getByLabelText("Время подъёма") as HTMLInputElement).value,
      "07:23",
      "finishing asynchronous file reading must not overwrite newer alarm edits",
    );

    await user.upload(
      upload,
      new dom.window.File(["discarded"], "discarded.mp3", {
        type: "audio/mpeg",
      }),
    );
    const discardedReader = readers[2];
    await pickAlarmSound("rain");
    discardedReader.result = "data:audio/mpeg;base64,ZGlzY2FyZGVk";
    await act(async () => {
      discardedReader.onload?.(
        new dom.window.ProgressEvent(
          "load",
        ) as unknown as ProgressEvent<FileReader>,
      );
    });
    assert.equal(
      screen
        .getByRole("button", { name: "Звук будильника" })
        .getAttribute("data-selected-sound"),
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
      resolveAudioDecode({} as AudioBuffer);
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
  const view = render(
    <AlarmPanel
      settings={settings}
      recordingActive
      currentLevel={0.5}
      audioMeterAvailable={false}
      motionSensorStatus="ready"
      motionEvents={[start + 45_000, start + 60_000]}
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
  try {
    now += 60_000;
    await act(async () => {
      callbacks.forEach((callback) => callback());
    });
    assert.equal(
      ringCount,
      1,
      "the schedule whose wake window has opened should be evaluated, even when another alarm has an earlier target time",
    );
    assert.ok(
      screen.getByText(/датчик заметил повторные движения/i),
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
      return {} as AudioBuffer;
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
  let bufferStarts = 0;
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
    createBuffer(_channels: number, length: number) {
      const samples = new Float32Array(length);
      return { getChannelData: () => samples } as unknown as AudioBuffer;
    }
    createBufferSource() {
      return {
        buffer: null,
        loop: false,
        connect() {},
        disconnect() {},
        start() {
          bufferStarts += 1;
        },
        stop() {},
        onended: null,
      } as unknown as AudioBufferSourceNode;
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
    await waitFor(() => assert.equal(bufferStarts, 1));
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
      return {} as AudioBuffer;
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

test("motion updates preserve the wake timer and its latest movement signal", async () => {
  const { render, act } = await import("@testing-library/react");
  const { AlarmPanel } = await import("../src/app/sleep-tools");
  const RealDate = globalThis.Date;
  const now = new RealDate(2027, 0, 4, 7, 0, 0, 0).getTime();
  class FakeDate extends RealDate {
    constructor(...args: ConstructorParameters<typeof Date>) {
      if (args.length) super(...args);
      else super(now);
    }
    static now() {
      return now;
    }
  }
  const callbacks = new Map<number, () => void>();
  let nextId = 0;
  const set = dom.window.setInterval;
  const clear = dom.window.clearInterval;
  Object.defineProperty(globalThis, "Date", {
    configurable: true,
    value: FakeDate,
  });
  Object.defineProperty(dom.window, "setInterval", {
    configurable: true,
    value: (callback: () => void) => {
      callbacks.set(++nextId, callback);
      return nextId;
    },
  });
  Object.defineProperty(dom.window, "clearInterval", {
    configurable: true,
    value: (id: number) => callbacks.delete(id),
  });
  let ringCount = 0;
  const props = {
    settings: { ...initialSettings, wakeWindowMinutes: 10 },
    recordingActive: true,
    currentLevel: 0,
    audioMeterAvailable: false,
    motionSensorStatus: "ready" as const,
    open: true,
    startAfterSave: false,
    onClose: () => undefined,
    onStartRecording: () => undefined,
    onAlarmStart: () => undefined,
    onRinging: () => {
      ringCount++;
    },
    onSave: async () => true,
  };
  const view = render(<AlarmPanel {...props} motionEvents={[]} />);
  try {
    assert.equal(callbacks.size, 1);
    const timerId = [...callbacks.keys()][0];
    view.rerender(<AlarmPanel {...props} motionEvents={[now - 1000]} />);
    assert.ok(
      callbacks.has(timerId),
      "one motion burst must not replace the scheduled timer",
    );
    await act(async () => callbacks.get(timerId)?.());
    assert.equal(ringCount, 0);
    view.rerender(<AlarmPanel {...props} motionEvents={[now - 1000, now]} />);
    assert.ok(
      callbacks.has(timerId),
      "subsequent motion must not replace the timer",
    );
    await act(async () => callbacks.get(timerId)?.());
    assert.equal(
      ringCount,
      1,
      "the existing timer must see the latest motion bursts",
    );
  } finally {
    view.unmount();
    Object.defineProperty(globalThis, "Date", {
      configurable: true,
      value: RealDate,
    });
    Object.defineProperty(dom.window, "setInterval", {
      configurable: true,
      value: set,
    });
    Object.defineProperty(dom.window, "clearInterval", {
      configurable: true,
      value: clear,
    });
  }
});

test("24-hour dial edits independent endpoints by keyboard across midnight and preserves exact planned duration", async () => {
  const { render, screen, fireEvent } = await import("@testing-library/react");
  const { AlarmPanel } = await import("../src/app/sleep-tools");
  const view = render(
    <AlarmPanel
      settings={{ ...initialSettings, bedtime: "23:55", time: "07:00" }}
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
    const bed = screen.getByRole("slider", { name: "Перетащить время отбоя" });
    const wake = screen.getByRole("slider", {
      name: "Перетащить время подъёма",
    });
    assert.equal(bed.getAttribute("aria-valuetext"), "23:55");
    fireEvent.keyDown(bed, { key: "ArrowRight" });
    assert.equal(bed.getAttribute("aria-valuetext"), "00:00");
    assert.equal(wake.getAttribute("aria-valuetext"), "07:00");
    fireEvent.keyDown(wake, { key: "PageUp" });
    assert.equal(wake.getAttribute("aria-valuetext"), "07:15");
    assert.equal(
      (screen.getByLabelText("Время отхода ко сну") as HTMLInputElement).value,
      "00:00",
    );
    assert.equal(
      (screen.getByLabelText("Время подъёма") as HTMLInputElement).value,
      "07:15",
    );
    assert.ok(screen.getByText("7 ч 15 мин"));
    fireEvent.click(
      screen.getByRole("button", {
        name: "Сдвинуть весь интервал на 15 минут позже",
      }),
    );
    assert.equal(bed.getAttribute("aria-valuetext"), "00:15");
    assert.equal(wake.getAttribute("aria-valuetext"), "07:30");
    assert.ok(screen.getByText("7 ч 15 мин"));
  } finally {
    view.unmount();
  }
});

test("dial pointer movement independently adjusts bedtime, shifts arc and cancels without losing time", async () => {
  const { render, screen, fireEvent } = await import("@testing-library/react");
  const { SleepScheduleDial } = await import("../src/app/sleep-schedule-dial");
  function Harness() {
    const [schedule, setSchedule] = useState({
      bedtime: "23:00",
      time: "07:01",
    });
    return <SleepScheduleDial {...schedule} onChange={setSchedule} />;
  }
  const view = render(<Harness />);
  try {
    const graph = view.container.querySelector(
      ".sleep-dial-graph",
    ) as HTMLDivElement;
    graph.getBoundingClientRect = () => ({
      left: 0,
      top: 0,
      width: 320,
      height: 320,
      right: 320,
      bottom: 320,
      x: 0,
      y: 0,
      toJSON: () => ({}),
    });
    const bed = screen.getByRole("slider", { name: "Перетащить время отбоя" });
    const wake = screen.getByRole("slider", {
      name: "Перетащить время подъёма",
    });
    const point = {
      pointerId: 1,
      pointerType: "touch",
      isPrimary: true,
      button: 0,
    };
    fireEvent.pointerDown(bed, { ...point, clientX: 131, clientY: 52 });
    fireEvent.pointerMove(graph, { ...point, clientX: 160, clientY: 48 });
    fireEvent.pointerUp(graph, { ...point, clientX: 160, clientY: 48 });
    assert.equal(bed.getAttribute("aria-valuetext"), "00:00");
    assert.equal(wake.getAttribute("aria-valuetext"), "07:01");
    const arc = view.container.querySelector(".sleep-dial-range-hit")!;
    fireEvent.pointerDown(arc, { ...point, clientX: 272, clientY: 160 });
    fireEvent.pointerMove(graph, { ...point, clientX: 160, clientY: 272 });
    assert.equal(bed.getAttribute("aria-valuetext"), "06:00");
    assert.equal(wake.getAttribute("aria-valuetext"), "13:01");
    fireEvent.pointerCancel(graph, point);
    assert.equal(bed.getAttribute("aria-valuetext"), "00:00");
    assert.equal(wake.getAttribute("aria-valuetext"), "07:01");
  } finally {
    view.unmount();
  }
});

test("mobile plan does not schedule an alarm even with persisted enabled settings and saves times only", async () => {
  const { render, screen, fireEvent, act } =
    await import("@testing-library/react");
  const { AlarmPanel } = await import("../src/app/sleep-tools");
  const originalInterval = window.setInterval;
  let scheduled = 0;
  window.setInterval = (() => {
    scheduled += 1;
    return 100;
  }) as unknown as typeof window.setInterval;
  let saved: AlarmSettings | undefined;
  let ringCalls = 0;
  const view = render(
    <AlarmPanel
      settings={initialSettings}
      plannerOnly
      recordingActive={true}
      currentLevel={0}
      audioMeterAvailable={true}
      motionSensorStatus="ready"
      motionEvents={[Date.now()]}
      open
      startAfterSave={true}
      onClose={() => undefined}
      onStartRecording={() => undefined}
      onAlarmStart={() => {
        ringCalls += 1;
      }}
      onRinging={() => {
        ringCalls += 1;
      }}
      onSave={async (value) => {
        saved = value;
        return true;
      }}
    />,
  );
  try {
    assert.ok(screen.getByRole("dialog", { name: "План сна" }));
    assert.match(
      screen.getByRole("note").textContent ?? "",
      /звуковой будильник не срабатывает/,
    );
    assert.equal(
      screen.queryByRole("checkbox", { name: /Включить будильник/ }),
      null,
    );
    assert.equal(
      screen.queryByRole("button", { name: /начать запись/i }),
      null,
    );
    assert.equal(screen.queryByLabelText("Окно умного пробуждения"), null);
    assert.equal(scheduled, 0);
    fireEvent.change(screen.getByLabelText("Время подъёма"), {
      target: { value: "07:45" },
    });
    await act(async () => {
      fireEvent.click(
        screen.getByRole("button", { name: "Сохранить план сна" }),
      );
    });
    assert.equal(saved?.time, "07:45");
    assert.equal(
      saved?.enabled,
      true,
      "do not erase a persisted alarm preference or silently activate it",
    );
    assert.equal(ringCalls, 0);
    assert.equal(scheduled, 0);
  } finally {
    view.unmount();
    window.setInterval = originalInterval;
  }
});

test("original melody preview starts one looping source, uses fast fade, respects exact mute and stops", async () => {
  const originalAudioContext = Object.getOwnPropertyDescriptor(
    globalThis,
    "AudioContext",
  );
  let starts = 0;
  const stopTimes: number[] = [];
  const timers = new Map<number, { callback: () => void; delay: number }>();
  const originalSetTimeout = window.setTimeout;
  const originalClearTimeout = window.clearTimeout;
  let sequence = -100;
  window.setTimeout = ((
    callback: TimerHandler,
    delay?: number,
    ...args: unknown[]
  ) => {
    if (
      typeof callback === "function" &&
      delay !== undefined &&
      delay >= 12_000 &&
      delay <= 30_000
    ) {
      const id = --sequence;
      timers.set(id, { callback: () => callback(...args), delay });
      return id;
    }
    return originalSetTimeout(callback, delay, ...args);
  }) as unknown as typeof window.setTimeout;
  window.clearTimeout = ((id?: number) => {
    if (id !== undefined && timers.delete(id)) return;
    originalClearTimeout(id);
  }) as unknown as typeof window.clearTimeout;
  let loop = false;
  const ramps: Array<[number, number]> = [];
  class MockAudioContext {
    state = "running";
    currentTime = 10;
    destination = {};
    createBuffer(_channels: number, length: number, rate: number) {
      const samples = new Float32Array(length);
      assert.equal(rate, 24000);
      return { getChannelData: () => samples } as unknown as AudioBuffer;
    }
    createBufferSource() {
      return {
        buffer: null,
        loop: false,
        connect() {},
        disconnect() {},
        onended: null,
        start(this: { loop: boolean }) {
          starts += 1;
          loop = this.loop;
        },
        stop(when: number) {
          stopTimes.push(when);
        },
      } as unknown as AudioBufferSourceNode;
    }
    createGain() {
      return {
        gain: {
          setValueAtTime() {},
          linearRampToValueAtTime(value: number, target: number) {
            ramps.push([value, target]);
          },
          cancelScheduledValues() {},
          setTargetAtTime() {},
        },
        connect() {},
        disconnect() {},
      } as unknown as GainNode;
    }
    async close() {}
  }
  Object.defineProperty(globalThis, "AudioContext", {
    configurable: true,
    value: MockAudioContext,
  });
  const { render, screen, fireEvent, act } =
    await import("@testing-library/react");
  const { AlarmPanel } = await import("../src/app/sleep-tools");
  const { ALARM_MELODIES } = await import("../src/lib/alarm-melodies");
  const duration = ALARM_MELODIES.find(
    (melody) => melody.id === "aurora",
  )!.durationSeconds;
  const view = render(
    <AlarmPanel
      settings={{
        ...initialSettings,
        enabled: false,
        sound: "aurora",
        volume: 0,
        fadeSeconds: 60,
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
    assert.equal(
      screen
        .getByRole("button", { name: "Звук будильника" })
        .getAttribute("data-selected-sound"),
      "aurora",
    );
    assert.equal(starts, 0, "opening with a selected melody must not autoplay");
    await pickAlarmSound("piano");
    await pickAlarmSound("aurora");
    assert.equal(starts, 0, "selecting a melody must not autoplay");
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Прослушать" }));
    });
    assert.equal(starts, 1);
    assert.deepEqual(
      [...timers.values()].map(({ delay }) => delay),
      [duration * 1000],
    );
    assert.deepEqual(
      stopTimes,
      [10 + duration],
      "the WebAudio source must enforce a full-loop stop even if JS timers are throttled",
    );
    assert.equal(loop, true);
    assert.deepEqual(ramps, [[0, 11]]);
    await act(async () => {
      fireEvent.click(
        screen.getByRole("button", { name: "Остановить прослушивание" }),
      );
    });
    assert.deepEqual(stopTimes, [10 + duration, 10.2]);
    assert.equal(timers.size, 0);
    assert.ok(screen.getByRole("button", { name: "Прослушать" }));
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Прослушать" }));
    });
    assert.equal(starts, 2);
    assert.equal(timers.size, 1);
    await act(async () => {
      [...timers.values()][0].callback();
    });
    assert.equal(timers.size, 0);
    assert.ok(screen.getByRole("button", { name: "Прослушать" }));
  } finally {
    view.unmount();
    window.setTimeout = originalSetTimeout;
    window.clearTimeout = originalClearTimeout;
    if (originalAudioContext)
      Object.defineProperty(globalThis, "AudioContext", originalAudioContext);
    else Reflect.deleteProperty(globalThis, "AudioContext");
  }
});

test("studio collection is a separate optional group and saves the selected track without autoplay", async () => {
  const { render, screen, fireEvent, act, within } =
    await import("@testing-library/react");
  const { AlarmPanel } = await import("../src/app/sleep-tools");
  let saved: AlarmSettings | undefined;
  const view = render(
    <AlarmPanel
      settings={{ ...initialSettings, enabled: false }}
      plannerOnly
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
      onSave={async (value) => {
        saved = value;
        return true;
      }}
    />,
  );
  try {
    const trigger = screen.getByRole("button", {
      name: "Звук будильника",
    });
    fireEvent.click(trigger);
    const group = screen.getByRole("group", { name: "Студийная коллекция" });
    const options = within(group).getAllByRole("radio");
    assert.deepEqual(
      options.map((option) => (option as HTMLInputElement).value).sort(),
      [
        "studio-cedar",
        "studio-chamber",
        "studio-city",
        "studio-firstlight",
        "studio-neon",
        "studio-sunlit",
      ],
    );
    assert.equal(
      trigger.getAttribute("data-selected-sound"),
      "soft-chime",
      "existing default is unchanged",
    );
    assert.ok(
      within(screen.getByRole("group", { name: "Основные мелодии" })).getByRole(
        "radio",
        { name: /Полярное сияние/ },
      ),
    );
    await pickAlarmSound("studio-firstlight");
    assert.equal(
      trigger.getAttribute("data-selected-sound"),
      "studio-firstlight",
    );
    assert.ok(
      screen.getByRole("button", { name: "Прослушать" }),
      "selecting does not begin a preview",
    );
    await act(async () => {
      fireEvent.click(
        screen.getByRole("button", { name: "Сохранить план сна" }),
      );
    });
    assert.equal(saved?.sound, "studio-firstlight");
    assert.equal(saved?.enabled, false);
  } finally {
    view.unmount();
  }
});

test("studio preview loads only on demand, verifies local bytes, loops once, falls back visibly and aborts stale loading", async () => {
  const { render, screen, fireEvent, act, waitFor } =
    await import("@testing-library/react");
  const { AlarmPanel } = await import("../src/app/sleep-tools");
  const { STUDIO_ALARM_MELODIES } =
    await import("../src/lib/studio-alarm-audio");
  const { readFileSync } = await import("node:fs");
  const melody = STUDIO_ALARM_MELODIES.find(
    (item) => item.id === "studio-firstlight",
  )!;
  const bytes = new Uint8Array(
    readFileSync(
      new URL(`../public/audio/alarm/${melody.file}`, import.meta.url),
    ),
  );
  const originalFetch = globalThis.fetch;
  const originalAudioContext = Object.getOwnPropertyDescriptor(
    globalThis,
    "AudioContext",
  );
  let mode: "success" | "failure" | "pending" = "success";
  let fetched = 0;
  let decoded = 0;
  let aborted = false;
  const starts: Array<{ buffer: AudioBuffer; loop: boolean }> = [];
  const stops: number[] = [];
  const makeBuffer = (
    channels: number,
    length: number,
    sampleRate: number,
    audible = false,
  ) => {
    const data = Array.from({ length: channels }, () =>
      new Float32Array(length).fill(audible ? 0.06 : 0),
    );
    return {
      numberOfChannels: channels,
      length,
      sampleRate,
      duration: length / sampleRate,
      getChannelData: (ch: number) => data[ch],
    } as unknown as AudioBuffer;
  };
  class MockAudioContext {
    state = "running";
    sampleRate = melody.sampleRate;
    currentTime = 10;
    destination = {};
    createBuffer(channels: number, length: number, sampleRate: number) {
      return makeBuffer(channels, length, sampleRate);
    }
    async decodeAudioData(data: ArrayBuffer) {
      assert.equal(data.byteLength, melody.bytes);
      decoded += 1;
      return makeBuffer(2, melody.frames, melody.sampleRate, true);
    }
    createBufferSource() {
      return {
        buffer: null,
        loop: false,
        connect() {},
        disconnect() {},
        onended: null,
        start(this: { buffer: AudioBuffer; loop: boolean }) {
          starts.push({ buffer: this.buffer, loop: this.loop });
        },
        stop(when: number) {
          stops.push(when);
        },
      } as unknown as AudioBufferSourceNode;
    }
    createGain() {
      return {
        gain: {
          setValueAtTime() {},
          linearRampToValueAtTime() {},
          cancelScheduledValues() {},
          setTargetAtTime() {},
        },
        connect() {},
        disconnect() {},
      } as unknown as GainNode;
    }
    async close() {}
  }
  const fetchMock: typeof fetch = async (input, init) => {
    assert.equal(String(input), `/audio/alarm/${melody.file}`);
    assert.equal(init?.credentials, "same-origin");
    assert.equal(init?.redirect, "error");
    fetched += 1;
    if (mode === "failure") return new Response(null, { status: 404 });
    if (mode === "pending")
      return new Promise<Response>((_, reject) => {
        init?.signal?.addEventListener(
          "abort",
          () => {
            aborted = true;
            reject(new DOMException("aborted", "AbortError"));
          },
          { once: true },
        );
      });
    return new Response(bytes);
  };
  Object.defineProperty(globalThis, "AudioContext", {
    value: MockAudioContext,
    configurable: true,
  });
  globalThis.fetch = fetchMock;
  const view = render(
    <AlarmPanel
      settings={{
        ...initialSettings,
        enabled: false,
        sound: "studio-firstlight",
      }}
      plannerOnly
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
    assert.equal(fetched, 0);
    assert.equal(starts.length, 0);
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Прослушать" }));
    });
    await waitFor(() => assert.equal(starts.length, 1));
    assert.equal(decoded, 1);
    assert.equal(starts[0].buffer.numberOfChannels, 2);
    assert.equal(starts[0].loop, true);
    assert.equal(stops[0], 10 + melody.durationSeconds);
    assert.equal(screen.queryByText(/Играет резервная мелодия/), null);
    await act(async () => {
      fireEvent.click(
        screen.getByRole("button", { name: "Остановить прослушивание" }),
      );
    });
    mode = "failure";
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Прослушать" }));
    });
    await screen.findByText(/Играет резервная мелодия/);
    assert.equal(starts.length, 2);
    assert.equal(starts[1].buffer.numberOfChannels, 1);
    assert.equal(
      screen
        .getByRole("button", { name: "Звук будильника" })
        .getAttribute("data-selected-sound"),
      melody.id,
      "fallback does not rewrite user selection",
    );
    await act(async () => {
      fireEvent.click(
        screen.getByRole("button", { name: "Остановить прослушивание" }),
      );
    });
    mode = "pending";
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Прослушать" }));
    });
    await waitFor(() => assert.equal(fetched, 3));
    await act(async () => {
      fireEvent.click(
        screen.getByRole("button", { name: "Остановить прослушивание" }),
      );
    });
    await waitFor(() => assert.equal(aborted, true));
    assert.equal(starts.length, 2);
    assert.equal(
      screen.queryByText(/Играет резервная мелодия/),
      null,
      "cancellation is not a failure and plays no fallback",
    );
  } finally {
    view.unmount();
    globalThis.fetch = originalFetch;
    if (originalAudioContext)
      Object.defineProperty(globalThis, "AudioContext", originalAudioContext);
    else Reflect.deleteProperty(globalThis, "AudioContext");
  }
});

test("Aurora alarm choices use accessible native radios, keyboard disclosure and no OS dropdowns", async () => {
  const { render, screen, within } = await import("@testing-library/react");
  const user = (await import("@testing-library/user-event")).default.setup();
  const { AlarmPanel } = await import("../src/app/sleep-tools");
  let saved: AlarmSettings | undefined;
  let closed = 0;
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
      onClose={() => {
        closed += 1;
      }}
      onStartRecording={() => undefined}
      onAlarmStart={() => undefined}
      onRinging={() => undefined}
      onSave={async (value) => {
        saved = value;
        return true;
      }}
    />,
  );
  try {
    const dialog = screen.getByRole("dialog", { name: "Будильник" });
    assert.ok(
      !dialog.querySelector("select"),
      "alarm choices must not use OS dropdowns",
    );
    const trigger = within(dialog).getByRole("button", {
      name: "Звук будильника",
    });
    assert.equal(trigger.getAttribute("aria-expanded"), "false");
    trigger.focus();
    await user.keyboard("{Enter}");
    const group = within(dialog).getByRole("radiogroup", {
      name: "Звук будильника",
    });
    assert.equal(within(group).getAllByRole("radio").length, 14);
    const selected = within(group).getByRole("radio", {
      checked: true,
    }) as HTMLInputElement;
    assert.equal(selected.value, "soft-chime");
    assert.equal(document.activeElement, selected);
    await user.keyboard("{ArrowRight}");
    assert.equal(trigger.getAttribute("data-selected-sound"), "wood-bird");
    await user.keyboard("{Escape}");
    assert.equal(trigger.getAttribute("aria-expanded"), "false");
    assert.equal(document.activeElement, trigger);
    assert.equal(closed, 0, "Escape closes the chooser, not its parent dialog");
    assert.ok(within(dialog).getByRole("button", { name: "Прослушать" }));
    const fade = within(dialog).getByRole("radiogroup", {
      name: "Плавное нарастание громкости",
    });
    await user.click(within(fade).getByRole("radio", { name: "30 секунд" }));
    const wake = within(dialog).getByRole("radiogroup", {
      name: "Окно умного пробуждения",
    });
    await user.click(
      within(wake).getByRole("radio", { name: "В течение последних 20 минут" }),
    );
    await user.click(
      within(dialog).getByRole("button", { name: "Сохранить будильник" }),
    );
    await within(dialog).findByRole("button", { name: "Будильник сохранён" });
    assert.equal(saved?.sound, "wood-bird");
    assert.equal(saved?.fadeSeconds, 30);
    assert.equal(saved?.wakeWindowMinutes, 20);
  } finally {
    view.unmount();
  }
});

test("custom alarm file picker is Russian, accessible and cancellation preserves the selected melody", async () => {
  const { render, screen, fireEvent } = await import("@testing-library/react");
  const { AlarmPanel } = await import("../src/app/sleep-tools");
  const view = render(
    <AlarmPanel
      settings={{ ...initialSettings, sound: "rain" }}
      plannerOnly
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
    const input = screen.getByLabelText(
      "Загрузить свой звук будильника",
    ) as HTMLInputElement;
    assert.equal(input.type, "file");
    assert.ok(input.accept.includes("audio/wav"));
    assert.ok(
      screen.queryByText("Выбрать аудиофайл"),
      "Visible Russian picker affordance required",
    );
    assert.ok(screen.getByText("Файл не выбран"));
    assert.ok(
      input.getAttribute("aria-describedby"),
      "The native file control must describe the visible file state",
    );
    assert.ok(
      input.closest("label")?.querySelector(".alarm-file-trigger-face"),
      "Real file input must be inside the custom labelled control",
    );
    input.focus();
    assert.equal(
      document.activeElement,
      input,
      "Real file input remains keyboard focusable",
    );
    fireEvent.change(input, { target: { files: [] } });
    assert.equal(
      screen
        .getByRole("button", { name: "Звук будильника" })
        .getAttribute("data-selected-sound"),
      "rain",
    );
    assert.ok(screen.getByText("Файл не выбран"));
    assert.equal(screen.queryByText("Загружаем мелодию…"), null);
    const volume = screen.getByRole("slider", {
      name: /Громкость/,
    }) as HTMLInputElement;
    assert.equal(volume.type, "range");
    assert.equal(
      volume.style.getPropertyValue("--alarm-volume-progress"),
      "70%",
    );
    fireEvent.change(volume, { target: { value: "0" } });
    assert.equal(
      volume.style.getPropertyValue("--alarm-volume-progress"),
      "0%",
    );
    assert.ok(screen.getByText("Громкость: 0%"));
    fireEvent.change(volume, { target: { value: "1" } });
    assert.equal(
      volume.style.getPropertyValue("--alarm-volume-progress"),
      "100%",
    );
  } finally {
    view.unmount();
  }
});

test("a suspended audio context with a pending resume cannot hang preview or start stale studio fetch", async () => {
  const { render, screen, fireEvent, act } =
    await import("@testing-library/react");
  const { AlarmPanel } = await import("../src/app/sleep-tools");
  const originalContext = Object.getOwnPropertyDescriptor(
    globalThis,
    "AudioContext",
  );
  const originalFetch = globalThis.fetch,
    originalSetTimeout = window.setTimeout,
    originalClearTimeout = window.clearTimeout;
  const timers = new Map<number, () => void>();
  let timerId = 100000;
  window.setTimeout = ((
    callback: () => void,
    delay: number,
    ...args: unknown[]
  ) => {
    if (delay === 3000) {
      const id = timerId++;
      timers.set(id, callback);
      return id;
    }
    return originalSetTimeout(callback, delay, ...args);
  }) as typeof window.setTimeout;
  window.clearTimeout = ((id: number) => {
    if (!timers.delete(id)) originalClearTimeout(id);
  }) as typeof window.clearTimeout;
  let resumeCalls = 0,
    gainCalls = 0,
    fetchCalls = 0,
    closed = 0,
    rejectLate: (error: Error) => void = () => undefined;
  class SuspendedContext {
    state = "suspended";
    resume() {
      resumeCalls++;
      return new Promise<void>((_, reject) => {
        rejectLate = reject;
      });
    }
    createGain() {
      gainCalls++;
      throw new Error("must not create a source when suspended");
    }
    async close() {
      closed++;
      this.state = "closed";
    }
  }
  Object.defineProperty(globalThis, "AudioContext", {
    configurable: true,
    value: SuspendedContext,
  });
  globalThis.fetch = async () => {
    fetchCalls++;
    throw new Error("must not fetch while suspended");
  };
  const view = render(
    <AlarmPanel
      settings={{ ...initialSettings, sound: "studio-firstlight" }}
      plannerOnly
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
    fireEvent.click(screen.getByRole("button", { name: "Прослушать" }));
    assert.equal(resumeCalls, 1, "resume is invoked in the user gesture");
    assert.ok(screen.getByRole("button", { name: "Остановить прослушивание" }));
    assert.equal(
      timers.size,
      1,
      "resume must have a bounded 3-second watchdog",
    );
    await act(async () => {
      [...timers.values()][0]();
    });
    assert.ok(screen.getByRole("button", { name: "Прослушать" }));
    assert.ok(screen.getByText(/Звук не удалось активировать/));
    assert.equal(gainCalls, 0);
    assert.equal(fetchCalls, 0);
    assert.equal(closed, 1);
    await act(async () => {
      rejectLate(new Error("late rejection after timeout"));
    });
    assert.equal(gainCalls, 0);
    assert.equal(fetchCalls, 0);
  } finally {
    view.unmount();
    globalThis.fetch = originalFetch;
    window.setTimeout = originalSetTimeout;
    window.clearTimeout = originalClearTimeout;
    if (originalContext)
      Object.defineProperty(globalThis, "AudioContext", originalContext);
    else Reflect.deleteProperty(globalThis, "AudioContext");
  }
});

test("stop cancels pending activation, late resume cannot start sound, and a new explicit gesture can retry", async () => {
  const { render, screen, fireEvent, act } =
    await import("@testing-library/react");
  const { AlarmPanel } = await import("../src/app/sleep-tools");
  const originalContext = Object.getOwnPropertyDescriptor(
      globalThis,
      "AudioContext",
    ),
    originalSet = window.setTimeout,
    originalClear = window.clearTimeout;
  const timers = new Map<number, () => void>();
  let timerId = 200000;
  window.setTimeout = ((
    callback: () => void,
    delay: number,
    ...args: unknown[]
  ) => {
    if (delay === 3000) {
      const id = timerId++;
      timers.set(id, callback);
      return id;
    }
    return originalSet(callback, delay, ...args);
  }) as typeof window.setTimeout;
  window.clearTimeout = ((id: number) => {
    if (!timers.delete(id)) originalClear(id);
  }) as typeof window.clearTimeout;
  let complete = () => undefined as void,
    resumes = 0,
    starts = 0;
  class DeferredContext {
    state = "suspended";
    currentTime = 10;
    destination = {};
    resume() {
      resumes++;
      return new Promise<void>((resolve) => {
        complete = () => {
          this.state = "running";
          resolve();
        };
      });
    }
    createBuffer(_channels: number, length: number) {
      const data = new Float32Array(length);
      return { getChannelData: () => data } as unknown as AudioBuffer;
    }
    createGain() {
      return {
        gain: {
          setValueAtTime() {},
          linearRampToValueAtTime() {},
          cancelScheduledValues() {},
          setTargetAtTime() {},
        },
        connect() {},
        disconnect() {},
      } as unknown as GainNode;
    }
    createBufferSource() {
      return {
        buffer: null,
        loop: false,
        onended: null,
        connect() {},
        disconnect() {},
        start() {
          starts++;
        },
        stop() {},
      } as unknown as AudioBufferSourceNode;
    }
    async close() {
      this.state = "closed";
    }
  }
  Object.defineProperty(globalThis, "AudioContext", {
    configurable: true,
    value: DeferredContext,
  });
  const view = render(
    <AlarmPanel
      settings={initialSettings}
      plannerOnly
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
    fireEvent.click(screen.getByRole("button", { name: "Прослушать" }));
    assert.equal(resumes, 1);
    assert.equal(timers.size, 1);
    fireEvent.click(
      screen.getByRole("button", { name: "Остановить прослушивание" }),
    );
    assert.equal(timers.size, 0);
    await act(async () => complete());
    assert.equal(starts, 0, "late resume must not replay cancelled request");
    assert.equal(screen.queryByText(/Звук не удалось активировать/), null);
    await act(async () =>
      fireEvent.click(screen.getByRole("button", { name: "Прослушать" })),
    );
    assert.equal(starts, 1, "new explicit preview on running context succeeds");
    fireEvent.click(
      screen.getByRole("button", { name: "Остановить прослушивание" }),
    );
  } finally {
    view.unmount();
    window.setTimeout = originalSet;
    window.clearTimeout = originalClear;
    if (originalContext)
      Object.defineProperty(globalThis, "AudioContext", originalContext);
    else Reflect.deleteProperty(globalThis, "AudioContext");
  }
});

test("resolved resume promise without running context is not success", async () => {
  const { render, screen, fireEvent, act } =
    await import("@testing-library/react");
  const { AlarmPanel } = await import("../src/app/sleep-tools");
  const originalContext = Object.getOwnPropertyDescriptor(
    globalThis,
    "AudioContext",
  );
  let gains = 0;
  class StillSuspended {
    state = "suspended";
    async resume() {}
    createGain() {
      gains++;
      throw new Error("must not create gain after false resume");
    }
    async close() {
      this.state = "closed";
    }
  }
  Object.defineProperty(globalThis, "AudioContext", {
    configurable: true,
    value: StillSuspended,
  });
  const view = render(
    <AlarmPanel
      settings={initialSettings}
      plannerOnly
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
    await act(async () =>
      fireEvent.click(screen.getByRole("button", { name: "Прослушать" })),
    );
    assert.equal(gains, 0);
    assert.ok(screen.getByText(/Звук не удалось активировать/));
    assert.ok(screen.getByRole("button", { name: "Прослушать" }));
  } finally {
    view.unmount();
    if (originalContext)
      Object.defineProperty(globalThis, "AudioContext", originalContext);
    else Reflect.deleteProperty(globalThis, "AudioContext");
  }
});

test("save-and-start persists selected alarm on blocked audio but requires explicit continue", async () => {
  const { render, screen, fireEvent, act } =
    await import("@testing-library/react");
  const { AlarmPanel } = await import("../src/app/sleep-tools");
  const originalContext = Object.getOwnPropertyDescriptor(
      globalThis,
      "AudioContext",
    ),
    originalSet = window.setTimeout,
    originalClear = window.clearTimeout;
  const timers = new Map<number, () => void>();
  let timerId = 300000;
  window.setTimeout = ((
    callback: () => void,
    delay: number,
    ...args: unknown[]
  ) => {
    if (delay === 3000) {
      const id = timerId++;
      timers.set(id, callback);
      return id;
    }
    return originalSet(callback, delay, ...args);
  }) as typeof window.setTimeout;
  window.clearTimeout = ((id: number) => {
    if (!timers.delete(id)) originalClear(id);
  }) as typeof window.clearTimeout;
  let saves = 0,
    starts = 0,
    resumes = 0;
  class Suspended {
    state = "suspended";
    resume() {
      resumes++;
      return new Promise<void>(() => undefined);
    }
    async close() {
      this.state = "closed";
    }
  }
  Object.defineProperty(globalThis, "AudioContext", {
    configurable: true,
    value: Suspended,
  });
  const view = render(
    <AlarmPanel
      settings={initialSettings}
      recordingActive={false}
      currentLevel={0}
      audioMeterAvailable={false}
      motionSensorStatus="unavailable"
      motionEvents={[]}
      open
      startAfterSave
      onClose={() => undefined}
      onStartRecording={() => starts++}
      onAlarmStart={() => undefined}
      onRinging={() => undefined}
      onSave={async () => {
        saves++;
        return true;
      }}
    />,
  );
  try {
    fireEvent.click(
      screen.getByRole("button", { name: "Сохранить выбор и начать запись" }),
    );
    assert.equal(resumes, 1);
    assert.equal(saves, 0);
    assert.equal(timers.size, 1);
    await act(async () => [...timers.values()][0]());
    assert.equal(saves, 1);
    assert.equal(
      starts,
      0,
      "no silent recording autostart if wake sound could not activate",
    );
    assert.ok(
      screen.getByText(
        /Будильник сохранён, но сейчас не удалось активировать звук/,
      ),
    );
    assert.ok(screen.getByRole("dialog", { name: "Будильник" }));
    assert.ok(screen.getByRole("button", { name: "Будильник сохранён" }));
    fireEvent.click(
      screen.getByRole("button", {
        name: "Продолжить без изменения будильника",
      }),
    );
    assert.equal(starts, 1);
  } finally {
    view.unmount();
    window.setTimeout = originalSet;
    window.clearTimeout = originalClear;
    if (originalContext)
      Object.defineProperty(globalThis, "AudioContext", originalContext);
    else Reflect.deleteProperty(globalThis, "AudioContext");
  }
});

async function staleAlarmHarness(
  options: {
    start?: number;
    settings?: Partial<AlarmSettings>;
    motion?: boolean;
  } = {},
) {
  const RealDate = globalThis.Date;
  let now = options.start ?? new RealDate(2027, 0, 4, 7, 0, 0, 0).getTime();
  class FakeDate extends RealDate {
    constructor(...args: ConstructorParameters<typeof Date>) {
      if (args.length) super(...args);
      else super(now);
    }
    static now() {
      return now;
    }
  }
  const audioDescriptor = Object.getOwnPropertyDescriptor(
    globalThis,
    "AudioContext",
  );
  let audioRequests = 0;
  // No real sound or AudioContext. Any attempted audio construction is counted.
  Object.defineProperty(globalThis, "AudioContext", {
    configurable: true,
    value: class {
      constructor() {
        audioRequests++;
        throw new Error("Synthetic audio guard");
      }
    },
  });
  Object.defineProperty(globalThis, "Date", {
    configurable: true,
    value: FakeDate,
  });
  const callbacks = new Map<number, () => void>();
  let timerId = 0;
  const originalSetInterval = dom.window.setInterval;
  const originalClearInterval = dom.window.clearInterval;
  Object.defineProperty(dom.window, "setInterval", {
    configurable: true,
    value: (callback: () => void) => {
      callbacks.set(++timerId, callback);
      return timerId;
    },
  });
  Object.defineProperty(dom.window, "clearInterval", {
    configurable: true,
    value: (id: number) => callbacks.delete(id),
  });
  const { render, screen, act, fireEvent } =
    await import("@testing-library/react");
  const { AlarmPanel } = await import("../src/app/sleep-tools");
  let ringCount = 0,
    stopCount = 0;
  const view = render(
    <AlarmPanel
      settings={{
        ...initialSettings,
        stopRecordingAtAlarm: true,
        ...options.settings,
      }}
      recordingActive
      recordingInProgress
      currentLevel={0}
      audioMeterAvailable={false}
      motionSensorStatus={options.motion ? "ready" : "unavailable"}
      motionEvents={options.motion ? [now - 10_000, now - 5_000] : []}
      open
      startAfterSave={false}
      onClose={() => undefined}
      onStartRecording={() => undefined}
      onAlarmStart={() => stopCount++}
      onRinging={() => ringCount++}
      onSave={async () => true}
    />,
  );
  return {
    screen,
    fireEvent,
    act,
    advance: (minutes: number) => {
      now += minutes * 60_000;
    },
    tick: async () => {
      await act(async () => {
        for (const callback of [...callbacks.values()]) callback();
      });
    },
    counts: () => ({ ringCount, stopCount, audioRequests }),
    cleanup: () => {
      view.unmount();
      Object.defineProperty(globalThis, "Date", {
        configurable: true,
        value: RealDate,
      });
      if (audioDescriptor)
        Object.defineProperty(globalThis, "AudioContext", audioDescriptor);
      else Reflect.deleteProperty(globalThis, "AudioContext");
      Object.defineProperty(dom.window, "setInterval", {
        configurable: true,
        value: originalSetInterval,
      });
      Object.defineProperty(dom.window, "clearInterval", {
        configurable: true,
        value: originalClearInterval,
      });
      callbacks.clear();
    },
  };
}

test("an alarm five minutes overdue is missed, never rings or stops a fresh recording, while the next current day remains valid", async () => {
  const h = await staleAlarmHarness();
  try {
    h.advance(6); // 07:06, deadline 07:01, exactly five minutes late
    await h.tick();
    assert.deepEqual(h.counts(), {
      ringCount: 0,
      stopCount: 0,
      audioRequests: 0,
    });
    assert.match(h.screen.getByRole("status").textContent ?? "", /пропущен/i);
    await h.tick();
    assert.deepEqual(h.counts(), {
      ringCount: 0,
      stopCount: 0,
      audioRequests: 0,
    });
    h.advance(24 * 60 - 5);
    await h.tick();
    assert.deepEqual(h.counts(), {
      ringCount: 1,
      stopCount: 1,
      audioRequests: 1,
    });
  } finally {
    h.cleanup();
  }
});

test("multi-day suspension never replays old occurrences but keeps a recent newly due civil occurrence", async () => {
  const h = await staleAlarmHarness();
  try {
    h.advance(2 * 24 * 60 + 2); // Wednesday 07:02, current deadline only a minute old
    await h.tick();
    assert.deepEqual(h.counts(), {
      ringCount: 0,
      stopCount: 0,
      audioRequests: 0,
    });
    await h.tick();
    assert.deepEqual(h.counts(), {
      ringCount: 1,
      stopCount: 1,
      audioRequests: 1,
    });
    await h.act(async () =>
      h.fireEvent.click(h.screen.getByRole("button", { name: "Остановить" })),
    );
    await h.tick();
    assert.deepEqual(h.counts(), {
      ringCount: 1,
      stopCount: 1,
      audioRequests: 1,
    });
  } finally {
    h.cleanup();
  }
});

test("a stale snooze after suspend expires without additional sound or recording stop", async () => {
  const h = await staleAlarmHarness();
  try {
    h.advance(1);
    await h.tick();
    assert.deepEqual(h.counts(), {
      ringCount: 1,
      stopCount: 1,
      audioRequests: 1,
    });
    await h.act(async () =>
      h.fireEvent.click(h.screen.getByRole("button", { name: /Ещё 5 минут/ })),
    );
    h.advance(10); // 07:11, snooze 07:06, exactly five minutes late
    await h.tick();
    assert.deepEqual(h.counts(), {
      ringCount: 1,
      stopCount: 1,
      audioRequests: 1,
    });
    assert.match(h.screen.getByRole("status").textContent ?? "", /пропущен/i);
  } finally {
    h.cleanup();
  }
});

test("a fresh delayed snooze remains valid even when its original target is older than five minutes", async () => {
  const h = await staleAlarmHarness();
  try {
    h.advance(1);
    await h.tick();
    await h.act(async () =>
      h.fireEvent.click(h.screen.getByRole("button", { name: /Ещё 5 минут/ })),
    );
    h.advance(8); // 07:09, snooze deadline 07:06 (only 3 minutes late)
    await h.tick();
    assert.deepEqual(h.counts(), {
      ringCount: 2,
      stopCount: 2,
      audioRequests: 2,
    });
  } finally {
    h.cleanup();
  }
});

test("an expired early snooze never rings late but preserves its future scheduled fallback", async () => {
  const h = await staleAlarmHarness({
    settings: { time: "07:20", wakeWindowMinutes: 30 },
    motion: true,
  });
  try {
    await h.tick();
    assert.deepEqual(h.counts(), {
      ringCount: 1,
      stopCount: 1,
      audioRequests: 1,
    });
    await h.act(async () =>
      h.fireEvent.click(h.screen.getByRole("button", { name: /Ещё 5 минут/ })),
    );
    h.advance(10);
    await h.tick();
    assert.deepEqual(h.counts(), {
      ringCount: 1,
      stopCount: 1,
      audioRequests: 1,
    });
    h.advance(10);
    await h.tick();
    assert.deepEqual(h.counts(), {
      ringCount: 2,
      stopCount: 2,
      audioRequests: 2,
    });
  } finally {
    h.cleanup();
  }
});

test("missed civil weekday around spring DST reschedules the next selected Sunday, not elapsed UTC time", async () => {
  const previousZone = process.env.TZ;
  process.env.TZ = "Europe/Berlin"; // process-local test only
  const start = Date.parse("2027-03-27T22:55:00Z"); // Saturday 23:55
  const h = await staleAlarmHarness({
    start,
    settings: { time: "02:30", repeatDays: [0] },
  });
  try {
    assert.equal(new Date().getHours(), 23);
    const missed = Date.parse("2027-03-28T01:35:00Z"); // 03:35, gap-forward deadline 03:30
    h.advance((missed - start) / 60_000);
    await h.tick();
    assert.deepEqual(h.counts(), {
      ringCount: 0,
      stopCount: 0,
      audioRequests: 0,
    });
    const next = Date.parse("2027-04-04T00:30:00Z"); // following Sunday 02:30
    h.advance((next - missed) / 60_000);
    await h.tick();
    assert.deepEqual(h.counts(), {
      ringCount: 1,
      stopCount: 1,
      audioRequests: 1,
    });
  } finally {
    h.cleanup();
    if (previousZone === undefined) delete process.env.TZ;
    else process.env.TZ = previousZone;
  }
});

test("missed first fall-DST occurrence cannot replay at repeated local time", async () => {
  const previousZone = process.env.TZ;
  process.env.TZ = "Europe/Berlin";
  const start = Date.parse("2027-10-31T00:25:00Z"); // first 02:25
  const h = await staleAlarmHarness({
    start,
    settings: { time: "02:30", repeatDays: [0] },
  });
  try {
    assert.equal(new Date().getHours(), 2);
    const repeated = Date.parse("2027-10-31T01:30:00Z"); // second 02:30, first target was an hour ago
    h.advance((repeated - start) / 60_000);
    await h.tick();
    await h.tick();
    assert.deepEqual(h.counts(), {
      ringCount: 0,
      stopCount: 0,
      audioRequests: 0,
    });
    const next = Date.parse("2027-11-07T01:30:00Z");
    h.advance((next - repeated) / 60_000);
    await h.tick();
    assert.deepEqual(h.counts(), {
      ringCount: 1,
      stopCount: 1,
      audioRequests: 1,
    });
  } finally {
    h.cleanup();
    if (previousZone === undefined) delete process.env.TZ;
    else process.env.TZ = previousZone;
  }
});
