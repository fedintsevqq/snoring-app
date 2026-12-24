export type AudioWindow = {
  samples: Float32Array;
  startSample: number;
};

/** Assemble fixed windows on a stable sample grid and zero-pad only the final uncovered tail. */
export class AudioWindowBuffer {
  private readonly pending: number[] = [];
  private sampleCount = 0;
  private nextStartSample = 0;
  private coveredThroughSample = 0;

  constructor(
    readonly windowSamples: number,
    readonly hopSamples: number,
  ) {
    if (
      !Number.isSafeInteger(windowSamples) ||
      windowSamples <= 0 ||
      !Number.isSafeInteger(hopSamples) ||
      hopSamples <= 0 ||
      hopSamples > windowSamples
    )
      throw new Error(
        "Audio window and hop sizes must be valid sample counts.",
      );
  }

  get receivedSamples() {
    return this.sampleCount;
  }

  push(samples: Float32Array): AudioWindow[] {
    if (!samples.length) return [];
    for (const sample of samples) this.pending.push(sample);
    this.sampleCount += samples.length;

    const windows: AudioWindow[] = [];
    while (this.pending.length >= this.windowSamples) {
      const startSample = this.nextStartSample;
      windows.push({
        samples: Float32Array.from(this.pending.slice(0, this.windowSamples)),
        startSample,
      });
      this.pending.splice(0, this.hopSamples);
      this.nextStartSample += this.hopSamples;
      this.coveredThroughSample = startSample + this.windowSamples;
    }
    return windows;
  }

  flush(): AudioWindow[] {
    if (this.sampleCount === 0 || this.sampleCount <= this.coveredThroughSample)
      return [];
    const samples = new Float32Array(this.windowSamples);
    samples.set(this.pending.slice(0, this.windowSamples));
    const window = { samples, startSample: this.nextStartSample };
    this.pending.length = 0;
    this.coveredThroughSample = this.nextStartSample + this.windowSamples;
    return [window];
  }
}

export function expectedAudioWindowCount(
  sampleCount: number,
  windowSamples: number,
  hopSamples: number,
): number {
  if (
    !Number.isSafeInteger(sampleCount) ||
    sampleCount <= 0 ||
    !Number.isSafeInteger(windowSamples) ||
    windowSamples <= 0 ||
    !Number.isSafeInteger(hopSamples) ||
    hopSamples <= 0 ||
    hopSamples > windowSamples
  )
    return 0;
  return sampleCount <= windowSamples
    ? 1
    : Math.ceil((sampleCount - windowSamples) / hopSamples) + 1;
}
