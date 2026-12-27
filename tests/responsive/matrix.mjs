import { createRequire } from "node:module";
import { once } from "node:events";
import { createHash, randomUUID } from "node:crypto";
import { access, mkdir, readFile, stat, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { homedir, platform } from "node:os";
import { resolve, join } from "node:path";
import { fileURLToPath } from "node:url";
import { createStaticServer } from "../../scripts/serve.mjs";
import { responsiveProfiles } from "./profiles.mjs";
import { createHttpsLoopback } from "./https-loopback.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const studioTracks = JSON.parse(
  await readFile(resolve(root, "public/audio/alarm/manifest.json"), "utf8"),
).tracks;
const require = createRequire(import.meta.url);
function loadPlaywright() {
  if (process.env.PLAYWRIGHT_MODULE)
    return require(resolve(process.env.PLAYWRIGHT_MODULE));
  try {
    return require("playwright");
  } catch {
    // Reuse already installed local QA tooling; never npm install/download here.
    return createRequire(join(homedir(), ".local/share/r7-tools/package.json"))(
      "playwright",
    );
  }
}

function options(argv) {
  const result = {
    engines: ["chrome", "webkit"],
    ids: [],
    list: false,
    screenshots: false,
  };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--list") result.list = true;
    else if (arg === "--screenshots") result.screenshots = true;
    else if (arg === "--engine" && argv[i + 1])
      result.engines = argv[++i].split(",");
    else if (arg === "--profile" && argv[i + 1]) result.ids.push(argv[++i]);
    else
      throw new Error(
        "Usage: node tests/responsive/matrix.mjs [--list] [--engine chrome,webkit,firefox] [--profile exact-id] [--screenshots]",
      );
  }
  if (!result.engines.every((e) => ["chrome", "webkit", "firefox"].includes(e)))
    throw new Error("Unknown engine");
  if (result.ids.some((id) => !responsiveProfiles.some((p) => p.id === id)))
    throw new Error("Unknown profile");
  return result;
}

const mobileUa = (profile) =>
  profile.osClass === "iOS class"
    ? "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1"
    : "Mozilla/5.0 (Linux; Android 14; Mobile) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Mobile Safari/537.36";

async function installPrivacyGuard(context, profile, origin, report) {
  await context.route("**/*", async (route) => {
    const url = new URL(route.request().url());
    if (
      (url.protocol === "http:" || url.protocol === "https:") &&
      url.origin === origin &&
      ["GET", "HEAD"].includes(route.request().method())
    ) {
      await route.continue();
      return;
    }
    if (url.protocol === "blob:" && url.origin === origin) {
      await route.continue();
      return;
    }
    // No API writes, external requests or network transfer, even to localhost.
    report.blockedRequests.push({
      origin: url.origin,
      path: url.pathname,
      method: route.request().method(),
    });
    await route.abort("blockedbyclient");
  });
  await context.exposeBinding("__qaCspViolation", (_source, detail) => {
    report.cspViolations.push(detail);
  });
  await context.addInitScript(
    ({ nativeMock }) => {
      const guard = {
        micAttempts: 0,
        forbiddenNativeCalls: [],
        statusCalls: 0,
        cspViolations: [],
        audio: {
          armed: false,
          error: null,
          decoded: [],
          starts: [],
          stops: [],
          mutedConnections: 0,
        },
      };
      Object.defineProperty(window, "__responsiveGuard", { value: guard });
      window.addEventListener("securitypolicyviolation", (event) => {
        const detail = {
          directive: event.effectiveDirective,
          blockedURI: event.blockedURI,
          sourceFile: event.sourceFile,
          disposition: event.disposition,
        };
        guard.cspViolations.push(detail);
        void window.__qaCspViolation(detail).catch(() => undefined);
      });
      // Real decoder and source lifecycle, with an independent, hard-zero
      // destination gain. Never route app preview directly to speakers.
      try {
        const audioProto = window.AudioContext.prototype;
        const originalDecode = audioProto.decodeAudioData;
        const originalConnect = AudioNode.prototype.connect;
        const originalStart = AudioBufferSourceNode.prototype.start;
        const originalStop = AudioBufferSourceNode.prototype.stop;
        const mutedSinks = new WeakMap(),
          decodedBuffers = new WeakSet(),
          sourceIds = new WeakMap();
        let nextId = 0;
        audioProto.decodeAudioData = function (...args) {
          return originalDecode.apply(this, args).then(
            (buffer) => {
              decodedBuffers.add(buffer);
              guard.audio.decoded.push({
                ok: true,
                length: buffer.length,
                sampleRate: buffer.sampleRate,
                channels: buffer.numberOfChannels,
              });
              return buffer;
            },
            (error) => {
              guard.audio.decoded.push({ ok: false, error: String(error) });
              throw error;
            },
          );
        };
        AudioNode.prototype.connect = function (target, ...args) {
          if (target === this.context.destination) {
            let sink = mutedSinks.get(this.context);
            if (!sink) {
              sink = this.context.createGain();
              sink.gain.value = 0;
              originalConnect.call(sink, target);
              mutedSinks.set(this.context, sink);
            }
            guard.audio.mutedConnections++;
            return originalConnect.call(this, sink, ...args);
          }
          return originalConnect.call(this, target, ...args);
        };
        AudioBufferSourceNode.prototype.start = function (...args) {
          if (!guard.audio.armed)
            throw new Error("QA audio source start without mute guard");
          const result = originalStart.apply(this, args);
          const id = ++nextId;
          sourceIds.set(this, id);
          const buffer = this.buffer;
          guard.audio.starts.push({
            id,
            decoded: !!buffer && decodedBuffers.has(buffer),
            length: buffer?.length,
            sampleRate: buffer?.sampleRate,
            channels: buffer?.numberOfChannels,
            duration: buffer?.duration,
          });
          return result;
        };
        AudioBufferSourceNode.prototype.stop = function (...args) {
          const result = originalStop.apply(this, args);
          guard.audio.stops.push({
            id: sourceIds.get(this),
            delaySeconds: args.length
              ? Math.max(0, Number(args[0]) - this.context.currentTime)
              : 0,
          });
          return result;
        };
        const armed =
          AudioNode.prototype.connect !== originalConnect &&
          audioProto.decodeAudioData !== originalDecode &&
          AudioBufferSourceNode.prototype.start !== originalStart &&
          AudioBufferSourceNode.prototype.stop !== originalStop;
        guard.audio.armed = armed;
        if (!armed)
          throw new Error(
            "Audio mute and observation wrappers aren't installed",
          );
      } catch (error) {
        guard.audio.error = String(error);
      }
      const deny = async () => {
        guard.micAttempts++;
        throw new DOMException("QA forbids microphone", "NotAllowedError");
      };
      const devices = navigator.mediaDevices ?? {};
      Object.defineProperty(devices, "getUserMedia", {
        configurable: true,
        value: deny,
      });
      Object.defineProperty(devices, "enumerateDevices", {
        configurable: true,
        value: async () => [],
      });
      if (!navigator.mediaDevices)
        Object.defineProperty(navigator, "mediaDevices", {
          configurable: true,
          value: devices,
        });
      for (const key of [
        "getUserMedia",
        "webkitGetUserMedia",
        "mozGetUserMedia",
      ])
        if (key in navigator)
          Object.defineProperty(navigator, key, {
            configurable: true,
            value: deny,
          });
      if (nativeMock) {
        Object.defineProperty(window, "isTauri", {
          value: true,
          configurable: true,
        });
        Object.defineProperty(window, "__TAURI_INTERNALS__", {
          value: {
            invoke: async (command) => {
              if (command === "plugin:night-recorder|status") {
                guard.statusCalls++;
                return {
                  sessionId: null,
                  state: "idle",
                  chunks: 0,
                  durationMs: 0,
                };
              }
              guard.forbiddenNativeCalls.push(command);
              throw new Error("QA denied native operation");
            },
          },
          configurable: true,
        });
      }
    },
    { nativeMock: profile.surface === "native-mock" },
  );
}

