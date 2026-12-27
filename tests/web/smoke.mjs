import { spawn } from "node:child_process";
import { once } from "node:events";
import { randomUUID } from "node:crypto";
import { access, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir, homedir } from "node:os";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createStaticServer } from "../../scripts/serve.mjs";

const projectRoot = fileURLToPath(new URL("../../", import.meta.url));
const viewportCases = [
  { width: 360, height: 800, mobile: true },
  { width: 390, height: 844, mobile: true },
  { width: 1440, height: 900, mobile: false },
];

function loopbackOrigin(input) {
  const url = new URL(input);
  if (
    url.protocol !== "http:" ||
    !["localhost", "127.0.0.1", "[::1]"].includes(url.hostname) ||
    !url.port ||
    url.username ||
    url.password ||
    url.pathname !== "/" ||
    url.search ||
    url.hash
  ) {
    throw new Error(
      "Provide an HTTP loopback origin with explicit port, e.g. http://127.0.0.1:4173/",
    );
  }
  return url.origin;
}

// This function is serialized into playwright-cli run-code. It intentionally
// has no Node dependencies or closure over runner state.
async function browserSmoke(page, config) {
  const { url, width, height, mobile, folder } = config;
  const origin = new URL(url).origin;
  const context = page.context();
  const checks = [];
  const pageErrors = [];
  const consoleErrors = [];
  const externalRequests = [];
  const optionalModelRequests = [];
  const optionalModels = new Set([
    "/models/snore-ast-v6.onnx",
    "/models/snore-rhythm-v7.2.onnx",
    "/models/cardio-research-v1.onnx",
  ]);
  const check = (condition, name, details = "") => {
    if (!condition) throw new Error(name + (details ? ": " + details : ""));
    checks.push(name);
  };
  const visible = async (target, name) => {
    await target.waitFor({ state: "visible", timeout: 10_000 });
    check(await target.isVisible(), name);
  };
  const hidden = async (target, name) => {
    await target.waitFor({ state: "hidden", timeout: 10_000 });
    check((await target.count()) === 0 || !(await target.isVisible()), name);
  };
  const enabled = async (target, name) => {
    await target.waitFor({ state: "visible", timeout: 10_000 });
    await page.waitForFunction(
      (selector) => {
        const button = document.querySelector(selector);
        return button && !button.disabled;
      },
      '[aria-label="Начать запись"]',
      { timeout: 10_000 },
    );
    check(await target.isEnabled(), name);
  };
  const horizontal = async (name) => {
    const sizes = await page.evaluate(() => {
      const dimensions = (element) =>
        element ? [element.scrollWidth, element.clientWidth] : null;
      return {
        viewport: window.innerWidth,
        root: dimensions(document.documentElement),
        body: dimensions(document.body),
        main: dimensions(document.querySelector(".main-area")),
      };
    });
    const violations = Object.entries(sizes).filter(
      ([, value]) => Array.isArray(value) && value[0] > value[1] + 1,
    );
    check(
      sizes.viewport === width && violations.length === 0,
      name + " no horizontal overflow",
      JSON.stringify(sizes),
    );
  };
  const screenshot = (name) =>
    page.screenshot({
      path: folder + "/" + name + ".png",
      fullPage: false,
      animations: "disabled",
    });
  const primary = () =>
    page.getByRole("button", { name: "Начать запись", exact: true });
  const menu = () => page.locator("header.topbar .mobile-menu");
  const sidebar = () =>
    page.getByRole("navigation", { name: "Основная навигация", exact: true });
  const navigate = async (name, destination) => {
    if (mobile && (await menu().getAttribute("aria-expanded")) !== "true") {
      await menu().click();
      await page.waitForFunction(
        () =>
          document
            .querySelector(".mobile-menu")
            ?.getAttribute("aria-expanded") === "true",
      );
    }
    await sidebar().getByRole("button", { name }).click();
    await visible(
      page.getByRole("heading", { name: destination + ".", exact: true }),
      destination + " heading",
    );
    if (mobile)
      check(
        (await menu().getAttribute("aria-expanded")) === "false",
        destination + " closes mobile navigation",
      );
    await horizontal(destination);
  };
  const waitHistoryCount = async (filtered, total) => {
    const expected = "Показано " + filtered + " из " + total;
    await page.waitForFunction(
      (expected) =>
        document
          .querySelector(".history-count")
          ?.textContent?.includes(expected),
      expected,
      { timeout: 10000 },
    );
    check(
      (await page.locator(".history-count").innerText()).includes(expected),
      expected,
    );
  };
  const checkMic = async () => {
    check(
      await page.evaluate(() => window.__webSmokeMicAttempts === 0),
      "No microphone requests",
    );
  };

  page.setDefaultTimeout(10_000);
  check(page.url() === "about:blank", "Fresh blank page");
  check((await context.cookies()).length === 0, "Fresh context has no cookies");
  page.on("pageerror", (error) => pageErrors.push(error.message));
  page.on("console", (message) => {
    if (message.type() === "error")
      consoleErrors.push({
        text: message.text(),
        location: message.location().url,
      });
  });

  // Deny every request outside this exact loopback origin. Simulate optional
  // models missing without touching the actual packaged model files.
  await context.route("**/*", async (route) => {
    const requested = new URL(route.request().url());
    if (requested.origin !== origin) {
      externalRequests.push(requested.href);
      await route.abort("blockedbyclient");
      return;
    }
    if (optionalModels.has(requested.pathname)) {
      optionalModelRequests.push({
        path: requested.pathname,
        method: route.request().method(),
      });
      await route.fulfill({ status: 404, body: "" });
      return;
    }
    await route.continue();
  });
  await page.addInitScript(() => {
    window.__webSmokeMicAttempts = 0;
    const deny = async () => {
      window.__webSmokeMicAttempts++;
      throw new DOMException(
        "Microphone access is prohibited in this test",
        "NotAllowedError",
      );
    };
    if (navigator.mediaDevices) {
      Object.defineProperty(navigator.mediaDevices, "getUserMedia", {
        configurable: true,
        value: deny,
      });
    }
    if (typeof navigator.getUserMedia === "function") {
      Object.defineProperty(navigator, "getUserMedia", {
        configurable: true,
        value: deny,
      });
    }
  });

  try {
    await page.setViewportSize({ width, height });
    const response = await page.goto(url, { waitUntil: "domcontentloaded" });
    check(response?.ok(), "Static frontend served successfully");
    const layout = await page.evaluate(() => ({
      language: document.documentElement.lang,
      title: document.title,
      themeColor: document.querySelector('meta[name="theme-color"]')?.content,
      description: document.querySelector('meta[name="description"]')?.content,
    }));
    check(
      layout.language === "ru" && layout.title.includes("ХрапаНет"),
      "Document language and title",
    );
    check(layout.themeColor === "#080b14", "Dark mobile theme metadata");
    check(
      layout.description?.includes("остаются на устройстве") &&
        layout.description?.includes("не медицинская оценка"),
      "Private, non-diagnostic document metadata",
    );
    const profile = page.getByRole("dialog", { name: "Настроить профиль" });
    await visible(profile, "First-run profile dialog");
    check(
      (await profile.innerText()).includes("не определяет заболевания"),
      "Profile medical disclaimer",
    );
    await horizontal("Onboarding");
    await screenshot("onboarding");
    await profile
      .getByRole("button", { name: "Пропустить", exact: true })
      .click();
    await hidden(profile, "Profile skip dismissed dialog");

    await enabled(primary(), "Primary record CTA visible and enabled");
    const primaryRect = await primary().boundingBox();
    check(
      primaryRect &&
        primaryRect.width >= 44 &&
        primaryRect.height >= 44 &&
        primaryRect.y < height &&
        primaryRect.y + primaryRect.height > 0,
      "Primary record CTA is reachable in initial viewport",
      JSON.stringify(primaryRect),
    );
    await horizontal("Overview");
    await screenshot("overview");

    const vox = page.getByRole("region", { name: "Локальный помощник Вокс" });
    await visible(vox, "Vox assistant present");
    const details = vox.locator("details");
    const summary = details.locator("summary");
    check(
      await details.evaluate((el) => !el.open),
      "Vox details initially collapsed",
    );
    await summary.focus();
    await page.keyboard.press("Enter");
    await visible(
      vox.getByText(/Это не диагноз, не оценка риска апноэ/),
      "Vox medical disclaimer revealed by keyboard",
    );
    check(
      (await vox.innerText()).includes("На вашем устройстве"),
      "Vox local privacy statement",
    );
    await horizontal("Vox expanded");
    await screenshot("vox-disclaimer");
    await page.keyboard.press("Enter");
    check(
      await details.evaluate((el) => !el.open),
      "Vox keyboard disclosure closes",
    );

    // This click opens alarm setup only. Never activate its start-recording
    // action. The init-script guard independently blocks capture.
    await primary().click();
    const alarmDialog = page.getByRole("dialog", {
      name: "Будильник",
      exact: true,
    });
    await visible(alarmDialog, "Primary CTA opens recording preparation");
    await horizontal("Recording preparation");
    await page.keyboard.press("Escape");
    await hidden(alarmDialog, "Escape closes recording preparation");
    await checkMic();

    if (mobile) {
      await visible(menu(), "Responsive mobile menu");
      await menu().focus();
      await page.keyboard.press("Enter");
      await page.waitForFunction(
        () =>
          document
            .querySelector(".mobile-menu")
            ?.getAttribute("aria-expanded") === "true",
      );
      check(
        (await menu().getAttribute("aria-expanded")) === "true",
        "Mobile menu expands using keyboard",
      );
      await page.keyboard.press("Tab");
      check(
        await page.evaluate(
          () => !!document.activeElement?.closest(".sidebar"),
        ),
        "Mobile menu contains keyboard focus",
      );
      await page.keyboard.press("Escape");
      await page.waitForFunction(
        () =>
          document
            .querySelector(".mobile-menu")
            ?.getAttribute("aria-expanded") === "false",
      );
      check(
        await menu().evaluate((el) => el === document.activeElement),
        "Escape restores mobile-menu focus",
      );
    }
    await navigate(/^История ночей/, "Ночи");
    await visible(
      page.getByText("Ваша история начнётся с первой ночи"),
      "Fresh history empty state",
    );
    check(
      (await page.getByRole("region", { name: "Фильтры истории" }).count()) ===
        0,
      "Empty history does not show unusable filters",
    );
    await screenshot("empty-history");

    // Seed metadata and one diary note only in this fresh browser's origin.
    // Refuse existing records: this harness must never touch a real profile.
    await page.evaluate(async () => {
      const db = await new Promise((resolveDb, rejectDb) => {
        const request = indexedDB.open("hrapnet-local");
        request.onupgradeneeded = () => {
          request.transaction?.abort();
          rejectDb(new Error("Application database was not initialized"));
        };
        request.onerror = () => rejectDb(request.error);
        request.onsuccess = () => resolveDb(request.result);
      });
      try {
        await new Promise((resolveWrite, rejectWrite) => {
          const transaction = db.transaction(
            ["recordings", "journal"],
            "readwrite",
          );
          transaction.onerror = () => rejectWrite(transaction.error);
          transaction.onabort = () =>
            rejectWrite(
              transaction.error ?? new Error("Fixture write aborted"),
            );
          transaction.oncomplete = () => resolveWrite();
          const recordings = transaction.objectStore("recordings");
          const journal = transaction.objectStore("journal");
          const count = recordings.count();
          count.onerror = () => transaction.abort();
          count.onsuccess = () => {
            if (count.result !== 0) {
              rejectWrite(new Error("Refusing to seed a nonempty profile"));
              transaction.abort();
              return;
            }
            const now = Date.now();
            const oneDay = 86_400_000;
            const row = (id, age, status) => ({
              id,
              startedAt: now - age * oneDay,
              endedAt: now - age * oneDay + 60000,
              duration: 60,
              size: 0,
              mimeType: "audio/wav",
              status,
              recoveryPending: false,
              bedroomMode: "solo",
              samples: [],
              snoreEvents: [],
              snoreAnalysisStatus: "unavailable",
              rhythmModelAvailable: false,
            });
            recordings.add(row("qa-web-recent-synthetic", 1, "ready"));
            recordings.add(row("qa-web-older-synthetic", 40, "interrupted"));
            journal.add({
              recordingId: "qa-web-recent-synthetic",
              alcohol: false,
              caffeine: false,
              lateMeal: false,
              congestion: false,
              position: "unknown",
              rested: 3,
              note: "qa-smoke-synthetic-needle",
              updatedAt: now,
            });
          };
        });
      } finally {
        db.close();
      }
    });
    checks.push("Seeded two isolated synthetic metadata rows, no audio");
    await checkMic();
    await page.reload({ waitUntil: "domcontentloaded" });
    await enabled(primary(), "Reload retains profile skip");
    await hidden(profile, "No repeated onboarding");
    await navigate(/^История ночей/, "Ночи");
    await waitHistoryCount(2, 2);
    const filters = page.getByRole("region", { name: "Фильтры истории" });
    const period = filters.getByRole("combobox", {
      name: "Период",
      exact: true,
    });
    const status = filters.getByRole("combobox", {
      name: "Состояние записи",
      exact: true,
    });
    const search = filters.getByRole("searchbox", {
      name: "Поиск по дате или заметке",
    });
    const reset = filters.getByRole("button", {
      name: "Сбросить",
      exact: true,
    });
    await visible(filters, "History filters present after metadata import");
    check(await reset.isDisabled(), "Default filter reset disabled");
    await period.selectOption("7");
    await waitHistoryCount(1, 2);
    await status.selectOption("ready");
    await waitHistoryCount(1, 2);
    await search.fill("qa-smoke-synthetic-needle");
    await waitHistoryCount(1, 2);
    await search.fill("qa-smoke-no-match");
    await waitHistoryCount(0, 2);
    await visible(
      page.getByText("По этим фильтрам записей нет"),
      "No-match empty state",
    );
    check(
      await filters.getByRole("button", { name: /CSV/ }).isDisabled(),
      "Empty export disabled",
    );
    await horizontal("History filters");
    await screenshot("filtered-history");
    await reset.click();
    await waitHistoryCount(2, 2);
    check(
      (await search.inputValue()) === "" &&
        (await period.inputValue()) === "all" &&
        (await status.inputValue()) === "all" &&
        (await reset.isDisabled()),
      "Reset restores all filter defaults",
    );
    await screenshot("history-reset");

    // Verify navigation and local IndexedDB-backed view with transport offline.
    // This is shell/navigation coverage, NOT a test of ML model inference.
    await context.setOffline(true);
    try {
      await navigate("Динамика", "Динамика");
      await visible(
        page.getByText(/Акустические наблюдения, не диагноз/),
        "Trends disclaimer while offline",
      );
      await navigate(/^История ночей/, "Ночи");
      await waitHistoryCount(2, 2);
      checks.push("History and trends usable offline");
    } finally {
      await context.setOffline(false);
    }

    await navigate("Настройки", "Настройки");
    const name = page.getByLabel("Имя или обращение", { exact: true });
    const birth = page.locator("#profile-birth");
    const bedroom = page.getByLabel("Кто спит в комнате", { exact: true });
    await visible(name, "Profile settings field");
    check(
      (await name.inputValue()) === "",
      "Skipping profile did not invent personal details",
    );
    check(
      (await bedroom.inputValue()) === "solo",
      "Default bedroom mode is solo",
    );
    await name.focus();
    await page.keyboard.press("Tab");
    check(
      await birth.evaluate(
        (el) =>
          el === document.activeElement &&
          Array.from(el.labels ?? []).some((label) =>
            label.textContent?.includes("Дата рождения"),
          ),
      ),
      "Tab reaches next accessible form control",
    );
    check(
      (await page
        .getByRole("button", {
          name: /Сохранить настройки|Настройки сохранены/,
        })
        .count()) === 1,
      "Settings save control present",
    );
    await horizontal("Settings");
    await screenshot("settings");
    await checkMic();

    // The test runner intentionally fulfills unavailable optional model requests
    // with 404. Any other console error or page error still fails the test.
    const unexpectedConsole = consoleErrors.filter((error) => {
      try {
        const pathname = new URL(error.location).pathname;
        return !optionalModels.has(pathname) || !/404/.test(error.text);
      } catch {
        return true;
      }
    });
    check(
      externalRequests.length === 0,
      "No outside-origin requests attempted",
      JSON.stringify(externalRequests),
    );
    check(
      pageErrors.length === 0,
      "No unhandled page errors",
      JSON.stringify(pageErrors),
    );
    check(
      unexpectedConsole.length === 0,
      "No unexpected error console entries",
      JSON.stringify(unexpectedConsole),
    );
    return (
      "WEB_SMOKE_PASS " +
      JSON.stringify({
        viewport: width + "x" + height,
        checks,
        optionalModelRequests,
        inferenceTesting:
          "not initiated; missing-model responses are mocked only if requested",
        pageErrors,
        consoleErrors,
        externalRequests,
      })
    );
  } catch (error) {
    await screenshot("failure").catch(() => {});
    throw error;
  }
}

