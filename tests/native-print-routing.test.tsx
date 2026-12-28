import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { afterEach, before, test } from "node:test";
import React from "react";
import { JSDOM } from "jsdom";
import { mockIPC, clearMocks } from "@tauri-apps/api/mocks";
import type { Recording } from "../src/lib/recordings";

const dom = new JSDOM("<!doctype html><html lang='ru'><body></body></html>", {
  pretendToBeVisual: true,
  url: "https://print-fixture.test/",
});
Object.assign(globalThis, {
  window: dom.window,
  document: dom.window.document,
  HTMLElement: dom.window.HTMLElement,
  Node: dom.window.Node,
  Event: dom.window.Event,
  MouseEvent: dom.window.MouseEvent,
  IS_REACT_ACT_ENVIRONMENT: true,
});
Object.defineProperty(globalThis, "navigator", {
  configurable: true,
  value: dom.window.navigator,
});
let ui: typeof import("@testing-library/react");
let PrintNightReportButton: typeof import("../src/app/night-print-report").PrintNightReportButton;
let CardioReport: typeof import("../src/components/CardioReport").CardioReport;
let NightCardio: typeof import("../src/components/CardioReport").NightCardio;
before(async () => {
  ui = await import("@testing-library/react");
  ({ PrintNightReportButton } = await import("../src/app/night-print-report"));
  ({ CardioReport, NightCardio } =
    await import("../src/components/CardioReport"));
});
afterEach(() => {
  ui.cleanup();
  clearMocks();
  Reflect.deleteProperty(globalThis, "isTauri");
});
const now = new Date(2026, 11, 27, 8).getTime();
const row: Recording = {
  id: "private-fixture-id",
  startedAt: now - 60 * 60 * 1000,
  duration: 3600,
  size: 0,
  mimeType: "audio/webm",
  status: "ready",
  samples: [],
  note: "private fixture note",
  rhythmModelAvailable: true,
  respiratoryAcousticEvents: [
    {
      id: "private-rhythm-id",
      kind: "rhythm-cycle",
      startSecond: 60,
      endSecond: 120,
      model: "fixture",
      score: 0.9,
    },
  ],
};
function platform(native: boolean, platformName: string, userAgent: string) {
  Object.defineProperty(globalThis, "isTauri", {
    configurable: true,
    value: native,
  });
  Object.defineProperty(dom.window.navigator, "platform", {
    configurable: true,
    value: platformName,
  });
  Object.defineProperty(dom.window.navigator, "userAgent", {
    configurable: true,
    value: userAgent,
  });
  Object.defineProperty(dom.window.navigator, "maxTouchPoints", {
    configurable: true,
    value: /iPhone|Android/.test(userAgent) ? 5 : 0,
  });
}

test("macOS night print explicitly invokes native dialog and keeps the selected report attached", async () => {
  platform(true, "MacIntel", "Macintosh");
  let browserPrints = 0;
  dom.window.print = () => {
    browserPrints++;
  };
  const commands: string[] = [];
  mockIPC((command) => {
    commands.push(command);
    return null;
  });
  ui.render(<PrintNightReportButton night={row} />);
  ui.fireEvent.click(
    ui.screen.getByRole("button", { name: "Печатный отчёт для сомнолога" }),
  );
  await ui.waitFor(() => assert.deepEqual(commands, ["plugin:webview|print"]));
  assert.equal(browserPrints, 0);
  // Tauri acknowledges dispatch, not necessarily native panel visibility.
  assert.ok(ui.screen.getByRole("button", { name: "Сохранить отчёт (HTML)" }));
  const report = document.querySelector(
    ".night-print-report[data-native-print-selected]",
  );
  assert.ok(report);
  assert.match(report.textContent ?? "", /не диагностикой апноэ/);
  assert.doesNotMatch(
    report.textContent ?? "",
    /private fixture note|private-fixture-id|private-rhythm-id/,
  );
});