async function applyTextStress(page, scale) {
  if (!scale) return null;
  return page.evaluate((scale) => {
    // Text-only diagnostic stress, not a claim of OS Dynamic Type or browser
    // chrome zoom. Restore previous inline values before each layout pass.
    const previous = window.__responsiveFontStress ?? new Map();
    for (const [element, style] of previous) {
      if (style.value)
        element.style.setProperty("font-size", style.value, style.priority);
      else element.style.removeProperty("font-size");
    }
    previous.clear();
    const nodes = [...document.querySelectorAll("body *")].filter(
      (element) =>
        element instanceof HTMLElement &&
        !["SCRIPT", "STYLE", "NOSCRIPT"].includes(element.tagName) &&
        (["INPUT", "SELECT", "BUTTON", "TEXTAREA"].includes(element.tagName) ||
          [...element.childNodes].some(
            (n) => n.nodeType === 3 && n.textContent.trim(),
          )),
    );
    const measured = nodes.map((element) => ({
      element,
      size: parseFloat(getComputedStyle(element).fontSize),
    }));
    for (const { element, size } of measured) {
      if (!Number.isFinite(size) || size <= 0) continue;
      previous.set(element, {
        value: element.style.getPropertyValue("font-size"),
        priority: element.style.getPropertyPriority("font-size"),
      });
      element.style.setProperty("font-size", size * scale + "px", "important");
    }
    window.__responsiveFontStress = previous;
    return measured.filter(
      ({ element, size }) =>
        size > 0 &&
        parseFloat(getComputedStyle(element).fontSize) >= size * scale - 0.1,
    ).length;
  }, scale);
}

// All audio bytes below are generated silence. No microphones, local profile
// files, names, clinical data or user-supplied audio enter the browser.
async function seedSynthetic(page) {
  await page.evaluate(async () => {
    const db = await new Promise((ok, fail) => {
      const req = indexedDB.open("hrapnet-local");
      req.onupgradeneeded = () => {
        req.transaction.abort();
        fail(new Error("App DB not initialized"));
      };
      req.onerror = () => fail(req.error);
      req.onsuccess = () => ok(req.result);
    });
    try {
      await new Promise((ok, fail) => {
        const tx = db.transaction(
          ["recordings", "parts", "journal"],
          "readwrite",
        );
        tx.oncomplete = () => ok();
        tx.onerror = () => fail(tx.error);
        tx.onabort = () => fail(tx.error ?? new Error("Fixture aborted"));
        const recordings = tx.objectStore("recordings");
        const guard = recordings.count();
        guard.onsuccess = () => {
          if (guard.result !== 0) {
            tx.abort();
            return;
          }
          const now = Date.now(),
            id = "responsive-synthetic-recent";
          const duration = 120,
            bytes = new ArrayBuffer(44 + duration * 32000),
            view = new DataView(bytes);
          const ascii = (offset, s) =>
            new Uint8Array(bytes).set(new TextEncoder().encode(s), offset);
          ascii(0, "RIFF");
          view.setUint32(4, bytes.byteLength - 8, true);
          ascii(8, "WAVE");
          ascii(12, "fmt ");
          view.setUint32(16, 16, true);
          view.setUint16(20, 1, true);
          view.setUint16(22, 1, true);
          view.setUint32(24, 16000, true);
          view.setUint32(28, 32000, true);
          view.setUint16(32, 2, true);
          view.setUint16(34, 16, true);
          ascii(36, "data");
          view.setUint32(40, bytes.byteLength - 44, true);
          recordings.add({
            id,
            startedAt: now - 86400000,
            endedAt: now - 86400000 + duration * 1000,
            duration,
            size: bytes.byteLength,
            mimeType: "audio/wav",
            status: "ready",
            bedroomMode: "partner",
            bedroomDiarizationStatus: "separated",
            samples: Array.from({ length: duration }, (_, second) => ({
              second,
              rms: 0.03 + (second % 5) * 0.02,
              peak: 0.08 + (second % 9) * 0.055,
            })),
            snoreEvents: [
              {
                id: "synthetic-one",
                startSecond: 21,
                endSecond: 26,
                score: 0.8,
                model: "v6.2",
                speakerLabel: "user",
                speakerClusterId: 0,
              },
              {
                id: "synthetic-two",
                startSecond: 67,
                endSecond: 73,
                score: 0.75,
                model: "v6.2",
                speakerLabel: "partner",
                speakerClusterId: 1,
              },
            ],
            snoreAnalysisStatus: "ready",
            snoreAnalysisModelVersion: "v6.2",
            snoreAnalysisCoverage: 1,
            rhythmModelAvailable: false,
          });
          tx.objectStore("parts").add({
            key: id + ":0",
            recordingId: id,
            index: 0,
            data: bytes,
            mimeType: "audio/wav",
          });
          recordings.add({
            id: "responsive-synthetic-older",
            startedAt: now - 40 * 86400000,
            endedAt: now - 40 * 86400000 + 60000,
            duration: 60,
            size: 0,
            mimeType: "audio/wav",
            status: "interrupted",
            samples: [],
            bedroomMode: "solo",
            snoreAnalysisStatus: "unavailable",
          });
          tx.objectStore("journal").add({
            recordingId: id,
            note: "qa-responsive-synthetic-needle",
            alcohol: false,
            caffeine: false,
            lateMeal: false,
            congestion: false,
            position: "unknown",
            rested: 3,
            updatedAt: now,
          });
        };
      });
    } finally {
      db.close();
    }
  });
}

