import type * as tf from "@tensorflow/tfjs";

export interface AudioEncoderProvider {
  readonly kind: "yamnet" | "onnx";
  readonly embeddingDimensions: number;
  readonly windowSamples: number;
  readonly hopSamples: number;
  readonly windowSeconds: number;
  readonly modelSha256?: string;
  encode(samples: Float32Array): Promise<{
    embedding: Float32Array;
    snoreProbability?: number;
  }>;
  dispose(): void;
}

export type AudioEncoderConfig =
  | {
      kind: "yamnet";
      modelUrl?: string;
      embeddingNode?: string;
      embeddingDimensions?: number;
      windowSeconds?: number;
      hopSeconds?: number;
    }
  | {
      kind: "onnx";
      modelUrl: string;
      embeddingDimensions: number;
      windowSeconds?: number;
      hopSeconds?: number;
      inputName?: string;
      outputName?: string;
      logitsOutputName?: string;
      sampleRate?: number;
      executionProvider?: "wasm" | "webgpu";
      verifyModelSha256?: boolean;
      expectedModelSha256?: string;
    };

export const DEFAULT_AUDIO_ENCODER_CONFIG: Readonly<AudioEncoderConfig> = {
  kind: "yamnet",
  modelUrl: "/models/yamnet/model.json",
  embeddingNode: "Identity_1",
  embeddingDimensions: 1_024,
  windowSeconds: 0.975,
  hopSeconds: 0.48,
};

/** Opt-in configuration only; the application continues to use YAMNet/v4. */
export const YAMNET_SNORING_CLASS_INDEX = 38;

export function yamnetSnoreProbability(scores: ArrayLike<number>): number {
  const score = Number(scores[YAMNET_SNORING_CLASS_INDEX]);
  if (!Number.isFinite(score) || score < 0 || score > 1)
    throw new Error("YAMNet returned an invalid snoring score.");
  return score;
}

export const V6_ONNX_ENCODER_CONFIG: Readonly<AudioEncoderConfig> = {
  kind: "onnx",
  modelUrl: "/models/snore-ast-v6.onnx",
  embeddingDimensions: 768,
  windowSeconds: 5,
  hopSeconds: 5,
  inputName: "waveform",
  outputName: "embedding",
  logitsOutputName: "logits",
};

const AUDIO_RATE = 16_000;

export function probabilityFromLogit(logit: number): number {
  if (!Number.isFinite(logit))
    throw new Error("ONNX encoder returned a non-finite snore logit.");
  const boundedLogit = Math.max(-30, Math.min(30, logit));
  return 1 / (1 + Math.exp(-boundedLogit));
}

class YamnetAudioEncoder implements AudioEncoderProvider {
  readonly kind = "yamnet" as const;
  readonly windowSamples: number;
  readonly hopSamples: number;
  readonly windowSeconds: number;

  constructor(
    private readonly tf: typeof import("@tensorflow/tfjs"),
    private readonly model: tf.GraphModel,
    private readonly config: Extract<AudioEncoderConfig, { kind: "yamnet" }>,
  ) {
    this.windowSeconds = config.windowSeconds ?? 0.975;
    this.windowSamples = Math.round(AUDIO_RATE * this.windowSeconds);
    this.hopSamples = Math.round(AUDIO_RATE * (config.hopSeconds ?? 0.48));
  }

  get embeddingDimensions() {
    return this.config.embeddingDimensions ?? 1_024;
  }

  async encode(
    samples: Float32Array,
  ): Promise<{ embedding: Float32Array; snoreProbability: number }> {
    const input = this.tf.tensor1d(samples);
    let output: tf.Tensor | tf.Tensor[] | undefined;
    try {
      output = this.model.execute(input, [
        this.config.embeddingNode ?? "Identity_1",
        "Identity",
      ]);
      const [embeddings, scores] = Array.isArray(output)
        ? output
        : [output, undefined];
      if (
        !embeddings ||
        embeddings.shape.length !== 2 ||
        embeddings.shape[1] !== this.embeddingDimensions ||
        embeddings.shape[0] < 1 ||
        !scores ||
        scores.shape.length !== 2 ||
        scores.shape[0] < 1 ||
        scores.shape[1] <= YAMNET_SNORING_CLASS_INDEX
      )
        throw new Error("YAMNet returned invalid embedding or score tensors.");
      const [embeddingValues, scoreValues] = await Promise.all([
        embeddings.data(),
        scores.data(),
      ]);
      return {
        embedding: Float32Array.from(
          embeddingValues.slice(0, this.embeddingDimensions),
        ),
        snoreProbability: yamnetSnoreProbability(scoreValues),
      };
    } finally {
      input.dispose();
      if (Array.isArray(output)) output.forEach((tensor) => tensor.dispose());
      else output?.dispose();
    }
  }

  dispose() {
    this.model.dispose();
  }
}

