import assert from "node:assert/strict";
import test from "node:test";
import {
  acousticMotionScore,
  attachAcousticMotionSensor,
  hasRecentMotionWakeSignal,
} from "../src/lib/acoustic-motion";

test("motion score handles phase wrap and responds to echo changes", () => {
  const beforeWrap = acousticMotionScore(
    { amplitude: 0.001, phase: 3.13 },
    { amplitude: 0.001, phase: -3.13 },
  );
  assert.ok(beforeWrap < 0.1);
  assert.equal(
    acousticMotionScore(
      { amplitude: 0.001, phase: 0 },
      { amplitude: 0.001, phase: 0.6 },
    ),
    1,
  );
  assert.equal(
    acousticMotionScore(
      { amplitude: 0.001, phase: 0 },
      { amplitude: 0.002, phase: 0 },
    ),
    1,
  );
});

test("a failed echo calibration cannot emit false smart-wake movement signals", async () => {
  const originalNode = Object.getOwnPropertyDescriptor(
    globalThis,
    "AudioWorkletNode",
  );
  const originalWindow = Object.getOwnPropertyDescriptor(globalThis, "window");
  const originalPerformance = Object.getOwnPropertyDescriptor(
    globalThis,
    "performance",
  );
  class MockPort extends EventTarget {
    static closeCount = 0;
    start() {}
    close() {
      MockPort.closeCount += 1;
    }
  }
  class MockMotionNode {
    static latest: MockMotionNode | undefined;
    port = new MockPort();
    connect() {}
    disconnect() {}
    constructor() {
      MockMotionNode.latest = this;
    }
  }
  Object.defineProperty(globalThis, "AudioWorkletNode", {
    configurable: true,
    value: MockMotionNode,
  });
  Object.defineProperty(globalThis, "window", {
    configurable: true,
    value: { location: { origin: "https://sleep.test" } },
  });
  Object.defineProperty(globalThis, "performance", {
    configurable: true,
    value: { now: () => 5_000 },
  });

  try {
    const connectable = { connect() {}, disconnect() {} };
    const context = {
      sampleRate: 48_000,
      currentTime: 0,
      destination: {},
      audioWorklet: { addModule: async () => undefined },
      createMediaStreamSource: () => connectable,
      createGain: () => ({
        ...connectable,
        gain: {
          value: 0,
          setValueAtTime() {},
          setTargetAtTime() {},
          cancelScheduledValues() {},
        },
      }),
      createOscillator: () => ({
        ...connectable,
        type: "sine",
        frequency: { value: 0 },
        connect() {},
        start() {},
        stop() {},
      }),
    } as unknown as AudioContext;
    const statuses: string[] = [];
    let motionEvents = 0;
    const session = await attachAcousticMotionSensor(
      context,
      {} as MediaStream,
      () => motionEvents++,
      (status) => statuses.push(status),
    );
    const sendFrame = (phase: number) => {
      const message = new Event("message");
      Object.defineProperty(message, "data", {
        value: { amplitude: 0.001, phase },
      });
      MockMotionNode.latest!.port.dispatchEvent(message);
    };
    for (let index = 0; index < 24; index += 1) sendFrame(0);
    for (let index = 0; index < 24; index += 1) sendFrame(0);
    [0, 1, 0, 1, 0, 1].forEach(sendFrame);

    assert.deepEqual(statuses, ["calibrating", "unavailable"]);
    assert.equal(motionEvents, 0);
    assert.equal(
      MockPort.closeCount,
      1,
      "failed calibration should release its worklet",
    );
    session.stop();
    assert.equal(
      MockPort.closeCount,
      1,
      "stopping a failed session remains idempotent",
    );
  } finally {
    if (originalNode)
      Object.defineProperty(globalThis, "AudioWorkletNode", originalNode);
    else delete (globalThis as { AudioWorkletNode?: unknown }).AudioWorkletNode;
    if (originalWindow)
      Object.defineProperty(globalThis, "window", originalWindow);
    else delete (globalThis as { window?: unknown }).window;
    if (originalPerformance)
      Object.defineProperty(globalThis, "performance", originalPerformance);
    else delete (globalThis as { performance?: unknown }).performance;
  }
});

test("smart wake requires multiple recent movement signals inside the alarm window", () => {
  const now = 100_000;
  const wakeWindowStarts = 40_000;
  assert.equal(
    hasRecentMotionWakeSignal([50_000, 90_000], now, wakeWindowStarts),
    true,
  );
  assert.equal(
    hasRecentMotionWakeSignal([10_000, 90_000], now, wakeWindowStarts),
    false,
  );
  assert.equal(
    hasRecentMotionWakeSignal([50_000, 90_000], now, wakeWindowStarts, 5_000),
    false,
  );
  assert.equal(
    hasRecentMotionWakeSignal([101_000, 102_000], now, wakeWindowStarts),
    false,
  );
});

