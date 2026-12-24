import type {
  RespiratoryAcousticEvent,
  SnoreEvent,
  SnoreReviewCandidate,
} from "./recordings";
import {
  BreathingCycleGate,
  DEFAULT_BREATHING_CYCLE_CONFIG,
  type BreathingCycleConfig,
} from "./breathing-cycle-gate";
import {
  DEFAULT_AUDIO_ENCODER_CONFIG,
  V6_ONNX_ENCODER_CONFIG,
  type AudioEncoderConfig,
} from "./audio-encoder";
import {
  applyPersonalLayer,
  getPersonalLayer,
  PERSONAL_MAX_SCORE,
  PERSONAL_MIN_SCORE,
  supportsPersonalizationEmbeddingDimensions,
  type PersonalLayer,
} from "./personalization";
import {
  AudioWindowBuffer,
  expectedAudioWindowCount,
} from "./audio-window-buffer";
import { WorkerRequestRegistry } from "./worker-request-registry";

export const YAMNET_RATE = 16_000;
export const YAMNET_WINDOW_SAMPLES = 15_600;
export const YAMNET_HOP_SAMPLES = 7_680;
export const YAMNET_SCORE_THRESHOLD = 0.84;
export type SnoreGateMode = "single-clip" | "breathing-cycle";
export type SnoreDetectionConfig = {
  mode: SnoreGateMode;
  threshold: number;
  breathingCycle: Partial<BreathingCycleConfig>;
};
export const DEFAULT_SNORE_DETECTION_CONFIG: Readonly<SnoreDetectionConfig> = {
  mode: "breathing-cycle",
  threshold: YAMNET_SCORE_THRESHOLD,
  breathingCycle: DEFAULT_BREATHING_CYCLE_CONFIG,
};
export const YAMNET_MODEL_VERSION = "approved-snore-head-v4";
export const YAMNET_BASE_MODEL_VERSION = "yamnet-tfjs-v1";
export const SNORE_HEAD_ARTIFACT_URL = "/models/snore-head-v4.json";
export const MODEL_HEAD_TIMEOUT_MS = 30_000;
export const WORKER_INIT_TIMEOUT_MS = 60_000;
export const WORKER_INFERENCE_TIMEOUT_MS = 30_000;

export async function hasV6OnnxBundle(
  origin = typeof window === "undefined"
    ? "http://localhost"
    : window.location.origin,
  request: typeof fetch = fetch,
): Promise<boolean> {
  try {
    const paths = [
      "/models/snore-ast-v6.onnx",
      "/models/snore-ast-v6-head.json",
    ];
    const responses = await Promise.all(
      paths.map((path) => request(new URL(path, origin), { method: "HEAD" })),
    );
    return responses.every((response) => response.ok);
  } catch {
    return false;
  }
}

type SnoreHeadArtifact = {
  format: "xrapa.yamnet-linear-head.v1";
  baseModel: string;
  embeddingNode: string;
  embeddingDimensions: number;
  featureMean: number[];
  featureScale: number[];
  weights: number[];
  bias: number;
  threshold?: number;
};
type LoadedAudioHeads = {
  snore: SnoreHeadArtifact | null;
  respiratoryAcousticPattern: SnoreHeadArtifact | null;
  embeddingDimensions: number;
  threshold?: number;
  scoreSource: "linear-head" | "onnx-logits";
  modelVersion: string;
};
const YAMNET_WINDOW_SECONDS = YAMNET_WINDOW_SAMPLES / YAMNET_RATE;

export function isValidModelScore(score: number): boolean {
  return Number.isFinite(score) && score >= 0 && score <= 1;
}

export function resolveActiveSnoreThreshold(
  configuredThreshold: number,
  modelThreshold?: number,
  personalThreshold?: number,
): number {
  if (personalThreshold !== undefined) return personalThreshold;
  if (configuredThreshold !== YAMNET_SCORE_THRESHOLD)
    return configuredThreshold;
  return modelThreshold ?? configuredThreshold;
}