class OnnxAudioEncoder implements AudioEncoderProvider {
  readonly kind = "onnx" as const;
  readonly windowSamples: number;
  readonly hopSamples: number;
  readonly windowSeconds: number;
  readonly embeddingDimensions: number;

  private constructor(
    private readonly runtime: typeof import("onnxruntime-web"),
    private readonly session: import("onnxruntime-web").InferenceSession,
    private readonly config: Extract<AudioEncoderConfig, { kind: "onnx" }>,
    readonly modelSha256?: string,
  ) {
    const sampleRate = config.sampleRate ?? AUDIO_RATE;
    this.windowSeconds = config.windowSeconds ?? 5;
    this.windowSamples = Math.round(sampleRate * this.windowSeconds);
    this.hopSamples = Math.round(sampleRate * (config.hopSeconds ?? 0.48));
    this.embeddingDimensions = config.embeddingDimensions;
  }

  static async create(config: Extract<AudioEncoderConfig, { kind: "onnx" }>) {
    const ort = await import("onnxruntime-web");
    let bytes: ArrayBuffer | undefined;
    let modelSha256: string | undefined;
    if (
      (config.verifyModelSha256 || config.expectedModelSha256) &&
      globalThis.crypto?.subtle
    ) {
      try {
        const response = await fetch(config.modelUrl);
        if (response.ok) {
          bytes = await response.arrayBuffer();
          const digest = await crypto.subtle.digest("SHA-256", bytes);
          modelSha256 = Array.from(new Uint8Array(digest), (x) =>
            x.toString(16).padStart(2, "0"),
          ).join("");
        }
      } catch {
        bytes = undefined;
      }
    }
    if (
      config.expectedModelSha256 &&
      modelSha256 !== config.expectedModelSha256
    ) {
      throw new Error("ONNX model checksum mismatch or unavailable.");
    }
    const providers = {
      executionProviders: [config.executionProvider ?? "wasm"],
    };
    const session = bytes
      ? await ort.InferenceSession.create(bytes, providers)
      : await ort.InferenceSession.create(config.modelUrl, providers);
    const inputName = config.inputName ?? "waveform";
    const embeddingName = config.outputName ?? "embedding";
    const logitsName = config.logitsOutputName ?? "logits";
    if (
      !session.inputNames.includes(inputName) ||
      !session.outputNames.includes(embeddingName) ||
      !session.outputNames.includes(logitsName)
    ) {
      await session.release();
      throw new Error(
        "ONNX audio model must expose waveform input plus embedding and logits outputs.",
      );
    }
    return new OnnxAudioEncoder(ort, session, config, modelSha256);
  }

  async encode(
    samples: Float32Array,
  ): Promise<{ embedding: Float32Array; snoreProbability: number }> {
    if (samples.length !== this.windowSamples)
      throw new Error("ONNX encoder received an unexpected waveform length.");
    const tensor = new this.runtime.Tensor("float32", samples, [
      1,
      samples.length,
    ]);
    const inputName = this.config.inputName ?? "waveform";
    const embeddingName = this.config.outputName ?? "embedding";
    const logitsName = this.config.logitsOutputName ?? "logits";
    try {
      const outputs = await this.session.run({ [inputName]: tensor }, [
        embeddingName,
        logitsName,
      ]);
      const embedding = outputs[embeddingName];
      const logits = outputs[logitsName];
      if (
        !embedding ||
        embedding.dims.length !== 2 ||
        embedding.dims[0] !== 1 ||
        embedding.dims[1] !== this.embeddingDimensions ||
        embedding.data.length !== this.embeddingDimensions ||
        !logits ||
        logits.dims.length !== 1 ||
        logits.dims[0] !== 1 ||
        logits.data.length !== 1
      )
        throw new Error(
          "ONNX encoder returned outputs with unexpected shapes.",
        );
      return {
        embedding: Float32Array.from(embedding.data as Float32Array),
        snoreProbability: probabilityFromLogit(Number(logits.data[0])),
      };
    } finally {
      tensor.dispose();
    }
  }

  dispose() {
    void this.session.release();
  }
}

