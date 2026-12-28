import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import {
  act,
  cleanup,
  fireEvent,
  render,
  waitFor,
} from "@testing-library/react";
import { JSDOM } from "jsdom";
import {
  MorningCheckInPanel,
  type MorningCheckInPatch,
} from "../src/components/MorningCheckInPanel";

class FakeUtterance {
  voice?: { voiceURI: string };
  onend?: () => void;
  onerror?: () => void;
  lang = "";
  rate = 1;
  constructor(readonly text: string) {}
}
function browserFixture() {
  const dom = new JSDOM("<!doctype html><html><body></body></html>", {
    pretendToBeVisual: true,
    url: "https://local.test",
  });
  const globals = [
    "window",
    "document",
    "navigator",
    "HTMLElement",
    "SpeechSynthesisUtterance",
    "IS_REACT_ACT_ENVIRONMENT",
  ] as const;
  const previous = new Map(
    globals.map((key) => [
      key,
      Object.getOwnPropertyDescriptor(globalThis, key),
    ]),
  );
  const setGlobal = (key: string, value: unknown) =>
    Object.defineProperty(globalThis, key, {
      configurable: true,
      writable: true,
      value,
    });
  setGlobal("window", dom.window);
  setGlobal("document", dom.window.document);
  setGlobal("navigator", dom.window.navigator);
  setGlobal("HTMLElement", dom.window.HTMLElement);
  setGlobal("SpeechSynthesisUtterance", FakeUtterance);
  setGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  Object.defineProperty(dom.window, "SpeechSynthesisUtterance", {
    value: FakeUtterance,
  });
  Object.defineProperty(dom.window.document, "hasFocus", { value: () => true });
  let held = false;
  Object.defineProperty(dom.window.navigator, "locks", {
    value: {
      request: async (
        _name: string,
        _options: unknown,
        cb: (lock: unknown) => Promise<void>,
      ) => {
        if (held) {
          await cb(null);
          return;
        }
        held = true;
        try {
          await cb({ name: "lock" });
        } finally {
          held = false;
        }
      },
    },
  });
  const spoken: FakeUtterance[] = [];
  let cancelled = 0;
  let active: FakeUtterance | undefined;
  const synth = Object.assign(new dom.window.EventTarget(), {
    getVoices: () => [
      {
        voiceURI: "ru-local",
        name: "Local RU",
        lang: "ru-RU",
        localService: true,
      },
      {
        voiceURI: "en-local",
        name: "Local EN",
        lang: "en-US",
        localService: true,
      },
      { voiceURI: "cloud", name: "Cloud", lang: "ru-RU", localService: false },
    ],
    speaking: false,
    pending: false,
    paused: false,
    speak: (u: FakeUtterance) => {
      spoken.push(u);
      active = u;
    },
    cancel: () => {
      cancelled += 1;
      active = undefined;
    },
  });
  Object.defineProperty(dom.window, "speechSynthesis", { value: synth });
  return {
    spoken,
    get cancelled() {
      return cancelled;
    },
    end: () => {
      active?.onend?.();
      active = undefined;
    },
    blur: () => dom.window.dispatchEvent(new dom.window.Event("blur")),
    dispose: () => {
      cleanup();
      dom.window.close();
      for (const key of globals) {
        const p = previous.get(key);
        if (p) Object.defineProperty(globalThis, key, p);
        else Reflect.deleteProperty(globalThis, key);
      }
    },
  };
}
let dispose: (() => void) | undefined;
afterEach(() => {
  dispose?.();
  dispose = undefined;
});

