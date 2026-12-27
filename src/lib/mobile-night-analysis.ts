import type {
  SnoreEvent,
  RespiratoryAcousticEvent,
  SnoreReviewCandidate,
  SnoreAnalysisStatus,
  SoundSample,
} from "./recordings";
import {
  AstSnoreHysteresisTracker,
  SnoreEventTracker,
  RespiratoryPatternTracker,
  SecondRms,
  DEFAULT_SNORE_DETECTION_CONFIG,
  YAMNET_RATE,
  YAMNET_SCORE_THRESHOLD,
  loadSnoreBackend,
  resolveActiveSnoreThreshold,
  scoreSnoreEmbedding,
  isValidModelScore,
  type LoadedAudioHeads,
  type SnoreGateMode,
} from "./snore-detection";
import {
  BreathingCycleGate,
  type BreathingCycleConfig,
} from "./breathing-cycle-gate";
import type { AudioEncoderProvider } from "./audio-encoder";
import {
  applyPersonalLayer,
  getPersonalLayer,
  PERSONAL_MAX_SCORE,
  PERSONAL_MIN_SCORE,
  supportsPersonalizationEmbeddingDimensions,
  type PersonalLayer,
} from "./personalization";
import {
  isExactRhythmBase,
  dbfs,
  loadRhythm,
  RhythmRolling,
  RHYTHM_THRESHOLD,
  type RhythmProvider,
} from "./rhythm-detection";

type Backend = {
  encoder: AudioEncoderProvider;
  headArtifact: LoadedAudioHeads;
};
export type MobileNightAnalysisOptions = {
  bedroomMode?: "solo" | "partner";
  expectedDurationSeconds?: number;
  threshold?: number;
  mode?: SnoreGateMode;
  breathingCycle?: Partial<BreathingCycleConfig>;
  signal?: AbortSignal;
  onProgress?: (coverage: number) => void;
  /** Dependency injection for deterministic offline tests. Default loads packaged models. */
  loadBackend?: () => Promise<Backend>;
  makeId?: () => string;
};
export type MobileNightAnalysis = {
  snoreEvents: SnoreEvent[];
  respiratoryAcousticEvents: RespiratoryAcousticEvent[];
  snoreReviewCandidates: SnoreReviewCandidate[];
  cardioRms: number[];
  samples: SoundSample[];
  modelVersion?: string;
  rhythmModelAvailable: boolean;
  coverage: number;
  status: SnoreAnalysisStatus;
};
const resultEmpty = (): MobileNightAnalysis => ({
  snoreEvents: [],
  respiratoryAcousticEvents: [],
  snoreReviewCandidates: [],
  cardioRms: [],
  samples: [],
  rhythmModelAvailable: false,
  coverage: 0,
  status: "unavailable",
});
function windowCount(samples: number, window: number, hop: number) {
  return samples < window ? 0 : Math.floor((samples - window) / hop) + 1;
}
function upsert<T extends { id: string }>(map: Map<string, T>, item: T) {
  map.set(item.id, item);
}

/** Analyze raw little-endian PCM16 mono/16kHz after native recording; no WAV header.
 * Pulls the next bounded native chunk only when current inference completes.
 * Holds one overlapping detector window and a fixed 4096-sample conversion block,
 * rather than decoding the whole night. No DB writes or remote audio upload.
 */