test("macOS cardio portal survives asynchronous native panel launch and selects only its report", async () => {
  platform(true, "MacIntel", "Macintosh");
  let resolvePrint: (() => void) | undefined;
  const commands: string[] = [];
  mockIPC((command) => {
    commands.push(command);
    return new Promise<void>((resolve) => {
      resolvePrint = resolve;
    });
  });
  dom.window.print = () => {
    throw new Error("must not use blind print");
  };
  ui.render(
    <>
      <PrintNightReportButton night={row} />
      <CardioReport recordings={[row]} journals={{}} now={now} />
    </>,
  );
  const button = ui.screen.getByRole("button", {
    name: /Отчёт для врача/,
  }) as HTMLButtonElement;
  ui.fireEvent.click(button);
  await ui.waitFor(() => assert.deepEqual(commands, ["plugin:webview|print"]));
  assert.equal(button.disabled, true);
  assert.ok(
    document.querySelector(".doctor-report[data-native-print-selected]"),
  );
  assert.equal(
    document.querySelectorAll(".night-print-report[data-native-print-selected]")
      .length,
    1,
  );
  await ui.act(async () => {
    resolvePrint?.();
  });
  assert.equal(button.disabled, false);
  assert.ok(
    document.querySelector(".doctor-report[data-native-print-selected]"),
  );
});

test("cardio UI and native print distinguish personal reference from clinical norms and observed time association", async () => {
  platform(true, "MacIntel", "Macintosh");
  const commands: string[] = [];
  mockIPC((command) => {
    commands.push(command);
    return null;
  });
  dom.window.print = () => {
    throw new Error("unexpected browser print");
  };
  ui.render(
    <>
      <NightCardio onJournal={() => {}} />
      <CardioReport
        recordings={[
          {
            ...row,
            abpm: {
              sleepStart: row.startedAt,
              sleepEnd: now,
              readings: [
                { timestamp: row.startedAt + 30_000, sys: 120, dia: 80 },
              ],
            },
          },
        ]}
        journals={{}}
        now={now}
      />
    </>,
  );
  const night = document.querySelector(".wearable-correlation");
  const trend = document.querySelector(".trend-card");
  assert.ok(night && trend);
  for (const section of [night, trend]) {
    const text = section.textContent ?? "";
    assert.match(text, /[Лл]ичный ориентир/);
    assert.match(text, /не медицинская норма/);
    assert.match(
      text,
      /Пропущенные ответы и измерения не означают отсутствия симптомов/,
    );
    assert.doesNotMatch(
      text,
      /личная норма|ночь \/ норма|реакция после всхрапа/i,
    );
  }
  ui.fireEvent.click(
    ui.screen.getByRole("button", { name: /Отчёт для врача/ }),
  );
  await ui.waitFor(() => assert.deepEqual(commands, ["plugin:webview|print"]));
  const report = document.querySelector(
    ".doctor-report[data-native-print-selected]",
  );
  assert.ok(report);
  const text = report.textContent ?? "";
  assert.match(text, /личный ориентир/);
  assert.match(text, /не медицинская норма/);
  assert.match(
    text,
    /Пропущенные ответы и измерения не означают отсутствия симптомов/,
  );
  assert.match(text, /СМАД и сопоставление по времени после звуковой метки/);
  assert.doesNotMatch(
    text,
    /личная норма|ночь \/ норма|реакция после всхрапа/i,
  );
});

test("mac native rejection is awaited and offers explicit local HTML fallback without sending raw data", async () => {
  platform(true, "MacIntel", "Macintosh");
  const commands: string[] = [];
  const savedBytes: number[] = [];
  mockIPC((command, args) => {
    commands.push(command);
    if (command === "plugin:webview|print")
      throw new Error("native mock denied");
    if (command === "begin_export_file") {
      assert.deepEqual(args, { defaultName: "xrapa-net-doctor-report.html" });
      return "fake-export-session";
    }
    if (command === "write_export_chunk") {
      const payload = args as { sessionId: string; bytes: number[] };
      assert.equal(payload.sessionId, "fake-export-session");
      savedBytes.push(...payload.bytes);
    }
    return null;
  });
  ui.render(<PrintNightReportButton night={row} />);
  ui.fireEvent.click(
    ui.screen.getByRole("button", { name: "Печатный отчёт для сомнолога" }),
  );
  assert.match(
    (await ui.screen.findByRole("alert")).textContent ?? "",
    /HTML-отчёт/,
  );
  assert.deepEqual(
    commands,
    ["plugin:webview|print"],
    "fallback must await explicit user click",
  );
  ui.fireEvent.click(
    ui.screen.getByRole("button", { name: "Сохранить отчёт (HTML)" }),
  );
  assert.match(
    (await ui.screen.findByRole("status")).textContent ?? "",
    /HTML-отчёт сохранён/,
  );
  assert.deepEqual(commands, [
    "plugin:webview|print",
    "begin_export_file",
    "write_export_chunk",
    "finish_export_file",
  ]);
  const html = new TextDecoder().decode(Uint8Array.from(savedBytes));
  assert.match(html, /не диагностикой апноэ/);
  assert.match(html, /default-src &apos;none&apos;/);
  assert.doesNotMatch(
    html,
    /private fixture note|private-fixture-id|private-rhythm-id|<script|<audio|<iframe/,
  );
});