async function runProfile(browser, engine, profile, url, folder, screenshots) {
  const report = {
    profile: profile.id,
    engine,
    width: profile.width,
    height: profile.height,
    surface: profile.surface,
    osClass: profile.osClass,
    fontScale: profile.fontScale ?? 1,
    effectiveZoom: profile.effectiveZoom ?? 1,
    checks: [],
    failures: [],
    unsupported: [],
    pageErrors: [],
    consoleErrors: [],
    blockedRequests: [],
    cspViolations: [],
    studioResponses: [],
    status: "FAIL",
  };
  const context = await browser.newContext({
    // The unique localhost certificate is self-signed. Every request remains
    // constrained to the exact HTTPS loopback origin by installPrivacyGuard.
    ignoreHTTPSErrors: true,
    viewport: { width: profile.width, height: profile.height },
    deviceScaleFactor: 1,
    ...(engine !== "firefox"
      ? { isMobile: profile.mobile, hasTouch: profile.mobile }
      : {}),
    ...(profile.mobile ? { userAgent: mobileUa(profile) } : {}),
    locale: "ru-RU",
    timezoneId: "UTC",
    colorScheme: "dark",
    serviceWorkers: "block",
    acceptDownloads: false,
    permissions: [],
  });
  const origin = new URL(url).origin;
  await installPrivacyGuard(context, profile, origin, report);
  const page = await context.newPage();
  page.setDefaultTimeout(4500);
  page.setDefaultNavigationTimeout(12000);
  page.on("response", (response) => {
    const url = new URL(response.url());
    if (
      url.origin === origin &&
      /^\/audio\/alarm\/studio-[a-z]+\.mp3$/.test(url.pathname)
    )
      report.studioResponses.push({
        path: url.pathname,
        status: response.status(),
      });
  });
  page.on("pageerror", (error) => report.pageErrors.push(error.message));
  page.on("console", (msg) => {
    if (msg.type() === "error")
      report.consoleErrors.push({
        text: msg.text(),
        location: msg.location().url,
      });
  });
  const check = (condition, name, detail) => {
    report.checks.push({
      name,
      status: condition ? "PASS" : "FAIL",
      ...(detail ? { detail } : {}),
    });
    if (!condition)
      report.failures.push({ name, detail: detail ?? "Assertion failed" });
  };
  const capture = async (name) =>
    page
      .screenshot({
        path: join(folder, name + ".png"),
        animations: "disabled",
        timeout: 5000,
      })
      .catch(() => undefined);
  const step = async (name, fn) => {
    const failuresBefore = report.failures.length;
    try {
      await fn();
    } catch (e) {
      report.failures.push({
        name,
        detail: e instanceof Error ? e.message : String(e),
      });
    }
    if (report.failures.length > failuresBefore)
      await capture(name.replace(/[^\w-]/g, "-") + "-failure");
    else if (screenshots) await capture(name.replace(/[^\w-]/g, "-"));
  };
  const visible = async (locator, name) => {
    await locator.waitFor({ state: "visible" });
    check(await locator.isVisible(), name);
  };
  const stressAndOverflow = async (name) => {
    const count = await applyTextStress(page, profile.fontScale);
    if (profile.fontScale)
      check(count > 0, name + " enlarged text actually applied", count);
    const sizes = await page.evaluate(() => {
      const nodes = [
        document.documentElement,
        document.body,
        document.querySelector(".app-shell"),
        document.querySelector(".main-area"),
        document.querySelector(".page-content"),
        ...document.querySelectorAll('[role="dialog"],.mobile-glass-tabs'),
      ].filter((el) => el && el.getBoundingClientRect().width > 0);
      return {
        viewport: innerWidth,
        containers: nodes.map((el) => ({
          name: el.className?.toString() || el.tagName,
          client: el.clientWidth,
          scroll: el.scrollWidth,
          ...(el.scrollWidth > el.clientWidth + 1
            ? {
                offenders: [...el.querySelectorAll("*")]
                  .filter(
                    (child) =>
                      child instanceof HTMLElement &&
                      child.getBoundingClientRect().width > 0,
                  )
                  .filter((child) => {
                    for (
                      let parent = child.parentElement;
                      parent && parent !== el;
                      parent = parent.parentElement
                    ) {
                      if (
                        ["auto", "scroll", "hidden", "clip"].includes(
                          getComputedStyle(parent).overflowX,
                        )
                      )
                        return false;
                    }
                    return true;
                  })
                  .map((child) => {
                    const r = child.getBoundingClientRect();
                    const bound =
                      el.getBoundingClientRect().left + el.clientWidth;
                    return {
                      selector:
                        child.tagName + "." + child.className.toString(),
                      excess: Math.round(
                        Math.max(r.right, r.left + child.scrollWidth) -
                          bound +
                          el.scrollLeft,
                      ),
                      width: child.clientWidth,
                      scroll: child.scrollWidth,
                    };
                  })
                  .filter((x) => x.excess > 1)
                  .sort((a, b) => b.excess - a.excess)
                  .slice(0, 12),
              }
            : {}),
        })),
      };
    });
    check(
      sizes.containers[0]?.client === profile.width,
      name + " CSS layout viewport width",
      { layout: sizes.containers[0]?.client, visual: sizes.viewport },
    );
    check(
      sizes.containers.every((x) => x.scroll <= x.client + 1),
      name + " no horizontal overflow",
      sizes.containers.filter((x) => x.scroll > x.client + 1),
    );
  };
  const reachable = async (
    locator,
    name,
    { initial = false, min = 44, fullyAfterScroll = false } = {},
  ) => {
    await visible(locator, name + " visible");
    await applyTextStress(page, profile.fontScale);
    const before = await locator.boundingBox();
    if (initial) {
      const navLocator = page.locator(".mobile-glass-tabs");
      const nav = (await navLocator.count())
        ? await navLocator.boundingBox()
        : null;
      const initialLimit = Math.min(profile.height, nav?.y ?? profile.height);
      const fullyVisible =
        before && before.y >= 0 && before.y + before.height <= initialLimit + 1;
      check(fullyVisible, name + " initially reachable", {
        rect: before,
        initialLimit,
      });
      if (!fullyVisible) await capture("initial-cta-clipped");
    }
    await locator.scrollIntoViewIfNeeded();
    // Bounding boxes alone do not account for a sticky header. A user can
    // scroll further; emulate a centered scroll only when center is covered,
    // then require the normal hit test (never force a click).
    const needsCenter = await locator.evaluate((el) => {
      const r = el.getBoundingClientRect();
      const hit = document.elementFromPoint(
        r.left + r.width / 2,
        r.top + r.height / 2,
      );
      return !hit || (hit !== el && !el.contains(hit));
    });
    if (needsCenter)
      await locator.evaluate((el) =>
        el.scrollIntoView({
          block: "center",
          inline: "nearest",
          behavior: "instant",
        }),
      );
    const rect = await locator.boundingBox();
    check(
      rect && rect.width >= min - 0.01 && rect.height >= min - 0.01,
      name + " touch target >= " + min,
      rect,
    );
    if (fullyAfterScroll) {
      const navLocator = page.locator(".mobile-glass-tabs");
      const nav = (await navLocator.count())
        ? await navLocator.boundingBox()
        : null;
      const limit = Math.min(profile.height, nav?.y ?? profile.height);
      check(
        rect && rect.y >= 0 && rect.y + rect.height <= limit + 1,
        name + " fully visible after scroll",
        { rect, limit },
      );
    }
    const hit = await locator.evaluate((el) => {
      const r = el.getBoundingClientRect(),
        x = r.left + r.width / 2,
        y = r.top + r.height / 2;
      const target = document.elementFromPoint(x, y);
      return !!target && (target === el || el.contains(target));
    });
    check(hit, name + " unobscured center", rect);
  };
  const primary = () =>
    page.getByRole("button", { name: "Начать запись", exact: true });
  const profileDialog = () =>
    page.getByRole("dialog", { name: "Настроить профиль" });
  const mobileNav = () =>
    page.getByRole("navigation", { name: "Основная мобильная навигация" });
  const webNav = () =>
    page.getByRole("navigation", { name: "Основная навигация", exact: true });
  const menu = () =>
    page.getByRole("button", { name: /Открыть меню|Закрыть меню/ });
  const heading = (title) =>
    page.getByRole("heading", { name: title + ".", exact: true });
  const navNames = {
    overview: ["Сегодня", "Обзор"],
    record: ["Запись", "Записать ночь"],
    nights: ["История", /^История ночей/],
    trends: ["Динамика", "Динамика"],
    settings: ["Настройки", "Настройки"],
    journal: ["Дневник", "Дневник"],
  };
  async function navigate(id, title) {
    if (profile.surface === "native-mock") {
      if (id === "journal") {
        await navigate("nights", "Ночи");
        await page
          .getByRole("navigation", { name: "История и дневник" })
          .getByRole("button", { name: "Дневник", exact: true })
          .click();
      } else {
        const tab = mobileNav().getByRole("button", {
          name: navNames[id][0],
          exact: true,
        });
        await reachable(tab, id + " native tab", { min: 44 });
        await tab.click();
        check(
          (await tab.getAttribute("aria-current")) === "page",
          id + " current tab",
        );
      }
    } else {
      if (
        (await menu().isVisible()) &&
        (await menu().getAttribute("aria-expanded")) !== "true"
      )
        await menu().click();
      const entry = webNav().getByRole("button", {
        name: navNames[id][1],
        exact: typeof navNames[id][1] === "string",
      });
      await entry.focus();
      await page.keyboard.press("Enter");
    }
    if (title) await visible(heading(title), title + " heading");
    await stressAndOverflow(id);
  }
  async function checkStyledRadios(group, name) {
    const styles = await group.getByRole("radio").evaluateAll((radios) =>
      radios.map((input) => {
        const css = getComputedStyle(input),
          rect = input.getBoundingClientRect();
        const label = input.closest("label"),
          card = input.nextElementSibling;
        const labelCss = label && getComputedStyle(label),
          cardCss = card && getComputedStyle(card);
        const labelRect = label?.getBoundingClientRect(),
          cardRect = card?.getBoundingClientRect();
        const mark = card?.querySelector(".alarm-choice-check");
        return {
          value: input.value,
          checked: input.checked,
          attached: input.isConnected,
          enabled: !input.disabled,
          focusable: input.tabIndex >= 0,
          opacity: css.opacity,
          appearance: css.appearance || css.webkitAppearance,
          background: css.backgroundColor,
          borders: [
            css.borderTopWidth,
            css.borderRightWidth,
            css.borderBottomWidth,
            css.borderLeftWidth,
          ],
          pointer: css.pointerEvents,
          inputTarget: rect.width >= 43.99 && rect.height >= 43.99,
          labelTarget:
            !!labelRect &&
            labelRect.width >= 43.99 &&
            labelRect.height >= 43.99 &&
            labelCss?.visibility === "visible" &&
            labelCss?.pointerEvents !== "none",
          cardVisible:
            !!cardRect &&
            cardRect.width >= 43.99 &&
            cardRect.height >= 43.99 &&
            cardCss?.visibility === "visible" &&
            cardCss?.display !== "none",
          mark: mark ? getComputedStyle(mark).visibility : "missing",
        };
      }),
    );
    const transparent = (color) =>
      color === "transparent" || /^rgba\(0,\s*0,\s*0,\s*0\)$/.test(color);
    check(
      styles.length > 0 &&
        styles.filter((r) => r.checked).length === 1 &&
        styles.every(
          (r) =>
            r.attached &&
            r.enabled &&
            r.focusable &&
            r.opacity === "0" &&
            r.appearance === "none" &&
            transparent(r.background) &&
            r.borders.every((b) => parseFloat(b) === 0) &&
            r.pointer !== "none" &&
            r.inputTarget &&
            r.labelTarget &&
            r.cardVisible &&
            r.mark === (r.checked ? "visible" : "hidden"),
        ),
      name +
        " semantic radio overlays have no native disc and correct visible check",
      styles,
    );
  }
  function soundPicker(dialog) {
    const opener = dialog.getByRole("button", {
      name: "Звук будильника",
      exact: true,
    });
    const group = dialog.getByRole("radiogroup", {
      name: "Звук будильника",
      exact: true,
    });
    const selected = () => opener.getAttribute("data-selected-sound");
    const open = async (viaKeyboard = false) => {
      if ((await opener.getAttribute("aria-expanded")) !== "true") {
        await reachable(opener, "Open styled sound picker", { min: 44 });
        if (viaKeyboard) {
          await opener.focus();
          await page.keyboard.press("Enter");
        } else await opener.click();
      }
      await visible(group, "Sound radio group disclosed");
    };
    const done = async () => {
      await dialog.getByRole("button", { name: "Готово", exact: true }).click();
      await group.waitFor({ state: "hidden" });
    };
    const choose = async (id) => {
      const before = await page.evaluate(
        () => window.__responsiveGuard.audio.starts.length,
      );
      await open();
      const radio = group.locator(`input[type="radio"][value="${id}"]`);
      const label = radio.locator("xpath=ancestor::label[1]");
      await reachable(label, "Sound radio row " + id, { min: 44 });
      await label.click();
      check(await radio.isChecked(), "Sound radio checked " + id);
      await checkStyledRadios(group, "Sound picker " + id);
      if (
        id === studioTracks[0].id &&
        [
          "iphone-se-1-320x568",
          "iphone-12-390x844",
          "android-360x800",
          "desktop-1440x900",
        ].includes(profile.id)
      )
        await capture("studio-chooser-open");
      await done();
      check((await selected()) === id, "Styled selected sound " + id);
      check(
        (await page.evaluate(
          () => window.__responsiveGuard.audio.starts.length,
        )) === before,
        "Selecting sound never autoplays " + id,
      );
    };
    return { opener, group, selected, open, done, choose };
  }
  async function exerciseStudioAudio(dialog, allTracks) {
    const audioState = () =>
      page.evaluate(() => window.__responsiveGuard.audio);
    const aud = await audioState();
    check(aud.armed, "Browser real-audio mute guard installed", {
      error: aud.error,
    });
    if (!aud.armed)
      throw new Error(
        "BLOCKED: no safe real audio observation; no preview activated",
      );
    const picker = soundPicker(dialog);
    const volume = dialog.locator(".alarm-volume input[type=range]");
    const originalSound = await picker.selected();
    const oldVolume = await volume.inputValue();
    const tracks = studioTracks.map((t) => ({ id: t.id, label: t.label }));
    await picker.open(true);
    const actual = await picker.group
      .getByRole("radio")
      .evaluateAll((options) =>
        options
          .map((o) => ({ id: o.value, label: o.getAttribute("aria-label") }))
          .filter((o) => o.id.startsWith("studio-")),
      );
    check(
      JSON.stringify(actual) === JSON.stringify(tracks),
      "All six bundled studio choices listed in catalog order",
      actual,
    );
    const selectedRadio = picker.group.locator("input[type=radio]:checked");
    await page.waitForFunction(
      () =>
        document.activeElement?.matches("input.alarm-choice-radio:checked") &&
        document.activeElement
          .closest('[role="radiogroup"]')
          ?.getAttribute("aria-label") === "Звук будильника",
      null,
      { timeout: 3000 },
    );
    check(
      await selectedRadio.evaluate((el) => document.activeElement === el),
      "Opening styled picker focuses selected radio",
    );
    const beforeKeyboard = await page.evaluate(
      () => window.__responsiveGuard.audio.starts.length,
    );
    await page.keyboard.press("ArrowDown");
    const keyboardId = await selectedRadio.inputValue();
    check(
      keyboardId !== originalSound,
      "Native radio arrow changes focused selection",
    );
    await page.keyboard.press("Escape");
    await picker.group.waitFor({ state: "hidden" });
    check(
      await picker.opener.evaluate((el) => document.activeElement === el),
      "Escape closes list and returns opener focus",
    );
    check(
      (await picker.selected()) === keyboardId &&
        (await page.evaluate(
          () => window.__responsiveGuard.audio.starts.length,
        )) === beforeKeyboard,
      "Keyboard selection remains draft without autoplay",
    );
    await reachable(volume, "Preview volume slider", { min: 44 });
    await volume.focus();
    await page.keyboard.press("Home");
    check(
      Number(await volume.inputValue()) === 0,
      "Draft preview volume zero; system volume unchanged",
    );
    if (Number(await volume.inputValue()) !== 0)
      throw new Error("QA refuses preview without volume zero");
    const play = dialog.getByRole("button", {
      name: "Прослушать",
      exact: true,
    });
    const stop = dialog.getByRole("button", {
      name: "Остановить прослушивание",
      exact: true,
    });
    const sample = async (id, expected, requireDecoded) => {
      const before = await audioState();
      await reachable(play, "Muted preview " + id, { min: 44 });
      await play.click();
      try {
        await page.waitForFunction(
          (n) =>
            window.__responsiveGuard.audio.starts.length > n ||
            !!document
              .querySelector(".alarm-status")
              ?.textContent?.match(/Не удалось воспроизвести|недоступна/),
          before.starts.length,
          { timeout: 7500 },
        );
      } catch (error) {
        check(false, id + " preview began or explicit error", String(error));
      }
      const after = await audioState();
      const start = after.starts[before.starts.length];
      const status = dialog.locator(".alarm-status");
      const warning = (await status.count()) ? await status.textContent() : "";
      const fallbackOrError = /резервн|недоступна|Не удалось/i.test(
        warning ?? "",
      );
      const newDecodes = after.decoded.slice(before.decoded.length);
      if (expected) {
        const response = report.studioResponses.some(
          (r) => r.path === `/audio/alarm/${expected.file}` && r.status === 200,
        );
        const lengthOK =
          start &&
          Math.abs(
            start.length -
              Math.round(
                (expected.frames * start.sampleRate) / expected.sampleRate,
              ),
          ) <= 2;
        check(
          response &&
            !!start?.decoded &&
            lengthOK &&
            start.channels === expected.channels &&
            after.mutedConnections > before.mutedConnections &&
            !fallbackOrError,
          id + " real local MP3 decode and selected buffer started (muted)",
          {
            start,
            warning,
            newDecodes,
            response,
            expectedFrames: expected.frames,
          },
        );
      } else {
        check(
          !!start &&
            (requireDecoded ? start.decoded : !start.decoded) &&
            !fallbackOrError &&
            after.mutedConnections > before.mutedConnections,
          id + " existing alarm preview started muted without fallback",
          { start, warning, newDecodes },
        );
      }
      if (await stop.isVisible()) await stop.click();
      await visible(play, id + " stop returns to idle");
      const ended = await audioState();
      check(
        !!start &&
          ended.stops.some(
            (event) => event.id === start.id && event.delaySeconds <= 0.3,
          ),
        id + " explicit stop cancels active node",
        { start, stops: ended.stops.slice(before.stops.length) },
      );
    };
    for (const track of allTracks ? studioTracks : studioTracks.slice(0, 1)) {
      await picker.choose(track.id);
      await sample(track.id, track, true);
    }
    if (allTracks) {
      // Built-in (procedural) and user-supplied path remain distinct. The only
      // uploaded fixture is 200ms generated digital silence, never real audio.
      await picker.open();
      const builtIn = await picker.group
        .getByRole("radio")
        .evaluateAll((options) =>
          options
            .map((o) => o.value)
            .find((id) => !id.startsWith("studio-") && id !== "custom"),
        );
      check(!!builtIn, "Built-in alarm catalog retained");
      await picker.done();
      if (!builtIn) throw new Error("Built-in catalog absent");
      await picker.choose(builtIn);
      await sample(builtIn, null, false);
      const pcm = Buffer.alloc(44 + 6400);
      pcm.write("RIFF", 0);
      pcm.writeUInt32LE(pcm.length - 8, 4);
      pcm.write("WAVEfmt ", 8);
      pcm.writeUInt32LE(16, 16);
      pcm.writeUInt16LE(1, 20);
      pcm.writeUInt16LE(1, 22);
      pcm.writeUInt32LE(16000, 24);
      pcm.writeUInt32LE(32000, 28);
      pcm.writeUInt16LE(2, 32);
      pcm.writeUInt16LE(16, 34);
      pcm.write("data", 36);
      pcm.writeUInt32LE(6400, 40);
      await dialog
        .getByLabel("Загрузить свой звук будильника", { exact: true })
        .setInputFiles({
          name: "qa-synthetic-silence.wav",
          mimeType: "audio/wav",
          buffer: pcm,
        });
      await page.waitForFunction(
        () =>
          document
            .querySelector("button[data-selected-sound]")
            ?.getAttribute("data-selected-sound") === "custom",
        null,
        { timeout: 7500 },
      );
      await sample("custom-synthetic-silence", null, true);
    }
    return { originalSound, oldVolume, saveSound: studioTracks.at(-1).id };
  }
  // All alarm changes occur inside the fresh synthetic browser context.
  // Desktop alarm remains disabled; mobile planner has no scheduler.
  async function exerciseSleepPlanner() {
    const mobile = profile.surface === "native-mock";
    const dialog = page.getByRole("dialog", {
      name: mobile ? "План сна" : "Будильник",
      exact: true,
    });
    const open = async () => {
      const launch = mobile
        ? page.getByRole("button", { name: /План сна ·/ })
        : primary();
      await reachable(launch, "Sleep planner entry", { min: 44 });
      await launch.click();
      await visible(dialog, "Sleep planner dialog");
    };
    const bed = dialog.getByLabel("Время отхода ко сну", { exact: true });
    const wake = dialog.getByLabel("Время подъёма", { exact: true });
    const bedHandle = dialog.getByRole("slider", {
      name: "Перетащить время отбоя",
      exact: true,
    });
    const wakeHandle = dialog.getByRole("slider", {
      name: "Перетащить время подъёма",
      exact: true,
    });
    const duration = () =>
      dialog.locator(".sleep-dial-center strong").innerText();
    const values = async () => [
      await bed.inputValue(),
      await wake.inputValue(),
    ];
    const checkValues = async (expected, name) => {
      const actual = await values();
      const handles = [
        await bedHandle.getAttribute("aria-valuetext"),
        await wakeHandle.getAttribute("aria-valuetext"),
      ];
      check(
        actual.join("/") === expected.join("/") &&
          handles.join("/") === expected.join("/"),
        name,
        { actual, handles, expected },
      );
    };
    const close = async () => {
      await page.keyboard.press("Escape");
      await dialog.waitFor({ state: "hidden" });
      check(true, "Escape closes sleep planner without starting recording");
    };
    await open();
    await stressAndOverflow("sleep planner");
    if (mobile) {
      await visible(
        dialog.getByText(
          /В этой мобильной версии звуковой будильник не срабатывает/,
        ),
        "Mobile planner does not promise a working alarm",
      );
      check(
        (await dialog.getByLabel(/Включить будильник/).count()) === 0,
        "No mobile scheduler activation control",
      );
      check(
        (await dialog
          .getByRole("button", { name: /начать запись/i })
          .count()) === 0,
        "Mobile planner cannot start recording",
      );
    } else {
      const enabled = dialog.getByRole("checkbox", {
        name: /Включить будильник/,
      });
      await visible(enabled, "Desktop alarm enable control");
      check(
        !(await enabled.isChecked()),
        "Synthetic desktop alarm disabled; never enable scheduler",
      );
      if (await enabled.isChecked())
        throw new Error("Synthetic alarm unexpectedly enabled; refusing save");
    }
    const segmentDrafts = [];
    if (!mobile) {
      for (const [name, configured] of [
        ["Плавное нарастание громкости", "15"],
        ["Окно умного пробуждения", "10"],
      ]) {
        const group = dialog.getByRole("radiogroup", { name, exact: true });
        await visible(group, name + " styled radio segments");
        const original = await group
          .locator("input[type=radio]:checked")
          .inputValue();
        const target = group.locator(
          `input[type=radio][value="${configured}"]`,
        );
        const label = target.locator("xpath=ancestor::label[1]");
        await reachable(label, name + " radio segment touch target", {
          min: 44,
        });
        await label.click();
        check(await target.isChecked(), name + " selects draft setting");
        await checkStyledRadios(group, name);
        if (profile.id === "desktop-1440x900")
          await capture(
            configured === "15" ? "alarm-fade-segments" : "alarm-wake-segments",
          );
        segmentDrafts.push({ name, original });
      }
    }
    const original = await values();
    await reachable(bed, "Bedtime field", { min: 44 });
    await bed.fill("23:55");
    await reachable(wake, "Wake time field", { min: 44 });
    await wake.fill("07:30");
    await checkValues(
      ["23:55", "07:30"],
      "Exact time inputs synchronize independent handles",
    );
    check(
      (await duration()) === "7 ч 35 мин",
      "Cross-midnight planned duration",
    );
    await bedHandle.focus();
    await page.keyboard.press("ArrowRight");
    await checkValues(
      ["00:00", "07:30"],
      "Bed handle keyboard wraps midnight independently",
    );
    await wakeHandle.focus();
    await page.keyboard.press("PageUp");
    await checkValues(
      ["00:00", "07:45"],
      "Wake handle keyboard advances 15 min independently",
    );
    const pointerProfile = ["desktop-1440x900", "iphone-12-390x844"].includes(
      profile.id,
    );
    if (pointerProfile) {
      await bed.fill("23:55");
      const graph = dialog.locator(".sleep-dial-graph");
      await graph.evaluate((el) =>
        el.scrollIntoView({
          block: "center",
          inline: "nearest",
          behavior: "instant",
        }),
      );
      const point = async (minute) => {
        const rect = await graph.boundingBox();
        if (!rect) throw new Error("Sleep dial not visible");
        const angle = (minute / 1440) * Math.PI * 2;
        return {
          x: rect.x + rect.width / 2 + Math.sin(angle) * rect.width * 0.35,
          y: rect.y + rect.height / 2 - Math.cos(angle) * rect.height * 0.35,
        };
      };
      const box = await bedHandle.boundingBox();
      if (!box) throw new Error("Bed handle not visible");
      const target = await point(10);
      await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
      await page.mouse.down();
      await page.mouse.move(target.x, target.y, { steps: 6 });
      await page.mouse.up();
      await checkValues(
        ["00:10", "07:45"],
        "Actual pointer drag crosses midnight, wake unchanged",
      );
      const oldDuration = await duration();
      const arcStart = await point(120),
        arcEnd = await point(135);
      await page.mouse.move(arcStart.x, arcStart.y);
      await page.mouse.down();
      await page.mouse.move(arcEnd.x, arcEnd.y, { steps: 6 });
      await page.mouse.up();
      await checkValues(
        ["00:25", "08:00"],
        "Actual arc drag moves both endpoints",
      );
      check(
        (await duration()) === oldDuration,
        "Pointer arc preserves planned duration",
      );
    }
    const before = await values();
    const beforeDuration = await duration();
    const later = dialog.getByRole("button", {
      name: "Сдвинуть весь интервал на 15 минут позже",
      exact: true,
    });
    await reachable(later, "Shift entire sleep schedule", { min: 44 });
    await later.click();
    const add15 = (time) => {
      const [h, m] = time.split(":").map(Number);
      const n = (h * 60 + m + 15) % 1440;
      return `${String(Math.floor(n / 60)).padStart(2, "0")}:${String(n % 60).padStart(2, "0")}`;
    };
    await checkValues(before.map(add15), "Shift control moves both endpoints");
    check(
      (await duration()) === beforeDuration,
      "Shift preserves planned duration",
    );
    await capture("sleep-planner-dial");
    const sounds = await exerciseStudioAudio(dialog, pointerProfile);
    await close();
    await open();
    await checkValues(original, "Cancel discards modified schedule");
    const alarmSound = soundPicker(dialog);
    for (const { name, original: previous } of segmentDrafts)
      check(
        (await dialog
          .getByRole("radiogroup", { name, exact: true })
          .locator("input[type=radio]:checked")
          .inputValue()) === previous,
        name + " cancel discards draft segment",
      );
    const alarmVolume = dialog.locator(".alarm-volume input[type=range]");
    check(
      (await alarmSound.selected()) === sounds.originalSound &&
        (await alarmVolume.inputValue()) === sounds.oldVolume,
      "Cancel discards studio/custom selection and draft volume",
    );
    await alarmSound.choose(sounds.saveSound);
    await alarmVolume.focus();
    await page.keyboard.press("Home");
    check(
      Number(await alarmVolume.inputValue()) === 0,
      "Saved synthetic alarm volume remains zero",
    );
    await bed.fill("23:20");
    await wake.fill("07:10");
    const save = dialog.getByRole("button", {
      name: mobile ? "Сохранить план сна" : "Сохранить будильник",
      exact: true,
    });
    await reachable(save, "Save synthetic schedule only", { min: 44 });
    await save.click();
    await visible(
      dialog.getByRole("button", {
        name: mobile ? "План сна сохранён" : "Будильник сохранён",
        exact: true,
      }),
      "Local save confirmed",
    );
    await close();
    await page.reload({ waitUntil: "domcontentloaded" });
    await primary().waitFor({ state: "visible" });
    await open();
    await checkValues(
      ["23:20", "07:10"],
      "Saved synthetic schedule persists across reload",
    );
    check(
      (await alarmSound.selected()) === sounds.saveSound &&
        Number(await alarmVolume.inputValue()) === 0,
      "Selected studio track and zero volume persisted across reload",
    );
    await stressAndOverflow("saved sleep planner");
    await close();
  }
  const count = async (a, b) => {
    const expected = "Показано " + a + " из " + b;
    await page
      .getByText(expected, { exact: false })
      .waitFor({ state: "visible" });
    check(true, expected);
  };

  try {
    if (engine === "firefox" && profile.mobile)
      report.unsupported.push(
        "Firefox isMobile emulation unavailable; viewport/UA still exercised",
      );
    if (profile.safeArea) {
      if (engine === "chrome") {
        try {
          const cdp = await context.newCDPSession(page);
          await cdp.send("Emulation.setSafeAreaInsetsOverride", {
            insets: profile.safeArea,
          });
        } catch (e) {
          report.unsupported.push(
            "Safe-area CDP override unavailable: " + String(e.message ?? e),
          );
        }
      } else
        report.unsupported.push(
          "Actual CSS safe-area override not available in this engine",
        );
    }
    await step("onboarding", async () => {
      const res = await page.goto(url, { waitUntil: "domcontentloaded" });
      check(res?.ok(), "HTTP static response");
      check((await page.title()).includes("ХрапаНет"), "Correct app title");
      await visible(profileDialog(), "Profile dialog");
      await stressAndOverflow("onboarding");
      const skip = profileDialog().getByRole("button", {
        name: "Пропустить",
        exact: true,
      });
      await reachable(skip, "Skip profile", { min: 44 });
      await skip.click();
      await profileDialog().waitFor({ state: "hidden" });
      check(true, "Profile dismissed");
      if (
        profile.safeArea &&
        !report.unsupported.some(
          (x) => x.includes("Safe-area") || x.includes("safe-area"),
        )
      ) {
        const measured = await page.evaluate(() => {
          const probe = document.createElement("div");
          probe.style.cssText =
            "position:absolute;padding:env(safe-area-inset-top) env(safe-area-inset-right) env(safe-area-inset-bottom) env(safe-area-inset-left);";
          document.body.append(probe);
          const s = getComputedStyle(probe);
          const out = {
            top: parseFloat(s.paddingTop),
            right: parseFloat(s.paddingRight),
            bottom: parseFloat(s.paddingBottom),
            left: parseFloat(s.paddingLeft),
          };
          probe.remove();
          return out;
        });
        check(
          Object.entries(profile.safeArea).every(([k, v]) => measured[k] === v),
          "Actual CSS env safe area",
          measured,
        );
      }
    });
    await step("overview-record", async () => {
      // The persisted-profile confirmation is a normal overlay in the flow,
      // not the clean launch state. Validate its dismiss target separately.
      const dismiss = page.getByRole("button", {
        name: "Закрыть уведомление",
        exact: true,
      });
      await visible(dismiss, "Onboarding confirmation dismiss");
      await reachable(dismiss, "Onboarding confirmation dismiss", { min: 44 });
      await capture("onboarding-confirmation");
      await dismiss.click();
      await dismiss.waitFor({ state: "hidden" });
      await page.evaluate(() => {
        window.scrollTo(0, 0);
        document.querySelector(".app-shell")?.scrollTo(0, 0);
      });
      // landscape and enlarged text may need vertical reflow; the full action
      // must still fit and receive both center and edge hits after scrolling.
      const shortOrEnlarged =
        (profile.height < 500 && profile.width > profile.height) ||
        (profile.fontScale ?? 1) > 1;
      await reachable(primary(), "Start recording CTA", {
        initial: !shortOrEnlarged,
        fullyAfterScroll: true,
      });
      await stressAndOverflow("overview");
      await capture("overview");
      if (profile.surface === "native-mock") {
        await visible(mobileNav(), "Native-mock bottom nav");
        check(
          (await mobileNav().getByRole("button").count()) === 5,
          "Five tabs",
        );
        const tabLayout = await mobileNav().evaluate((nav) =>
          [...nav.querySelectorAll("button")].map((button) => {
            const box = button.getBoundingClientRect();
            const label = button.querySelector("span");
            const range = document.createRange();
            range.selectNodeContents(label);
            const lines = [...range.getClientRects()];
            return {
              label: label.textContent,
              lines: lines.length,
              width: box.width,
              height: box.height,
              fits: lines.every(
                (rect) =>
                  rect.left >= box.left - 1 &&
                  rect.right <= box.right + 1 &&
                  rect.top >= box.top - 1 &&
                  rect.bottom <= box.bottom + 1,
              ),
            };
          }),
        );
        check(
          tabLayout.every(
            (tab) =>
              tab.width >= 44 - 0.01 && tab.height >= 44 - 0.01 && tab.fits,
          ),
          "Full tab labels fit accessible touch targets",
          tabLayout,
        );
        if (profile.width >= 320 && profile.width <= 360 && !profile.fontScale)
          check(
            tabLayout.every((tab) => tab.lines === 1),
            "Standard phone tab labels are single line",
            tabLayout,
          );
        if (profile.width <= 360) await capture("mobile-tab-labels");
      }
      await exerciseSleepPlanner();
      await navigate(
        "record",
        profile.surface === "native-mock" ? "Запись сна" : "Запись ночи",
      );
      await reachable(primary(), "Record page start CTA");
      // Recording is never activated on either surface.
    });
    await step("empty-history", async () => {
      await navigate("nights", "Ночи");
      await visible(
        page.getByText("Ваша история начнётся с первой ночи"),
        "Empty history",
      );
      check(
        (await page
          .getByRole("region", { name: "Фильтры истории" })
          .count()) === 0,
        "No unusable empty filters",
      );
    });
    await step("synthetic-history", async () => {
      await seedSynthetic(page);
      await page.reload({ waitUntil: "domcontentloaded" });
      await primary().waitFor({ state: "visible" });
      for (const surface of ["overview", "record"]) {
        if (surface === "record")
          await navigate(
            "record",
            profile.surface === "native-mock" ? "Запись сна" : "Запись ночи",
          );
        const morning = page.getByRole("button", { name: /Утренний чек-ин/ });
        await reachable(morning, surface + " morning check-in", { min: 44 });
        const layout = await morning.evaluate((element) => {
          const box = element.getBoundingClientRect();
          const next = element.nextElementSibling?.getBoundingClientRect();
          const range = document.createRange();
          range.selectNodeContents(element);
          const content = range.getBoundingClientRect();
          return {
            gap: next ? next.top - box.bottom : -1,
            contentFits:
              content.top >= box.top &&
              content.bottom <= box.bottom &&
              content.left >= box.left &&
              content.right <= box.right,
            height: box.height,
          };
        });
        check(
          layout.gap >= 12 && layout.contentFits && layout.height >= 44,
          surface + " morning check-in clear gap and wrapped content",
          layout,
        );
        await capture(surface + "-morning-check-in");
      }
      await navigate("nights", "Ночи");
      await count(2, 2);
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
      await reachable(period, "History period", { min: 32 });
      await period.selectOption("7");
      await count(1, 2);
      await status.selectOption("ready");
      await count(1, 2);
      await search.fill("qa-responsive-synthetic-needle");
      await count(1, 2);
      await search.fill("qa-responsive-no-match");
      await count(0, 2);
      await visible(
        page.getByText("По этим фильтрам записей нет"),
        "No-match history state",
      );
      await filters
        .getByRole("button", { name: "Сбросить", exact: true })
        .click();
      await count(2, 2);
      await period.selectOption("7");
      await count(1, 2);
      await stressAndOverflow("history filters");
      const open = page.getByRole("button", {
        name: "Открыть запись",
        exact: true,
      });
      check((await open.count()) === 1, "One exact selected synthetic night");
      await reachable(open, "Open night", { min: 32 });
      await open.click();
      const dialog = page.locator(
        '[role="dialog"][aria-labelledby="detail-title"]',
      );
      await visible(dialog, "Synthetic night detail");
      await stressAndOverflow("night detail");
      const graph = dialog.getByRole("group", {
        name: "Интерактивный график уровня звука",
      });
      await visible(graph, "Interactive timeline");
      const zoom = dialog.getByRole("button", {
        name: "Увеличить график",
        exact: true,
      });
      await reachable(zoom, "Timeline zoom", { min: 32 });
      await zoom.click();
      await visible(
        dialog.getByRole("button", { name: "Показать всю запись" }),
        "Timeline zoom activated",
      );
      // Keyboard traversal only: do not activate audio playback.
      const bins = graph.getByRole("button");
      check((await bins.count()) > 0, "Rendered timeline bins");
      const first = graph.locator('button[tabindex="0"]');
      await first.focus();
      await page.keyboard.press("ArrowRight");
      check(
        await graph.evaluate((el) => el.contains(document.activeElement)),
        "Timeline keyboard focus",
      );
      await dialog.getByRole("button", { name: "Показать всю запись" }).click();
      const speaker = dialog.getByLabel("Показать события");
      await visible(speaker, "Speaker filter");
      await speaker.selectOption("mine");
      check((await speaker.inputValue()) === "mine", "Speaker filter changed");
      await stressAndOverflow("filtered timeline");
      await capture("night-detail");
      await dialog
        .getByRole("button", { name: "Закрыть", exact: true })
        .click();
      await dialog.waitFor({ state: "hidden" });
      check(true, "Night detail closed");
    });
    // If a detail assertion failed, prevent dependent navigation from being
    // counted as another defect merely because the modal remains active.
    if (
      await page
        .locator('[role="dialog"][aria-labelledby="detail-title"]')
        .isVisible()
    ) {
      await page.keyboard.press("Escape");
      await page
        .locator('[role="dialog"][aria-labelledby="detail-title"]')
        .waitFor({ state: "hidden" })
        .catch(() => undefined);
    }
    await step("trends", async () => {
      await navigate("trends", "Динамика");
      await visible(
        page.getByText(/Акустические наблюдения, не диагноз/),
        "Trends disclaimer",
      );
    });
    await step("journal", async () => {
      await navigate("journal", "Дневник привычек");
      const edit = page.getByRole("button", { name: "Изменить", exact: true });
      await reachable(edit, "Open selected diary", { min: 32 });
      await edit.click();
      const dialog = page.getByRole("dialog", { name: "Дневник ночи" });
      await visible(dialog, "Diary editor");
      await stressAndOverflow("diary editor");
      const save = dialog.getByRole("button", { name: "Сохранить заметку" });
      await reachable(save, "Diary save control", { min: 44 });
      await dialog
        .getByRole("button", { name: "Закрыть", exact: true })
        .click();
      await dialog.waitFor({ state: "hidden" });
    });
    await step("settings", async () => {
      await navigate("settings", "Настройки");
      const name = page.getByLabel("Имя или обращение", { exact: true });
      check(
        (await name.inputValue()) === "",
        "Fresh profile has no personal identity",
      );
      await name.focus();
      await page.keyboard.press("Tab");
      check(
        await page.evaluate(
          () => document.activeElement?.id === "profile-birth",
        ),
        "Keyboard reaches next optional birth-date control",
      );
      const bedroom = page.getByLabel("Кто спит в комнате", { exact: true });
      await reachable(bedroom, "Bedroom selector", { min: 32 });
      check((await bedroom.inputValue()) === "solo", "Default bedroom mode");
      await bedroom.selectOption("partner");
      check(
        (await bedroom.inputValue()) === "partner",
        "Bedroom option selected",
      );
      await stressAndOverflow("settings changed");
      await capture("settings");
    });
    await step("privacy-console", async () => {
      const guard = await page.evaluate(() => window.__responsiveGuard);
      check(guard?.micAttempts === 0, "Zero microphone requests");
      check(
        report.cspViolations.length === 0 && guard?.cspViolations.length === 0,
        "Zero security-policy violations across all navigations",
        report.cspViolations,
      );
      check(
        guard?.forbiddenNativeCalls.length === 0,
        "Zero forbidden native IPC",
      );
      check(
        profile.surface !== "native-mock" || guard?.statusCalls > 0,
        "Mock native recorder status observed",
      );
      check(
        report.blockedRequests.length === 0,
        "No nonlocal/network/write requests attempted",
        report.blockedRequests,
      );
      check(
        report.pageErrors.length === 0,
        "No unhandled page errors",
        report.pageErrors,
      );
      check(
        report.consoleErrors.length === 0,
        "No console errors",
        report.consoleErrors,
      );
    });
    report.status = report.failures.length
      ? "FAIL"
      : report.unsupported.length
        ? "PARTIAL"
        : "PASS";
    return report;
  } finally {
    await context.close();
  }
}

