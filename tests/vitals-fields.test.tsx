import test, { after, afterEach } from "node:test";
import assert from "node:assert/strict";
import React, { useState } from "react";
import { readFileSync } from "node:fs";
import { JSDOM } from "jsdom";
import type { Vitals } from "../src/lib/bp-correlation";

const dom = new JSDOM("<!doctype html><html lang='ru'><body></body></html>", {
  url: "https://vitals.test/",
  pretendToBeVisual: true,
});
Object.assign(globalThis, {
  window: dom.window,
  document: dom.window.document,
  Node: dom.window.Node,
  HTMLElement: dom.window.HTMLElement,
  Event: dom.window.Event,
  MouseEvent: dom.window.MouseEvent,
  KeyboardEvent: dom.window.KeyboardEvent,
  IS_REACT_ACT_ENVIRONMENT: true,
});
Object.defineProperty(globalThis, "navigator", {
  configurable: true,
  value: dom.window.navigator,
});
const ui = Promise.all([
  import("@testing-library/react"),
  import("@testing-library/user-event"),
  import("../src/components/VitalsFields"),
  import("../src/lib/bp-correlation"),
]).then(([testing, user, component, vitals]) => ({
  ...testing,
  userEvent: user.default,
  ...component,
  ...vitals,
}));
afterEach(async () => {
  (await ui).cleanup();
});
after(() => dom.window.close());

async function renderFields(
  period: "morning" | "evening",
  initial: Vitals = {},
  disabled = false,
) {
  const { render, screen, fireEvent, userEvent, VitalsFields, isValidVitals } =
    await ui;
  let latest = initial;
  let changes = 0;
  function Holder() {
    const [value, setValue] = useState(initial);
    return (
      <>
        <VitalsFields
          period={period}
          value={value}
          disabled={disabled}
          onChange={(next) => {
            latest = next;
            changes++;
            setValue(next);
          }}
        />
        <button disabled={!isValidVitals(value)}>Save fixture</button>
      </>
    );
  }
  render(<Holder />);
  const title = period === "morning" ? "Утро" : "Вечер";
  const label = (index: 1 | 2) =>
    title + " — время " + (index === 1 ? "первого" : "второго") + " замера";
  const input = (index: 1 | 2) =>
    screen.getByLabelText(label(index)) as HTMLInputElement;
  const clear = (index: 1 | 2) =>
    screen.getByRole("button", {
      name:
        title +
        " — очистить время " +
        (index === 1 ? "первого" : "второго") +
        " замера",
    });
  const save = () =>
    screen.getByRole("button", { name: "Save fixture" }) as HTMLButtonElement;
  return {
    screen,
    fireEvent,
    user: userEvent.setup(),
    input,
    clear,
    save,
    read: () => latest,
    changes: () => changes,
  };
}

