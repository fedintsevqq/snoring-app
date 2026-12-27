import * as ort from "onnxruntime-web/wasm";
import type { AudioEncoderConfig } from "./audio-encoder";

type Config = Extract<AudioEncoderConfig, { kind: "onnx" }>;
type Request =
  | { id: number; type: "init"; config: Config }
  | { id: number; type: "encode"; samples: Float32Array };
const scope = self as unknown as {
  onmessage: ((event: MessageEvent<Request>) => void) | null;
  postMessage: (value: unknown, transfer?: Transferable[]) => void;
};
type ReadySession = {
  session: ort.InferenceSession;
  config: Config;
  runs: number;
  retired: boolean;
};
let active: ReadySession | undefined;
let generation = 0;
async function release(session: ort.InferenceSession) {
  // Cleanup rejection must not restore a failed or superseded session.
  try {
    await session.release();
  } catch {
    /* Worker termination releases remaining resources. */
  }
}
async function retire(state: ReadySession) {
  state.retired = true;
  if (state.runs === 0) await release(state.session);
}
scope.onmessage = async ({ data }) => {
  try {
    if (data.type === "init") {
      const attempt = ++generation;
      const previous = active;
      active = undefined;
      if (previous) await retire(previous);
      const config = data.config;
      const response = await fetch(config.modelUrl);
      if (!response.ok)
        throw new Error("Local ONNX model could not be loaded.");
      const bytes = await response.arrayBuffer();
      const digest = await crypto.subtle.digest("SHA-256", bytes);
      const modelSha256 = Array.from(new Uint8Array(digest), (x) =>
        x.toString(16).padStart(2, "0"),
      ).join("");
      if (
        config.expectedModelSha256 &&
        modelSha256 !== config.expectedModelSha256
      )
        throw new Error("ONNX model checksum mismatch or unavailable.");
      // Already on a dedicated worker; no nested proxy needed.
      ort.env.wasm.proxy = false;
      ort.env.wasm.numThreads = self.crossOriginIsolated
        ? Math.max(1, Math.min(4, self.navigator.hardwareConcurrency || 1))
        : 1;
      if (attempt !== generation)
        throw new Error("ONNX initialization superseded.");
      const session = await ort.InferenceSession.create(bytes, {
        executionProviders: ["wasm"],
      });
      try {
        if (attempt !== generation)
          throw new Error("ONNX initialization superseded.");
        if (
          !session.inputNames.includes(config.inputName ?? "waveform") ||
          !session.outputNames.includes(config.outputName ?? "embedding") ||
          !session.outputNames.includes(config.logitsOutputName ?? "logits")
        )
          throw new Error(
            "ONNX audio model must expose waveform input plus embedding and logits outputs.",
          );
        active = { session, config, runs: 0, retired: false };
      } catch (error) {
        await release(session);
        throw error;
      }
      scope.postMessage({ id: data.id, modelSha256 });
      return;
    }
    const state = active;
    if (!state) throw new Error("ONNX session unavailable.");
    const { session, config } = state;
    const samples = data.samples;
    const inputName = config.inputName ?? "waveform",
      embeddingName = config.outputName ?? "embedding",
      logitsName = config.logitsOutputName ?? "logits";
    const tensor = new ort.Tensor("float32", samples, [1, samples.length]);
    let outputs: ort.InferenceSession.ReturnType | undefined;
    state.runs++;
    try {
      outputs = await session.run({ [inputName]: tensor }, [
        embeddingName,
        logitsName,
      ]);
      const embedding = outputs[embeddingName],
        logits = outputs[logitsName];
      if (
        !embedding ||
        embedding.dims.length !== 2 ||
        embedding.dims[0] !== 1 ||
        embedding.dims[1] !== config.embeddingDimensions ||
        embedding.data.length !== config.embeddingDimensions ||
        !logits ||
        logits.dims.length !== 1 ||
        logits.dims[0] !== 1 ||
        logits.data.length !== 1
      )
        throw new Error(
          "ONNX encoder returned outputs with unexpected shapes.",
        );
      const result = Float32Array.from(embedding.data as Float32Array);
      scope.postMessage(
        { id: data.id, embedding: result, logit: Number(logits.data[0]) },
        [result.buffer],
      );
    } finally {
      try {
        tensor.dispose();
        if (outputs)
          for (const output of Object.values(outputs)) output.dispose();
      } finally {
        state.runs--;
        if (state.retired && state.runs === 0) await release(session);
      }
    }
  } catch (error) {
    scope.postMessage({
      id: data.id,
      error:
        error instanceof Error ? error.message : "Local ONNX worker error.",
    });
  }
};