async function main() {
  const config = options(process.argv.slice(2));
  const profiles = responsiveProfiles.filter(
    (p) => !config.ids.length || config.ids.includes(p.id),
  );
  if (config.list) {
    console.log(JSON.stringify(profiles, null, 2));
    return;
  }
  const index = resolve(root, "out/index.html");
  await access(index);
  const build = {
    indexSha256: createHash("sha256")
      .update(await readFile(index))
      .digest("hex"),
    indexMtime: (await stat(index)).mtime.toISOString(),
  };
  const playwright = loadPlaywright();
  const output = resolve(root, ".qa", "responsive-matrix", randomUUID());
  await mkdir(output, { recursive: true });
  const server = await createHttpsLoopback(
    await createStaticServer(
      resolve(root, "out"),
      resolve(root, "training-data"),
      { enableArchiveUploads: false },
    ),
  );
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const url = "https://127.0.0.1:" + server.address().port + "/";
  const results = [];
  try {
    for (const engine of [...new Set(config.engines)]) {
      const type =
        engine === "chrome" ? playwright.chromium : playwright[engine];
      // Never install a missing browser. Playwright's own executablePath is
      // authoritative for its managed WebKit and Firefox editions.
      if (engine !== "chrome" && !existsSync(type.executablePath())) {
        results.push({
          engine,
          status: "UNSUPPORTED",
          reason:
            "Managed browser executable not installed; no download attempted",
        });
        console.log(engine + " UNSUPPORTED: not installed");
        continue;
      }
      let browser;
      try {
        browser = await type.launch({
          headless: true,
          ...(engine === "chrome"
            ? {
                channel: "chrome",
                args: ["--disable-background-networking", "--mute-audio"],
              }
            : {}),
        });
        for (const profile of profiles) {
          const folder = join(output, engine, profile.id);
          await mkdir(folder, { recursive: true });
          let report;
          try {
            report = await runProfile(
              browser,
              engine,
              profile,
              url,
              folder,
              config.screenshots,
            );
          } catch (e) {
            report = {
              profile: profile.id,
              engine,
              status: "BLOCKED",
              reason: String(e),
            };
          }
          results.push(report);
          await writeFile(
            join(folder, "result.json"),
            JSON.stringify(report, null, 2) + "\n",
          );
          console.log(
            engine +
              " " +
              profile.id +
              " " +
              report.status +
              " " +
              (report.checks?.length ?? 0) +
              " checks; " +
              (report.failures?.length ?? 0) +
              " failures",
          );
        }
      } catch (e) {
        results.push({ engine, status: "BLOCKED", reason: String(e) });
        console.error(engine + " BLOCKED " + e);
      } finally {
        await browser?.close();
      }
    }
  } finally {
    server.closeAllConnections();
    await new Promise((ok) => server.close(ok));
    await writeFile(
      join(output, "summary.json"),
      JSON.stringify(
        {
          host: platform(),
          build,
          profiles: profiles.length,
          requestedEngines: config.engines,
          results,
        },
        null,
        2,
      ) + "\n",
    );
    console.log("Evidence: " + output);
  }
  if (
    results.some((r) => r.status === "FAIL" || r.status === "BLOCKED") ||
    !results.some((r) => r.status === "PASS")
  )
    process.exitCode = 1;
}
main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
