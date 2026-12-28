import assert from "node:assert/strict";
import { test } from "node:test";
import { settledActionability } from "./actionability.mjs";

async function withFakeDom(
  {
    transient = false,
    modal = false,
    covered = false,
    focused = true,
    frameDelay = 3,
  },
  fn,
) {
  const saved = Object.fromEntries(
    [
      "window",
      "document",
      "getComputedStyle",
      "requestAnimationFrame",
      "cancelAnimationFrame",
    ].map((k) => [k, globalThis[k]]),
  );
  let tick = 0;
  let centered = 0;
  const overlay = {
    tagName: "DIV",
    id: "overlay",
    className: "sticky",
    getAttribute: () => null,
  };
  const panel = {
    tagName: "DIV",
    id: "modal",
    className: "dialog",
    getAttribute: () => "dialog",
    scrollTop: 0,
    scrollHeight: 1000,
    clientHeight: 100,
    parentElement: null,
    getBoundingClientRect: () => ({ x: 0, y: 0, width: 300, height: 100 }),
    contains: () => true,
  };
  const element = {
    tagName: "BUTTON",
    id: "target",
    className: "button",
    isConnected: true,
    scrollTop: 0,
    scrollHeight: 44,
    clientHeight: 44,
    parentElement: modal ? panel : null,
    getAttribute: () => null,
    contains: () => false,
    closest: () => (modal ? panel : null),
    scrollIntoView: () => centered++,
    getBoundingClientRect: () => ({
      x: 20,
      y: modal
        ? 200 - panel.scrollTop
        : transient && tick < 3
          ? 140 - tick * 25
          : 30,
      width: 44,
      height: 44,
    }),
  };
  const hit = () => (covered || (transient && tick < 3) ? overlay : element);
  Object.assign(globalThis, {
    window: { innerWidth: 300, innerHeight: 100 },
    document: {
      elementFromPoint: hit,
      elementsFromPoint: () => [hit()],
      activeElement: focused ? element : overlay,
    },
    getComputedStyle: (node) => ({
      overflowY: node === panel ? "auto" : "visible",
      transform: "none",
    }),
    requestAnimationFrame: (cb) =>
      setTimeout(() => {
        tick++;
        cb();
      }, frameDelay),
    cancelAnimationFrame: clearTimeout,
  });
  try {
    await fn(element, () => centered, panel);
  } finally {
    Object.assign(globalThis, saved);
  }
}

test("transient moving overlay must settle for two real frame samples", async () =>
  withFakeDom({ transient: true }, async (el) => {
    const result = await settledActionability(el, { timeoutMs: 100 });
    assert.equal(result.passed, true);
    assert.equal(result.hit, true);
    assert.ok(result.frames >= 4);
    assert.equal(result.rect.y, 30);
  }));
test("slow real frame cadence can settle without weakening hit or geometry checks", async () =>
  withFakeDom({ frameDelay: 280 }, async (el) => {
    const result = await settledActionability(el, {
      timeoutMs: 1500,
      includeSuccessDiagnostics: true,
    });
    assert.equal(result.passed, true);
    assert.equal(result.hit, true);
    assert.equal(result.frames, 2);
  }));
test("frame starvation remains a failure even if the single hit is unobscured", async () =>
  withFakeDom({ frameDelay: 100 }, async (el) => {
    const result = await settledActionability(el, { timeoutMs: 150 });
    assert.equal(result.passed, false);
    assert.equal(result.hit, true);
    assert.equal(result.frames, 1);
    assert.equal(result.failureReason, "frame-starved");
    assert.equal(result.frameTimesMs.length, 1);
  }));
test("persistently covered target stays FAIL with actual occluder", async () =>
  withFakeDom({ covered: true }, async (el) => {
    const result = await settledActionability(el, { timeoutMs: 30 });
    assert.equal(result.passed, false);
    assert.equal(result.hit, false);
    assert.equal(result.occluders[0].id, "overlay");
  }));
test("modal-only scroll brings actual target center inside viewport", async () =>
  withFakeDom({ modal: true }, async (el, outerScroll, panel) => {
    const result = await settledActionability(el, { timeoutMs: 100 });
    assert.equal(result.passed, true);
    assert.equal(result.inside, true);
    assert.equal(outerScroll(), 0);
    assert.ok(panel.scrollTop > 0);
    assert.equal(result.centeredIn.id, "modal");
  }));

test("offscreen center cannot become a pass even if hit-test implementation returns target", async () =>
  withFakeDom({ transient: true }, async (el) => {
    const result = await settledActionability(el, { timeoutMs: 1 });
    assert.equal(result.passed, false);
    assert.equal(result.inside, false);
  }));

test("keyboard mode waits for natural focus geometry with zero scroll rescue", async () =>
  withFakeDom({ transient: true }, async (el, outerScroll) => {
    const result = await settledActionability(el, {
      timeoutMs: 100,
      allowCenterScroll: false,
      requireFocus: true,
    });
    assert.equal(result.passed, true);
    assert.equal(result.focused, true);
    assert.ok(result.frames >= 4);
    assert.equal(outerScroll(), 0);
    assert.equal(result.centeredIn, null);
  }));
test("keyboard mode persistent cover fails and never scrolls", async () =>
  withFakeDom({ covered: true }, async (el, outerScroll) => {
    const result = await settledActionability(el, {
      timeoutMs: 25,
      allowCenterScroll: false,
      requireFocus: true,
    });
    assert.equal(result.passed, false);
    assert.equal(result.occluders[0].id, "overlay");
    assert.equal(outerScroll(), 0);
    assert.equal(result.centeredIn, null);
  }));
test("keyboard mode refuses offscreen modal instead of fixing its scroll", async () =>
  withFakeDom({ modal: true }, async (el, outerScroll, panel) => {
    const result = await settledActionability(el, {
      timeoutMs: 25,
      allowCenterScroll: false,
      requireFocus: true,
    });
    assert.equal(result.passed, false);
    assert.equal(result.inside, false);
    assert.equal(panel.scrollTop, 0);
    assert.equal(outerScroll(), 0);
  }));
test("keyboard mode missing active focus cannot pass on a visible hit", async () =>
  withFakeDom({ focused: false }, async (el, outerScroll) => {
    const result = await settledActionability(el, {
      timeoutMs: 25,
      allowCenterScroll: false,
      requireFocus: true,
    });
    assert.equal(result.passed, false);
    assert.equal(result.hit, true);
    assert.equal(result.focused, false);
    assert.equal(outerScroll(), 0);
  }));
