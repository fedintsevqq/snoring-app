import type { Tensor } from "@tensorflow/tfjs";
import type { SnoreEvent } from "./recordings";

export const YAMNET_RATE = 16_000;
export const YAMNET_WINDOW_SAMPLES = 15_600;
export const YAMNET_HOP_SAMPLES = 7_680;
export const YAMNET_SCORE_THRESHOLD = 0.3;
export const YAMNET_MODEL_VERSION = "yamnet-tfjs-v1";
const YAMNET_WINDOW_SECONDS = YAMNET_WINDOW_SAMPLES / YAMNET_RATE;
const MIN_CONSECUTIVE_WINDOWS = 2;

export class StreamingResampler {
  private consumed = 0;
  private nextPosition = 0;
  private previous = 0;
  private hasPrevious = false;
  private readonly step: number;

  constructor(sourceRate: number, targetRate = YAMNET_RATE) {
    if (!Number.isFinite(sourceRate) || sourceRate <= 0)
      throw new Error("Частота микрофона недоступна.");
    this.step = sourceRate / targetRate;
  }

  process(input: Float32Array): Float32Array {
    if (!input.length) return new Float32Array();
    const start = this.consumed;
    const last = start + input.length - 1;
    const output: number[] = [];
    while (this.nextPosition + 1 <= last) {
      const leftIndex = Math.floor(this.nextPosition);
      const rightIndex = leftIndex + 1;
      const left =
        leftIndex < start
          ? this.hasPrevious
            ? this.previous
            : input[0]
          : input[leftIndex - start];
      const right =
        rightIndex < start ? this.previous : input[rightIndex - start];
      const fraction = this.nextPosition - leftIndex;
      output.push(left + (right - left) * fraction);
      this.nextPosition += this.step;
    }
    this.previous = input[input.length - 1];
    this.hasPrevious = true;
    this.consumed += input.length;
    return Float32Array.from(output);
  }
}

export class SnoreEventTracker {
  private candidate: {
    start: number;
    end: number;
    score: number;
    hits: number;
  } | null = null;
  private current: SnoreEvent | null = null;
  private quietWindows = 0;
  private lastWindowStart = -Infinity;

  constructor(
    private readonly onEvent: (event: SnoreEvent) => void,
    private readonly threshold = YAMNET_SCORE_THRESHOLD,
    private readonly makeId = () => crypto.randomUUID(),
  ) {}

  add(score: number, startSecond: number): void {
    if (!Number.isFinite(score) || !Number.isFinite(startSecond)) return;
    const consecutive = startSecond - this.lastWindowStart <= 0.72;
    this.lastWindowStart = startSecond;
    if (score >= this.threshold) {
      const endSecond = startSecond + YAMNET_WINDOW_SECONDS;
      this.quietWindows = 0;
      if (this.current) {
        this.current.endSecond = endSecond;
        this.current.score = Math.max(this.current.score, score);
      } else if (consecutive && this.candidate) {
        this.candidate.hits += 1;
        this.candidate.end = endSecond;
        this.candidate.score = Math.max(this.candidate.score, score);
        if (this.candidate.hits >= MIN_CONSECUTIVE_WINDOWS) {
          this.current = {
            id: this.makeId(),
            startSecond: this.candidate.start,
            endSecond: this.candidate.end,
            score: this.candidate.score,
            model: YAMNET_MODEL_VERSION,
          };
          this.candidate = null;
        }
      } else {
        this.candidate = {
          start: startSecond,
          end: endSecond,
          score,
          hits: 1,
        };
      }
      return;
    }

    this.candidate = null;
    if (this.current && ++this.quietWindows >= 2) this.finishCurrent();
  }

  flush(): void {
    this.finishCurrent();
    this.candidate = null;
    this.quietWindows = 0;
  }

  private finishCurrent(): void {
    if (this.current) this.onEvent({ ...this.current });
    this.current = null;
  }
}

export type SnoreDetectionSession = {
  stop: (expectedDurationSeconds?: number) => Promise<void>;
  readonly coverage: number;
};

