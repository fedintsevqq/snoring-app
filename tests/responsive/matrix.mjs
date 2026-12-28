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
import { PREVIEW_ERROR_PATTERN } from "./preview-status.mjs";
import { applyDocumentTextStress } from "./text-stress.mjs";
import { settledActionability } from "./actionability.mjs";
import {
  onboardingDependencyBlock,
  startOnboardingStabilitySample,
  finishOnboardingStabilitySample,
  summarizeStabilityFrames,
} from "./onboarding-stability.mjs";
import { runSilentAudioProbe } from "./audio-backend-probe.mjs";
import {
  audioCapabilityDecision,
  profileCoverageStatus,
} from "./audio-capability.mjs";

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
    ({ nativeMock, studioCatalog }) => {
      const guard = {
        micAttempts: 0,
        forbiddenNativeCalls: [],
        statusCalls: 0,
        healthAvailabilityCalls: 0,
        cspViolations: [],
        audio: {
          armed: false,
          apiAvailable:
            typeof window.AudioContext === "function" ||
            typeof window.webkitAudioContext === "function",
          error: null,
          decoded: [],
          contexts: [],
          resumes: [],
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
        const originalCreateBuffer = audioProto.createBuffer;
        const originalResume = audioProto.resume;
        const AudioContext = window.AudioContext;
        const originalConnect = AudioNode.prototype.connect;
        const originalStart = AudioBufferSourceNode.prototype.start;
        const originalStop = AudioBufferSourceNode.prototype.stop;
        const mutedSinks = new WeakMap(),
          decodedBuffers = new WeakMap(),
          recentDecodes = new WeakMap(),
          createdBuffers = new WeakMap(),
          contextIds = new WeakMap(),
          sourceIds = new WeakMap();
        const paddingByHash = {
          "6124930fbc9826489303926e144a5289472e91235d225128727f8537bddd6c43": 760,
          c00743970cb2fe15f107bb46ddec08ef5602b5a7150874e5d5453f0fe5fe5b59: 47,
          ed4d7b68708e36de3b4896e294c57a0a29d9df08e1e6bb108d17e722c6e15158: 1070,
          e7577cdac8d7fd21ff1a2e324c19877dd93dec4b375f58670f67d91ab93e2590: 1095,
          "3b3c11727ff0107cae1ea6c14334af39a21de0fefa79424bacbabba33cae19c2": 815,
          "69e3fe5ef3f617c35827e3323271b02a3ebaa2bee5761399bb0530827fbee363": 1034,
        };
        function contextId(context) {
          if (!contextIds.has(context)) {
            const id = guard.audio.contexts.length + 1;
            contextIds.set(context, id);
            guard.audio.contexts.push({
              id,
              state: context.state,
              sampleRate: context.sampleRate,
              activation: navigator.userActivation?.isActive ?? null,
            });
            context.addEventListener("statechange", () => {
              guard.audio.contexts.push({ id, state: context.state });
            });
          }
          return contextIds.get(context);
        }
        window.AudioContext = new Proxy(AudioContext, {
          construct(target, args, receiver) {
            const context = Reflect.construct(target, args, receiver);
            contextId(context);
            return context;
          },
        });
        audioProto.resume = function (...args) {
          const event = {
            context: contextId(this),
            before: this.state,
            activation: navigator.userActivation?.isActive ?? null,
            outcome: "pending",
          };
          guard.audio.resumes.push(event);
          try {
            const promise = originalResume.apply(this, args);
            promise.then(
              () => {
                event.outcome = "resolved";
                event.after = this.state;
              },
              (error) => {
                event.outcome = "rejected";
                event.after = this.state;
                event.error = String(error);
              },
            );
            return promise;
          } catch (error) {
            event.outcome = "threw";
            event.error = String(error);
            throw error;
          }
        };
        audioProto.createBuffer = function (...args) {
          const buffer = originalCreateBuffer.apply(this, args);
          const origin = recentDecodes.get(this);
          if (origin) createdBuffers.set(buffer, { origin, context: this });
          return buffer;
        };
        // Accept a derived buffer only when it is the exact known gapless
        // passage of the verified MP3 decoded by this same AudioContext.
        function playbackLineage(buffer, context) {
          const direct = decodedBuffers.get(buffer);
          if (direct?.context === context)
            return { kind: "direct", sha256: direct.sha256 };
          const creation = createdBuffers.get(buffer);
          if (creation?.context !== context) return null;
          const source = creation.origin;
          const track = studioCatalog.find((t) => t.sha256 === source.sha256);
          const trailing = paddingByHash[source.sha256];
          if (!track || trailing === undefined) return null;
          const decoded = source.buffer,
            rate = buffer.sampleRate;
          const resample = (n) => Math.round((n * rate) / track.sampleRate);
          const coded = track.frames + 1105 + trailing;
          const offset = resample(1105);
          if (
            rate !== decoded.sampleRate ||
            rate !== context.sampleRate ||
            coded % 1152 !== 0 ||
            Math.abs(decoded.length - resample(coded)) > 2 ||
            buffer.length !== resample(track.frames) ||
            buffer.numberOfChannels !== track.channels ||
            decoded.numberOfChannels !== track.channels ||
            offset + buffer.length > decoded.length
          )
            return null;
          for (let ch = 0; ch < track.channels; ch++) {
            const raw = decoded.getChannelData(ch);
            const canonical = buffer.getChannelData(ch);
            for (let i = 0; i < canonical.length; i++) {
              if (!Object.is(canonical[i], raw[offset + i])) return null;
            }
          }
          return {
            kind: "exact-gapless-copy",
            sha256: source.sha256,
            offset,
            codedFrames: decoded.length,
          };
        }
        let nextId = 0;
        audioProto.decodeAudioData = function (...args) {
          // digest() copies input before the real decoder detaches it.
          const digest = crypto.subtle.digest("SHA-256", args[0]).then(
            (hash) =>
              Array.from(new Uint8Array(hash), (byte) =>
                byte.toString(16).padStart(2, "0"),
              ).join(""),
            () => null,
          );
          return originalDecode.apply(this, args).then(
            async (buffer) => {
              const sha256 = await digest;
              const info = { sha256, context: this, buffer };
              decodedBuffers.set(buffer, info);
              recentDecodes.set(this, info);
              guard.audio.decoded.push({
                ok: true,
                sha256,
                context: contextId(this),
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
          const lineage = buffer ? playbackLineage(buffer, this.context) : null;
          guard.audio.starts.push({
            id,
            decoded: !!lineage,
            lineage,
            context: contextId(this.context),
            state: this.context.state,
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
          audioProto.createBuffer !== originalCreateBuffer &&
          audioProto.resume !== originalResume &&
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
              if (
                [
                  "plugin:night-recorder|health_status",
                  "plugin:night-recorder|health_connect_status",
                ].includes(command)
              ) {
                guard.healthAvailabilityCalls++;
                return { state: "unavailable" };
              }
              guard.forbiddenNativeCalls.push(command);
              throw new Error("QA denied native operation");
            },
          },
          configurable: true,
        });
      }
    },
    {
      nativeMock: profile.surface === "native-mock",
      studioCatalog: studioTracks,
    },
  );
}

async function applyTextStress(page, scale, label) {
  if (!scale) return null;
  const result = await page.evaluate(applyDocumentTextStress, scale);
  if (!result.total || result.matched !== result.total)
    throw new Error(
      "Text stress did not apply exactly once (" +
        label +
        "): " +
        JSON.stringify(result),
    );
  return result;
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
          ["recordings", "parts", "journal", "settings"],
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
            start = now - 86400000,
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
            startedAt: start,
            endedAt: start + duration * 1000,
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
            // Deliberately separate synthetic, local file observations. No device import call.
            biometrics: [{ timestamp: start + 10000, heartRate: 62, spo2: 97 }],
          });
          const healthWindow = {
            startMs: start,
            endMs: start + duration * 1000,
            approximate: false,
          };
          for (const [source, kind, origin, values, failedKinds] of [
            ["apple-health", "heartRate", "watch", [61, 63], []],
            [
              "health-connect",
              "spo2",
              "unknown",
              [96, 97],
              ["respiratoryRate"],
            ],
          ]) {
            tx.objectStore("settings").add({
              key: `health-import-v1:${id}:${source}`,
              value: {
                version: 1,
                recordingId: id,
                source,
                window: healthWindow,
                includeExtra: false,
                state: failedKinds.length ? "partial" : "available",
                truncated: false,
                failedKinds,
                importedAt: now,
                samples: values.map((value, index) => ({
                  source,
                  kind,
                  origin,
                  value,
                  startMs: start + 20000 + index * 10000,
                  endMs: start + 20000 + index * 10000,
                })),
              },
            });
          }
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

// Only within the fresh isolated test profile. Read metadata/keys, never audio blobs.
async function syntheticInventory(page) {
  return page.evaluate(async () => {
    const db = await new Promise((ok, fail) => {
      const req = indexedDB.open("hrapnet-local");
      req.onerror = () => fail(req.error);
      req.onsuccess = () => ok(req.result);
    });
    try {
      return await new Promise((ok, fail) => {
        const tx = db.transaction(
          ["recordings", "parts", "journal", "settings"],
          "readonly",
        );
        const recordings = tx.objectStore("recordings").getAll();
        const parts = tx.objectStore("parts").getAllKeys();
        const journal = tx
          .objectStore("journal")
          .get("responsive-synthetic-recent");
        const settings = tx.objectStore("settings").getAllKeys();
        tx.oncomplete = () =>
          ok({
            recordings: recordings.result
              .map(({ id, size, duration, status }) => ({
                id,
                size,
                duration,
                status,
              }))
              .sort((a, b) => a.id.localeCompare(b.id)),
            parts: parts.result,
            journal: journal.result?.observationsV1 ?? null,
            note: journal.result?.note ?? null,
            healthKeys: settings.result.filter(
              (key) =>
                typeof key === "string" &&
                key.startsWith("health-import-v1:responsive-synthetic-"),
            ),
          });
        tx.onerror = () => fail(tx.error);
        tx.onabort = () => fail(tx.error);
      });
    } finally {
      db.close();
    }
  });
}

async function runProfile(
  browser,
  engine,
  profile,
  url,
  folder,
  screenshots,
  audioCapability,
) {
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
    blocked: [],
    audioCapability,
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
  let onboardingDismissed = false;
  const step = async (name, fn) => {
    const dependency = onboardingDependencyBlock(name, onboardingDismissed);
    if (dependency) {
      report.blocked.push(dependency);
      return;
    }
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
    const count = await applyTextStress(page, profile.fontScale, name);
    if (profile.fontScale)
      check(
        !!count && count.total > 0 && count.matched === count.total,
        name + " enlarged text actually applied exactly once",
        count,
      );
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
    await applyTextStress(page, profile.fontScale, name);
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
    const sampleOnboarding = name === "Skip profile";
    if (sampleOnboarding)
      await locator
        .evaluate(startOnboardingStabilitySample)
        .catch(() => undefined);
    try {
      await locator.scrollIntoViewIfNeeded();
    } catch (error) {
      if (sampleOnboarding) {
        const frames = await page
          .evaluate(finishOnboardingStabilitySample)
          .catch(() => []);
        report.onboardingStability = {
          ...summarizeStabilityFrames(frames),
          frames,
        };
      }
      throw error;
    } finally {
      if (sampleOnboarding)
        await page
          .evaluate(finishOnboardingStabilitySample)
          .catch(() => undefined);
    }
    // Actual center hit and geometry must settle for two animation frames.
    // The helper may center-scroll inside a real modal; never force a click.
    const actionability = await locator.evaluate(settledActionability, {
      timeoutMs: 1500,
    });
    const rect = actionability.rect;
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
    check(
      actionability.passed,
      name + " unobscured center",
      actionability.passed ? rect : actionability,
    );
    if (!actionability.passed)
      await page
        .screenshot({
          path: join(
            folder,
            name.replace(/[^\w-]/g, "-") + "-actionability-failure.png",
          ),
          animations: "allow",
          timeout: 5000,
        })
        .catch(() => undefined);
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
      if (await page.evaluate(() => window.__responsiveGuard.audio.armed))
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
    const decision = audioCapabilityDecision(audioCapability, aud);
    if (aud.armed) check(true, "Browser real-audio mute guard installed");
    if (!decision.playbackAllowed) {
      const detail = {
        scope: "real alarm playback and decoder/source oracles",
        reason: decision.reason,
        probe: audioCapability,
        targetApiAvailable: aud.apiAvailable ?? null,
        guardError: aud.error ?? null,
      };
      if (decision.harnessFailure)
        check(false, "Independent audio capability harness failed", detail);
      else report.blocked.push(detail);
    }
    const picker = soundPicker(dialog);
    const volume = dialog.locator(".alarm-volume input[type=range]");
    const originalSound = await picker.selected();
    const oldVolume = await volume.inputValue();
    const saveSound = studioTracks.at(-1).id;
    if (!decision.selectionAllowed)
      return {
        originalSound,
        oldVolume,
        saveSound: originalSound,
        selectionAllowed: false,
      };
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
      (await picker.selected()) === keyboardId,
      "Keyboard selection remains draft",
    );
    if (decision.guardedObservation)
      check(
        (await page.evaluate(
          () => window.__responsiveGuard.audio.starts.length,
        )) === beforeKeyboard,
        "Keyboard selection never autoplays",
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
    if (!decision.playbackAllowed)
      return { originalSound, oldVolume, saveSound, selectionAllowed: true };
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
          ({ starts, errorPattern }) =>
            window.__responsiveGuard.audio.starts.length > starts ||
            new RegExp(errorPattern, "i").test(
              document.querySelector(".alarm-status")?.textContent ?? "",
            ),
          { starts: before.starts.length, errorPattern: PREVIEW_ERROR_PATTERN },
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
      const startup = { contexts: after.contexts, resumes: after.resumes };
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
            start.lineage?.sha256 === expected.sha256 &&
            start.state === "running" &&
            lengthOK &&
            start.channels === expected.channels &&
            after.mutedConnections > before.mutedConnections &&
            !fallbackOrError,
          id + " real local MP3 decode and selected buffer started (muted)",
          {
            start,
            warning,
            newDecodes,
            startup,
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
          { start, warning, newDecodes, startup },
        );
      }
      if (await stop.isVisible()) {
        // The long active-preview label must never squeeze Save into a narrow
        // column of broken words, especially on 280/360px and enlarged text.
        await applyTextStress(
          page,
          profile.fontScale,
          "active alarm preview " + id,
        );
        const footer = await dialog.locator(".alarm-actions").evaluate((el) => {
          const box = el.getBoundingClientRect();
          const buttons = [...el.querySelectorAll(":scope > button")].map(
            (button) => {
              const rect = button.getBoundingClientRect();
              const font = parseFloat(getComputedStyle(button).fontSize);
              return {
                label: button.textContent?.trim(),
                width: rect.width,
                height: rect.height,
                left: rect.left,
                right: rect.right,
                top: rect.top,
                bottom: rect.bottom,
                minimum: Math.min(box.width, 12 * font),
              };
            },
          );
          return {
            width: box.width,
            left: box.left,
            right: box.right,
            buttons,
          };
        });
        const [previewButton, saveButton] = footer.buttons;
        check(
          footer.buttons.length === 2 &&
            footer.buttons.every(
              (button) =>
                button.width >= button.minimum - 1 &&
                button.height >= 44 - 1 &&
                button.left >= footer.left - 1 &&
                button.right <= footer.right + 1,
            ) &&
            (profile.width <= 540
              ? previewButton.bottom <= saveButton.top + 1 &&
                footer.buttons.every(
                  (button) => Math.abs(button.width - footer.width) <= 1,
                )
              : previewButton.right <= saveButton.left + 1 ||
                previewButton.bottom <= saveButton.top + 1),
          id + " active preview footer keeps both action targets readable",
          footer,
        );
        await stop.click();
      }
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
      const customFile = dialog.locator(
        'input[type="file"][aria-label="Загрузить свой звук будильника"]',
      );
      check(
        (await customFile.count()) === 1,
        "Unique explicitly labelled custom audio file input",
      );
      await customFile.setInputFiles({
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
    return { originalSound, oldVolume, saveSound, selectionAllowed: true };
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
    if (sounds.selectionAllowed) {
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
    }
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
    if (sounds.selectionAllowed) {
      check(
        (await alarmSound.selected()) === sounds.saveSound &&
          Number(await alarmVolume.inputValue()) === 0,
        "Selected studio track and zero volume persisted across reload",
      );
    }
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
      // Trace only the known failing WebKit profile (synthetic context, no
      // user input). Do not extend any action timeout or retry the click.
      const traceStarted =
        engine === "webkit" && profile.id === "legacy-iphone-320x480"
          ? await context.tracing
              .start({ screenshots: true, snapshots: true, sources: false })
              .then(
                () => true,
                () => false,
              )
          : false;
      try {
        await reachable(skip, "Skip profile", { min: 44 });
        await skip.click();
        await profileDialog().waitFor({ state: "hidden" });
        onboardingDismissed = true;
        check(true, "Profile dismissed");
      } finally {
        if (traceStarted) {
          const traceName = "onboarding-stability-trace.zip";
          await context.tracing
            .stop(onboardingDismissed ? {} : { path: join(folder, traceName) })
            .then(
              () => {
                if (!onboardingDismissed) report.onboardingTrace = traceName;
              },
              () => {
                report.onboardingTrace = "TRACE_UNAVAILABLE";
              },
            );
        }
      }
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
        if (profile.osClass === "iOS class") {
          const geometry = await mobileNav().evaluate((nav) => {
            const style = getComputedStyle(nav);
            const frame = nav.getBoundingClientRect();
            const buttons = [...nav.querySelectorAll(":scope > button")].map(
              (button) => {
                const rect = button.getBoundingClientRect();
                const hit = document.elementFromPoint(
                  rect.left + rect.width / 2,
                  rect.top + rect.height / 2,
                );
                return {
                  left: rect.left,
                  right: rect.right,
                  hit: hit === button || button.contains(hit),
                };
              },
            );
            return {
              transform: style.transform,
              backdrop:
                style.getPropertyValue("backdrop-filter") ||
                style.getPropertyValue("-webkit-backdrop-filter") ||
                "none",
              left: frame.left,
              right: frame.right,
              viewport: document.documentElement.clientWidth,
              buttons,
            };
          });
          check(
            geometry.transform === "none" &&
              geometry.backdrop === "none" &&
              geometry.left >= -1 &&
              geometry.right <= geometry.viewport + 1 &&
              geometry.buttons.length === 5 &&
              geometry.buttons.every(
                (button, index) =>
                  button.hit &&
                  button.left >= geometry.left - 1 &&
                  button.right <= geometry.right + 1 &&
                  (index === 0 ||
                    button.left >= geometry.buttons[index - 1].right - 1),
              ),
            "iOS native CSS mitigation keeps distinct tab hit targets without blur or transform",
            geometry,
          );
        }
        const tabLayout = await mobileNav().evaluate((nav) =>
          [...nav.querySelectorAll("button")].map((button) => {
            const box = button.getBoundingClientRect();
            const labels = [
              ...button.querySelectorAll(
                "span.mobile-tab-label-full,span.mobile-tab-label-short",
              ),
            ].filter((label) => getComputedStyle(label).display !== "none");
            const label = labels[0];
            const range = document.createRange();
            if (label) range.selectNodeContents(label);
            const lines = label ? [...range.getClientRects()] : [];
            const icon = button.querySelector("svg.aurora-icon");
            return {
              label: button.getAttribute("aria-label"),
              visualLabel: label?.textContent ?? null,
              labelCount: labels.length,
              iconOnly:
                !label && !!icon && icon.getBoundingClientRect().width > 0,
              current: button.getAttribute("aria-current"),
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
              tab.width >= 44 - 0.01 &&
              tab.height >= 44 - 0.01 &&
              tab.fits &&
              ((tab.labelCount === 1 && tab.lines === 1) ||
                (tab.iconOnly && tab.labelCount === 0)),
          ),
          "Visible tab labels never split and icon fallback retains accessible touch targets",
          tabLayout,
        );
        check(
          JSON.stringify(tabLayout.map((tab) => tab.label)) ===
            JSON.stringify([
              "Сегодня",
              "Запись",
              "История",
              "Динамика",
              "Настройки",
            ]) &&
            tabLayout.filter((tab) => tab.current === "page").length === 1 &&
            tabLayout[0].current === "page",
          "Five full accessible names and exactly one active tab preserved",
          tabLayout,
        );
        if (profile.width >= 320 && profile.width <= 360 && !profile.fontScale)
          check(
            tabLayout.every((tab) => tab.labelCount === 1 && tab.lines === 1),
            "Standard phone tab labels are single line",
            tabLayout,
          );
        if (profile.width <= 360) await capture("mobile-tab-labels");
      } else {
        const drawer = await menu().isVisible();
        if (drawer && (await menu().getAttribute("aria-expanded")) !== "true")
          await menu().click();
        const sidebar = page.locator(".sidebar");
        await page.waitForFunction(
          () =>
            document.querySelector(".sidebar")?.getBoundingClientRect().left >=
            -1,
        );
        const settingsEntry = webNav().getByRole("button", {
          name: "Настройки",
          exact: true,
        });
        await settingsEntry.focus();
        // A keyboard focus test must not be rescued by test-induced scroll.
        // Observe the natural focus scroll and drawer transition only.
        const focusGeometry = await settingsEntry.evaluate(
          settledActionability,
          {
            timeoutMs: 1500,
            allowCenterScroll: false,
            requireFocus: true,
            includeSuccessDiagnostics: true,
          },
        );
        const rect = focusGeometry.rect;
        const side = focusGeometry.sidebarRect;
        const focusPass =
          focusGeometry.passed &&
          focusGeometry.focused &&
          rect.height >= 44 &&
          !!side &&
          rect.y >= Math.max(0, side.y) - 1 &&
          rect.y + rect.height <=
            Math.min(profile.height, side.y + side.height) + 1 &&
          focusGeometry.hit;
        check(
          focusPass,
          "Sidebar Settings is fully visible and hittable on keyboard focus",
          focusGeometry,
        );
        if (!focusPass)
          await page
            .screenshot({
              path: join(folder, "sidebar-keyboard-focus-failure.png"),
              animations: "allow",
              timeout: 5000,
            })
            .catch(() => undefined);
        const footerGeometry = await sidebar.evaluate((side) => {
          side.scrollTop = side.scrollHeight;
          const bounds = side.getBoundingClientRect();
          const footer = side
            .querySelector(".sidebar-foot")
            .getBoundingClientRect();
          const profileLink = side
            .querySelector(".profile-row")
            .getBoundingClientRect();
          return {
            scrollTop: side.scrollTop,
            scrollHeight: side.scrollHeight,
            clientHeight: side.clientHeight,
            overflowY: getComputedStyle(side).overflowY,
            footerBottom: footer.bottom,
            profileTop: profileLink.top,
            bottom: bounds.bottom,
            top: bounds.top,
          };
        });
        check(
          footerGeometry.overflowY === "auto" &&
            (footerGeometry.scrollHeight <= footerGeometry.clientHeight + 1 ||
              footerGeometry.scrollTop > 0) &&
            footerGeometry.footerBottom <= footerGeometry.bottom + 1 &&
            footerGeometry.profileTop >= footerGeometry.top - 1,
          "Sidebar has independent scroll and exposes the lower profile/footer without clipping",
          footerGeometry,
        );
        await sidebar.evaluate((side) => {
          side.scrollTop = 0;
        });
        if (drawer) {
          await page.keyboard.press("Escape");
          check(
            (await menu().getAttribute("aria-expanded")) === "false" &&
              (await menu().evaluate(
                (button) => document.activeElement === button,
              )),
            "Drawer Escape closes and restores menu-button focus",
          );
        }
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
      // Existing legacy diary default false/3 is not a confirmed answer.
      await navigate("overview");
      const morningPanel = page.getByRole("region", {
        name: "Утренний чек-ин",
        exact: true,
      });
      await visible(morningPanel, "New morning check-in panel");
      const answer = morningPanel.getByRole("button", {
        name: "Ответить",
        exact: true,
      });
      await reachable(answer, "Expand morning questions");
      await answer.click();
      const rating = morningPanel.getByRole("radiogroup", {
        name: "Насколько вы отдохнули?",
        exact: true,
      });
      const headache = morningPanel.getByRole("radiogroup", {
        name: "Есть головная боль после пробуждения?",
        exact: true,
      });
      const choking = morningPanel.getByRole("radiogroup", {
        name: "Просыпались ночью с ощущением удушья?",
        exact: true,
      });
      check(
        (await morningPanel.locator('input[type="radio"]:checked').count()) ===
          0,
        "Legacy defaults not auto-selected in explicit morning check-in",
      );
      const saveAnswers = morningPanel.getByRole("button", {
        name: "Сохранить ответы",
        exact: true,
      });
      check(
        await saveAnswers.isDisabled(),
        "Untouched check-in cannot save defaults",
      );
      const responses = [
        [rating, "3", "Neutral rating 3"],
        [headache, "Нет", "Explicit negative answer"],
        [choking, "Не знаю", "Explicit unknown answer"],
      ];
      for (const [group, label, name] of responses) {
        const radio = group.getByRole("radio", { name: label, exact: true });
        await reachable(radio, name);
        await radio.check();
        check(await radio.isChecked(), name + " selected");
      }
      await stressAndOverflow("morning explicit answers");
      await reachable(saveAnswers, "Save morning answers");
      await saveAnswers.click();
      await visible(
        morningPanel.getByText("Ответы сохранены локально.", { exact: true }),
        "Morning answers saved",
      );
      const storedCheckIn = await syntheticInventory(page);
      check(
        storedCheckIn.journal?.version === 1 &&
          storedCheckIn.journal?.answers?.rested === 3 &&
          storedCheckIn.journal?.answers?.morningHeadache === false &&
          storedCheckIn.journal?.answers?.gaspingOrChoking === null &&
          Object.keys(storedCheckIn.journal.answers).length === 3 &&
          storedCheckIn.note === "qa-responsive-synthetic-needle",
        "Explicit false, 3 and null persisted, no untouched fields or lost legacy note",
        storedCheckIn.journal,
      );
      await page.reload({ waitUntil: "domcontentloaded" });
      await primary().waitFor({ state: "visible" });
      await visible(morningPanel, "Morning check-in after reload");
      await morningPanel
        .getByRole("button", { name: "Ответить", exact: true })
        .click();
      for (const [group, label, name] of responses)
        check(
          await group
            .getByRole("radio", { name: label, exact: true })
            .isChecked(),
          name + " persisted after reload",
        );
      check(
        await morningPanel
          .getByRole("button", { name: "Сохранить ответы", exact: true })
          .isDisabled(),
        "No false dirty state after reload",
      );
      await capture("morning-explicit-check-in");
      await morningPanel
        .getByRole("button", { name: "Свернуть", exact: true })
        .click();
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
      // Opening a night is metadata-only. Bins become playable only after
      // explicit preparation; exercise the real UI without starting playback.
      const bins = graph.getByRole("button");
      check((await bins.count()) > 0, "Rendered timeline bins");
      check(
        await bins.evaluateAll((elements) =>
          elements.every((el) => el.disabled && el.tabIndex === -1),
        ),
        "Timeline bins are disabled before audio preparation",
      );
      const audio = dialog.locator(".night-playback > audio");
      check(
        await audio.evaluate((el) => {
          el.dataset.qaHistoryPlayEvents = "0";
          el.addEventListener("play", () => {
            el.dataset.qaHistoryPlayEvents = String(
              Number(el.dataset.qaHistoryPlayEvents) + 1,
            );
          });
          return !el.getAttribute("src") && el.paused;
        }),
        "Metadata-only night has no loaded or playing audio",
      );
      const prepare = dialog.getByRole("button", {
        name: "Подготовить аудио",
        exact: true,
      });
      await reachable(prepare, "Explicit audio preparation", { min: 32 });
      await prepare.click();
      await dialog
        .locator('.night-playback > audio[src^="blob:"]')
        .waitFor({ state: "attached" });
      const first = graph.locator('button[tabindex="0"]');
      await first.waitFor({ state: "visible" });
      check(await first.isEnabled(), "Prepared timeline bin is enabled");
      await first.focus();
      await page.keyboard.press("ArrowRight");
      check(
        await graph.evaluate((el) => el.contains(document.activeElement)),
        "Timeline keyboard focus",
      );
      check(
        await audio.evaluate(
          (el) =>
            el.getAttribute("src")?.startsWith("blob:") &&
            el.paused &&
            el.currentTime === 0 &&
            el.dataset.qaHistoryPlayEvents === "0",
        ),
        "Audio prepared locally without playback or seek",
      );
      await dialog.getByRole("button", { name: "Показать всю запись" }).click();
      const speaker = dialog.getByLabel("Показать события");
      await visible(speaker, "Speaker filter");
      await speaker.selectOption("mine");
      check((await speaker.inputValue()) === "mine", "Speaker filter changed");
      await stressAndOverflow("filtered timeline");
      await capture("night-detail");
      const passport = dialog.getByRole("region", {
        name: "Паспорт записи",
        exact: true,
      });
      await visible(passport, "Night quality passport");
      await visible(
        passport.getByText("100% окон", { exact: true }),
        "Model window coverage, not elapsed time",
      );
      await visible(
        passport.getByText("AST · v6.2", { exact: true }),
        "Recorded AST provenance",
      );
      const passportMore = passport.getByRole("button", {
        name: "Источники и ограничения записи",
        exact: true,
      });
      await reachable(passportMore, "Night passport evidence disclosure");
      await passportMore.click();
      await visible(
        passport.getByText(
          /Точная длительность проанализированного звука: Неизвестно/,
        ),
        "Exact analyzed seconds unknown",
      );
      await visible(
        passport.getByText(/Точно недостающие аудиофрагменты: Неизвестно/),
        "Missing chunks unknown without verified manifest",
      );
      await visible(
        passport.getByText(/Клиппинг и отношение сигнал\/шум не измерены/),
        "No invented clipping or SNR",
      );
      await stressAndOverflow("night passport evidence");
      await capture("night-quality-passport");
      const vitals = dialog.locator(".unified-vitals-timeline");
      const vitalsOpen = vitals.getByRole("button", {
        name: /Показатели устройств на шкале ночи · рядов:/,
      });
      await reachable(vitalsOpen, "Selected-night device timeline disclosure");
      await vitalsOpen.click();
      const appleLane = vitals.getByRole("region", {
        name: /^Apple Health · Пульс/,
      });
      const connectLane = vitals.getByRole("region", {
        name: /^Health Connect · SpO₂/,
      });
      const jsonLane = vitals.getByRole("region", {
        name: /^Ручной JSON-импорт · Пульс/,
      });
      await visible(appleLane, "Apple Health separated lane");
      await visible(connectLane, "Health Connect separated lane");
      await visible(jsonLane, "Imported JSON separated lane");
      await visible(
        connectLane.getByText(/выборка неполная/),
        "Partial source status preserved",
      );
      const appleValues = appleLane
        .locator("summary")
        .filter({ hasText: "Все наблюдения (2)" });
      await reachable(appleValues, "Expand actual Apple values");
      await appleValues.click();
      await visible(
        appleLane.getByText("61 уд/мин", { exact: true }),
        "Actual synthetic Apple sample 61",
      );
      await visible(
        appleLane.getByText("63 уд/мин", { exact: true }),
        "Actual synthetic Apple sample 63",
      );
      await stressAndOverflow("unified vitals observed values");
      await capture("unified-vitals-synthetic");
      const deviceDisclosure = dialog.getByRole("button", {
        name: /Данные часов и СМАД/,
      });
      await reachable(
        deviceDisclosure,
        "Device details and measurement provenance",
      );
      await deviceDisclosure.click();
      const provenance = dialog.getByRole("region", {
        name: "Паспорт медицинских измерений",
        exact: true,
      });
      await visible(provenance, "Measurement provenance passport");
      const provenanceMore = provenance.locator(":scope > details > summary");
      await reachable(provenanceMore, "Expand measurement provenance", {
        min: 32,
      });
      await provenanceMore.click();
      const appleMeasurement = provenance.getByText(
        "Пульс: 61 уд/мин · Apple Health",
        { exact: true },
      );
      await reachable(
        appleMeasurement,
        "Inspect synthetic source observation",
        { min: 32 },
      );
      await appleMeasurement.click();
      // Both Apple observations are present, including the collapsed row's
      // hidden details. Assert both stored source labels, then scope visible
      // quality/metadata checks to the exact 61 bpm row just opened.
      check(
        (await provenance
          .getByText("Apple Health · Часы", { exact: true })
          .count()) === 2,
        "Both synthetic Apple observations retain watch origin",
      );
      const selectedMeasurement = appleMeasurement.locator("..");
      check(
        (await selectedMeasurement.getAttribute("open")) !== null,
        "Exact synthetic measurement details opened",
      );
      await visible(
        selectedMeasurement.getByText("Apple Health · Часы", { exact: true }),
        "Actual origin retained",
      );
      await visible(
        selectedMeasurement.getByText("Качество не указано", { exact: true }),
        "No inferred per-measurement signal quality",
      );
      await visible(
        selectedMeasurement.getByText("Метод не указан", { exact: true }),
        "No inferred measurement method",
      );
      await stressAndOverflow("measurement provenance");
      await capture("measurement-provenance-synthetic");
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
    await step("vox-local-conversation", async () => {
      await navigate("overview");
      const vox = page.getByRole("region", {
        name: "Локальный помощник Вокс",
        exact: true,
      });
      const disclosure = vox.locator(".vox-details > summary");
      const questionGroup = vox.getByRole("group", {
        name: "Вопросы Воксу",
        exact: true,
      });
      const answer = vox.locator(".vox-answer");
      const before = await syntheticInventory(page);
      const guardBefore = await page.evaluate(() => ({
        mic: window.__responsiveGuard.micAttempts,
        native: window.__responsiveGuard.forbiddenNativeCalls.length,
        starts: window.__responsiveGuard.audio.starts.length,
      }));
      const topics = [
        ["night", "Что было этой ночью?", /общая запись комнаты/i],
        [
          "quality",
          "Почему такой результат?",
          /отношение сигнал.шум не измерены/i,
        ],
        [
          "changes",
          "Что изменилось?",
          /не менее 7 сопоставимых прежних ночей/i,
        ],
        ["today", "Что сделать сегодня?", /Не меняйте лечение/i],
        ["doctor", "Что обсудить с врачом?", /не подтверждает их отсутствие/i],
        [
          "data",
          "Как улучшить данные?",
          /Настройки не изменяются автоматически/i,
        ],
      ];
      const select = async (id, label) => {
        const question = questionGroup.getByRole("button", {
          name: label,
          exact: true,
        });
        await reachable(question, "Vox topic " + id, { min: 44 });
        await question.click();
        await visible(
          answer.getByRole("heading", { name: label, exact: true }),
          "Vox answer " + id,
        );
        check(
          (await question.getAttribute("aria-pressed")) === "true",
          "Vox selection " + id,
        );
      };
      const detail = page.locator(
        '[role="dialog"][aria-labelledby="detail-title"]',
      );
      try {
        await reachable(disclosure, "Expand local Vox", { min: 44 });
        await disclosure.click();
        await visible(questionGroup, "Vox quick topics");
        check(
          (await questionGroup.getByRole("button").count()) === 6,
          "Exactly six Vox topics",
        );
        for (const [id, label, expected] of topics) {
          await select(id, label);
          check(
            expected.test((await answer.textContent()) ?? "") &&
              (await answer.getAttribute("data-answer-status")) === "limited" &&
              /не диагноз/i.test(
                (await answer.locator(".vox-disclaimer").textContent()) ?? "",
              ),
            "Vox topic " +
              id +
              " truthful synthetic limitation and medical disclaimer",
          );
        }
        await select("quality", topics[1][1]);
        const evidence = vox.locator(".vox-evidence");
        const evidenceSummary = evidence.locator("summary");
        await reachable(evidenceSummary, "Open Vox evidence", { min: 44 });
        await evidenceSummary.click();
        const evidenceText = await evidence.innerText();
        check(
          /Обработанные окна/.test(evidenceText) &&
            /100%/.test(evidenceText) &&
            /v6\.2/.test(evidenceText),
          "Vox exposes actual saved AST version and processed-window coverage",
        );
        await stressAndOverflow("Vox expanded evidence");
        const geometry = await vox.evaluate((root) => ({
          client: root.clientWidth,
          scroll: root.scrollWidth,
          conversation: root.querySelector(".vox-conversation")?.scrollWidth,
          conversationClient:
            root.querySelector(".vox-conversation")?.clientWidth,
        }));
        check(
          geometry.scroll <= geometry.client + 1 &&
            geometry.conversation <= geometry.conversationClient + 1,
          "Vox own expanded layout has no horizontal overflow",
          geometry,
        );
        // Reduced motion must suppress both idle and answer reaction animations.
        await page.emulateMedia({ reducedMotion: "reduce" });
        try {
          const motion = await vox.evaluate((root) => ({
            reduced: matchMedia("(prefers-reduced-motion: reduce)").matches,
            animations: [
              ...root.querySelectorAll(
                ".vox-motion-shell,.vox-eyes,.vox-antenna,.vox-smile",
              ),
            ].map((node) => getComputedStyle(node).animationName),
          }));
          check(
            motion.reduced &&
              motion.animations.length >= 4 &&
              motion.animations.every((animation) => animation === "none"),
            "Reduced motion removes Vox animations",
            motion,
          );
        } finally {
          await page.emulateMedia({ reducedMotion: null });
        }
        await capture("vox-local-quality-evidence");
        const source = evidence.getByRole("button", {
          name: "К записи источника",
          exact: true,
        });
        await reachable(source, "Vox open evidence source", { min: 44 });
        await source.click();
        await visible(detail, "Vox opens actual source night");
        check(
          (await detail.locator(".detail-meta").innerText()).includes(
            "00:02:00",
          ),
          "Vox source is exact two-minute synthetic night",
        );
        await detail
          .getByRole("button", { name: "Закрыть", exact: true })
          .click();
        await detail.waitFor({ state: "hidden" });
        const query = vox.getByRole("textbox", {
          name: "Задать вопрос о своей ночи",
          exact: true,
        });
        const ask = vox.getByRole("button", { name: "Спросить", exact: true });
        await reachable(query, "Vox local text field", { min: 44 });
        await query.fill("what changed?");
        await reachable(ask, "Vox ask local text", { min: 44 });
        check(
          (await query.getAttribute("enterkeyhint")) === "search",
          "Vox local question exposes keyboard Search action",
        );
        await query.press("Enter");
        check(
          await query.evaluate((field) => document.activeElement !== field),
          "Vox keyboard submit dismisses input focus",
        );
        await visible(
          answer.getByRole("heading", { name: topics[2][1], exact: true }),
          "Vox supported exact local alias",
        );
        check((await query.inputValue()) === "", "Vox clears supported input");
        // This synthetic marker is not a user's query and must never be echoed or stored.
        const marker = "qa-vox-unsupported-sentinel";
        await query.fill(marker);
        await ask.click();
        await visible(
          answer.getByText("Только поддерживаемые вопросы", { exact: true }),
          "Vox unsupported question does not invent an answer",
        );
        check(
          (await answer.getAttribute("data-answer-status")) === "unsupported" &&
            (await query.inputValue()) === "" &&
            !(await vox.innerText()).includes(marker) &&
            (await vox.locator(".vox-evidence, .vox-actions").count()) === 0,
          "Unsupported query cleared and not echoed; no evidence or actions invented",
        );
        const stored = await page.evaluate(async (needle) => {
          for (const storage of [localStorage, sessionStorage]) {
            for (let i = 0; i < storage.length; i++) {
              const key = storage.key(i);
              if (
                key?.includes(needle) ||
                storage.getItem(key)?.includes(needle)
              )
                return true;
            }
          }
          // Fresh synthetic profile; inspect metadata and keys only, never audio.
          const db = await new Promise((ok, fail) => {
            const req = indexedDB.open("hrapnet-local");
            req.onsuccess = () => ok(req.result);
            req.onerror = () => fail(req.error);
          });
          try {
            return await new Promise((ok, fail) => {
              const names = [...db.objectStoreNames];
              const tx = db.transaction(names, "readonly");
              const requests = names.flatMap((name) => {
                const store = tx.objectStore(name);
                return name === "parts"
                  ? [store.getAllKeys()]
                  : [store.getAllKeys(), store.getAll()];
              });
              tx.oncomplete = () =>
                ok(
                  requests.some((req) =>
                    JSON.stringify(req.result).includes(needle),
                  ),
                );
              tx.onerror = () => fail(tx.error);
              tx.onabort = () => fail(tx.error);
            });
          } finally {
            db.close();
          }
        }, marker);
        check(!stored, "Unsupported synthetic query not persisted");
        await select("changes", topics[2][1]);
        const trends = vox.getByRole("button", {
          name: "Открыть динамику",
          exact: true,
        });
        await reachable(trends, "Vox action opens real trends", { min: 44 });
        await trends.click();
        await visible(heading("Динамика"), "Vox navigates to dynamics page");
      } finally {
        if (await detail.isVisible()) {
          await detail
            .getByRole("button", { name: "Закрыть", exact: true })
            .click();
          await detail.waitFor({ state: "hidden" });
        }
      }
      check(
        JSON.stringify(await syntheticInventory(page)) ===
          JSON.stringify(before),
        "Vox does not modify synthetic night, audio keys or diary",
      );
      const guardAfter = await page.evaluate(() => ({
        mic: window.__responsiveGuard.micAttempts,
        native: window.__responsiveGuard.forbiddenNativeCalls.length,
        starts: window.__responsiveGuard.audio.starts.length,
      }));
      check(
        JSON.stringify(guardAfter) === JSON.stringify(guardBefore),
        "Vox does not request permissions, native operations or audio playback",
      );
      // Restore initial overview route; the independent trends step opens it itself.
      await navigate("overview");
    });
    await step("vox-medical-research", async () => {
      await navigate("overview");
      const vox = page.getByRole("region", {
        name: "Локальный помощник Вокс",
        exact: true,
      });
      const disclosure = vox.locator(".vox-details > summary");
      const medical = vox.getByRole("region", {
        name: "Медицинская справка Вокса",
        exact: true,
      });
      const glossary = medical.locator(".vox-medical-glossary");
      const feed = medical.getByRole("region", {
        name: "Научные публикации Вокса",
        exact: true,
      });
      const before = await syntheticInventory(page);
      const counters = () =>
        page.evaluate(() => ({
          mic: window.__responsiveGuard.micAttempts,
          native: window.__responsiveGuard.forbiddenNativeCalls.length,
          starts: window.__responsiveGuard.audio.starts.length,
        }));
      const guardBefore = await counters();
      const researchPath = "/research/vox-public-research-feed.json";
      const requests = [];
      const observer = (request) => {
        if (new URL(request.url()).pathname === researchPath)
          requests.push({
            url: request.url(),
            method: request.method(),
            body: request.postData(),
          });
      };
      page.on("request", observer);
      const consoleBefore = report.consoleErrors.length;
      const endpoint = new URL(researchPath, origin).href;
      // Deliberately simulate a missing same-origin feed, not any assistant result.
      const absent = (route) =>
        route.fulfill({ status: 404, body: "Synthetic QA missing feed" });
      try {
        await reachable(disclosure, "Expand Vox medical help", { min: 44 });
        await disclosure.click();
        await visible(medical, "Vox medical educational reference");
        await reachable(glossary.locator("summary"), "Open medical glossary", {
          min: 44,
        });
        await glossary.locator("summary").click();
        const topics = medical.getByRole("group", {
          name: "Темы медицинской справки",
          exact: true,
        });
        const expected = [
          "snoring",
          "apnea",
          "ahi",
          "psg-hsat",
          "spo2",
          "hrv-prv",
          "dbfs",
          "window-coverage",
          "baseline",
          "missingness",
          "ai-limits",
        ];
        const cards = topics.locator("[data-vox-knowledge]");
        check(
          JSON.stringify(
            await cards.evaluateAll((nodes) =>
              nodes.map((n) => n.getAttribute("data-vox-knowledge")),
            ),
          ) === JSON.stringify(expected),
          "Exactly 11 reviewed glossary topic controls",
        );
        const article = medical.locator(
          "[data-vox-medical-answer='knowledge']",
        );
        for (const id of expected) {
          const card = topics.locator('[data-vox-knowledge="' + id + '"]');
          await reachable(card, "Vox medical topic " + id, { min: 44 });
          const label = (await card.innerText()).trim();
          await card.click();
          await visible(
            article.getByRole("heading", { name: label, exact: true }),
            "Medical article " + id,
          );
          check(
            (await card.getAttribute("aria-pressed")) === "true" &&
              /не диагноз/i.test(await article.innerText()) &&
              /Ограничения/.test(await article.innerText()),
            "Medical article has explicit boundaries " + id,
          );
        }
        const field = glossary.getByRole("textbox", {
          name: "Найти медицинский термин",
          exact: true,
        });
        const submit = glossary.getByRole("button", {
          name: "Найти",
          exact: true,
        });
        check(
          (await field.getAttribute("enterkeyhint")) === "search",
          "Vox glossary exposes keyboard Search action",
        );
        const query = async (value, status, keyboard = false) => {
          await reachable(field, "Medical local search input", { min: 44 });
          await field.fill(value);
          await reachable(submit, "Medical local search submit", { min: 44 });
          if (keyboard) {
            await field.press("Enter");
            check(
              await field.evaluate((input) => document.activeElement !== input),
              "Vox glossary keyboard submit dismisses input focus",
            );
          } else await submit.click();
          const result = medical.locator(
            '[data-vox-medical-answer="' + status + '"]',
          );
          await visible(result, "Medical local result " + status);
          check((await field.inputValue()) === "", "Medical raw query cleared");
          return result;
        };
        await query("AHI", "knowledge");
        await visible(
          article.getByRole("heading", {
            name: "AHI / АГИ — индекс апноэ-гипопноэ",
            exact: true,
          }),
          "Exact glossary alias",
        );
        const sources = article.locator(".vox-medical-sources");
        await reachable(
          sources.locator("summary"),
          "Medical article public sources",
          { min: 44 },
        );
        await sources.locator("summary").click();
        check(
          (await sources.locator("li").count()) > 0 &&
            (await sources
              .locator("li")
              .evaluateAll((rows) =>
                rows.every(
                  (r) =>
                    !!r.querySelector("b")?.textContent?.trim() &&
                    /Проверено: \d{4}-\d{2}-\d{2}/.test(r.textContent) &&
                    r
                      .querySelector("code")
                      ?.textContent?.startsWith("https://") &&
                    !r.querySelector("a"),
                ),
              )),
          "Sources show readable title, verification date and plain URLs, no navigation",
        );
        const discovery = await query(
          "Чем отличаются HRV и PRV",
          "discovery",
          true,
        );
        const hits = discovery.locator("[data-vox-discovery-topic]");
        check(
          (await hits.count()) >= 1 &&
            (await hits.count()) <= 3 &&
            /не оценку состояния здоровья/i.test(await discovery.innerText()),
          "Paraphrase returns bounded discovery, no generated diagnosis",
        );
        const chosen = discovery.locator(
          "[data-vox-discovery-topic='hrv-prv']",
        );
        await reachable(chosen, "Select HRV/PRV reviewed topic", { min: 44 });
        await chosen.click();
        await visible(
          article.getByRole("heading", {
            name: "HRV, PRV и оптические часы",
            exact: true,
          }),
          "Chosen static HRV/PRV article",
        );
        check(
          (await discovery.count()) === 0,
          "Discovery replaced by selected article",
        );
        const sentinel = "qa-medical-opaque-sentinel";
        const unsupported = await query(sentinel, "unsupported");
        check(
          /не означает, что состояние безопасно/.test(
            await unsupported.innerText(),
          ) &&
            !(await medical.innerText()).includes(sentinel) &&
            (await article.count()) === 0,
          "Unsupported medical query not echoed, not a safety assessment",
        );
        const urgent = await query(
          "у меня сейчас сильная боль в груди",
          "urgent",
        );
        await visible(
          urgent.getByRole("alert"),
          "Explicit urgent request shows alert",
        );
        check(
          /немедленно.*местную экстренную службу/i.test(
            await urgent.innerText(),
          ) &&
            (await urgent
              .locator("a[href],button[data-vox-action]")
              .count()) === 0 &&
            (await article.count()) === 0,
          "Urgent guidance is explicit without auto-call or generated medical article",
        );
        await urgent
          .getByRole("button", { name: "Не знаю / очистить", exact: true })
          .click();
        await urgent.waitFor({ state: "hidden" });
        await stressAndOverflow("Vox medical glossary");
        await capture("vox-medical-local-source");
        const researchSummary = feed.locator(":scope > details > summary");
        await reachable(researchSummary, "Open public research viewer", {
          min: 44,
        });
        await researchSummary.click();
        check(requests.length === 0, "No automatic public research requests");
        await visible(
          feed.getByText("Публикации пока не загружены.", { exact: true }),
          "Research starts empty",
        );
        const ids = [
          "sleep-apnea-acoustics",
          "wearables-sleep",
          "sleep-cardiovascular",
          "sleep-clinical-guidelines",
          "sleep-apnea-acoustic-evidence",
        ];
        const fixture = {
          schema: "vox-public-research-feed/1",
          generatedAt: "2026-12-27T09:00:00.000Z",
          freshnessTargetHours: 24,
          queryPolicy: "fixed-public-topics-no-personal-data",
          clinicalRagEligible: false,
          reviewPolicy:
            "human-review-required; metadata-only; no abstract or full text",
          complete: true,
          sourceChecks: ids.flatMap((topicId) =>
            ["pubmed", "europe-pmc"].map((source) => ({
              topicId,
              source,
              status: "ok",
            })),
          ),
          retractionChecks: [],
          records: Array.from({ length: 6 }, (_, i) => ({
            pmid: String(900001 + i),
            doi: null,
            title: "QA synthetic publication " + (i + 1),
            journal: "Synthetic journal",
            published: i === 0 ? "2027-01-03" : "2026-12-26",
            publicationTypes:
              i === 0 ? ["Preprint", "Retraction"] : ["Journal Article"],
            evidenceClass: "publication-candidate",
            sources: ["pubmed"],
            topicIds: [i < 5 ? ids[0] : ids[1]],
            referenceUrl: "https://invalid.example/never-open",
            reviewStatus: "unreviewed",
            clinicalRagEligible: false,
            retractionStatus: "unknown",
          })),
        };
        const file = feed.locator(
          'input[type="file"][accept=".json,application/json"]',
        );
        check((await file.count()) === 1, "Unique research JSON picker");
        await file.setInputFiles({
          name: "qa-synthetic-publications.json",
          mimeType: "application/json",
          buffer: Buffer.from(JSON.stringify(fixture)),
        });
        await visible(
          feed.getByText("Загружено записей: 6.", { exact: true }),
          "Six synthetic publication metadata entries imported locally",
        );
        const rows = feed.locator(".vox-research-row");
        check((await rows.count()) === 5, "Research first page capped at five");
        const first = rows.filter({ hasText: "QA synthetic publication 1" });
        await reachable(
          first.locator("summary"),
          "Open synthetic future preprint",
          { min: 44 },
        );
        await first.locator("summary").click();
        const warnings = await first.innerText();
        check(
          /Препринт/.test(warnings) &&
            /Дата позже даты выгрузки/.test(warnings) &&
            /сигнал возможного отзыва/.test(warnings) &&
            /Не используется в медицинских ответах Вокса/.test(warnings) &&
            /pubmed.ncbi.nlm.nih.gov\/900001\//.test(warnings) &&
            (await first.locator("a,img,iframe").count()) === 0,
          "Future date, preprint, retraction and quarantine are explicit, canonical URL only",
        );
        await stressAndOverflow("Vox public research detail");
        await capture("vox-public-research-quarantine");
        const next = feed.getByRole("button", { name: "Далее", exact: true });
        const prev = feed.getByRole("button", { name: "Назад", exact: true });
        await reachable(next, "Research next page", { min: 44 });
        await next.click();
        await visible(
          feed.getByText("Страница 2 из 2", { exact: true }),
          "Second research page",
        );
        check(
          (await rows.count()) === 1 &&
            /QA synthetic publication 6/.test(await rows.innerText()) &&
            (await next.isDisabled()),
          "Last-page boundary",
        );
        await prev.click();
        await visible(
          feed.getByText("Страница 1 из 2", { exact: true }),
          "Previous research page",
        );
        const filter = feed.locator(".vox-research-filter select");
        await reachable(filter, "Research topic filter", { min: 44 });
        check(
          (await filter.locator("option").count()) === 6,
          "Five fixed topics plus all",
        );
        await filter.selectOption("wearables-sleep");
        check(
          (await rows.count()) === 1 &&
            /QA synthetic publication 6/.test(await rows.innerText()),
          "Topic filter resets pagination",
        );
        await filter.selectOption("sleep-cardiovascular");
        await visible(
          feed.getByText(
            "Нет метаданных по этой теме; это не подтверждает отсутствие исследований.",
            { exact: true },
          ),
          "Honest empty research topic",
        );
        await filter.selectOption("all");
        check(
          (await rows.count()) === 5,
          "Research all topics restores first page",
        );
        // Even reviewed-looking metadata is kept out: forged eligibility must fail closed.
        await file.setInputFiles({
          name: "qa-forged.json",
          mimeType: "application/json",
          buffer: Buffer.from(
            JSON.stringify({ ...fixture, clinicalRagEligible: true }),
          ),
        });
        await visible(
          feed.getByText(
            /Файл не принят:.*Предыдущий список оставлен без изменений\./,
          ),
          "Clinical eligibility forgery rejected; previous public metadata preserved",
        );
        check(
          (await rows.count()) === 5,
          "No replaced research list after invalid import",
        );
        await page.route(endpoint, absent);
        const refresh = feed.getByRole("button", {
          name: "Обновить публикации",
          exact: true,
        });
        await reachable(refresh, "Explicit same-origin public refresh", {
          min: 44,
        });
        await refresh.click();
        await visible(
          feed.getByText(
            /Обновление недоступно:.*Предыдущий список оставлен без изменений\./,
          ),
          "Missing same-origin feed fails gracefully",
        );
        check(
          requests.length === 1 &&
            requests[0].url === endpoint &&
            requests[0].method === "GET" &&
            requests[0].body === null &&
            (await rows.count()) === 5,
          "Single exact same-origin metadata GET; no personal body or list loss",
        );
        await feed
          .getByRole("button", { name: "Очистить список", exact: true })
          .click();
        await visible(
          feed.getByText("Публикации пока не загружены.", { exact: true }),
          "Research session list cleared",
        );
        check((await rows.count()) === 0, "Research list removed from session");
        check(
          JSON.stringify(await syntheticInventory(page)) ===
            JSON.stringify(before),
          "Medical and research views preserve fixture metadata, diary and audio keys",
        );
        check(
          JSON.stringify(await counters()) === JSON.stringify(guardBefore),
          "No microphone/native/preview operation during medical and research flow",
        );
        const persisted = await page.evaluate(async (needle) => {
          for (const store of [localStorage, sessionStorage])
            for (let i = 0; i < store.length; i++) {
              const key = store.key(i);
              if (key?.includes(needle) || store.getItem(key)?.includes(needle))
                return true;
            }
          const db = await new Promise((ok, fail) => {
            const req = indexedDB.open("hrapnet-local");
            req.onsuccess = () => ok(req.result);
            req.onerror = () => fail(req.error);
          });
          try {
            return await new Promise((ok, fail) => {
              const names = [...db.objectStoreNames],
                tx = db.transaction(names, "readonly");
              const checks = names.flatMap((name) => {
                const store = tx.objectStore(name);
                return name === "parts"
                  ? [store.getAllKeys()]
                  : [store.getAllKeys(), store.getAll()];
              });
              tx.oncomplete = () =>
                ok(
                  checks.some((req) =>
                    JSON.stringify(req.result).includes(needle),
                  ),
                );
              tx.onerror = () => fail(tx.error);
              tx.onabort = () => fail(tx.error);
            });
          } finally {
            db.close();
          }
        }, sentinel);
        check(
          !persisted,
          "Raw medical query absent from synthetic local storage and IndexedDB metadata",
        );
      } finally {
        page.off("request", observer);
        await page.unroute(endpoint, absent);
        // Browser resource diagnostics for the one intentionally fulfilled 404
        // are evidence, not application errors. Never suppress other messages.
        if (requests.length === 1 && requests[0].url === endpoint) {
          const fresh = report.consoleErrors.slice(consoleBefore);
          const expected = fresh.filter(
            (e) => e.location === endpoint && /404|not found/i.test(e.text),
          );
          report.expectedResearch404 = expected;
          report.consoleErrors.splice(
            consoleBefore,
            fresh.length,
            ...fresh.filter((e) => !expected.includes(e)),
          );
        }
      }
    });

    await step("trends", async () => {
      await navigate("trends", "Динамика");
      const trendStatsGeometry = await page
        .locator(".trend-stats .trend-stat")
        .evaluateAll((cards) =>
          cards.map((card) => {
            const box = card.getBoundingClientRect();
            const fields = [
              ...card.querySelectorAll(
                ":scope > span, :scope > b, :scope > small",
              ),
            ].map((field) => {
              const rect = field.getBoundingClientRect();
              const rows = new Map();
              const node = field.firstChild;
              let overflow = false;
              if (node?.nodeType === Node.TEXT_NODE) {
                for (let i = 0; i < node.textContent.length; i++) {
                  if (/\s/.test(node.textContent[i])) continue;
                  const range = document.createRange();
                  range.setStart(node, i);
                  range.setEnd(node, i + 1);
                  const char = range.getBoundingClientRect();
                  const row = Math.round(char.top * 2) / 2;
                  rows.set(row, (rows.get(row) ?? 0) + 1);
                  if (char.left < rect.left - 1 || char.right > rect.right + 1)
                    overflow = true;
                }
              }
              return {
                text: field.textContent,
                lines: rows.size,
                loneLines: [...rows.values()].filter((count) => count === 1)
                  .length,
                overflow:
                  overflow ||
                  rect.left < box.left - 1 ||
                  rect.right > box.right + 1 ||
                  rect.bottom > box.bottom + 1,
                prose: field.tagName !== "B",
              };
            });
            return { width: box.width, height: box.height, fields };
          }),
        );
      check(
        trendStatsGeometry.length === 3 &&
          trendStatsGeometry.every(
            (card) =>
              card.fields.length === 3 &&
              card.fields.every(
                (field) =>
                  !field.overflow &&
                  (!field.prose || (field.loneLines <= 1 && field.lines <= 6)),
              ),
          ),
        "Dynamics metrics readable, no single-letter columns or clipped values",
        trendStatsGeometry,
      );
      await visible(
        page.getByText(/Акустические наблюдения, не диагноз/),
        "Trends disclaimer",
      );
      const trendDisclosure = page.getByRole("button", {
        name: "Личная база и сравнение привычек",
        exact: true,
      });
      await reachable(trendDisclosure, "Open personal trend evidence");
      await trendDisclosure.click();
      const trend = page.getByRole("region", {
        name: "Ваша личная динамика",
        exact: true,
      });
      const metric = trend.getByRole("combobox", {
        name: "Показатель личной динамики",
        exact: true,
      });
      await reachable(metric, "Personal trend metric");
      for (const metricKey of [
        "recordedHours",
        "restedRating",
        "observedWatchPulse",
        "candidateMarkersPerRecordedHour",
      ]) {
        await metric.selectOption(metricKey);
        await visible(
          trend.getByText(/Пока не сравниваем/),
          "Short/mixed synthetic night is not a valid personal baseline: " +
            metricKey,
        );
        check(
          (await trend
            .getByText("Разница с личной медианой", { exact: true })
            .count()) === 0,
          "No fabricated baseline: " + metricKey,
        );
      }
      const habits = trend
        .locator("summary")
        .filter({ hasText: "Сравнить привычки до и после" });
      await reachable(habits, "Open habit comparison");
      await habits.click();
      const habitForm = trend.locator("form.personal-trend-form");
      await visible(habitForm, "Actual habit comparison form revealed");
      // This form uses implicit labels containing the select's option text;
      // an exact accessible label differs by engine. Bind each actual select
      // to its uniquely prefixed visible label in this one form, verify its
      // selected value and keep normal hit testing (no forced interactions).
      for (const [prefix, value, label] of [
        [/^Привычка/, "eveningExercise", "Habit"],
        [/^Изменение/, "remove", "Change direction"],
        [/^Дней в каждом периоде/, "14", "Comparison days"],
      ]) {
        const field = habitForm
          .locator("label.personal-trend-field")
          .filter({ hasText: prefix })
          .locator("select");
        check((await field.count()) === 1, label + " exact form field");
        await reachable(field, label + " selector", { min: 44 });
        await field.selectOption(value);
        check((await field.inputValue()) === value, label + " selected");
      }
      check(
        await trend
          .getByRole("button", { name: "Сравнить периоды", exact: true })
          .isDisabled(),
        "No unsupported comparison without confirmed source/date",
      );
      await stressAndOverflow("personal trend no baseline and habits");
      await capture("personal-trend-synthetic");
      const reportDisclosure = page.getByRole("button", {
        name: "Отчёт за период для врача",
        exact: true,
      });
      await reachable(reportDisclosure, "Open period report");
      await reportDisclosure.click();
      const periodReport = page.getByRole("region", {
        name: "Отчёт для врача за период",
        exact: true,
      });
      const periodButtons = periodReport.getByRole("group", {
        name: "Период отчёта",
        exact: true,
      });
      const preview = periodReport.locator(".clinician-preview > summary");
      await reachable(preview, "Open period report preview");
      await preview.click();
      const body = periodReport.locator(".period-clinical-body");
      await visible(
        body.getByText(
          /Сводки Apple Health \/ Health Connect не подтверждены полностью/,
        ),
        "Local summaries initially not loaded",
      );
      const local = periodReport.getByRole("region", {
        name: "Сохранённые измерения устройств",
        exact: true,
      });
      const addSummaries = local.getByRole("button", {
        name: "Добавить сохранённые измерения устройств",
        exact: true,
      });
      await reachable(addSummaries, "Load local-only device summaries");
      await addSummaries.click();
      await visible(
        local.getByText(/Проверено 1 из 1 сессий; со сводками: 1/),
        "Exactly one saved synthetic session with local summaries",
      );
      for (const [days, withSessions, without] of [
        [7, 1, 6],
        [30, 1, 29],
        [90, 2, 88],
      ]) {
        const periodButton = periodButtons.getByRole("button", {
          name: `${days} дней`,
          exact: true,
        });
        await reachable(periodButton, "Period report " + days + " days");
        await periodButton.click();
        check(
          (await periodButton.getAttribute("aria-pressed")) === "true",
          `${days}-day period selected`,
        );
        await visible(
          body.getByText(
            new RegExp(
              `Дат с записями: ${withSessions}; без записи: ${without}\\.`,
            ),
          ),
          `Correct ${days}-day inventory including missing dates`,
        );
        await visible(
          body.getByText(new RegExp(`${days} календарных дат`)),
          `Correct ${days}-day report date span`,
        );
        const symptom = body
          .getByRole("row")
          .filter({ hasText: "Есть головная боль после пробуждения?" });
        await visible(
          symptom.getByText(/нет 1; явно не знаю 0/),
          "Explicit negative answer represented in report",
        );
        const unknownSymptom = body
          .getByRole("row")
          .filter({ hasText: "Просыпались ночью с ощущением удушья?" });
        await visible(
          unknownSymptom.getByText(/нет 0; явно не знаю 1/),
          "Explicit unknown not counted as negative",
        );
        await visible(
          body.getByRole("heading", { name: "Apple Health", exact: true }),
          "Apple summary separate in report",
        );
        await visible(
          body.getByRole("heading", { name: "Health Connect", exact: true }),
          "Health Connect summary separate in report",
        );
        check(
          !(await body.textContent()).includes(
            "qa-responsive-synthetic-needle",
          ),
          "No private diary note in report",
        );
        await stressAndOverflow(`period report ${days} days`);
        await capture(`period-report-${days}-synthetic`);
      }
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
      const beforeRetention = await syntheticInventory(page);
      const retention = page.getByRole("region", {
        name: "План хранения аудио",
        exact: true,
      });
      const retentionOpen = retention.getByRole("button", {
        name: "План хранения аудио",
        exact: true,
      });
      await reachable(retentionOpen, "Open retention advisory");
      await retentionOpen.click();
      for (const days of [7, 30, 90]) {
        const choice = retention.getByRole("radio", {
          name: `${days} дней`,
          exact: true,
        });
        await reachable(choice.locator(".."), `Retention age ${days}`, {
          min: 32,
        });
        await choice.check();
        check(await choice.isChecked(), `Retention ${days} selected`);
        const calculate = retention.getByRole("button", {
          name: "Рассчитать план",
          exact: true,
        });
        const hide = retention.getByRole("button", {
          name: "Скрыть расчёт",
          exact: true,
        });
        if (await hide.isVisible()) await hide.click();
        await reachable(calculate, "Calculate only retention advisory");
        await calculate.click();
        await visible(
          retention.getByText(/Проверено записей: 2.*Отложены: 2/),
          "Both synthetic recordings protected",
        );
        await visible(
          retention.getByText(/Нет подтверждений полных внешних архивов/),
          "No fabricated external archive proof",
        );
        await visible(
          retention.getByText("Файлы не удалены.", { exact: true }),
          "Retention is non-destructive",
        );
        check(
          (await retention
            .getByRole("button", { name: /Удалить|Очистить|Сжать/ })
            .count()) === 0,
          "No destructive action in advisory",
        );
        await stressAndOverflow(`retention ${days} days`);
        await capture(`retention-${days}-synthetic`);
      }
      const afterRetention = await syntheticInventory(page);
      check(
        JSON.stringify(beforeRetention) === JSON.stringify(afterRetention),
        "Retention did not change media parts, history, journal or local health keys",
        {
          before: beforeRetention.recordings,
          after: afterRetention.recordings,
        },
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
    report.status = profileCoverageStatus(report);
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
        const launchOptions = {
          headless: true,
          ...(engine === "chrome"
            ? {
                channel: "chrome",
                args: ["--disable-background-networking", "--mute-audio"],
              }
            : {}),
        };
        // Windows Firefox/WebKit showed engine-specific backend/API failures.
        // Test a genuinely silent source on a separate loopback page first.
        const audioCapability =
          platform() === "win32" && ["firefox", "webkit"].includes(engine)
            ? await runSilentAudioProbe(type, launchOptions)
            : { status: "NOT_PROBED" };
        console.log(
          engine + " audio capability " + JSON.stringify(audioCapability),
        );
        browser = await type.launch(launchOptions);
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
              audioCapability,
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
    // A compact independently downloadable artifact avoids fetching hundreds
    // of megabytes of screenshots to inspect actual failure diagnostics.
    await writeFile(
      join(output, "failure-summary.json"),
      JSON.stringify(
        {
          host: platform(),
          build,
          profiles: profiles.length,
          requestedEngines: config.engines,
          results: results.map(
            ({
              engine,
              profile,
              status,
              failures,
              blocked,
              reason,
              unsupported,
              onboardingStability,
              onboardingTrace,
            }) => ({
              engine,
              profile,
              status,
              failures,
              blocked,
              reason,
              unsupported,
              onboardingStability,
              onboardingTrace,
            }),
          ),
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