function callCli(binary, args, cwd) {
  return new Promise((resolveCall, reject) => {
    const child = spawn(binary, args, {
      cwd,
      env: { ...process.env, NO_UPDATE_NOTIFIER: "1", CI: "1" },
      stdio: ["ignore", "pipe", "pipe"],
    });
    let stdout = "";
    let stderr = "";
    const timer = setTimeout(() => child.kill("SIGTERM"), 120_000);
    child.stdout.setEncoding("utf8").on("data", (chunk) => {
      stdout += chunk;
    });
    child.stderr.setEncoding("utf8").on("data", (chunk) => {
      stderr += chunk;
    });
    child.on("error", (error) => {
      clearTimeout(timer);
      reject(error);
    });
    child.on("close", (code, signal) => {
      clearTimeout(timer);
      resolveCall({ code, signal, stdout, stderr });
    });
  });
}

function parsePassingReport(stdout, viewport) {
  // A raw result can be a plain string or a JSON-encoded string. Do not treat
  // a marker inside an echoed script or exception as successful test evidence.
  const candidates = [
    stdout.trim(),
    ...stdout.split("\n").map((line) => line.trim()),
  ];
  for (let candidate of candidates) {
    try {
      const decoded = JSON.parse(candidate);
      if (typeof decoded === "string") candidate = decoded;
    } catch {
      /* raw result text */
    }
    if (!candidate.startsWith("WEB_SMOKE_PASS ")) continue;
    try {
      const report = JSON.parse(candidate.slice("WEB_SMOKE_PASS ".length));
      if (
        report.viewport === viewport &&
        Array.isArray(report.checks) &&
        report.checks.length > 10 &&
        Array.isArray(report.pageErrors) &&
        report.pageErrors.length === 0 &&
        Array.isArray(report.externalRequests) &&
        report.externalRequests.length === 0
      )
        return report;
    } catch {
      /* incomplete report */
    }
  }
  return null;
}

