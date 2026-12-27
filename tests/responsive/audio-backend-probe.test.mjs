import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync } from "node:fs";
import { classifyProbe, isHostedLinux } from "./audio-backend-probe.mjs";

const good = {
  activation: true,
  resume: "resolved",
  stateBefore: "suspended",
  stateAfterResume: "running",
  zeroSamples: true,
  gain: 0,
  started: true,
  ended: true,
  clockDelta: 0.15,
  closed: true,
};

test("actual resume, zero sample source and clock progression are mandatory", () => {
  assert.equal(classifyProbe(good), "PASS");
  assert.equal(
    classifyProbe({ ...good, activation: false }),
    "GESTURE_UNAVAILABLE",
  );
  assert.equal(
    classifyProbe({
      ...good,
      resume: "timeout",
      stateAfterResume: "suspended",
    }),
    "RESUME_BLOCKED",
  );
  assert.equal(
    classifyProbe({ ...good, ended: false, clockDelta: 0 }),
    "CLOCK_BLOCKED",
  );
  assert.equal(classifyProbe({ ...good, gain: 0.1 }), "PROBE_FAILED");
  assert.equal(classifyProbe({ ...good, zeroSamples: false }), "PROBE_FAILED");
  assert.equal(classifyProbe({ ...good, started: false }), "PROBE_FAILED");
  assert.equal(classifyProbe({ ...good, clockDelta: NaN }), "CLOCK_BLOCKED");
  assert.equal(classifyProbe({ ...good, closed: false }), "PROBE_FAILED");
  assert.equal(
    classifyProbe({ activation: true, errorName: "NotSupportedError" }),
    "PROBE_FAILED",
  );
});
test("CLI guard rejects local/self-hosted/non-Linux without touching audio", () => {
  const env = {
    GITHUB_ACTIONS: "true",
    CI: "true",
    RUNNER_OS: "Linux",
    RUNNER_ENVIRONMENT: "github-hosted",
  };
  assert.equal(isHostedLinux(env, "linux"), true);
  assert.equal(isHostedLinux(env, "win32"), false);
  assert.equal(
    isHostedLinux({ ...env, RUNNER_ENVIRONMENT: "self-hosted" }, "linux"),
    false,
  );
  assert.equal(isHostedLinux({}, "linux"), false);
});
test("hosted Linux wrapper only provisions private sink after real blocked probe", () => {
  const shell = readFileSync(
    new URL("./hosted-linux-audio-qa.sh", import.meta.url),
    "utf8",
  );
  const yaml = readFileSync(
    new URL("../../.github/workflows/responsive-qa.yml", import.meta.url),
    "utf8",
  );
  assert.match(shell, /RUNNER_ENVIRONMENT:-.*github-hosted/);
  assert.match(shell, /GITHUB_EVENT_NAME:-.*workflow_dispatch/);
  assert.match(shell, /GITHUB_WORKFLOW:-.*Responsive browser QA/);
  const baseline = shell.indexOf(
    "if node tests/responsive/audio-backend-probe.mjs baseline;",
  );
  const allowed = shell.indexOf('if [[ "$probe_status" != 10 ]]');
  const install = shell.indexOf("sudo apt-get install");
  const daemon = shell.indexOf("pulseaudio --daemonize=no");
  const reprobe = shell.indexOf(
    "node tests/responsive/audio-backend-probe.mjs private-sink",
  );
  const matrix = shell.lastIndexOf(
    "node tests/responsive/matrix.mjs --engine chrome,webkit,firefox",
  );
  assert.ok(
    baseline >= 0 &&
      baseline < allowed &&
      allowed < install &&
      install < daemon &&
      daemon < reprobe &&
      reprobe < matrix,
  );
  assert.match(shell, /PULSE_SERVER="unix:\$private\/native"/);
  assert.match(shell, /auth-cookie=\$private\/cookie auth-anonymous=0/);
  assert.match(shell, /module-null-sink sink_name=xrapa_ci_null/);
  assert.doesNotMatch(
    shell,
    /module-native-protocol-tcp|module-alsa-sink|pactl set-default-sink|systemctl|pulseaudio --kill/,
  );
  assert.match(shell, /kill "\$pulse_pid"/);
  assert.match(
    yaml,
    /if: runner\.os == 'Linux'\n\s+run: bash tests\/responsive\/hosted-linux-audio-qa\.sh/,
  );
  assert.match(
    yaml,
    /if: runner\.os != 'Linux'\n\s+run: node tests\/responsive\/matrix\.mjs --engine chrome,webkit,firefox/,
  );
  assert.doesNotMatch(yaml, /continue-on-error/);
});
