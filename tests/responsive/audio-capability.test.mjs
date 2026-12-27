import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync } from "node:fs";
import {
  audioCapabilityDecision,
  profileCoverageStatus,
} from "./audio-capability.mjs";
import { classifyProbe } from "./audio-backend-probe.mjs";

test("supported engine requires real audio and existing hard mute guard", () => {
  for (const status of ["PASS", "NOT_PROBED"]) {
    assert.deepEqual(audioCapabilityDecision({ status }, { armed: true }), {
      playbackAllowed: true,
      selectionAllowed: true,
      guardedObservation: true,
      harnessFailure: false,
      reason: null,
    });
  }
});
test("missing Web Audio API blocks playback but keeps non-audio choice flows", () => {
  assert.equal(
    classifyProbe({ apiAvailable: false, activation: true }),
    "API_UNAVAILABLE",
  );
  assert.deepEqual(
    audioCapabilityDecision(
      { status: "API_UNAVAILABLE" },
      { armed: false, apiAvailable: false },
    ),
    {
      playbackAllowed: false,
      selectionAllowed: true,
      guardedObservation: false,
      harnessFailure: false,
      reason: "API_UNAVAILABLE",
    },
  );
});
test("actual resume/clock failures are explicit blocked coverage, never fake playback", () => {
  for (const status of ["RESUME_BLOCKED", "CLOCK_BLOCKED"]) {
    const d = audioCapabilityDecision({ status }, { armed: true });
    assert.equal(d.playbackAllowed, false);
    assert.equal(d.selectionAllowed, true);
    assert.equal(d.reason, status);
  }
  assert.equal(
    audioCapabilityDecision({ status: "PASS" }, { armed: false })
      .selectionAllowed,
    false,
  );
  assert.equal(
    audioCapabilityDecision({ status: "PASS" }, { armed: false }).reason,
    "MUTE_GUARD_UNAVAILABLE",
  );
});
test("blocked audio is never PASS or partial success, actual other failures still fail", () => {
  const clean = { failures: [], blocked: [], unsupported: [] };
  assert.equal(profileCoverageStatus(clean), "PASS");
  assert.equal(
    profileCoverageStatus({ ...clean, unsupported: ["isMobile"] }),
    "PARTIAL",
  );
  assert.equal(
    profileCoverageStatus({ ...clean, blocked: ["audio"] }),
    "BLOCKED",
  );
  assert.equal(
    profileCoverageStatus({
      ...clean,
      blocked: ["audio"],
      failures: ["overflow"],
    }),
    "FAIL",
  );
});
test("matrix keeps real decode/start/stop checks and independent non-audio navigation", () => {
  const matrix = readFileSync(new URL("./matrix.mjs", import.meta.url), "utf8");
  assert.match(matrix, /runSilentAudioProbe\(type, launchOptions\)/);
  assert.ok(
    matrix.indexOf("apiAvailable:\n") <
      matrix.indexOf("window.AudioContext = new Proxy"),
  );
  assert.ok(
    matrix.includes(
      'check(false, "Independent audio capability harness failed", detail)',
    ),
  );
  assert.match(matrix, /profileCoverageStatus\(report\)/);
  assert.match(matrix, /r\.status === "FAIL" \|\| r\.status === "BLOCKED"/);
  assert.match(matrix, /start\.state === "running"/);
  assert.match(matrix, /start\.lineage\?\.sha256 === expected\.sha256/);
  assert.match(matrix, /ended\.stops\.some/);
  assert.match(matrix, /if \(!decision\.playbackAllowed\)/);
  assert.match(
    matrix,
    /const sounds = await exerciseStudioAudio\(dialog, pointerProfile\);\s+await close\(\);\s+await open\(\)/,
  );
  assert.match(matrix, /await step\("empty-history"/);
});

test("preflight API absence alone never authorizes manipulating sound controls", () => {
  for (const apiAvailable of [true, undefined, null]) {
    const result = audioCapabilityDecision(
      { status: "API_UNAVAILABLE" },
      { armed: false, apiAvailable },
    );
    assert.equal(result.selectionAllowed, false);
    assert.equal(result.playbackAllowed, false);
  }
  assert.equal(
    audioCapabilityDecision(
      { status: "API_UNAVAILABLE" },
      { armed: true, apiAvailable: true },
    ).selectionAllowed,
    true,
  );
});
test("preflight harness errors are failures, not demonstrated backend limitations", () => {
  assert.equal(
    classifyProbe({ apiAvailable: false, activation: false }),
    "GESTURE_UNAVAILABLE",
  );
  for (const status of ["GESTURE_UNAVAILABLE", "PROBE_FAILED", "UNEXPECTED"]) {
    const result = audioCapabilityDecision(
      { status },
      { armed: true, apiAvailable: true },
    );
    assert.equal(result.harnessFailure, true);
    assert.equal(result.playbackAllowed, false);
    assert.equal(
      profileCoverageStatus({
        failures: [result.reason],
        blocked: ["audio"],
        unsupported: [],
      }),
      "FAIL",
    );
  }
  for (const status of ["API_UNAVAILABLE", "RESUME_BLOCKED", "CLOCK_BLOCKED"]) {
    assert.equal(
      audioCapabilityDecision({ status }, { armed: false, apiAvailable: false })
        .harnessFailure,
      false,
    );
  }
});