async function main() {
  const args = process.argv.slice(2);
  if (args.length > 1 || args[0] === "--help") {
    console.log("Usage: node tests/web/smoke.mjs [http://127.0.0.1:PORT/]");
    console.log(
      "Defaults to a new loopback-only static server over a previously built out/.",
    );
    if (args.length > 1) process.exitCode = 2;
    return;
  }
  const supplied = args[0] ? loopbackOrigin(args[0]) : null;
  const binary =
    process.env.PLAYWRIGHT_CLI ||
    resolve(homedir(), ".local/bin/playwright-cli");
  await access(binary);
  const output = resolve(projectRoot, ".qa", "web-smoke", randomUUID());
  const scratch = await mkdtemp(resolve(tmpdir(), "xrapanet-web-smoke-"));
  await mkdir(output, { recursive: true });

  let server;
  try {
    let url = supplied;
    if (!url) {
      await access(resolve(projectRoot, "out/index.html"));
      server = await createStaticServer(
        resolve(projectRoot, "out"),
        resolve(projectRoot, "training-data"),
        { enableArchiveUploads: false },
      );
      server.listen(0, "127.0.0.1");
      await once(server, "listening");
      url = loopbackOrigin("http://127.0.0.1:" + server.address().port);
    }
    const results = [];
    for (const viewport of viewportCases) {
      const key = viewport.width + "x" + viewport.height;
      const folder = resolve(output, key);
      await mkdir(folder, { recursive: true });
      // One UUID-scoped session and isolated working directory per viewport.
      // No attach, --persistent, --profile, storage-state import, or shared cache.
      const session = "xrapa-smoke-" + randomUUID();
      const sessionDir = await mkdtemp(resolve(scratch, "viewport-"));
      const codePath = resolve(sessionDir, "browser-smoke.js");
      const code =
        "async (page) => (" +
        browserSmoke.toString() +
        ")(page, " +
        JSON.stringify({ ...viewport, url, folder }) +
        ")";
      await writeFile(codePath, code);
      try {
        const opened = await callCli(
          binary,
          ["-s=" + session, "open", "about:blank", "--browser=chrome"],
          sessionDir,
        );
        if (opened.code !== 0)
          throw new Error(
            "Could not start isolated Chrome: " + opened.stderr + opened.stdout,
          );
        const result = await callCli(
          binary,
          ["-s=" + session, "run-code", "--filename", codePath, "--raw"],
          sessionDir,
        );
        await writeFile(
          resolve(folder, "result.log"),
          result.stdout + "\n" + result.stderr,
        );
        const report = parsePassingReport(result.stdout, key);
        if (result.code !== 0 || !report) {
          const snapshot = await callCli(
            binary,
            ["-s=" + session, "snapshot"],
            sessionDir,
          );
          await writeFile(
            resolve(folder, "failure-snapshot.log"),
            snapshot.stdout + "\n" + snapshot.stderr,
          );
          results.push({
            viewport: key,
            status: "FAIL",
            reason: "See result.log and failure.png",
          });
          console.error(key + " FAIL\n" + result.stdout + result.stderr);
        } else {
          results.push({
            viewport: key,
            status: "PASS",
            report,
          });
          console.log(key + " PASS: " + report.checks.length + " checks");
        }
      } catch (error) {
        results.push({ viewport: key, status: "FAIL", reason: String(error) });
        console.error(key + " FAIL: " + String(error));
      } finally {
        await callCli(binary, ["-s=" + session, "close"], sessionDir).catch(
          () => {},
        );
      }
    }
    await writeFile(
      resolve(output, "summary.json"),
      JSON.stringify(results, null, 2) + "\n",
    );
    console.log("Web smoke artifacts: " + output);
    if (results.some((result) => result.status !== "PASS"))
      process.exitCode = 1;
  } finally {
    if (server) {
      server.closeAllConnections();
      await new Promise((resolveClose) => server.close(resolveClose));
    }
    await rm(scratch, { recursive: true, force: true });
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
