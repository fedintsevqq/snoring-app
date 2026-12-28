// Manual synthetic browser QA; no production route, real recordings, or real print.
import assert from "node:assert/strict";
import { createServer } from "node:http";
import {
  mkdtemp,
  mkdir,
  readFile,
  readdir,
  rm,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { execFileSync } from "node:child_process";
import { build } from "esbuild";
import { readAndVerifySourcePin } from "./source-pin.mjs";
import {
  chromeStableHostDiagnostic,
  verifyChromeStableHost,
  verifyActualSandbox,
} from "./chrome-stable.mjs";
import {
  chromiumLaunchDiagnostic,
  expectedTimes,
  pdfGeometryChecks,
  pdfTextChecks,
  restorationVerdict,
} from "./evidence.mjs";

const output = ".qa/browser-lifecycle-print-proof";
const cases = [];
const summary = {
  schema: "synthetic-browser-lifecycle-print-proof/1",
  syntheticOnly: true,
  modelTraining: false,
  actualNativePrinter: false,
  browser: "chromium",
  launch: {
    channel: "chrome",
    headless: true,
    chromiumSandbox: true,
    ignoreDefaultArgs: ["--disable-back-forward-cache"],
  },
  cases,
};
const html =
  '<!doctype html><html lang="ru"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><link rel="stylesheet" href="/fixture.css"><title>Synthetic browser proof</title><body><main id="fixture"></main><script src="/fixture.js"></script></body></html>';
const csp =
  "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; font-src 'self'; img-src 'self' data:; media-src blob:; connect-src 'none'; frame-src 'none'; object-src 'none'; form-action 'none'; base-uri 'none'";
const safeMime = {
  js: "application/javascript",
  css: "text/css",
  woff: "font/woff",
  woff2: "font/woff2",
  ttf: "font/ttf",
  otf: "font/otf",
};
let root;
let server;
let browser;
let origin;
let setupStage = "source-pin";

function check(value, code) {
  if (!value) throw new Error(code);
}

async function isolatedContext(viewport) {
  const context = await browser.newContext({
    viewport,
    timezoneId: "America/New_York",
    locale: "ru-RU",
    serviceWorkers: "block",
    permissions: [],
    acceptDownloads: false,
  });
  let blockedRequests = 0;
  let unexpectedDownloads = 0;
  await context.route("**/*", async (route) => {
    const url = new URL(route.request().url());
    if (
      (url.origin === origin &&
        ["GET", "HEAD"].includes(route.request().method())) ||
      (url.protocol === "blob:" && url.origin === origin)
    )
      await route.continue();
    else {
      blockedRequests++;
      await route.abort("blockedbyclient");
    }
  });
  await context.addInitScript(() => {
    const state = {
      token: crypto.randomUUID(),
      shows: [],
      pagehide: null,
      revocationSeen: false,
      printCalls: 0,
    };
    Object.defineProperty(window, "__qaProof", { value: state });
    window.addEventListener("pageshow", (event) =>
      state.shows.push(event.persisted),
    );
    // Native dialog is explicitly blocked for this fixture; page.pdf performs
    // headless PDF generation, not a real printer command.
    window.print = () => {
      state.printCalls++;
    };
    let target;
    state.armPreviewRevocation = () => {
      target = document.querySelector(
        'audio[aria-label="Прослушать выбранный фрагмент"]',
      )?.src;
    };
    const revoke = URL.revokeObjectURL;
    URL.revokeObjectURL = function (url) {
      if (target && url === target) state.revocationSeen = true;
      return Reflect.apply(revoke, this, [url]);
    };
  });
  const page = await context.newPage();
  page.on("download", (download) => {
    unexpectedDownloads++;
    void download.cancel().catch(() => undefined);
  });
  page.setDefaultTimeout(7500);
  return {
    context,
    page,
    privacyCounts: () => ({ blockedRequests, unexpectedDownloads }),
  };
}

async function familyScenario(mode) {
  const { context, page, privacyCounts } = await isolatedContext({
    width: 900,
    height: 900,
  });
  try {
    await page.goto(`${origin}/family`);
    await page
      .getByText("Добровольная приватная бета", { exact: true })
      .click();
    await page.getByLabel("Длительность фрагмента, секунды").fill("1");
    await page
      .getByRole("button", { name: "Подготовить фрагмент для прослушивания" })
      .click();
    const audio = page.getByLabel("Прослушать выбранный фрагмент");
    await audio.waitFor();
    await audio.evaluate(async (element) => {
      element.muted = true;
      await element.play();
    });
    await page.waitForFunction(
      () =>
        document.querySelector(
          'audio[aria-label="Прослушать выбранный фрагмент"]',
        )?.ended === true,
    );
    await page.getByLabel("Метка выбранного фрагмента").selectOption("other");
    for (const box of await page.getByRole("checkbox").all()) await box.check();
    const save = page.getByRole("button", {
      name: "Сохранить защищённый архив",
    });
    check(await save.isEnabled(), "family-preview-not-reviewed");
    await page.evaluate(() => window.__qaProof.armPreviewRevocation());
    if (mode === "key") {
      await save.click();
      await page.getByLabel("Одноразовый ключ").waitFor();
      check(
        (await page
          .locator("#fixture")
          .getAttribute("data-synthetic-saves")) === "1",
        "family-save-count",
      );
    }
    const before = await page.evaluate((kind) => {
      // Do not read or return a key, URL, audio bytes, receipt ID or any DOM text.
      const snap = () => ({
        preview: !!document.querySelector(
          'audio[aria-label="Прослушать выбранный фрагмент"]',
        ),
        key: !!document.querySelector('[aria-label="Одноразовый ключ"]'),
        checksClear: [
          ...document.querySelectorAll('input[type="checkbox"]'),
        ].every((box) => !box.checked),
        labelClear: document.querySelector("select")?.value === "",
        saveDisabled: Array.from(document.querySelectorAll("button")).some(
          (button) =>
            button.textContent?.trim() === "Сохранить защищённый архив" &&
            button.disabled,
        ),
        receipt: !!document.querySelector(
          '[aria-label="Защищённый архив готов"]',
        ),
        revoked: window.__qaProof.revocationSeen,
      });
      const prior = snap();
      // Register after mounted component and explicit preview/save so the app's
      // real pagehide listener runs first. No synthetic lifecycle dispatch.
      window.addEventListener("pagehide", (event) => {
        window.__qaProof.pagehide = {
          persisted: event.persisted,
          snapshot: snap(),
        };
      });
      return {
        token: window.__qaProof.token,
        ready:
          kind === "key"
            ? prior.key && prior.receipt
            : prior.preview &&
              !prior.checksClear &&
              !prior.labelClear &&
              !prior.saveDisabled,
      };
    }, mode);
    check(before.ready, "family-before-state-missing");
    try {
      await page.goto(`${origin}/away`);
      await page.goBack({ waitUntil: "commit" });
      await page.waitForURL(`${origin}/family`);
      await page.waitForFunction(
        (token) =>
          window.__qaProof &&
          (window.__qaProof.token !== token
            ? window.__qaProof.shows.length >= 1
            : window.__qaProof.shows.length >= 2),
        before.token,
      );
    } catch {
      const privacy = privacyCounts();
      return {
        name: `family-${mode}`,
        status:
          privacy.blockedRequests === 0 && privacy.unexpectedDownloads === 0
            ? "BLOCKED"
            : "FAIL",
        reason: "genuine-history-restoration-not-observed",
        ...privacy,
      };
    }
    const state = await page.evaluate((token) => {
      const p = window.__qaProof;
      const preview = !!document.querySelector(
        'audio[aria-label="Прослушать выбранный фрагмент"]',
      );
      const key = !!document.querySelector('[aria-label="Одноразовый ключ"]');
      const checksClear = [
        ...document.querySelectorAll('input[type="checkbox"]'),
      ].every((box) => !box.checked);
      const labelClear = document.querySelector("select")?.value === "";
      const saveDisabled = Array.from(document.querySelectorAll("button")).some(
        (button) =>
          button.textContent?.trim() === "Сохранить защищённый архив" &&
          button.disabled,
      );
      const receipt = !!document.querySelector(
        '[aria-label="Защищённый архив готов"]',
      );
      // Never retain URL, document token, navigation timing or arbitrary text.
      // Chromium may expose only coarse reason codes on an ineligible history entry.
      const reasonCodes = new Set();
      function visitReasons(node, depth) {
        if (!node || depth > 4 || reasonCodes.size >= 16) return;
        for (const entry of (node.reasons ?? []).slice(0, 16)) {
          if (
            typeof entry.reason === "string" &&
            /^[a-z0-9-]{1,80}$/iu.test(entry.reason)
          )
            reasonCodes.add(entry.reason);
        }
        for (const child of (node.children ?? []).slice(0, 8))
          visitReasons(child, depth + 1);
      }
      visitReasons(
        performance.getEntriesByType("navigation")[0]?.notRestoredReasons,
        0,
      );
      return {
        notRestoredReasonCodes: [...reasonCodes].slice(0, 16).sort(),
        sameDocument: p.token === token,
        pagehidePersisted: p.pagehide?.persisted === true,
        pageshowPersisted: p.shows.at(-1) === true,
        beforeSnapshot: p.pagehide?.snapshot ?? null,
        afterSnapshot: {
          preview,
          key,
          checksClear,
          labelClear,
          saveDisabled,
          receipt,
          revoked: p.revocationSeen,
        },
      };
    }, before.token);
    const clean = (s) =>
      !!s &&
      !s.preview &&
      !s.key &&
      s.checksClear &&
      s.labelClear &&
      s.saveDisabled &&
      s.revoked &&
      s.receipt === (mode === "key");
    const result = restorationVerdict({
      sameDocument: state.sameDocument,
      pagehidePersisted: state.pagehidePersisted,
      pageshowPersisted: state.pageshowPersisted,
      beforeClean: clean(state.beforeSnapshot),
      afterClean: clean(state.afterSnapshot),
    });
    const privacy = privacyCounts();
    return {
      name: `family-${mode}`,
      status:
        privacy.blockedRequests === 0 && privacy.unexpectedDownloads === 0
          ? result
          : "FAIL",
      state,
      ...privacy,
    };
  } finally {
    await context.close();
  }
}

async function printScenario(width) {
  const { context, page, privacyCounts } = await isolatedContext({
    width,
    height: 900,
  });
  try {
    await page.goto(`${origin}/report`);
    await page
      .getByRole("button", { name: "Печатный отчёт для сомнолога" })
      .click();
    check(
      await page.evaluate(() => window.__qaProof.printCalls === 1),
      "print-dialog-guard-not-invoked",
    );
    const report = page.locator("body > .night-print-report");
    check((await report.count()) === 1, "print-report-not-unique");
    const period = await report.locator("p").first().textContent();
    const imported = await report
      .locator('[aria-label="Импортированные данные здоровья"]')
      .textContent();
    const rhythm = await report
      .locator("table")
      .filter({ hasText: "Интервал от начала записи, с" })
      .locator("tbody td")
      .allTextContents();
    const dom = {
      period: expectedTimes.slice(0, 2).every((x) => period?.includes(x)),
      imported: expectedTimes.slice(0, 2).every((x) => imported?.includes(x)),
      rhythm:
        rhythm.length === 4 &&
        rhythm[0].includes(expectedTimes[2]) &&
        rhythm[1].includes(expectedTimes[3]) &&
        rhythm[2] === "1753–1813" &&
        rhythm[3] === "0.80",
    };
    await page.emulateMedia({ media: "print" });
    const pdf = await page.pdf({ format: "A4", printBackground: true });
    check(
      pdf.byteLength > 0 && pdf.byteLength < 8 * 1024 * 1024,
      "pdf-size-invalid",
    );
    const poppler = (flag) =>
      execFileSync("pdftotext", [flag, "-", "-"], {
        input: pdf,
        encoding: "utf8",
        maxBuffer: 8 * 1024 * 1024,
        timeout: 10000,
      });
    const text = pdfTextChecks(poppler("-layout"));
    const geometry = pdfGeometryChecks(poppler("-bbox"));
    const privacy = privacyCounts();
    return {
      name: `print-${width}`,
      status:
        Object.values(dom).every(Boolean) &&
        Object.values(text).every(Boolean) &&
        geometry.bounded &&
        privacy.blockedRequests === 0 &&
        privacy.unexpectedDownloads === 0
          ? "PASS"
          : "FAIL",
      dom,
      text,
      geometry,
      ...privacy,
    };
  } finally {
    await context.close();
  }
}

try {
  summary.sourcePin = readAndVerifySourcePin();
  setupStage = "chrome-stable-preflight";
  summary.chromeStable = verifyChromeStableHost();
  setupStage = "tooling";
  assert.ok(process.env.PLAYWRIGHT_MODULE, "playwright-module-required");
  const { chromium } = await import(
    pathToFileURL(join(process.env.PLAYWRIGHT_MODULE, "index.mjs")).href
  );
  setupStage = "bundle";
  root = await mkdtemp(join(tmpdir(), "snorvox-browser-proof-"));
  await build({
    entryPoints: ["tests/browser-proofs/fixture.tsx"],
    bundle: true,
    format: "iife",
    platform: "browser",
    target: "chrome120",
    outfile: join(root, "fixture.js"),
    jsx: "automatic",
    define: { "process.env.NODE_ENV": '"production"' },
    loader: {
      ".woff": "file",
      ".woff2": "file",
      ".ttf": "file",
      ".otf": "file",
    },
    assetNames: "asset-[hash]",
    logLevel: "silent",
  });
  const assets = new Set(
    (await readdir(root)).filter((name) =>
      /^(?:fixture\.(?:js|css)|asset-[A-Z0-9]+\.(?:woff2?|ttf|otf))$/u.test(
        name,
      ),
    ),
  );
  check(
    assets.has("fixture.js") && assets.has("fixture.css"),
    "fixture-build-incomplete",
  );
  setupStage = "loopback";
  server = createServer(async (req, res) => {
    const url = new URL(req.url, "http://127.0.0.1");
    const path = url.pathname;
    res.setHeader("Content-Security-Policy", csp);
    res.setHeader("X-Content-Type-Options", "nosniff");
    if (!["GET", "HEAD"].includes(req.method) || url.search) {
      res.writeHead(405).end();
      return;
    }
    if (path === "/family" || path === "/report") {
      res.setHeader("Content-Type", "text/html; charset=utf-8");
      res.end(html);
      return;
    }
    if (path === "/away") {
      res.setHeader("Content-Type", "text/html; charset=utf-8");
      res.end("<!doctype html><title>Synthetic away page</title>");
      return;
    }
    if (!assets.has(path.slice(1))) {
      res.writeHead(404).end();
      return;
    }
    try {
      res.setHeader("Content-Type", safeMime[path.split(".").at(-1)]);
      res.end(await readFile(join(root, path.slice(1))));
    } catch {
      res.writeHead(500).end();
    }
  });
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  origin = `http://127.0.0.1:${server.address().port}`;
  // Playwright commonly disables BFCache by default. Omit only that exact
  // default argument; no forced cache, no relaxed browser safety flags.
  setupStage = "chromium-launch";
  browser = await chromium.launch({
    channel: "chrome",
    headless: true,
    chromiumSandbox: true,
    ignoreDefaultArgs: ["--disable-back-forward-cache"],
  });
  setupStage = "chrome-stable-version";
  const actualVersion = browser.version();
  check(
    actualVersion === summary.chromeStable.binaryVersion,
    "chrome-stable-version-mismatch",
  );
  summary.browserVersion = actualVersion;
  setupStage = "sandbox-status";
  summary.sandboxAdequate = await verifyActualSandbox(browser);
  for (const [name, run] of [
    ["family-preview", () => familyScenario("preview")],
    ["family-key", () => familyScenario("key")],
    ["print-320", () => printScenario(320)],
    ["print-1280", () => printScenario(1280)],
  ]) {
    try {
      cases.push(await run());
    } catch {
      cases.push({ name, status: "FAIL", reason: "proof-step-failed" });
    }
  }
} catch (error) {
  cases.push({
    name: "setup",
    status: "BLOCKED",
    reason: setupStage,
    ...(setupStage === "chromium-launch"
      ? { diagnostic: chromiumLaunchDiagnostic(error) }
      : setupStage === "chrome-stable-preflight"
        ? { diagnostic: chromeStableHostDiagnostic(error) }
        : {}),
  });
} finally {
  if (browser) await browser.close().catch(() => undefined);
  if (server) {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  }
  if (root?.startsWith(join(tmpdir(), "snorvox-browser-proof-")))
    await rm(root, { recursive: true, force: true });
  summary.status =
    cases.length === 4 && cases.every((item) => item.status === "PASS")
      ? "PASS"
      : cases.some((item) => item.status === "FAIL")
        ? "FAIL"
        : "BLOCKED";
  await mkdir(output, { recursive: true });
  await writeFile(
    join(output, "summary.json"),
    JSON.stringify(summary, null, 2) + "\n",
  );
  console.log(
    JSON.stringify({
      status: summary.status,
      cases: cases.map(({ name, status, reason, diagnostic }) => ({
        name,
        status,
        reason,
        diagnostic,
      })),
    }),
  );
  if (summary.status !== "PASS") process.exitCode = 1;
}
