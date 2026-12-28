import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { applyDocumentTextStress } from "./text-stress.mjs";
import { settledActionability } from "./actionability.mjs";

// Real production component in an isolated synthetic browser. No recording,
// devices, user storage, alarm output, external network or native bridge.
const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const deps = resolve(process.env.QA_NODE_MODULES || join(root, "node_modules"));
const qaRequire = createRequire(join(deps, "package.json"));
const { build } = qaRequire("esbuild");
const { chromium } = process.env.PLAYWRIGHT_MODULE
  ? qaRequire(resolve(process.env.PLAYWRIGHT_MODULE))
  : qaRequire("playwright");
const output = join(root, ".qa", "alarm-start-actions");
const profiles = [
  { width: 768, height: 640, fontScale: 1 },
  { width: 960, height: 540, fontScale: 2 },
];

const fixture = `
import React, { useState } from "react";
import { createRoot } from "react-dom/client";
import { AlarmPanel } from "./src/app/sleep-tools";
const receipts = window.__alarmQa = { saves: [], starts: 0, resumes: 0, closes: 0, playbackAttempts: 0, micAttempts: 0 };
class SuspendedAudioContext {
  state = "suspended";
  resume() { receipts.resumes++; return new Promise(() => {}); }
  close() { receipts.closes++; this.state = "closed"; return Promise.resolve(); }
  createGain() { receipts.playbackAttempts++; throw new Error("QA prohibits actual audio"); }
  createBufferSource() { receipts.playbackAttempts++; throw new Error("QA prohibits actual audio"); }
  createBuffer() { receipts.playbackAttempts++; throw new Error("QA prohibits actual audio"); }
}
Object.defineProperty(window, "AudioContext", { configurable: true, value: SuspendedAudioContext });
Object.defineProperty(window, "webkitAudioContext", { configurable: true, value: SuspendedAudioContext });
Object.defineProperty(navigator, "mediaDevices", { configurable: true, value: {
  getUserMedia() { receipts.micAttempts++; return Promise.reject(new Error("QA prohibits microphone")); },
}});
const time = new Date(Date.now() + 2 * 60 * 60 * 1000).toTimeString().slice(0, 5);
receipts.expectedTime = time;
const initial = {
  enabled: true, time, bedtime: "23:00", repeatDays: [0,1,2,3,4,5,6],
  wakeWindowMinutes: 0, volume: 0, sound: "soft-chime",
  fadeSeconds: 5, stopRecordingAtAlarm: false, extraSchedules: [],
};
function App() {
  const [settings, setSettings] = useState(initial);
  return <main className="app-shell" id="home">
    <AlarmPanel settings={settings} recordingActive={false}
      currentLevel={0} audioMeterAvailable={false} motionSensorStatus="unavailable"
      motionEvents={[]} open startAfterSave
      onClose={() => {}} onAlarmStart={() => {}} onRinging={() => {}}
      onStartRecording={() => { receipts.starts++; }}
      onSave={async (value) => { receipts.saves.push(value); setSettings(value); return true; }} />
  </main>;
}
createRoot(document.getElementById("fixture")).render(<App />);
`;