test("native fallback cancellation leaves no export writes and is not reported as success", async () => {
  platform(true, "MacIntel", "Macintosh");
  const commands: string[] = [];
  mockIPC((command) => {
    commands.push(command);
    if (command === "plugin:webview|print") throw new Error("unavailable");
    return null;
  });
  ui.render(<PrintNightReportButton night={row} />);
  ui.fireEvent.click(
    ui.screen.getByRole("button", { name: "Печатный отчёт для сомнолога" }),
  );
  ui.fireEvent.click(
    await ui.screen.findByRole("button", { name: "Сохранить отчёт (HTML)" }),
  );
  assert.match(
    (await ui.screen.findByRole("status")).textContent ?? "",
    /Сохранение отменено/,
  );
  assert.deepEqual(commands, ["plugin:webview|print", "begin_export_file"]);
});

test("native fallback write failure cancels the transactional export session", async () => {
  platform(true, "MacIntel", "Macintosh");
  const commands: string[] = [];
  mockIPC((command) => {
    commands.push(command);
    if (command === "plugin:webview|print") throw new Error("unavailable");
    if (command === "begin_export_file") return "fixture-session";
    if (command === "write_export_chunk")
      throw new Error("fixture write failed");
    return null;
  });
  ui.render(<PrintNightReportButton night={row} />);
  ui.fireEvent.click(
    ui.screen.getByRole("button", { name: "Печатный отчёт для сомнолога" }),
  );
  ui.fireEvent.click(
    await ui.screen.findByRole("button", { name: "Сохранить отчёт (HTML)" }),
  );
  await ui.waitFor(() =>
    assert.match(
      ui.screen.getByRole("alert").textContent ?? "",
      /Не удалось сохранить HTML-отчёт/,
    ),
  );
  assert.deepEqual(commands, [
    "plugin:webview|print",
    "begin_export_file",
    "write_export_chunk",
    "cancel_export_file",
  ]);
  assert.equal(ui.screen.queryByRole("status"), null);
});

for (const [label, platformName, userAgent] of [
  ["iOS", "iPhone", "iPhone"],
  ["Android", "Linux armv8l", "Android"],
] as const) {
  test(`${label} keeps the original native report plugin route`, async () => {
    platform(true, platformName, userAgent);
    dom.window.print = () => {
      throw new Error("unexpected browser print");
    };
    const commands: string[] = [];
    mockIPC((command, args) => {
      commands.push(command);
      const payload = args as { payload: { html: string } };
      assert.match(payload.payload.html, /не диагностикой апноэ/);
      assert.doesNotMatch(payload.payload.html, /private-fixture-id/);
      return null;
    });
    ui.render(<PrintNightReportButton night={row} />);
    ui.fireEvent.click(
      ui.screen.getByRole("button", { name: "Печатный отчёт для сомнолога" }),
    );
    await ui.waitFor(() =>
      assert.deepEqual(commands, ["plugin:night-recorder|print_report"]),
    );
  });
}

for (const [label, native, platformName] of [
  ["web", false, "MacIntel"],
  ["Windows", true, "Win32"],
  ["Linux", true, "Linux x86_64"],
] as const) {
  test(`${label} keeps the browser print route`, () => {
    platform(native, platformName, platformName);
    let prints = 0;
    dom.window.print = () => {
      prints++;
    };
    mockIPC((command) => {
      throw new Error(`unexpected command: ${command}`);
    });
    ui.render(<PrintNightReportButton night={row} />);
    ui.fireEvent.click(
      ui.screen.getByRole("button", { name: "Печатный отчёт для сомнолога" }),
    );
    assert.equal(prints, 1);
    assert.equal(ui.screen.queryByRole("alert"), null);
  });
}

test("mac native print capability grants only the main local webview print command", () => {
  const capability = JSON.parse(
    readFileSync("src-tauri/capabilities/macos-print.json", "utf8"),
  );
  assert.deepEqual(capability.platforms, ["macOS"]);
  assert.deepEqual(capability.windows, ["main"]);
  assert.deepEqual(capability.permissions, ["core:webview:allow-print"]);
  assert.equal(capability.remote, undefined);
  const css = readFileSync("src/app/globals.css", "utf8");
  assert.match(
    css,
    /body:has\(> \.night-print-report\[data-native-print-selected\]\)\s*> \.night-print-report:not\(\[data-native-print-selected\]\)\s*\{\s*display: none !important;/,
  );
});