type WorkerResponse = {
  id: number;
  error?: string;
  modelSha256?: string;
  embedding?: Float32Array;
  logit?: number;
};
class WorkerOnnxAudioEncoder implements AudioEncoderProvider {
  readonly kind = "onnx" as const;
  readonly windowSamples: number;
  readonly hopSamples: number;
  readonly windowSeconds: number;
  readonly embeddingDimensions: number;
  modelSha256?: string;
  private nextId = 0;
  private pending = new Map<
    number,
    {
      resolve: (value: WorkerResponse) => void;
      reject: (error: Error) => void;
      timer: ReturnType<typeof setTimeout>;
    }
  >();
  private closed = false;
  private constructor(
    private worker: Worker,
    config: Extract<AudioEncoderConfig, { kind: "onnx" }>,
  ) {
    this.windowSeconds = config.windowSeconds ?? 5;
    this.windowSamples = Math.round(
      (config.sampleRate ?? AUDIO_RATE) * this.windowSeconds,
    );
    this.hopSamples = Math.round(
      (config.sampleRate ?? AUDIO_RATE) * (config.hopSeconds ?? 0.48),
    );
    this.embeddingDimensions = config.embeddingDimensions;
    worker.onmessage = ({ data }: MessageEvent<WorkerResponse>) => {
      const item = this.pending.get(data.id);
      if (!item) return;
      clearTimeout(item.timer);
      this.pending.delete(data.id);
      if (data.error) item.reject(new Error(data.error));
      else item.resolve(data);
    };
    worker.onerror = (event) => {
      event.preventDefault();
      this.fail(new Error("Local ONNX worker unavailable."));
    };
    worker.onmessageerror = () =>
      this.fail(new Error("Local ONNX worker communication failed."));
  }
  static async create(config: Extract<AudioEncoderConfig, { kind: "onnx" }>) {
    // Dedicated local worker prevents slow AST inference from blocking stop/pause.
    const worker = new Worker(
      new URL("./onnx-audio.worker.ts", import.meta.url),
      { type: "module" },
    );
    const encoder = new WorkerOnnxAudioEncoder(worker, config);
    try {
      const result = await encoder.call(
        {
          type: "init",
          config: {
            ...config,
            modelUrl: new URL(config.modelUrl, window.location.origin).href,
          },
        },
        60_000,
      );
      if (
        config.expectedModelSha256 &&
        result.modelSha256 !== config.expectedModelSha256
      )
        throw new Error("ONNX worker checksum mismatch.");
      encoder.modelSha256 = result.modelSha256;
      return encoder;
    } catch (error) {
      encoder.dispose();
      throw error;
    }
  }
  private call(message: object, timeout: number): Promise<WorkerResponse> {
    if (this.closed) return Promise.reject(new Error("ONNX worker closed."));
    const id = ++this.nextId;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(
        () => this.fail(new Error("Local ONNX worker timed out.")),
        timeout,
      );
      this.pending.set(id, { resolve, reject, timer });
      try {
        this.worker.postMessage({ ...message, id });
      } catch (error) {
        this.fail(
          error instanceof Error
            ? error
            : new Error("ONNX worker message failed."),
        );
      }
    });
  }
  private fail(error: Error) {
    this.closed = true;
    this.worker.terminate();
    for (const item of this.pending.values()) {
      clearTimeout(item.timer);
      item.reject(error);
    }
    this.pending.clear();
  }
  async encode(samples: Float32Array) {
    if (samples.length !== this.windowSamples)
      throw new Error("ONNX encoder received an unexpected waveform length.");
    // Do not transfer caller's buffer: local acoustic features also read it.
    const result = await this.call({ type: "encode", samples }, 30_000);
    if (
      !(result.embedding instanceof Float32Array) ||
      result.embedding.length !== this.embeddingDimensions
    )
      throw new Error("ONNX worker returned invalid embedding.");
    return {
      embedding: result.embedding,
      snoreProbability: probabilityFromLogit(Number(result.logit)),
    };
  }
  dispose() {
    if (!this.closed) this.fail(new Error("ONNX worker closed."));
  }
}

export async function createAudioEncoderProvider(
  tfRuntime: typeof import("@tensorflow/tfjs") | null,
  config: AudioEncoderConfig = DEFAULT_AUDIO_ENCODER_CONFIG,
): Promise<AudioEncoderProvider> {
  if (config.kind === "onnx") {
    if (!config.modelUrl.toLowerCase().endsWith(".onnx"))
      throw new Error("ONNX encoder path must end in .onnx.");
    if (
      !Number.isInteger(config.embeddingDimensions) ||
      config.embeddingDimensions < 1 ||
      config.embeddingDimensions > 4_096
    )
      throw new Error(
        "ONNX embedding dimensions must be an integer from 1 to 4096.",
      );
    if (
      config.expectedModelSha256 &&
      (config.executionProvider ?? "wasm") === "wasm" &&
      typeof window !== "undefined"
    ) {
      if (typeof Worker === "undefined")
        throw new Error("Dedicated ONNX worker unsupported.");
      return WorkerOnnxAudioEncoder.create(config);
    }
    return OnnxAudioEncoder.create(config);
  }
  if (config.kind !== "yamnet")
    throw new Error("Unsupported audio encoder provider.");
  if (!tfRuntime)
    throw new Error("TensorFlow runtime is required for the YAMNet encoder.");
  const modelUrl = config.modelUrl ?? "/models/yamnet/model.json";
  const model = await tfRuntime.loadGraphModel(
    new URL(modelUrl, window.location.origin).toString(),
  );
  try {
    return new YamnetAudioEncoder(tfRuntime, model, config);
  } catch (error) {
    model.dispose();
    throw error;
  }
}
