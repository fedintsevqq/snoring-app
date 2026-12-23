import type { AudioEncoderConfig, AudioEncoderProvider } from "./audio-encoder";
import { createAudioEncoderProvider } from "./audio-encoder";

type InitMessage = { type: "init"; config: AudioEncoderConfig };
type InferMessage = {
  type: "infer";
  id: number;
  samples: Float32Array;
};
type RequestMessage = InitMessage | InferMessage;

let encoder: AudioEncoderProvider | null = null;
const workerScope = globalThis as unknown as {
  addEventListener: (type: string, listener: EventListener) => void;
  postMessage: (message: unknown, transfer?: Transferable[]) => void;
};

workerScope.addEventListener("message", ((event: Event) => {
  const message = (event as MessageEvent<RequestMessage>).data;
  if (message.type === "init") {
    void (async () => {
      try {
        let tf: typeof import("@tensorflow/tfjs") | null = null;
        if (message.config.kind === "yamnet") {
          tf = await import("@tensorflow/tfjs");
          await tf.ready();
        }
        encoder = await createAudioEncoderProvider(tf, message.config);
        workerScope.postMessage({
          type: "ready",
          windowSeconds: encoder.windowSeconds,
          windowSamples: encoder.windowSamples,
          hopSamples: encoder.hopSamples,
          embeddingDimensions: encoder.embeddingDimensions,
        });
      } catch (error) {
        workerScope.postMessage({
          type: "error",
          id: null,
          message:
            error instanceof Error
              ? error.message
              : "Не удалось подготовить локальную модель.",
        });
      }
    })();
    return;
  }

  if (message.type === "infer") {
    void (async () => {
      try {
        if (!encoder) throw new Error("Локальная модель ещё не готова.");
        const encoded = await encoder.encode(message.samples);
        const embedding = new Float32Array(encoded.embedding);
        workerScope.postMessage(
          {
            type: "result",
            id: message.id,
            embedding,
            snoreProbability: encoded.snoreProbability,
          },
          [embedding.buffer],
        );
      } catch (error) {
        workerScope.postMessage({
          type: "error",
          id: message.id,
          message:
            error instanceof Error
              ? error.message
              : "Ошибка локального анализа звука.",
        });
      }
    })();
  }
}) as EventListener);

workerScope.addEventListener("close", (() => {
  encoder?.dispose();
  encoder = null;
}) as EventListener);