export function parseYamnetHeadArtifact(value: unknown): LoadedAudioHeads {
  if (!value || typeof value !== "object" || Array.isArray(value))
    throw new Error("Файл модели храпа имеет неверный формат.");
  const artifact = value as Record<string, unknown>;
  const outputs =
    artifact.outputs && typeof artifact.outputs === "object"
      ? (artifact.outputs as Record<string, unknown>)
      : undefined;
  const v6Version =
    artifact.modelVersion === "v6-ast-finetuned" ||
    artifact.modelVersion === "v6.2-ast-finetuned" ||
    artifact.modelVersion === "v6.2";
  if (artifact.format === "xrapa.audio-encoder-linear-head.v1" && v6Version) {
    if (
      artifact.baseModel !== "ast-audioset-finetuned" ||
      artifact.embeddingDimensions !== 768
    )
      throw new Error("Файл v6.2 использует неподдерживаемый AST формат.");
    const outputHead =
      outputs?.snore && typeof outputs.snore === "object"
        ? (outputs.snore as Record<string, unknown>)
        : undefined;
    const threshold = artifact.threshold ?? outputHead?.threshold ?? 0.84;
    if (!isValidModelScore(threshold as number))
      throw new Error("Голова v6.2 содержит неверный порог храпа.");
    return {
      snore: null,
      respiratoryAcousticPattern: null,
      embeddingDimensions: 768,
      threshold: threshold as number,
      scoreSource: "onnx-logits",
      modelVersion: "v6.2",
    };
  }

  const embeddingDimensions = artifact.embeddingDimensions;
  if (
    !Number.isInteger(embeddingDimensions) ||
    (embeddingDimensions as number) < 1 ||
    (embeddingDimensions as number) > 4_096
  )
    throw new Error(
      "Файл модели храпа содержит неверную размерность эмбеддинга.",
    );
  if (
    artifact.baseModel !== YAMNET_BASE_MODEL_VERSION ||
    artifact.embeddingNode !== "Identity_1" ||
    embeddingDimensions !== 1_024
  )
    throw new Error(
      "Файл модели храпа использует неподдерживаемый YAMNet backend.",
    );
  const parseOutput = (output: unknown): SnoreHeadArtifact => {
    if (!output || typeof output !== "object")
      throw new Error("Голова модели отсутствует.");
    const head = output as Record<string, unknown>;
    const validArray = (input: unknown) =>
      Array.isArray(input) &&
      input.length === embeddingDimensions &&
      input.every(Number.isFinite);
    if (
      !validArray(head.featureMean) ||
      !validArray(head.featureScale) ||
      !validArray(head.weights) ||
      (head.featureScale as number[]).some((scale) => scale <= 0) ||
      !Number.isFinite(head.bias) ||
      (head.threshold !== undefined &&
        (!Number.isFinite(head.threshold) ||
          (head.threshold as number) < 0 ||
          (head.threshold as number) > 1))
    )
      throw new Error("Голова модели содержит некорректные веса.");
    return {
      format: "xrapa.yamnet-linear-head.v1",
      baseModel: String(artifact.baseModel),
      embeddingNode: "Identity_1",
      embeddingDimensions: embeddingDimensions as number,
      featureMean: head.featureMean as number[],
      featureScale: head.featureScale as number[],
      weights: head.weights as number[],
      bias: head.bias as number,
      ...(typeof head.threshold === "number"
        ? { threshold: head.threshold }
        : {}),
    };
  };
  if (artifact.format === "xrapa.yamnet-linear-head.v1") {
    const snore = parseOutput(artifact);
    return {
      snore,
      respiratoryAcousticPattern: null,
      embeddingDimensions: 1_024,
      threshold: snore.threshold,
      scoreSource: "linear-head",
      modelVersion: YAMNET_MODEL_VERSION,
    };
  }
  if (
    artifact.format === "xrapa.yamnet-multitask-linear-head.v1" &&
    artifact.modelVersion === "v5-clinical"
  ) {
    if (!outputs?.snore || !outputs.respiratoryAcousticPattern)
      throw new Error(
        "Мультизадачная голова v5 не содержит обязательные выходы.",
      );
    const snore = parseOutput(outputs.snore);
    return {
      snore,
      respiratoryAcousticPattern: parseOutput(
        outputs.respiratoryAcousticPattern,
      ),
      embeddingDimensions: 1_024,
      threshold: snore.threshold,
      scoreSource: "linear-head",
      modelVersion: "v5-clinical",
    };
  }
  throw new Error("Версия файла модели не поддерживается приложением.");
}

