/** Real silent AudioContext preflight, only for ephemeral hosted Linux QA CLI. */
import { createRequire } from "node:module";
import { mkdir, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { once } from "node:events";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

export function isHostedLinux(env = process.env, platform = process.platform) {
  return (
    platform === "linux" &&
    env.GITHUB_ACTIONS === "true" &&
    env.CI === "true" &&
    env.RUNNER_OS === "Linux" &&
    env.RUNNER_ENVIRONMENT === "github-hosted"
  );
}

export function classifyProbe(r) {
  if (r.activation !== true) return "GESTURE_UNAVAILABLE";
  if (r.apiAvailable === false) return "API_UNAVAILABLE";
  if (!r.stateBefore || !["resolved", "rejected", "timeout"].includes(r.resume))
    return "PROBE_FAILED";
  if (
    r.resume === "timeout" ||
    r.resume === "rejected" ||
    r.stateAfterResume !== "running"
  )
    return "RESUME_BLOCKED";
  if (!r.zeroSamples || r.gain !== 0 || !r.started) return "PROBE_FAILED";
  if (!r.ended || !Number.isFinite(r.clockDelta) || r.clockDelta < 0.02)
    return "CLOCK_BLOCKED";
  if (r.closed !== true) return "PROBE_FAILED";
  return "PASS";
}

export async function runSilentAudioProbe(browserType, launchOptions = {}) {
  const report = {};
  let browser;
  const server = createServer((request, response) => {
    if (request.url !== "/") {
      response.writeHead(404).end();
      return;
    }
    response.writeHead(200, {
      "content-type": "text/html; charset=utf-8",
      "cache-control": "no-store",
      "content-security-policy": "default-src 'none'; script-src 'none'",
    });
    response.end(
      '<!doctype html><meta charset="utf-8"><button id="probe">Run silent audio probe</button>',
    );
  });
  server.listen(0, "127.0.0.1");
  try {
    await once(server, "listening");
    const address = server.address();
    const origin = "http://127.0.0.1:" + address.port;
    browser = await browserType.launch({ headless: true, ...launchOptions });
    const page = await browser.newPage();
    await page.route("**/*", (route) =>
      route.request().url() === origin + "/" ? route.continue() : route.abort(),
    );
    await page.goto(origin + "/", { waitUntil: "domcontentloaded" });
    await page.evaluate(() => {
      document.querySelector("#probe").addEventListener(
        "click",
        async () => {
          const result = {
            activation: navigator.userActivation?.isActive ?? null,
          };
          let context;
          const wait = (ms, value) =>
            new Promise((resolve) => setTimeout(() => resolve(value), ms));
          try {
            result.apiAvailable = typeof AudioContext === "function";
            if (!result.apiAvailable) return;
            context = new AudioContext();
            result.stateBefore = context.state;
            result.sampleRate = context.sampleRate;
            const start = performance.now();
            // resume is called synchronously within the trusted click, before awaits.
            result.resume = await Promise.race([
              context.resume().then(
                () => "resolved",
                (error) => {
                  result.resumeError = error.name;
                  return "rejected";
                },
              ),
              wait(3000, "timeout"),
            ]);
            result.resumeMs = performance.now() - start;
            result.stateAfterResume = context.state;
            if (result.resume === "resolved" && context.state === "running") {
              const gain = context.createGain();
              gain.gain.value = 0;
              const source = context.createBufferSource();
              const buffer = context.createBuffer(
                1,
                Math.ceil(context.sampleRate * 0.15),
                context.sampleRate,
              );
              result.zeroSamples = buffer
                .getChannelData(0)
                .every((v) => v === 0);
              result.gain = gain.gain.value;
              source.buffer = buffer;
              source.connect(gain);
              gain.connect(context.destination);
              const before = context.currentTime;
              const ended = new Promise((resolve) => {
                source.onended = () => resolve(true);
              });
              source.start();
              result.started = true;
              result.ended = await Promise.race([ended, wait(1500, false)]);
              result.clockDelta = context.currentTime - before;
              if (!result.ended) {
                try {
                  source.stop();
                } catch {
                  /* already stopped */
                }
              }
              source.disconnect();
              gain.disconnect();
            }
          } catch (error) {
            result.errorName = error.name;
          } finally {
            if (context) {
              try {
                await Promise.race([context.close(), wait(1000, null)]);
              } catch (error) {
                result.closeError = error.name;
              }
              result.closed = context.state === "closed";
            }
            window.__audioProbe = result;
          }
        },
        { once: true },
      );
    });
    await page.locator("#probe").click();
    await page.waitForFunction(() => window.__audioProbe !== undefined, null, {
      timeout: 7500,
    });
    Object.assign(report, await page.evaluate(() => window.__audioProbe));
    report.status = classifyProbe(report);
  } catch (error) {
    report.status = "PROBE_FAILED";
    report.errorName = error.name;
  } finally {
    try {
      await browser?.close();
    } finally {
      await new Promise((resolve) => server.close(resolve));
    }
  }
  return report;
}

async function main() {
  if (!isHostedLinux()) throw new Error("Hosted Linux GitHub Actions only");
  const stage = process.argv[2];
  if (!["baseline", "private-sink"].includes(stage))
    throw new Error("Unknown probe stage");
  if (!process.env.PLAYWRIGHT_MODULE)
    throw new Error("Pinned Playwright module required");
  const require = createRequire(import.meta.url);
  const { firefox } = require(resolve(process.env.PLAYWRIGHT_MODULE));
  const result = {
    stage,
    engine: "firefox",
    ...(await runSilentAudioProbe(firefox)),
  };
  const path = resolve(
    ".qa/responsive-matrix/audio-backend-probe",
    stage,
    "probe.json",
  );
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, JSON.stringify(result, null, 2) + "\n");
  console.log(JSON.stringify(result));
  if (result.status === "PASS") return 0;
  return ["RESUME_BLOCKED", "CLOCK_BLOCKED"].includes(result.status) ? 10 : 1;
}

if (
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  main().then(
    (status) => {
      process.exitCode = status;
    },
    (error) => {
      console.error(error.message);
      process.exitCode = 1;
    },
  );
}
