// Optional, experimental acoustic sequence model. Not a clinical classifier.
export const RHYTHM_THRESHOLD = 0.9932634830474854;
export const RHYTHM_MODEL = "/models/snore-rhythm-v7.2.onnx";
export const V62_SHA256 =
  "5ac2c04d5d3fecbaf4a38da9556f54ed7fa3d7df13d31a4d2946e0ea53d1e77c";
export const RHYTHM_SHA256 =
  "c963611208d0274fb91423930f20463ff76acc708923e5cc4246dac0fba56043";
const N = 80000;
const DIM = 772;
const FFT_N = 262144;

export function dbfs(samples: ArrayLike<number>): number {
  let total = 0;
  for (let i = 0; i < samples.length; i++) total += samples[i] * samples[i];
  return 20 * Math.log10(Math.max(1e-8, Math.sqrt(total / samples.length)));
}
export function normalizedEmbedding(
  samples: ArrayLike<number>,
): number[] | undefined {
  if (samples.length !== 768) return;
  let norm = 0;
  for (let i = 0; i < samples.length; i++) {
    if (!Number.isFinite(samples[i])) return;
    norm += samples[i] * samples[i];
  }
  if (!(norm > 0)) return;
  return Array.from(samples, (x) => x / Math.sqrt(norm));
}
export function median(values: readonly number[]): number {
  const x = [...values].sort((a, b) => a - b);
  const mid = Math.floor(x.length / 2);
  return x.length % 2 ? x[mid] : (x[mid - 1] + x[mid]) / 2;
}
export function isExactRhythmBase(
  encoder: {
    kind: string;
    embeddingDimensions: number;
    windowSamples: number;
    hopSamples: number;
    modelSha256?: string;
  },
  version: string,
  scoreSource: string,
  exactVersion: boolean,
): boolean {
  return (
    exactVersion &&
    version === "v6.2" &&
    scoreSource === "onnx-logits" &&
    encoder.kind === "onnx" &&
    encoder.embeddingDimensions === 768 &&
    encoder.windowSamples === N &&
    encoder.hopSamples === N &&
    encoder.modelSha256 === V62_SHA256
  );
}
export async function sha256Buffer(data: ArrayBuffer): Promise<string> {
  const hash = await crypto.subtle.digest("SHA-256", data);
  return Array.from(new Uint8Array(hash), (x) =>
    x.toString(16).padStart(2, "0"),
  ).join("");
}
function fft(r: Float64Array, i: Float64Array, inverse = false): void {
  const n = r.length;
  for (let a = 1, b = 0; a < n; a++) {
    let bit = n >> 1;
    for (; b & bit; bit >>= 1) b ^= bit;
    b ^= bit;
    if (a < b) {
      [r[a], r[b]] = [r[b], r[a]];
      [i[a], i[b]] = [i[b], i[a]];
    }
  }
  for (let len = 2; len <= n; len *= 2) {
    const angle = ((inverse ? 2 : -2) * Math.PI) / len,
      c = Math.cos(angle),
      s = Math.sin(angle);
    for (let start = 0; start < n; start += len) {
      let wr = 1,
        wi = 0;
      for (let j = 0; j < len / 2; j++) {
        const a = start + j,
          b = a + len / 2,
          br = r[b] * wr - i[b] * wi,
          bi = r[b] * wi + i[b] * wr;
        r[b] = r[a] - br;
        i[b] = i[a] - bi;
        r[a] += br;
        i[a] += bi;
        const old = wr;
        wr = wr * c - wi * s;
        wi = old * s + wi * c;
      }
    }
  }
  if (inverse)
    for (let k = 0; k < n; k++) {
      r[k] /= n;
      i[k] /= n;
    }
}
let kernel:
  | {
      r: Float64Array;
      i: Float64Array;
      c: Float64Array;
      s: Float64Array;
      hann: Float64Array;
    }
  | undefined;