test("rejects invalid motion-signal thresholds instead of waking without bursts", () => {
  assert.equal(hasRecentMotionWakeSignal([], 100, 0, 60_000, 0), false);
  assert.equal(hasRecentMotionWakeSignal([], 100, 0, 60_000, -1), false);
  assert.equal(hasRecentMotionWakeSignal([90, 95], 100, 0, -1, 1), false);
});

test("motion sensor setup disconnects every node when a graph connection fails", async () => {
  const originalNode = Object.getOwnPropertyDescriptor(
    globalThis,
    "AudioWorkletNode",
  );
  const originalWindow = Object.getOwnPropertyDescriptor(globalThis, "window");
  class MockPort extends EventTarget {
    static closeCount = 0;
    start() {}
    close() {
      MockPort.closeCount += 1;
    }
  }
  let captureDisconnects = 0;
  class MockMotionNode {
    port = new MockPort();
    connect() {
      throw new Error("simulated graph connection failure");
    }
    disconnect() {
      captureDisconnects += 1;
    }
  }
  Object.defineProperty(globalThis, "AudioWorkletNode", {
    configurable: true,
    value: MockMotionNode,
  });
  Object.defineProperty(globalThis, "window", {
    configurable: true,
    value: { location: { origin: "https://sleep.test" } },
  });
  let sourceDisconnects = 0;
  let gainDisconnects = 0;
  let oscillatorDisconnects = 0;
  const context = {
    sampleRate: 48_000,
    currentTime: 0,
    destination: {},
    audioWorklet: { addModule: async () => undefined },
    createMediaStreamSource: () => ({
      connect() {},
      disconnect() {
        sourceDisconnects += 1;
      },
    }),
    createGain: () => ({
      gain: {
        value: 0,
        setValueAtTime() {},
        setTargetAtTime() {},
        cancelScheduledValues() {},
      },
      connect() {},
      disconnect() {
        gainDisconnects += 1;
      },
    }),
    createOscillator: () => ({
      type: "sine",
      frequency: { value: 0 },
      connect() {},
      start() {},
      stop() {},
      disconnect() {
        oscillatorDisconnects += 1;
      },
    }),
  } as unknown as AudioContext;
  try {
    await assert.rejects(
      attachAcousticMotionSensor(
        context,
        {} as MediaStream,
        () => undefined,
        () => undefined,
      ),
      /simulated graph connection failure/,
    );
    assert.equal(MockPort.closeCount, 1);
    assert.equal(sourceDisconnects, 1);
    assert.equal(captureDisconnects, 1);
    assert.equal(gainDisconnects, 2);
    assert.equal(oscillatorDisconnects, 1);
  } finally {
    if (originalNode)
      Object.defineProperty(globalThis, "AudioWorkletNode", originalNode);
    else delete (globalThis as { AudioWorkletNode?: unknown }).AudioWorkletNode;
    if (originalWindow)
      Object.defineProperty(globalThis, "window", originalWindow);
    else delete (globalThis as { window?: unknown }).window;
  }
});

test("motion sensor setup cleans the graph if its worklet port cannot start", async () => {
  const originalNode = Object.getOwnPropertyDescriptor(
    globalThis,
    "AudioWorkletNode",
  );
  const originalWindow = Object.getOwnPropertyDescriptor(globalThis, "window");
  class MockPort extends EventTarget {
    static closeCount = 0;
    start() {
      throw new Error("simulated port start failure");
    }
    close() {
      MockPort.closeCount += 1;
    }
  }
  let disconnected = 0;
  class MockMotionNode {
    port = new MockPort();
    connect() {}
    disconnect() {
      disconnected += 1;
    }
  }
  Object.defineProperty(globalThis, "AudioWorkletNode", {
    configurable: true,
    value: MockMotionNode,
  });
  Object.defineProperty(globalThis, "window", {
    configurable: true,
    value: { location: { origin: "https://sleep.test" } },
  });
  const connectable = {
    connect() {},
    disconnect() {
      disconnected += 1;
    },
  };
  const context = {
    sampleRate: 48_000,
    currentTime: 0,
    destination: {},
    audioWorklet: { addModule: async () => undefined },
    createMediaStreamSource: () => connectable,
    createGain: () => ({
      ...connectable,
      gain: {
        value: 0,
        setValueAtTime() {},
        setTargetAtTime() {},
        cancelScheduledValues() {},
      },
    }),
    createOscillator: () => ({
      ...connectable,
      type: "sine",
      frequency: { value: 0 },
      start() {},
      stop() {},
    }),
  } as unknown as AudioContext;
  try {
    await assert.rejects(
      attachAcousticMotionSensor(
        context,
        {} as MediaStream,
        () => undefined,
        () => undefined,
      ),
      /simulated port start failure/,
    );
    assert.equal(MockPort.closeCount, 1);
    assert.ok(disconnected >= 5);
  } finally {
    if (originalNode)
      Object.defineProperty(globalThis, "AudioWorkletNode", originalNode);
    else delete (globalThis as { AudioWorkletNode?: unknown }).AudioWorkletNode;
    if (originalWindow)
      Object.defineProperty(globalThis, "window", originalWindow);
    else delete (globalThis as { window?: unknown }).window;
  }
});