export async function attachSnoreDetection(
  context: AudioContext,
  stream: MediaStream,
  onEvent: (event: SnoreEvent) => void,
  onError?: (error: Error) => void,
): Promise<SnoreDetectionSession> {
  if (!context.audioWorklet || typeof AudioWorkletNode === "undefined")
    throw new Error("Этот браузер не поддерживает локальный анализ микрофона.");

  const tf = await import("@tensorflow/tfjs");
  await tf.ready();
  const modelUrl = new URL("/models/yamnet/model.json", window.location.origin);
  const labelsUrl = new URL(
    "/models/yamnet/labels.json",
    window.location.origin,
  );
  const [model, labelsResponse] = await Promise.all([
    tf.loadGraphModel(modelUrl.toString()),
    fetch(labelsUrl),
  ]);
  if (!labelsResponse.ok) {
    model.dispose();
    throw new Error("Не удалось загрузить список классов звуков.");
  }
  const labels = (await labelsResponse.json()) as string[];
  const snoringIndex = labels.indexOf("Snoring");
  if (snoringIndex < 0) {
    model.dispose();
    throw new Error("В модели не найден класс храпа.");
  }

  let worklet: AudioWorkletNode | null = null;
  let muted: GainNode | null = null;
  let source: MediaStreamAudioSourceNode | null = null;
  let inputFilter: BiquadFilterNode | null = null;
  try {
    const workletUrl = new URL(
      "/audio-worklets/pcm-capture.js",
      window.location.origin,
    );
    await context.audioWorklet.addModule(workletUrl.toString());
    source = context.createMediaStreamSource(stream);
    inputFilter = context.createBiquadFilter();
    inputFilter.type = "lowpass";
    inputFilter.frequency.value = Math.min(7_600, context.sampleRate * 0.4);
    worklet = new AudioWorkletNode(context, "hrapanet-pcm-capture", {
      numberOfInputs: 1,
      numberOfOutputs: 1,
      outputChannelCount: [1],
    });
    muted = context.createGain();
    muted.gain.value = 0;
    source.connect(inputFilter);
    inputFilter.connect(worklet);
    worklet.connect(muted);
    muted.connect(context.destination);
  } catch (error) {
    source?.disconnect();
    inputFilter?.disconnect();
    worklet?.disconnect();
    muted?.disconnect();
    model.dispose();
    throw error;
  }

  const resampler = new StreamingResampler(context.sampleRate);
  let buffered: number[] = [];
  let bufferStart = 0;
  let inferenceBusy = false;
  let inferenceFailed = false;
  let pendingInference: Promise<void> | null = null;
  let windowCount = 0;
  let expectedWindowCount: number | null = null;
  let completedCount = 0;
  let disposed = false;
  const tracker = new SnoreEventTracker(onEvent);

  const scoreWindow = async (samples: Float32Array, startSample: number) => {
    const input = tf.tensor1d(samples);
    let output: Tensor | Tensor[] | undefined;
    try {
      output = model.execute(input, ["Identity"]);
      const scores = Array.isArray(output) ? output[0] : output;
      if (!scores) throw new Error("Модель не вернула оценку звука.");
      const values = await scores.data();
      tracker.add(Number(values[snoringIndex]), startSample / YAMNET_RATE);
      completedCount += 1;
    } finally {
      input.dispose();
      if (Array.isArray(output)) output.forEach((tensor) => tensor.dispose());
      else output?.dispose();
    }
  };

  const onMessage = (message: MessageEvent<Float32Array>) => {
    if (disposed) return;
    const resampled = resampler.process(message.data);
    for (const sample of resampled) buffered.push(sample);
    while (buffered.length >= YAMNET_WINDOW_SAMPLES) {
      const startSample = bufferStart;
      const window = Float32Array.from(
        buffered.slice(0, YAMNET_WINDOW_SAMPLES),
      );
      buffered = buffered.slice(YAMNET_HOP_SAMPLES);
      bufferStart += YAMNET_HOP_SAMPLES;
      windowCount += 1;
      if (!inferenceBusy && !inferenceFailed) {
        inferenceBusy = true;
        pendingInference = scoreWindow(window, startSample)
          .catch((error: unknown) => {
            inferenceFailed = true;
            onError?.(
              error instanceof Error
                ? error
                : new Error("Локальный анализ звука остановился."),
            );
          })
          .finally(() => {
            inferenceBusy = false;
          });
      }
    }
  };
  worklet!.port.addEventListener("message", onMessage);
  worklet!.port.start();

  return {
    get coverage() {
      const total = expectedWindowCount ?? windowCount;
      return total ? Math.min(1, completedCount / total) : 0;
    },
    async stop(expectedDurationSeconds) {
      if (disposed) return;
      if (
        expectedDurationSeconds !== undefined &&
        expectedDurationSeconds > 0
      ) {
        const samples = Math.floor(expectedDurationSeconds * YAMNET_RATE);
        expectedWindowCount = Math.max(
          1,
          Math.floor(
            Math.max(0, samples - YAMNET_WINDOW_SAMPLES) / YAMNET_HOP_SAMPLES,
          ) + 1,
        );
      }
      disposed = true;
      worklet?.port.removeEventListener("message", onMessage);
      worklet?.port.close();
      source?.disconnect();
      inputFilter?.disconnect();
      worklet?.disconnect();
      muted?.disconnect();
      await pendingInference?.catch(() => undefined);
      tracker.flush();
      model.dispose();
    },
  };
}