function getKernel() {
  if (kernel) return kernel;
  const r = new Float64Array(FFT_N),
    i = new Float64Array(FFT_N),
    c = new Float64Array(N),
    s = new Float64Array(N),
    hann = new Float64Array(N);
  for (let k = 0; k < N; k++) {
    const a = (Math.PI * ((k * k) % (2 * N))) / N;
    c[k] = Math.cos(a);
    s[k] = Math.sin(a);
    hann[k] = 0.5 - 0.5 * Math.cos((2 * Math.PI * k) / (N - 1));
    r[k] = c[k];
    i[k] = s[k];
    if (k) {
      r[FFT_N - k] = c[k];
      i[FFT_N - k] = s[k];
    }
  }
  fft(r, i);
  kernel = { r, i, c, s, hann };
  return kernel;
}
// Bluestein exact-length DFT: unlike zero padding, matches 0.2 Hz bins in NumPy.
export function highLowEnergyRatio(wave: Float32Array): number {
  if (wave.length !== N)
    throw new Error("Rhythm requires 5-second 16 kHz windows");
  if (wave.every((sample) => sample === 0)) return 0;
  const k = getKernel(),
    r = new Float64Array(FFT_N),
    i = new Float64Array(FFT_N);
  for (let n = 0; n < N; n++) {
    const a = wave[n] * k.hann[n];
    r[n] = a * k.c[n];
    i[n] = -a * k.s[n];
  }
  fft(r, i);
  for (let n = 0; n < FFT_N; n++) {
    const a = r[n],
      b = i[n];
    r[n] = a * k.r[n] - b * k.i[n];
    i[n] = a * k.i[n] + b * k.r[n];
  }
  fft(r, i, true);
  let low = 0,
    high = 0;
  // Unit chirp rotation does not change power.
  for (let n = 400; n < 2500; n++) low += r[n] ** 2 + i[n] ** 2;
  for (let n = 5000; n < 20000; n++) high += r[n] ** 2 + i[n] ** 2;
  return Math.min(1000, Math.max(0, high / Math.max(low, 1e-8)));
}
type WindowFeatures = {
  embedding: Float32Array;
  probability: number;
  envelope: Float64Array;
  rms: number;
  ratio: number;
};
function summarize(
  wave: Float32Array,
  embedding: Float32Array,
  probability: number,
): WindowFeatures {
  const envelope = new Float64Array(100);
  let energy = 0;
  for (let i = 0; i < 100; i++) {
    let sum = 0;
    for (let j = 0; j < 800; j++) sum += wave[i * 800 + j] ** 2;
    envelope[i] = Math.sqrt(sum / 800);
    energy += sum;
  }
  return {
    embedding: embedding.slice(),
    probability,
    envelope,
    rms: Math.sqrt(energy / N),
    ratio: highLowEnergyRatio(wave),
  };
}
function percentile90(x: number[]): number {
  x.sort((a, b) => a - b);
  const q = (x.length - 1) * 0.9,
    lo = Math.floor(q);
  return x[lo] + (x[Math.ceil(q)] - x[lo]) * (q - lo);
}
function input(windows: readonly WindowFeatures[]): Float32Array {
  if (windows.length !== 12) throw new Error("Rhythm expects 12 windows");
  const out = new Float32Array(12 * DIM),
    past: number[] = [];
  for (let t = 0; t < 12; t++) {
    const w = windows[t],
      offset = t * DIM;
    out.set(w.embedding, offset);
    out[offset + 768] = w.probability;
    let silence = 0,
      delta = 0;
    if (t) {
      const cutoff = Math.max(1e-4, 0.1 * percentile90([...past]));
      let n = past.length - 1;
      while (n >= 0 && past[n] <= cutoff) n--;
      silence = (past.length - 1 - n) * 0.05;
      delta = Math.max(
        -60,
        Math.min(
          60,
          20 *
            Math.log10(
              Math.max(w.rms, 1e-8) / Math.max(windows[t - 1].rms, 1e-8),
            ),
        ),
      );
    }
    out[offset + 769] = silence;
    out[offset + 770] = delta;
    out[offset + 771] = w.ratio;
    past.push(...w.envelope);
  }
  return out;
}
export class RhythmRolling {
  private windows: WindowFeatures[] = [];
  private last: number | undefined;
  reset() {
    this.windows = [];
    this.last = undefined;
  }
  add(
    startSample: number,
    wave: Float32Array,
    embedding: Float32Array,
    probability: number,
  ): Float32Array | undefined {
    if (
      !Number.isSafeInteger(startSample) ||
      startSample < 0 ||
      wave.length !== N ||
      embedding.length !== 768 ||
      !wave.every(Number.isFinite) ||
      !embedding.every(Number.isFinite) ||
      !Number.isFinite(probability) ||
      probability < 0 ||
      probability > 1
    ) {
      this.reset();
      return;
    }
    if (this.last !== undefined && startSample !== this.last + N) this.reset();
    this.last = startSample;
    this.windows.push(summarize(wave, embedding, probability));
    if (this.windows.length > 12) this.windows.shift();
    if (this.windows.length === 12) return input(this.windows);
  }
}
export type RhythmProvider = {
  score: (features: Float32Array) => Promise<number>;
  dispose: () => void;
};
export async function probeRhythm(
  origin: string,
  request: typeof fetch = fetch,
): Promise<boolean> {
  try {
    const response = await request(new URL(RHYTHM_MODEL, origin), {
      method: "HEAD",
    });
    return response.ok;
  } catch {
    return false;
  }
}
export async function loadRhythm(
  origin: string,
  request: typeof fetch = fetch,
  includedAtBuild = process.env.NEXT_PUBLIC_SNORE_RHYTHM_V72_PRESENT !== "0",
): Promise<RhythmProvider | null> {
  if (!includedAtBuild) return null;
  try {
    if (!(await probeRhythm(origin, request))) return null;
    const response = await request(new URL(RHYTHM_MODEL, origin));
    if (!response.ok) return null;
    const bytes = await response.arrayBuffer();
    if ((await sha256Buffer(bytes)) !== RHYTHM_SHA256) return null;
    const ort = await import("onnxruntime-web");
    const session = await ort.InferenceSession.create(bytes, {
      executionProviders: ["wasm"],
    });
    if (
      !session.inputNames.includes("features") ||
      !session.outputNames.includes("probability")
    ) {
      await session.release();
      return null;
    }
    return {
      async score(features) {
        if (features.length !== 12 * DIM || !features.every(Number.isFinite))
          throw new Error("Invalid rhythm features");
        const tensor = new ort.Tensor("float32", features, [1, 12, DIM]);
        try {
          const out = await session.run({ features: tensor }, ["probability"]);
          try {
            // The pinned v7.2 model emits one probability with shape [1, 1].
            const probability = out.probability;
            if (
              !probability ||
              probability.dims.length !== 2 ||
              probability.dims[0] !== 1 ||
              probability.dims[1] !== 1 ||
              probability.data.length !== 1
            )
              throw new Error("Invalid rhythm probability shape");
            const p = probability.data[0];
            if (typeof p !== "number" || !Number.isFinite(p) || p < 0 || p > 1)
              throw new Error("Invalid rhythm probability");
            return p;
          } finally {
            // Reject malformed outputs without leaking any returned tensors.
            for (const result of new Set(Object.values(out))) result.dispose();
          }
        } finally {
          tensor.dispose();
        }
      },
      dispose() {
        void session.release();
      },
    };
  } catch {
    return null;
  }
}
