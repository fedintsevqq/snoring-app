import { test, after, afterEach } from "node:test";
import assert from "node:assert/strict";
import React from "react";
import { JSDOM } from "jsdom";

const dom = new JSDOM("<!doctype html><html lang='ru'><body></body></html>", {
  url: "https://storage.test/",
  pretendToBeVisual: true,
});
Object.assign(globalThis, {
  window: dom.window,
  document: dom.window.document,
  Node: dom.window.Node,
  HTMLElement: dom.window.HTMLElement,
  IS_REACT_ACT_ENVIRONMENT: true,
});
Object.defineProperty(globalThis, "navigator", {
  configurable: true,
  value: dom.window.navigator,
});
const ui = Promise.all([
  import("@testing-library/react"),
  import("../src/components/NightStorageBudgetPanel"),
]).then(([testing, component]) => ({ ...testing, ...component }));
afterEach(async () => (await ui).cleanup());
after(() => dom.window.close());

test("native PCM sizes are visible; details remain collapsed until requested", async () => {
  const { render, screen, fireEvent, NightStorageBudgetPanel } = await ui;
  render(<NightStorageBudgetPanel storageEstimate={null} />);
  assert.match(screen.getByRole("status").textContent!, /0,92 ГБ.*1,38 ГБ/);
  assert.match(
    screen.getByRole("status").textContent!,
    /Не удалось оценить запас/,
  );
  const toggle = screen.getByRole("button", {
    name: "Расчёт места и ограничения",
  });
  assert.equal(toggle.getAttribute("aria-expanded"), "false");
  assert.equal(screen.queryByText(/С учётом временной копии/), null);
  fireEvent.click(toggle);
  assert.equal(toggle.getAttribute("aria-expanded"), "true");
  assert.match(
    screen.getByText(/С учётом временной копии/).textContent!,
    /С учётом временной копии/,
  );
  assert.match(
    screen.getByText(/Физически свободно:/).textContent!,
    /неизвестно/,
  );
  assert.match(
    screen.getByText(/Лимит хранилища приложения:/).textContent!,
    /неизвестно/,
  );
  assert.match(
    screen.getByText(/устройство — около 2,07 ГБ/).textContent!,
    /1,05 ГБ/,
  );
  assert.match(
    screen.getByText(/устройство — около 3,04 ГБ/).textContent!,
    /1,56 ГБ/,
  );
  assert.equal(screen.getAllByRole("button").length, 1);
  fireEvent.click(toggle);
  assert.equal(toggle.getAttribute("aria-expanded"), "false");
  assert.equal(
    document.getElementById(toggle.getAttribute("aria-controls")!)!.hidden,
    true,
  );
});

test("large origin quota does not assert physical capacity", async () => {
  const { render, screen, NightStorageBudgetPanel } = await ui;
  render(
    <NightStorageBudgetPanel storageEstimate={{ used: 0, quota: 10e9 }} />,
  );
  assert.match(
    screen.getByRole("status").textContent!,
    /Свободное место на устройстве неизвестно/,
  );
  assert.doesNotMatch(
    screen.getByRole("status").textContent!,
    /запаса достаточно/,
  );
});

test("low origin quota is visible despite unknown physical capacity", async () => {
  const { render, screen, NightStorageBudgetPanel } = await ui;
  render(
    <NightStorageBudgetPanel storageEstimate={{ used: 0.9e9, quota: 1e9 }} />,
  );
  assert.match(
    screen.getByRole("status").textContent!,
    /Лимит хранилища приложения не покрывает.*8 часов/,
  );
});

test("eight hours may fit origin quota but twelve do not", async () => {
  const { render, screen, NightStorageBudgetPanel } = await ui;
  render(
    <NightStorageBudgetPanel storageEstimate={{ used: 0, quota: 1.2e9 }} />,
  );
  assert.match(
    screen.getByRole("status").textContent!,
    /Лимит хранилища приложения не покрывает.*12 часов/,
  );
  assert.doesNotMatch(screen.getByRole("status").textContent!, /8 часов/);
});

test("known physical low space warns even when quota is abundant", async () => {
  const { render, screen, NightStorageBudgetPanel } = await ui;
  render(
    <NightStorageBudgetPanel
      storageEstimate={{ used: 0, quota: 10e9 }}
      volumeFreeBytes={0.1e9}
    />,
  );
  assert.match(
    screen.getByRole("status").textContent!,
    /Свободного места на устройстве мало.*8 часов/,
  );
});

test("two independent enough measurements are advisory only", async () => {
  const { render, screen, NightStorageBudgetPanel } = await ui;
  render(
    <NightStorageBudgetPanel
      storageEstimate={{ used: 0, quota: 10e9 }}
      volumeFreeBytes={10e9}
    />,
  );
  assert.match(
    screen.getByRole("status").textContent!,
    /По текущей оценке.*12 часов/,
  );
  assert.match(screen.getByRole("status").textContent!, /не гарантия/);
});

test("invalid data and zero free space are distinct", async () => {
  const { render, screen, NightStorageBudgetPanel } = await ui;
  const result = render(
    <NightStorageBudgetPanel
      storageEstimate={{ used: NaN, quota: Infinity }}
      volumeFreeBytes={-1}
    />,
  );
  assert.match(
    screen.getByRole("status").textContent!,
    /Не удалось оценить запас/,
  );
  result.rerender(
    <NightStorageBudgetPanel
      storageEstimate={{ used: 2e9, quota: 1e9 }}
      volumeFreeBytes={0}
    />,
  );
  assert.match(
    screen.getByRole("status").textContent!,
    /Свободного места на устройстве мало/,
  );
  assert.match(
    screen.getByRole("status").textContent!,
    /Лимит хранилища приложения не покрывает/,
  );
});