for (const period of ["morning", "evening"] as const) {
  test(
    "optional " +
      period +
      " time fields render true empty text state, no native placeholder time",
    async () => {
      const { input, read, changes, save } = await renderFields(period);
      for (const index of [1, 2] as const) {
        const field = input(index);
        assert.equal(field.type, "text");
        assert.equal(field.getAttribute("inputmode"), "numeric");
        assert.equal(field.placeholder, "ЧЧ:ММ");
        assert.equal(field.value, "");
        assert.equal(field.required, false);
        assert.equal(field.getAttribute("aria-invalid"), "false");
      }
      assert.deepEqual(read(), {});
      assert.equal(changes(), 0);
      assert.equal(save().disabled, false);
    },
  );

  test(
    "optional " +
      period +
      " supports four-digit keyboard entry without guessed defaults and explicit clear",
    async () => {
      const { input, clear, user, read, save } = await renderFields(period, {
        sys: 120,
        dia: 80,
        sys2: 124,
        dia2: 82,
      });
      assert.equal(save().disabled, true);
      await user.type(input(1), "0730");
      assert.equal(input(1).value, "07:30");
      assert.deepEqual(read(), {
        sys: 120,
        dia: 80,
        sys2: 124,
        dia2: 82,
        time: "07:30",
      });
      assert.equal(save().disabled, true);
      await user.type(input(2), "0731");
      assert.equal(input(2).value, "07:31");
      assert.equal(save().disabled, false);
      await user.click(clear(1));
      assert.equal(input(1).value, "");
      assert.equal(document.activeElement, input(1));
      assert.equal("time" in read(), false);
      assert.equal(read().time2, "07:31");
      assert.equal(save().disabled, true);
      await user.clear(input(2));
      assert.equal(input(2).value, "");
      assert.equal("time2" in read(), false);
    },
  );

  test(
    "optional " +
      period +
      " incomplete/invalid time remains visible and blocks save",
    async () => {
      const { input, user, read, save, fireEvent } = await renderFields(
        period,
        { sys: 120, dia: 80 },
      );
      assert.equal(save().disabled, false);
      await user.type(input(1), "23");
      assert.equal(read().time, "23");
      assert.equal(input(1).value, "23");
      assert.equal(save().disabled, true);
      fireEvent.change(input(1), { target: { value: "24:00" } });
      assert.equal(read().time, "24:00");
      assert.equal(save().disabled, true);
      fireEvent.change(input(1), { target: { value: "23:59" } });
      assert.equal(read().time, "23:59");
      assert.equal(save().disabled, false);
      await user.clear(input(1));
      assert.equal("time" in read(), false);
      assert.equal(save().disabled, false);
    },
  );

  test(
    "optional " +
      period +
      " loaded values are displayed as actual stored times and can be cleared independently",
    async () => {
      const { input, clear, user, read } = await renderFields(period, {
        sys: 120,
        dia: 80,
        sys2: 124,
        dia2: 82,
        time: "23:59",
        time2: "00:00",
      });
      assert.equal(input(1).value, "23:59");
      assert.equal(input(2).value, "00:00");
      await user.click(clear(2));
      assert.equal(input(2).value, "");
      assert.equal(read().time, "23:59");
      assert.equal("time2" in read(), false);
    },
  );

  test(
    "optional " +
      period +
      " disabled fieldset disables actual text and clear controls",
    async () => {
      const { input, clear } = await renderFields(
        period,
        { sys: 120, dia: 80, time: "07:01" },
        true,
      );
      assert.equal(input(1).matches(":disabled"), true);
      assert.equal(input(2).matches(":disabled"), true);
      assert.equal(clear(1).matches(":disabled"), true);
    },
  );
}

for (const period of ["morning", "evening"] as const) {
  test(`${period} medication dropdown has an explicit mobile touch target and preserves optional boolean semantics`, async () => {
    const { screen, user, read, changes } = await renderFields(period);
    const medication = screen.getByRole("combobox", {
      name: /приём назначенных врачом препаратов/,
    }) as HTMLSelectElement;
    assert.equal(medication.value, "");
    assert.equal(medication.style.minHeight, "44px");
    assert.equal(medication.style.fontSize, "16px");
    assert.equal(changes(), 0);
    await user.selectOptions(medication, "yes");
    assert.equal(read().medication, true);
    await user.selectOptions(medication, "no");
    assert.equal(read().medication, false);
    await user.selectOptions(medication, "");
    assert.equal("medication" in read(), false);
  });
}

test("single-selection native controls share touch sizing without painting a second wrapped arrow", () => {
  const css = readFileSync(
    new URL("../src/app/globals.css", import.meta.url),
    "utf8",
  );
  const shared = css.match(
    /:root select:not\(\[multiple\]\):not\(\[size\]\)\s*\{([^}]+)\}/,
  );
  assert.ok(
    shared,
    "shared select rule covers profile, vitals, alarm, history, reports and analysis",
  );
  assert.match(shared[1], /-webkit-appearance:\s*none/);
  assert.match(shared[1], /min-height:\s*44px\s*!important/);
  assert.match(shared[1], /background-image:[^;]+!important/);
  assert.match(shared[1], /padding-inline-end:\s*32px/);
  const wrapped = css.match(
    /:root \.select-wrap select:not\(\[multiple\]\):not\(\[size\]\)\s*\{([^}]+)\}/,
  );
  assert.ok(wrapped);
  assert.match(wrapped[1], /background-image:\s*none\s*!important/);
  assert.match(
    css,
    /@media\s*\(forced-colors:\s*active\)[\s\S]*?appearance:\s*auto/,
  );
});