const layout = await readFile(join(root, "src/app/layout.tsx"), "utf8");
const cssImports = [...layout.matchAll(/import "(\.\/[^"]+\.css)";/g)].map(
  ([, path]) => `import "${path.replace("./", "./src/app/")}";`,
);
assert.ok(
  cssImports.length > 10,
  "Use the actual application's ordered CSS imports",
);
const bundled = await build({
  absWorkingDir: root,
  stdin: {
    contents: cssImports.join("\n") + "\n" + fixture,
    resolveDir: root,
    loader: "tsx",
    sourcefile: "alarm-start-actions-qa.tsx",
  },
  nodePaths: [deps],
  tsconfig: join(root, "tsconfig.json"),
  bundle: true,
  write: false,
  platform: "browser",
  format: "iife",
  outdir: join(output, "memory-bundle"),
  loader: { ".woff": "dataurl", ".woff2": "dataurl", ".ttf": "dataurl" },
  define: { "process.env.NODE_ENV": JSON.stringify("production") },
});
const js = bundled.outputFiles.find((f) => f.path.endsWith(".js"));
const css = bundled.outputFiles.find((f) => f.path.endsWith(".css"));
assert.ok(js && css, "Actual React/CSS fixture was bundled in memory");
const entries = {
  "/": [
    "text/html; charset=utf-8",
    '<!doctype html><html lang="ru"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><link rel="stylesheet" href="/fixture.css"><link rel="icon" href="data:,"></head><body><div id="fixture"></div><script src="/fixture.js"></script></body></html>',
  ],
  "/fixture.css": ["text/css", css.contents],
  "/fixture.js": ["text/javascript", js.contents],
};
const server = createServer((request, response) => {
  const asset = entries[request.url];
  if (!asset || request.method !== "GET") return response.writeHead(404).end();
  response.writeHead(200, {
    "content-type": asset[0],
    "cache-control": "no-store",
    "content-security-policy":
      "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; font-src data:; img-src data:; connect-src 'none'; media-src 'none'; base-uri 'none'; form-action 'none'",
  });
  response.end(asset[1]);
});
server.listen(0, "127.0.0.1");
await once(server, "listening");
const origin = `http://127.0.0.1:${server.address().port}`;
const reports = [];
let browser;
try {
  await mkdir(output, { recursive: true });
  browser = await chromium.launch({
    channel: "chrome",
    headless: true,
    args: ["--disable-background-networking", "--mute-audio"],
  });
  for (const profile of profiles) {
    const page = await browser.newPage({
      viewport: { width: profile.width, height: profile.height },
    });
    const label = `${profile.width}x${profile.height}-text${profile.fontScale * 100}`;
    const failures = [];
    const errors = [];
    const unexpected = [];
    const check = (condition, name, detail) => {
      if (!condition) failures.push({ name, detail });
    };
    page.on("pageerror", (e) => errors.push(e.message));
    await page.route("**/*", (route) => {
      const url = new URL(route.request().url());
      if (
        url.origin === origin &&
        Object.hasOwn(entries, url.pathname) &&
        route.request().method() === "GET"
      )
        return route.continue();
      unexpected.push(url.pathname);
      return route.abort();
    });
    try {
      await page.goto(origin);
      const dialog = page.getByRole("dialog");
      await dialog.waitFor();
      await page.evaluate(() => document.fonts.ready);
      const stress = async () => {
        if (profile.fontScale === 1) return;
        const scaled = await page.evaluate(
          applyDocumentTextStress,
          profile.fontScale,
        );
        check(
          scaled.total > 0 && scaled.matched === scaled.total,
          "Exact text stress",
          scaled,
        );
      };
      const buttons = dialog.locator(".alarm-start-actions > button");
      assert.equal(await buttons.count(), 2);
      const geometry = async () => {
        const panel = await dialog.evaluate((el) => ({
          client: el.clientWidth,
          scroll: el.scrollWidth,
        }));
        check(
          panel.scroll <= panel.client + 1,
          "Dialog no horizontal overflow",
          panel,
        );
        for (const button of await buttons.all()) {
          await button.scrollIntoViewIfNeeded();
          const hit = await button.evaluate(settledActionability, {
            timeoutMs: 500,
          });
          const text = await button.evaluate((el) => {
            const box = el.getBoundingClientRect();
            const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
            const parts = [];
            while (walker.nextNode()) {
              const range = document.createRange();
              range.selectNodeContents(walker.currentNode);
              for (const r of range.getClientRects())
                if (r.width && r.height)
                  parts.push({
                    inside:
                      r.left >= box.left - 1 &&
                      r.right <= box.right + 1 &&
                      r.top >= box.top - 1 &&
                      r.bottom <= box.bottom + 1,
                    width: r.width,
                    height: r.height,
                  });
            }
            return { client: el.clientWidth, scroll: el.scrollWidth, parts };
          });
          check(
            hit.passed && hit.rect.width >= 44 && hit.rect.height >= 44,
            "Button stable hit and 44px target",
            hit,
          );
          check(
            text.scroll <= text.client + 1 &&
              text.parts.length > 0 &&
              text.parts.every((r) => r.inside),
            "Button text is fully contained",
            text,
          );
        }
      };
      await stress();
      await geometry();
      await buttons.first().focus();
      await page.keyboard.press("Tab");
      check(
        await buttons.last().evaluate((el) => document.activeElement === el),
        "Actual Tab reaches second action",
      );
      await page.keyboard.press("Enter");
      await page.waitForFunction(
        () => window.__alarmQa.saves.length === 1,
        null,
        { timeout: 7000 },
      );
      await dialog
        .getByText(/Будильник сохранён, но сейчас не удалось активировать звук/)
        .waitFor();
      const saved = await page.evaluate(() => window.__alarmQa);
      check(
        saved.resumes === 1 &&
          saved.saves.length === 1 &&
          saved.saves[0].enabled &&
          saved.saves[0].volume === 0 &&
          saved.saves[0].time === saved.expectedTime &&
          saved.starts === 0,
        "Blocked resume saves schedule without starting recording",
        saved,
      );
      check(
        saved.playbackAttempts === 0 && saved.micAttempts === 0,
        "No audio/microphone path invoked",
        saved,
      );
      await stress();
      await geometry();
      await page.screenshot({ path: join(output, label + ".png") });
      await buttons.first().focus();
      await page.keyboard.press("Enter");
      await page.waitForFunction(() => window.__alarmQa.starts === 1, null, {
        timeout: 1000,
      });
      const continued = await page.evaluate(() => window.__alarmQa);
      check(
        continued.starts === 1 &&
          continued.saves.length === 1 &&
          continued.micAttempts === 0 &&
          continued.playbackAttempts === 0,
        "Explicit continue invokes only synthetic recording callback",
        continued,
      );
    } catch (error) {
      failures.push({ name: "Fixture execution", detail: String(error) });
      await page
        .screenshot({ path: join(output, label + "-failure.png") })
        .catch(() => undefined);
    } finally {
      check(
        errors.length === 0 && unexpected.length === 0,
        "No page errors or external/unknown requests",
        { errors, unexpected },
      );
      reports.push({
        label,
        failures,
        status: failures.length ? "FAIL" : "PASS",
      });
      await page.close();
    }
  }
  await writeFile(
    join(output, "result.json"),
    JSON.stringify(reports, null, 2) + "\n",
  );
  console.log(JSON.stringify(reports, null, 2));
  if (reports.some((report) => report.status !== "PASS")) process.exitCode = 1;
} finally {
  await browser?.close();
  await new Promise((resolve) => server.close(resolve));
}