export function scoreSnoreEmbedding(
  embedding: ArrayLike<number>,
  head: SnoreHeadArtifact,
): number {
  if (
    embedding.length !== head.embeddingDimensions ||
    head.featureMean.length !== embedding.length ||
    head.featureScale.length !== embedding.length ||
    head.weights.length !== embedding.length ||
    !Number.isFinite(head.bias)
  )
    throw new Error("Храп-модель имеет неверные размеры признаков.");
  let logit = head.bias;
  for (let index = 0; index < embedding.length; index++) {
    const scale = head.featureScale[index];
    const mean = head.featureMean[index];
    const weight = head.weights[index];
    const value = embedding[index];
    if (
      !Number.isFinite(scale) ||
      scale <= 0 ||
      !Number.isFinite(mean) ||
      !Number.isFinite(weight) ||
      !Number.isFinite(value)
    )
      throw new Error("Храп-модель содержит некорректные веса.");
    logit += ((value - mean) / scale) * weight;
  }
  const bounded = Math.max(-30, Math.min(30, logit));
  return 1 / (1 + Math.exp(-bounded));
}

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
    while (true) {
      const leftIndex = Math.floor(this.nextPosition);
      const fraction = this.nextPosition - leftIndex;
      const rightIndex = fraction === 0 ? leftIndex : leftIndex + 1;
      if (rightIndex > last) break;
      const left =
        leftIndex < start
          ? this.hasPrevious
            ? this.previous
            : input[0]
          : input[leftIndex - start];
      const right =
        rightIndex === leftIndex
          ? left
          : rightIndex < start
            ? this.previous
            : input[rightIndex - start];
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
    private readonly modelVersion = YAMNET_MODEL_VERSION,
  ) {}

  add(score: number, startSecond: number): void {
    if (
      !isValidModelScore(score) ||
      !Number.isFinite(startSecond) ||
      startSecond < 0
    )
      return;
    const windowGap = startSecond - this.lastWindowStart;
    const consecutive = windowGap >= 0 && windowGap <= 0.72;
    this.lastWindowStart = startSecond;
    if (score >= this.threshold) {
      const endSecond = startSecond + YAMNET_WINDOW_SECONDS;
      this.quietWindows = 0;
      if (this.current && consecutive) {
        this.current.endSecond = endSecond;
        this.current.score = Math.max(this.current.score, score);
      } else if (this.current) {
        this.finishCurrent();
        this.candidate = { start: startSecond, end: endSecond, score, hits: 1 };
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
            model: this.modelVersion,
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

class RespiratoryPatternTracker {
  private candidate: {
    start: number;
    end: number;
    score: number;
    hits: number;
  } | null = null;
  private active: RespiratoryAcousticEvent | null = null;
  private quietWindows = 0;
  private lastStart = -Infinity;

  constructor(
    private readonly onEvent: (event: RespiratoryAcousticEvent) => void,
    private readonly threshold: number,
    private readonly modelVersion: string,
  ) {}

  add(score: number, startSecond: number): void {
    if (
      !isValidModelScore(score) ||
      !Number.isFinite(startSecond) ||
      startSecond < 0
    )
      return;
    const consecutive =
      startSecond - this.lastStart >= 0 && startSecond - this.lastStart <= 0.72;
    this.lastStart = startSecond;
    if (score >= this.threshold) {
      const endSecond = startSecond + YAMNET_WINDOW_SECONDS;
      this.quietWindows = 0;
      if (this.active && consecutive) {
        this.active.endSecond = endSecond;
        this.active.score = Math.max(this.active.score, score);
      } else if (this.candidate && consecutive) {
        this.candidate.hits += 1;
        this.candidate.end = endSecond;
        this.candidate.score = Math.max(this.candidate.score, score);
        if (this.candidate.hits >= MIN_CONSECUTIVE_WINDOWS) {
          this.active = {
            id: crypto.randomUUID(),
            kind: "other-respiratory-pattern",
            startSecond: this.candidate.start,
            endSecond: this.candidate.end,
            score: this.candidate.score,
            model: this.modelVersion,
          };
          this.candidate = null;
        }
      } else {
        if (this.active) this.finish();
        this.candidate = { start: startSecond, end: endSecond, score, hits: 1 };
      }
      return;
    }
    this.candidate = null;
    if (this.active && ++this.quietWindows >= MIN_CONSECUTIVE_WINDOWS)
      this.finish();
  }

  flush(): void {
    this.finish();
    this.candidate = null;
    this.quietWindows = 0;
  }

  private finish(): void {
    if (this.active) this.onEvent({ ...this.active });
    this.active = null;
  }
}

export class AstSnoreHysteresisTracker {
  private candidate: {
    start: number;
    score: number;
    lastStart: number;
  } | null = null;
  private active: SnoreEvent | null = null;
  private lastStart = -Infinity;

  constructor(
    private readonly onEvent: (event: SnoreEvent) => void,
    private readonly threshold = 0.84,
    private readonly windowSeconds = 5,
    private readonly makeId = () => crypto.randomUUID(),
    private readonly modelVersion = "v6.2",
  ) {
    if (
      !isValidModelScore(threshold) ||
      !Number.isFinite(windowSeconds) ||
      windowSeconds <= 0
    )
      throw new Error("Invalid AST event-filter configuration.");
  }

  add(score: number, startSecond: number): void {
    if (
      !isValidModelScore(score) ||
      !Number.isFinite(startSecond) ||
      startSecond < 0 ||
      startSecond <= this.lastStart
    )
      return;
    const adjacent =
      this.lastStart !== -Infinity &&
      Math.abs(startSecond - this.lastStart - this.windowSeconds) <=
        this.windowSeconds * 0.02;
    if (!adjacent) {
      this.candidate = null;
      if (this.active) this.finish();
    }
    this.lastStart = startSecond;

    if (this.active) {
      if (score >= this.threshold * 0.8) {
        this.active.endSecond = startSecond + this.windowSeconds;
        this.active.score = Math.max(this.active.score, score);
        this.onEvent({ ...this.active });
      } else {
        this.finish();
      }
      return;
    }

    if (score < this.threshold) {
      this.candidate = null;
      return;
    }
    if (this.candidate && adjacent) {
      this.active = {
        id: this.makeId(),
        startSecond: this.candidate.start,
        endSecond: startSecond + this.windowSeconds,
        score: Math.max(this.candidate.score, score),
        model: this.modelVersion,
      };
      this.candidate = null;
      this.onEvent({ ...this.active });
      return;
    }
    this.candidate = { start: startSecond, score, lastStart: startSecond };
  }

  flush(): void {
    this.candidate = null;
    this.finish();
  }

  private finish(): void {
    this.active = null;
  }
}

export type SnoreDetectionSession = {
  stop: (expectedDurationSeconds?: number) => Promise<void>;
  readonly coverage: number;
  readonly modelVersion: string;
};

export function startWorkletPort(
  worklet: AudioWorkletNode,
  onMessage: (message: MessageEvent<Float32Array>) => void,
  cleanup: () => void,
): void {
  try {
    worklet.port.addEventListener("message", onMessage);
    worklet.port.start();
  } catch (error) {
    try {
      worklet.port.removeEventListener("message", onMessage);
    } catch {
      // Keep cleaning up even if the worklet port is already unusable.
    }
    try {
      worklet.port.close();
    } catch {
      // Keep cleaning up even if the worklet port is already closed.
    }
    try {
      cleanup();
    } catch {
      // Preserve the original setup error after attempting every cleanup.
    }
    throw error;
  }
}

export async function attachSnoreDetection(
  context: AudioContext,
  stream: MediaStream,
  onEvent: (event: SnoreEvent) => void,
  onError?: (error: Error) => void,
  threshold = YAMNET_SCORE_THRESHOLD,
  options: {
    onReviewCandidate?: (candidate: SnoreReviewCandidate) => void;
    onRespiratoryPattern?: (event: RespiratoryAcousticEvent) => void;
    onAnalyzedWindow?: (startSecond: number, endSecond: number) => void;
    mode?: SnoreGateMode;
    breathingCycle?: Partial<BreathingCycleConfig>;
    encoder?: AudioEncoderConfig;
    headArtifactUrl?: string;
  } = {},
): Promise<SnoreDetectionSession> {
  if (!isValidModelScore(threshold))
    throw new Error("Порог детектора должен быть числом от 0 до 1.");
  if (!context.audioWorklet || typeof AudioWorkletNode === "undefined")
    throw new Error("Этот браузер не поддерживает локальный анализ микрофона.");

  const encoderConfig =
    options.encoder ??
    ((await hasV6OnnxBundle())
      ? V6_ONNX_ENCODER_CONFIG
      : DEFAULT_AUDIO_ENCODER_CONFIG);
  const defaultHeadUrl =
    encoderConfig.kind === "onnx"
      ? encoderConfig.modelUrl.replace(/\.onnx$/i, "-head.json")
      : SNORE_HEAD_ARTIFACT_URL;
  const headUrl = new URL(
    options.headArtifactUrl ?? defaultHeadUrl,
    window.location.origin,
  );
  type WorkerInfo = {
    windowSeconds: number;
    windowSamples: number;
    hopSamples: number;
    embeddingDimensions: number;
  };
  let inferenceId = 0;
  const workerRequests = new WorkerRequestRegistry<{
    embedding: Float32Array;
    snoreProbability?: number;
  }>(WORKER_INFERENCE_TIMEOUT_MS);
  let rejectWorkerInitialization: ((error: Error) => void) | null = null;
  let workerReadyTimeout: ReturnType<typeof setTimeout> | undefined;
  const worker = new Worker(
    new URL("./snore-inference.worker.ts", import.meta.url),
    {
      type: "module",
    },
  );
  const clearWorkerReadyTimeout = () => {
    if (workerReadyTimeout !== undefined) {
      clearTimeout(workerReadyTimeout);
      workerReadyTimeout = undefined;
    }
  };
  const failWorkerInitialization = (error: Error) => {
    const reject = rejectWorkerInitialization;
    rejectWorkerInitialization = null;
    clearWorkerReadyTimeout();
    reject?.(error);
  };
  const workerReady = new Promise<WorkerInfo>((resolve, reject) => {
    rejectWorkerInitialization = reject;
    workerReadyTimeout = setTimeout(() => {
      failWorkerInitialization(
        new Error("Загрузка локальной модели превысила лимит времени."),
      );
    }, WORKER_INIT_TIMEOUT_MS);
    worker.addEventListener("message", (event: MessageEvent) => {
      const message = event.data as {
        type?: string;
        id?: number | null;
        message?: string;
        windowSeconds?: number;
        windowSamples?: number;
        hopSamples?: number;
        embeddingDimensions?: number;
        embedding?: Float32Array;
        snoreProbability?: number;
      };
      if (message.type === "ready") {
        const info = {
          windowSeconds: message.windowSeconds,
          windowSamples: message.windowSamples,
          hopSamples: message.hopSamples,
          embeddingDimensions: message.embeddingDimensions,
        };
        if (
          !Number.isFinite(info.windowSeconds) ||
          info.windowSeconds! <= 0 ||
          !Number.isSafeInteger(info.windowSamples) ||
          info.windowSamples !==
            Math.round(YAMNET_RATE * info.windowSeconds!) ||
          !Number.isSafeInteger(info.hopSamples) ||
          info.hopSamples! <= 0 ||
          info.hopSamples! > info.windowSamples! ||
          !Number.isInteger(info.embeddingDimensions) ||
          info.embeddingDimensions! < 1 ||
          info.embeddingDimensions! > 4_096
        ) {
          failWorkerInitialization(
            new Error("Worker сообщил несовместимые размеры окон модели."),
          );
          return;
        }
        clearWorkerReadyTimeout();
        rejectWorkerInitialization = null;
        resolve(info as WorkerInfo);
      } else if (message.type === "error") {
        const error = new Error(
          message.message || "Ошибка локального анализа.",
        );
        if (message.id === null) failWorkerInitialization(error);
        else if (typeof message.id === "number")
          workerRequests.reject(message.id, error);
      } else if (message.type === "result" && typeof message.id === "number") {
        if (!message.embedding) {
          workerRequests.reject(
            message.id,
            new Error("Worker вернул результат без эмбеддинга."),
          );
          return;
        }
        workerRequests.resolve(message.id, {
          embedding: message.embedding,
          snoreProbability: message.snoreProbability,
        });
      }
    });
    const failWorker = (message: string) => {
      const error = new Error(
        message || "Локальная модель завершилась с ошибкой.",
      );
      failWorkerInitialization(error);
      workerRequests.rejectAll(error);
    };
    worker.addEventListener("error", (event) => failWorker(event.message));
    worker.addEventListener("messageerror", () =>
      failWorker("Не удалось прочитать ответ локальной модели."),
    );
  });
  // Attach a rejection handler immediately; head fetch may still be in flight
  // when the worker fails or its initialization deadline expires.
  void workerReady.catch(() => undefined);
  try {
    worker.postMessage({ type: "init", config: encoderConfig });
  } catch (error) {
    failWorkerInitialization(
      error instanceof Error ? error : new Error(String(error)),
    );
  }
  let loadedHead: LoadedAudioHeads | null = null;
  let headLoadError: unknown;
  const headController = new AbortController();
  const headLoadTimeout = setTimeout(
    () => headController.abort(),
    MODEL_HEAD_TIMEOUT_MS,
  );
  try {
    const response = await fetch(headUrl, { signal: headController.signal });
    if (!response.ok)
      throw new Error(
        "Не удалось загрузить локальную модель звуковых паттернов.",
      );
    loadedHead = parseYamnetHeadArtifact(await response.json());
  } catch (error) {
    headLoadError = error;
  } finally {
    clearTimeout(headLoadTimeout);
  }
  let workerInfo: WorkerInfo;
  try {
    workerInfo = await workerReady;
  } catch (error) {
    workerRequests.rejectAll(
      error instanceof Error ? error : new Error(String(error)),
    );
    worker.terminate();
    throw error;
  }
  const headArtifact: LoadedAudioHeads =
    loadedHead ??
    (encoderConfig.kind === "yamnet"
      ? {
          snore: null,
          respiratoryAcousticPattern: null,
          embeddingDimensions: workerInfo.embeddingDimensions,
          threshold: YAMNET_SCORE_THRESHOLD,
          scoreSource: "linear-head",
          modelVersion: "yamnet-audioset-fallback",
        }
      : (() => {
          worker.terminate();
          throw headLoadError;
        })());
  const head = headArtifact.snore;
  if (workerInfo.embeddingDimensions !== headArtifact.embeddingDimensions) {
    worker.terminate();
    throw new Error(
      "Размерность ONNX/YAMNet эмбеддинга не совпадает с файлом головы.",
    );
  }
  const runInference = (samples: Float32Array) => {
    const id = ++inferenceId;
    return workerRequests.request(id, () =>
      worker.postMessage({ type: "infer", id, samples }, [
        samples.buffer as ArrayBuffer,
      ]),
    );
  };
  let personalLayer: PersonalLayer | null = null;
  try {
    personalLayer = await getPersonalLayer();
  } catch {
    // Personalization is optional; factory inference remains available offline.
  }
  if (
    personalLayer &&
    personalLayer.dimensions !== headArtifact.embeddingDimensions
  )
    personalLayer = null;

  let worklet: AudioWorkletNode | null = null;
  let muted: GainNode | null = null;
  let source: MediaStreamAudioSourceNode | null = null;
  let inputFilter: BiquadFilterNode | null = null;
  const disconnectGraph = () => {
    for (const node of [source, inputFilter, worklet, muted]) {
      try {
        node?.disconnect();
      } catch {
        // Continue disconnecting the remaining nodes.
      }
    }
  };
  const cleanupGraph = () => {
    disconnectGraph();
    worker.terminate();
    workerRequests.rejectAll(new Error("Локальный анализ остановлен."));
  };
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
    cleanupGraph();
    throw error;
  }

  const resampler = new StreamingResampler(context.sampleRate);
  const audioWindows = new AudioWindowBuffer(
    workerInfo.windowSamples,
    workerInfo.hopSamples,
  );
  const inferenceQueue: Array<{ samples: Float32Array; startSample: number }> =
    [];
  const maxPendingWindows = 2;
  let inferenceBusy = false;
  let inferenceFailed = false;
  let pendingInference: Promise<void> | null = null;
  let windowCount = 0;
  let expectedWindowCount: number | null = null;
  let completedCount = 0;
  let disposed = false;
  const activeThreshold = resolveActiveSnoreThreshold(
    threshold,
    headArtifact.threshold ?? head?.threshold,
    personalLayer?.threshold,
  );
  const isAstLogitModel =
    encoderConfig.kind === "onnx" && headArtifact.scoreSource === "onnx-logits";
  const tracker = isAstLogitModel
    ? new AstSnoreHysteresisTracker(
        onEvent,
        activeThreshold,
        workerInfo.windowSeconds,
        undefined,
        headArtifact.modelVersion,
      )
    : (options.mode ?? DEFAULT_SNORE_DETECTION_CONFIG.mode) === "single-clip"
      ? new SnoreEventTracker(
          onEvent,
          activeThreshold,
          undefined,
          headArtifact.modelVersion,
        )
      : new BreathingCycleGate(
          onEvent,
          {
            ...DEFAULT_SNORE_DETECTION_CONFIG.breathingCycle,
            ...options.breathingCycle,
            threshold: options.breathingCycle?.threshold ?? activeThreshold,
            windowSeconds: workerInfo.windowSeconds,
          },
          undefined,
          headArtifact.modelVersion,
        );
  const respiratoryTracker = headArtifact.respiratoryAcousticPattern
    ? new RespiratoryPatternTracker(
        (event) => options.onRespiratoryPattern?.(event),
        headArtifact.respiratoryAcousticPattern.threshold ?? 0.5,
        headArtifact.modelVersion,
      )
    : null;

  const scoreWindow = async (samples: Float32Array, startSample: number) => {
    const encoded = await runInference(samples);
    const embedding = encoded.embedding;
    const factoryScore =
      encoded.snoreProbability ??
      (head ? scoreSnoreEmbedding(embedding, head) : Number.NaN);
    if (!isValidModelScore(factoryScore))
      throw new Error("Модель вернула некорректную оценку храпа.");
    if (
      supportsPersonalizationEmbeddingDimensions(embedding.length) &&
      factoryScore >= PERSONAL_MIN_SCORE &&
      factoryScore <= PERSONAL_MAX_SCORE
    ) {
      try {
        options.onReviewCandidate?.({
          id: `review-${startSample}`,
          startSecond: startSample / YAMNET_RATE,
          endSecond: (startSample + workerInfo.windowSamples) / YAMNET_RATE,
          score: factoryScore,
          model: headArtifact.modelVersion,
          personalizationEmbedding: Array.from(embedding),
        });
      } catch {
        // Review candidate collection must never interrupt audio inference.
      }
    }
    const score = applyPersonalLayer(factoryScore, embedding, personalLayer);
    const startSecond = startSample / YAMNET_RATE;
    tracker.add(score, startSecond);
    if (headArtifact.respiratoryAcousticPattern && respiratoryTracker) {
      const patternScore = scoreSnoreEmbedding(
        embedding,
        headArtifact.respiratoryAcousticPattern,
      );
      respiratoryTracker.add(patternScore, startSecond);
    }
    completedCount += 1;
    try {
      options.onAnalyzedWindow?.(
        startSecond,
        (startSample + workerInfo.windowSamples) / YAMNET_RATE,
      );
    } catch {
      // Coverage annotation must never interrupt the detector or recording.
    }
  };

  const processNextWindow = () => {
    if (inferenceBusy || inferenceFailed || inferenceQueue.length === 0) return;
    const next = inferenceQueue.shift()!;
    inferenceBusy = true;
    pendingInference = scoreWindow(next.samples, next.startSample)
      .catch((error: unknown) => {
        inferenceFailed = true;
        inferenceQueue.length = 0;
        try {
          onError?.(
            error instanceof Error
              ? error
              : new Error("Локальный анализ звука остановился."),
          );
        } catch {
          // UI error reporting must not create an unhandled inference rejection.
        }
      })
      .finally(() => {
        inferenceBusy = false;
        pendingInference = null;
        processNextWindow();
      });
  };

  const enqueueWindow = (
    window: { samples: Float32Array; startSample: number },
    preserveBacklog = false,
  ) => {
    windowCount += 1;
    if (inferenceFailed) return;
    if (!preserveBacklog && inferenceQueue.length >= maxPendingWindows) {
      // Stay close to live audio if inference is slower than capture. The
      // oldest not-yet-scored window is discarded; coverage reflects it.
      inferenceQueue.shift();
    }
    inferenceQueue.push(window);
    processNextWindow();
  };

  const onMessage = (message: MessageEvent<Float32Array>) => {
    if (disposed) return;
    const resampled = resampler.process(message.data);
    for (const window of audioWindows.push(resampled)) enqueueWindow(window);
  };
  startWorkletPort(worklet!, onMessage, cleanupGraph);

  return {
    modelVersion: headArtifact.modelVersion,
    get coverage() {
      const total = expectedWindowCount ?? windowCount;
      return total ? Math.min(1, completedCount / total) : 0;
    },
    async stop(expectedDurationSeconds) {
      if (disposed) return;
      try {
        worklet?.port.removeEventListener("message", onMessage);
      } catch {
        // Continue releasing the audio graph if the port is already closed.
      }
      try {
        worklet?.port.close();
      } catch {
        // Continue releasing the audio graph if the port is already closed.
      }
      for (const window of audioWindows.flush()) enqueueWindow(window, true);
      const expectedSamples =
        Number.isFinite(expectedDurationSeconds) &&
        expectedDurationSeconds !== undefined &&
        expectedDurationSeconds > 0
          ? Math.floor(expectedDurationSeconds * YAMNET_RATE)
          : audioWindows.receivedSamples;
      expectedWindowCount = expectedAudioWindowCount(
        Math.max(audioWindows.receivedSamples, expectedSamples),
        workerInfo.windowSamples,
        workerInfo.hopSamples,
      );
      disposed = true;
      disconnectGraph();
      while (pendingInference || inferenceQueue.length > 0) {
        if (!pendingInference) processNextWindow();
        const currentInference = pendingInference;
        if (currentInference) await currentInference.catch(() => undefined);
      }
      tracker.flush();
      respiratoryTracker?.flush();
      try {
        worker.terminate();
        workerRequests.rejectAll(new Error("Локальный анализ остановлен."));
      } catch {
        // Stopping the session should complete even if the runtime already disposed the model.
      }
    },
  };
}