export async function analyzeMobileNight(
  chunks: AsyncIterable<Uint8Array>,
  options: MobileNightAnalysisOptions = {},
): Promise<MobileNightAnalysis> {
  const empty = resultEmpty();
  if (options.signal?.aborted) return { ...empty, status: "incomplete" };
  const threshold = options.threshold ?? YAMNET_SCORE_THRESHOLD;
  if (!isValidModelScore(threshold))
    throw new Error("Invalid snore threshold.");
  if (
    options.expectedDurationSeconds !== undefined &&
    (!Number.isFinite(options.expectedDurationSeconds) ||
      options.expectedDurationSeconds < 0)
  )
    throw new Error("Invalid expected duration.");
  let backend: Backend;
  try {
    backend = await (
      options.loadBackend ??
      (() => loadSnoreBackend({ bedroomMode: options.bedroomMode }))
    )();
  } catch {
    return empty;
  }
  const { encoder, headArtifact } = backend;
  const { windowSamples: window, hopSamples: hop } = encoder;
  if (
    !Number.isSafeInteger(window) ||
    !Number.isSafeInteger(hop) ||
    window < 1 ||
    window > 80000 ||
    hop < 1 ||
    hop > window ||
    headArtifact.embeddingDimensions !== encoder.embeddingDimensions
  ) {
    encoder.dispose();
    return empty;
  }
  const exactBase = isExactRhythmBase(
    encoder,
    headArtifact.modelVersion,
    headArtifact.scoreSource,
    headArtifact.exactV62 === true,
  );
  // A noncanonical AST cannot be treated as the verified v6.2 in mobile.
  if (encoder.kind === "onnx" && !exactBase) {
    encoder.dispose();
    return empty;
  }
  let rhythm: RhythmProvider | null = null;
  let rolling: RhythmRolling | null = null;
  let rhythmEvent: RespiratoryAcousticEvent | undefined;
  const eventMap = new Map<string, SnoreEvent>(),
    respMap = new Map<string, RespiratoryAcousticEvent>(),
    reviews = new Map<string, SnoreReviewCandidate>();
  const onEvent = (event: SnoreEvent) => upsert(eventMap, event);
  const onResp = (event: RespiratoryAcousticEvent) => upsert(respMap, event);
  const id = options.makeId ?? (() => crypto.randomUUID());
  let personal: PersonalLayer | null = null;
  try {
    personal = await getPersonalLayer();
  } catch {
    /* optional local adaptation */
  }
  if (personal && personal.dimensions !== encoder.embeddingDimensions)
    personal = null;
  const active = resolveActiveSnoreThreshold(
    threshold,
    headArtifact.threshold ?? headArtifact.snore?.threshold,
    personal?.threshold,
  );
  const capturePartner = exactBase && options.bedroomMode === "partner";
  const tracker =
    encoder.kind === "onnx"
      ? new AstSnoreHysteresisTracker(
          onEvent,
          active,
          encoder.windowSeconds,
          id,
          headArtifact.modelVersion,
          capturePartner,
        )
      : (options.mode ?? DEFAULT_SNORE_DETECTION_CONFIG.mode) === "single-clip"
        ? new SnoreEventTracker(onEvent, active, id, headArtifact.modelVersion)
        : new BreathingCycleGate(
            onEvent,
            {
              ...DEFAULT_SNORE_DETECTION_CONFIG.breathingCycle,
              ...options.breathingCycle,
              threshold: options.breathingCycle?.threshold ?? active,
              windowSeconds: encoder.windowSeconds,
            },
            id,
            headArtifact.modelVersion,
          );
  const respiratoryTracker = headArtifact.respiratoryAcousticPattern
    ? new RespiratoryPatternTracker(
        onResp,
        headArtifact.respiratoryAcousticPattern.threshold ?? 0.5,
        headArtifact.modelVersion,
      )
    : null;
  const buffer = new Float32Array(window),
    block = new Float32Array(4096);
  let length = 0,
    blockLen = 0,
    startSample = 0,
    samples = 0,
    completed = 0,
    carry = -1,
    failed = false;
  const rms = new SecondRms();
  const expectedSamples = Math.floor(
    (options.expectedDurationSeconds ?? 0) * YAMNET_RATE,
  );
  const expected = windowCount(expectedSamples, window, hop);
  const notify = (coverage: number) => {
    try {
      options.onProgress?.(coverage);
    } catch {
      /* optional */
    }
  };
  const scoreWindow = async () => {
    const audio = buffer.slice();
    const encoded = await encoder.encode(audio);
    const emb = encoded.embedding;
    // The exported approved linear head, when present, must actually score the
    // embedding; built-in AudioSet snoring probability is only the fallback.
    const factory =
      headArtifact.scoreSource === "linear-head" && headArtifact.snore
        ? scoreSnoreEmbedding(emb, headArtifact.snore)
        : (encoded.snoreProbability ?? Number.NaN);
    if (!isValidModelScore(factory))
      throw new Error("Invalid local snore score.");
    const start = startSample / YAMNET_RATE;
    if (
      supportsPersonalizationEmbeddingDimensions(emb.length) &&
      factory >= PERSONAL_MIN_SCORE &&
      factory <= PERSONAL_MAX_SCORE
    ) {
      // Bound embedding retention on memory-constrained phones.
      if (reviews.size >= 100) {
        const oldest = reviews.keys().next().value;
        if (oldest !== undefined) reviews.delete(oldest);
      }
      upsert(reviews, {
        id: "review-" + startSample,
        startSecond: start,
        endSecond: (startSample + window) / YAMNET_RATE,
        score: factory,
        model: headArtifact.modelVersion,
        personalizationEmbedding: Array.from(emb),
      });
    }
    const score = applyPersonalLayer(factory, emb, personal);
    if (tracker instanceof AstSnoreHysteresisTracker)
      tracker.add(
        score,
        start,
        emb,
        capturePartner ? dbfs(audio) : undefined,
        audio,
      );
    else tracker.add(score, start);
    if (respiratoryTracker && headArtifact.respiratoryAcousticPattern)
      respiratoryTracker.add(
        scoreSnoreEmbedding(emb, headArtifact.respiratoryAcousticPattern),
        start,
      );
    if (rhythm && rolling) {
      try {
        const f = rolling.add(startSample, audio, emb, factory);
        if (f) {
          const probability = await rhythm.score(f);
          if (probability >= RHYTHM_THRESHOLD) {
            const end = start + 5;
            rhythmEvent =
              rhythmEvent && rhythmEvent.endSecond === start
                ? {
                    ...rhythmEvent,
                    endSecond: end,
                    score: Math.max(rhythmEvent.score, probability),
                  }
                : {
                    id: id(),
                    kind: "rhythm-cycle",
                    startSecond: start - 55,
                    endSecond: end,
                    score: probability,
                    model: "v7.2-rhythm",
                  };
            onResp({ ...rhythmEvent });
          } else rhythmEvent = undefined;
        }
      } catch {
        rolling.reset();
        rhythmEvent = undefined;
        try {
          rhythm.dispose();
        } catch {
          /* optional */
        }
        rhythm = null;
      }
    }
    completed++;
    if (expected > 0) notify(Math.min(1, completed / expected));
  };
  const append = async (value: number) => {
    const x = (value >= 32768 ? value - 65536 : value) / 32768;
    buffer[length++] = x;
    block[blockLen++] = x;
    samples++;
    if (blockLen === block.length) {
      rms.add(block);
      blockLen = 0;
    }
    if (length === window) {
      await scoreWindow();
      buffer.copyWithin(0, hop, window);
      length = window - hop;
      startSample += hop;
    }
  };
  try {
    if (exactBase && typeof globalThis.window !== "undefined") {
      rhythm = await loadRhythm(globalThis.window.location.origin);
      rolling = rhythm ? new RhythmRolling() : null;
    }
    for await (const chunk of chunks) {
      if (options.signal?.aborted) {
        failed = true;
        break;
      }
      if (!(chunk instanceof Uint8Array))
        throw new Error("PCM chunk must contain bytes.");
      let i = 0;
      if (carry >= 0 && chunk.length) {
        await append(carry | (chunk[0] << 8));
        carry = -1;
        i = 1;
      }
      // Fast path: no per-sample await. Only inference and cancellation yield.
      for (; i + 1 < chunk.length; i += 2) {
        if (options.signal?.aborted) {
          failed = true;
          break;
        }
        const value = chunk[i] | (chunk[i + 1] << 8),
          x = (value >= 32768 ? value - 65536 : value) / 32768;
        buffer[length++] = x;
        block[blockLen++] = x;
        samples++;
        if (blockLen === block.length) {
          rms.add(block);
          blockLen = 0;
        }
        if (length === window) {
          await scoreWindow();
          buffer.copyWithin(0, hop, window);
          length = window - hop;
          startSample += hop;
        }
      }
      if (failed) break;
      if (i < chunk.length) carry = chunk[i];
    }
    if (carry >= 0) failed = true; // truncated final PCM sample
    if (options.signal?.aborted) failed = true;
  } catch {
    failed = true;
  } finally {
    if (blockLen) rms.add(block.subarray(0, blockLen));
    tracker.flush();
    respiratoryTracker?.flush();
    try {
      rhythm?.dispose();
    } catch {
      /* optional */
    }
    try {
      encoder.dispose();
    } catch {
      /* optional */
    }
  }
  const total = Math.max(expected, windowCount(samples, window, hop));
  const coverage = total ? Math.min(1, completed / total) : 0;
  notify(coverage);
  const sort = <T extends { startSecond: number }>(x: Iterable<T>) =>
    Array.from(x).sort((a, b) => a.startSecond - b.startSecond);
  return {
    snoreEvents: sort(eventMap.values()),
    respiratoryAcousticEvents: sort(respMap.values()),
    snoreReviewCandidates: sort(reviews.values()),
    cardioRms: rms.values,
    samples: rms.values.map((value, index) => ({
      second: index,
      rms: value,
      peak: rms.peaks[index],
    })),
    modelVersion: headArtifact.modelVersion,
    rhythmModelAvailable: rhythm !== null,
    coverage,
    status:
      !failed && total > 0 && completed === total ? "ready" : "incomplete",
  };
}