test("actual morning check-in entry: opt in, local voice only, no automatic answer, explicit save unchanged", async () => {
  const f = browserFixture();
  dispose = f.dispose;
  const patches: MorningCheckInPatch[] = [];
  const view = render(
    <MorningCheckInPanel
      recordingId="synthetic"
      nightLabel="Synthetic"
      configuredKeys={["rested", "morningHeadache"]}
      voiceAllowed
      canSpeak={async () => true}
      onSave={async (patch) => {
        patches.push(patch);
        return true;
      }}
      onSkip={() => {}}
    />,
  );
  assert.equal(f.spoken.length, 0);
  fireEvent.click(view.getByRole("button", { name: "Ответить" }));
  assert.equal(view.queryByText("Local RU (ru-RU)"), null);
  fireEvent.click(view.getByRole("button", { name: "Включить озвучивание" }));
  assert.equal(view.queryByText("Cloud (ru-RU)"), null);
  assert.equal(f.spoken.length, 0);
  fireEvent.change(view.getByLabelText("Локальный голос"), {
    target: { value: "ru-local" },
  });
  fireEvent.click(view.getByRole("button", { name: "Озвучить вопрос" }));
  await waitFor(() => assert.equal(f.spoken.length, 1));
  assert.equal(f.spoken[0].text, "Насколько вы отдохнули?");
  assert.equal(patches.length, 0);
  await act(async () => f.end());
  fireEvent.click(view.getByRole("button", { name: "Следующий" }));
  assert.equal(f.spoken.length, 1);
  fireEvent.change(view.getByLabelText("Язык голоса"), {
    target: { value: "en" },
  });
  fireEvent.change(view.getByLabelText("Локальный голос"), {
    target: { value: "en-local" },
  });
  fireEvent.click(view.getByRole("button", { name: "Озвучить вопрос" }));
  await waitFor(() => assert.equal(f.spoken.length, 2));
  assert.equal(f.spoken[1].text, "Do you have a headache after waking up?");
  await act(async () => {
    f.blur();
  });
  assert.equal(f.cancelled, 1);
  fireEvent.click(view.getByRole("radio", { name: "5 — хорошо отдохнул" }));
  fireEvent.click(view.getByRole("button", { name: "Сохранить ответы" }));
  await waitFor(() => assert.equal(patches.length, 1));
  assert.deepEqual(patches[0], {
    recordingId: "synthetic",
    configuredKeys: ["rested", "morningHeadache"],
    touched: { rested: 5 },
  });
});
test("blocked ownership/platform: no enable or microphone prompt, typed answer and skip remain", () => {
  const f = browserFixture();
  dispose = f.dispose;
  let skipped = 0;
  const view = render(
    <MorningCheckInPanel
      recordingId="synthetic"
      nightLabel="Synthetic"
      configuredKeys={["rested"]}
      voiceAllowed={false}
      canSpeak={async () => false}
      onSave={async () => true}
      onSkip={() => {
        skipped += 1;
      }}
    />,
  );
  fireEvent.click(view.getByRole("button", { name: "Ответить" }));
  assert.equal(
    view.queryByRole("button", { name: "Включить озвучивание" }),
    null,
  );
  assert.ok(view.getByRole("radio", { name: "5 — хорошо отдохнул" }));
  assert.equal(f.spoken.length, 0);
  fireEvent.click(view.getByRole("button", { name: "Пропустить" }));
  assert.equal(skipped, 1);
});
test("active speech stops when recording state becomes blocked; no autoplay when it clears", async () => {
  const f = browserFixture();
  dispose = f.dispose;
  const props = {
    recordingId: "synthetic",
    nightLabel: "Synthetic",
    configuredKeys: ["rested"] as const,
    canSpeak: async () => true,
    onSave: async () => true,
    onSkip: () => {},
  };
  const view = render(<MorningCheckInPanel {...props} voiceAllowed />);
  fireEvent.click(view.getByRole("button", { name: "Ответить" }));
  fireEvent.click(view.getByRole("button", { name: "Включить озвучивание" }));
  fireEvent.change(view.getByLabelText("Локальный голос"), {
    target: { value: "ru-local" },
  });
  fireEvent.click(view.getByRole("button", { name: "Озвучить вопрос" }));
  await waitFor(() => assert.equal(f.spoken.length, 1));
  view.rerender(<MorningCheckInPanel {...props} voiceAllowed={false} />);
  await waitFor(() => assert.equal(f.cancelled, 1));
  view.rerender(<MorningCheckInPanel {...props} voiceAllowed />);
  assert.equal(f.spoken.length, 1);
});
test("manual stop and collapse cancel current utterance, never auto-next", async () => {
  const f = browserFixture();
  dispose = f.dispose;
  const view = render(
    <MorningCheckInPanel
      recordingId="synthetic"
      nightLabel="Synthetic"
      configuredKeys={["rested", "morningHeadache"]}
      voiceAllowed
      canSpeak={async () => true}
      onSave={async () => true}
      onSkip={() => {}}
    />,
  );
  fireEvent.click(view.getByRole("button", { name: "Ответить" }));
  fireEvent.click(view.getByRole("button", { name: "Включить озвучивание" }));
  fireEvent.change(view.getByLabelText("Локальный голос"), {
    target: { value: "ru-local" },
  });
  fireEvent.click(view.getByRole("button", { name: "Озвучить вопрос" }));
  await waitFor(() => assert.equal(f.spoken.length, 1));
  fireEvent.click(view.getByRole("button", { name: "Остановить" }));
  await waitFor(() => assert.equal(f.cancelled, 1));
  assert.equal(f.spoken.length, 1);
  fireEvent.click(view.getByRole("button", { name: "Озвучить вопрос" }));
  await waitFor(() => assert.equal(f.spoken.length, 2));
  fireEvent.click(view.getByRole("button", { name: "Свернуть" }));
  await waitFor(() => assert.equal(f.cancelled, 2));
  assert.equal(view.queryByRole("button", { name: "Озвучить вопрос" }), null);
});
