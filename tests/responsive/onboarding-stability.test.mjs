import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  onboardingDependencyBlock,
  summarizeStabilityFrames,
  startOnboardingStabilitySample,
  finishOnboardingStabilitySample,
} from "./onboarding-stability.mjs";
import { profileCoverageStatus } from "./audio-capability.mjs";

test("failed onboarding blocks dependent actions without turning base failure green", () => {
  const failures = [{ name: "onboarding", detail: "stability timeout" }];
  const blocked = [onboardingDependencyBlock("empty-history", false)];
  assert.deepEqual(blocked[0], {
    name: "empty-history",
    reason: "ONBOARDING_NOT_DISMISSED",
    dependsOn: "onboarding",
  });
  assert.equal(
    profileCoverageStatus({ failures, blocked, unsupported: [] }),
    "FAIL",
  );
  for (const name of ["onboarding", "privacy-console"])
    assert.equal(onboardingDependencyBlock(name, false), null);
  assert.equal(onboardingDependencyBlock("empty-history", true), null);
});

test("frame summary distinguishes changed rect from stable rect and preserves bounds", () => {
  const rect = { x: 1, y: 2, width: 44, height: 44 };
  const frames = [
    { at: 0, rect },
    { at: 100, rect: { ...rect, y: 3 } },
    { at: 200, rect: { ...rect, y: 3 } },
  ];
  assert.deepEqual(summarizeStabilityFrames(frames), {
    frameCount: 3,
    changedRectTransitions: 1,
    firstMs: 0,
    lastMs: 200,
  });
  assert.deepEqual(summarizeStabilityFrames([]), {
    frameCount: 0,
    changedRectTransitions: 0,
    firstMs: null,
    lastMs: null,
  });
});

test("matrix keeps actual normal scroll/click, first failure and privacy checks", () => {
  const source = readFileSync(new URL("./matrix.mjs", import.meta.url), "utf8");
  assert.match(source, /await locator\.scrollIntoViewIfNeeded\(\)/);
  assert.match(source, /await skip\.click\(\)/);
  assert.match(source, /onboardingDismissed = true/);
  assert.match(
    source,
    /onboardingDependencyBlock\(name, onboardingDismissed\)/,
  );
  assert.match(source, /await step\("privacy-console"/);
  assert.match(source, /onboarding-stability-trace\.zip/);
  assert.match(source, /page\.setDefaultTimeout\(4500\)/);
  assert.doesNotMatch(source, /skip\.click\(\{\s*force:/);
  const workflow = readFileSync(
    new URL("../../.github/workflows/responsive-qa.yml", import.meta.url),
    "utf8",
  );
  assert.match(workflow, /\*\*\/onboarding-stability-trace\.zip/);
  assert.match(workflow, /matrix\.mjs --engine chrome,webkit,firefox/);
});

test("observer captures only bounded geometry, never scrolls or reads input text", () => {
  let now = 0;
  let nextId = 0;
  const pending = new Map();
  const view = {
    performance: { now: () => now },
    getComputedStyle: () => ({ overflowY: "auto", transform: "none" }),
    requestAnimationFrame(fn) {
      const id = ++nextId;
      pending.set(id, fn);
      return id;
    },
    cancelAnimationFrame(id) {
      pending.delete(id);
    },
    visualViewport: {
      width: 320,
      height: 480,
      offsetTop: 0,
      offsetLeft: 0,
      scale: 1,
    },
  };
  const element = {
    ownerDocument: { defaultView: view },
    tagName: "BUTTON",
    parentElement: null,
    getBoundingClientRect: () => ({
      x: 1,
      y: now / 100,
      width: 44,
      height: 44,
    }),
    isConnected: true,
    scrollHeight: 44,
    clientHeight: 44,
    get scrollTop() {
      return 0;
    },
    set scrollTop(_) {
      assert.fail("observer scrolled");
    },
    get scrollLeft() {
      return 0;
    },
    set scrollLeft(_) {
      assert.fail("observer scrolled");
    },
    get value() {
      assert.fail("observer read user input");
    },
    get textContent() {
      assert.fail("observer read text");
    },
    getAnimations: () => [{ playState: "running", currentTime: now }],
  };
  startOnboardingStabilitySample(element);
  for (let i = 1; i <= 80; i++) {
    now = i * 100;
    for (const [id, fn] of [...pending]) {
      pending.delete(id);
      fn();
    }
  }
  assert.equal(pending.size, 0);
  globalThis.window = view;
  try {
    const frames = finishOnboardingStabilitySample();
    assert.equal(frames.length, 49);
    assert.equal(frames.at(-1).at, 4800);
    assert.equal(frames[0].ancestry[0].animations[0].state, "running");
    assert.equal(summarizeStabilityFrames(frames).changedRectTransitions, 48);
    assert.equal(view.__qaOnboardingStability, undefined);
    assert.deepEqual(finishOnboardingStabilitySample(), []);
  } finally {
    delete globalThis.window;
  }
});
