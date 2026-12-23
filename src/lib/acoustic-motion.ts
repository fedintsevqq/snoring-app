export type MotionSensorStatus = "calibrating" | "ready" | "unavailable";

type EchoFrame = { amplitude: number; phase: number };

export function acousticMotionScore(
  previous: EchoFrame,
  current: EchoFrame,
): number {
  if (
    !Number.isFinite(previous.amplitude) ||
    !Number.isFinite(current.amplitude) ||
    previous.amplitude <= 0 ||
    current.amplitude <= 0 ||
    !Number.isFinite(previous.phase) ||
    !Number.isFinite(current.phase)
  )
    return 0;
  const phaseDelta = Math.abs(
    Math.atan2(
      Math.sin(current.phase - previous.phase),
      Math.cos(current.phase - previous.phase),
    ),
  );
  const relativeAmplitudeDelta = Math.abs(
    Math.log(current.amplitude / previous.amplitude),
  );
  return Math.max(
    Math.min(1, phaseDelta / 0.45),
    Math.min(1, relativeAmplitudeDelta / 0.4),
  );
}

export function hasRecentMotionWakeSignal(
  eventTimes: number[],
  now: number,
  windowStart: number,
  lookbackMs = 60_000,
  requiredBursts = 2,
): boolean {
  if (
    !Number.isFinite(now) ||
    !Number.isFinite(windowStart) ||
    !Number.isFinite(lookbackMs) ||
    lookbackMs < 0 ||
    !Number.isInteger(requiredBursts) ||
    requiredBursts < 1
  )
    return false;
  const recent = eventTimes.filter(
    (time) =>
      Number.isFinite(time) &&
      time >= windowStart &&
      time <= now &&
      now - time <= lookbackMs,
  );
  return recent.length >= requiredBursts;
}

export type AcousticMotionSession = {
  stop: () => void;
};

/**
 * Experimental local sonar-like motion proxy. It emits a very low-level,
 * high-frequency carrier and observes microphone echo changes; it does not
 * identify or medically measure sleep stages.
 */
export async function attachAcousticMotionSensor(
  context: AudioContext,
  stream: MediaStream,
  onMotion: () => void,
  onStatus: (status: MotionSensorStatus) => void,
): Promise<AcousticMotionSession> {
  if (
    !context.audioWorklet ||
    typeof AudioWorkletNode === "undefined" ||
    context.sampleRate < 38_000
  ) {
    onStatus("unavailable");
    throw new Error("Аудиоустройство не поддерживает датчик движения.");
  }

  const url = new URL(
    "/audio-worklets/acoustic-motion-capture.js",
    window.location.origin,
  );
  await context.audioWorklet.addModule(url.toString());

  const source = context.createMediaStreamSource(stream);
  const capture = new AudioWorkletNode(context, "acoustic-motion-capture", {
    numberOfInputs: 1,
    numberOfOutputs: 1,
    outputChannelCount: [1],
  });
  const silent = context.createGain();
  const oscillator = context.createOscillator();
  const carrierGain = context.createGain();
  try {
    silent.gain.value = 0;
    oscillator.type = "sine";
    oscillator.frequency.value = 18_000;
    carrierGain.gain.setValueAtTime(0, context.currentTime);
    source.connect(capture);
    capture.connect(silent);
    silent.connect(context.destination);
    oscillator.connect(carrierGain);
    carrierGain.connect(context.destination);
    oscillator.start();
  } catch (error) {
    try {
      capture.port.close();
    } catch {
      // The worklet may not have started.
    }
    for (const node of [source, capture, silent, oscillator, carrierGain]) {
      try {
        node.disconnect();
      } catch {
        // The graph may be only partially connected.
      }
    }
    try {
      oscillator.stop();
    } catch {
      // The oscillator may not have started.
    }
    throw error;
  }
  onStatus("calibrating");

  let previous: EchoFrame | null = null;
  const scores: number[] = [];
  const baselineAmplitudes: number[] = [];
  const toneAmplitudes: number[] = [];
  let toneEnabled = false;
  let calibrationComplete = false;
  let calibrationSucceeded = false;
  let lastMotionAt = 0;
  let stopped = false;
  const stop = () => {
    if (stopped) return;
    stopped = true;
    try {
      capture.port.removeEventListener("message", onFrame);
    } catch {
      // The worklet may already be closed.
    }
    try {
      capture.port.close();
    } catch {
      // The worklet may already be closed.
    }
    for (const node of [source, capture, silent, oscillator, carrierGain]) {
      try {
        node.disconnect();
      } catch {
        // The shared recording context may already be closing.
      }
    }
    try {
      carrierGain.gain.cancelScheduledValues(context.currentTime);
      carrierGain.gain.setTargetAtTime(0, context.currentTime, 0.08);
    } catch {
      // The shared recording context may already be closing.
    }
    try {
      oscillator.stop(context.currentTime + 0.4);
    } catch {
      // The oscillator may already have stopped.
    }
  };

  const onFrame = (event: MessageEvent<EchoFrame>) => {
    if (stopped) return;
    const frame = event.data;
    if (!toneEnabled) {
      baselineAmplitudes.push(frame.amplitude);
      if (baselineAmplitudes.length >= 24) {
        toneEnabled = true;
        carrierGain.gain.setTargetAtTime(0.0015, context.currentTime, 0.2);
      }
      return;
    }
    if (!calibrationComplete) {
      toneAmplitudes.push(frame.amplitude);
      if (toneAmplitudes.length < 24) return;
      const mean = (values: number[]) =>
        values.reduce((sum, value) => sum + value, 0) / values.length;
      const baseline = mean(baselineAmplitudes);
      const withTone = mean(toneAmplitudes);
      calibrationComplete = true;
      if (withTone > baseline + Math.max(0.000005, baseline * 0.2)) {
        calibrationSucceeded = true;
        onStatus("ready");
      } else {
        onStatus("unavailable");
        stop();
        return;
      }
      previous = frame;
      return;
    }
    if (!calibrationSucceeded || frame.amplitude <= 0.000005) return;

    if (previous) {
      scores.push(acousticMotionScore(previous, frame));
      if (scores.length > 5) scores.shift();
      const activeFrames = scores.filter((score) => score >= 0.55).length;
      const now = performance.now();
      if (activeFrames >= 3 && now - lastMotionAt >= 4_000) {
        lastMotionAt = now;
        onMotion();
      }
    }
    previous = frame;
  };
  try {
    capture.port.addEventListener("message", onFrame);
    capture.port.start();
  } catch (error) {
    stop();
    throw error;
  }

  return { stop };
}
