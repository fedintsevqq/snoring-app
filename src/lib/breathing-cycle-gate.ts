import type { SnoreEvent } from "./recordings";

const WINDOW_SECONDS = 0.975;
const validProbability = (score: number) =>
  Number.isFinite(score) && score >= 0 && score <= 1;

export type BreathingCycleConfig = {
  threshold: number;
  smoothingWindows: number;
  windowSeconds: number;
  minPeaks: number;
  minIntervalSeconds: number;
  maxIntervalSeconds: number;
  analysisWindowSeconds: number;
  burstQuietSeconds: number;
};

export const DEFAULT_BREATHING_CYCLE_CONFIG: Readonly<BreathingCycleConfig> = {
  threshold: 0.84,
  smoothingWindows: 3,
  windowSeconds: WINDOW_SECONDS,
  minPeaks: 2,
  minIntervalSeconds: 1.8,
  maxIntervalSeconds: 6.5,
  analysisWindowSeconds: 12,
  burstQuietSeconds: 0.48,
};

type Burst = {
  start: number;
  lastAbove: number;
  peakTime: number;
  peakScore: number;
};
type Peak = { time: number; score: number };

/**
 * Live-recording post-filter. Scores are smoothed, grouped into acoustic bursts,
 * and emitted only after at least two bursts with 1.8–6.5 s spacing are observed. This is an
 * acoustic-event heuristic, not a physiological breathing or apnea detector.
 */
export class BreathingCycleGate {
  private readonly config: BreathingCycleConfig;
  private ema = 0;
  private hasEma = false;
  private readonly alpha: number;
  private burst: Burst | null = null;
  private peaks: Peak[] = [];
  private active: SnoreEvent | null = null;
  private lastEmittedEnd = -1;
  private lastConfirmedPeak = -Infinity;
  private lastInputTime = -Infinity;

  constructor(
    private readonly onEvent: (event: SnoreEvent) => void,
    config: Partial<BreathingCycleConfig> = {},
    private readonly makeId: () => string = () => crypto.randomUUID(),
    private readonly modelVersion = "approved-snore-head-v4",
  ) {
    this.config = { ...DEFAULT_BREATHING_CYCLE_CONFIG, ...config };
    const c = this.config;
    if (
      !validProbability(c.threshold) ||
      !Number.isInteger(c.smoothingWindows) ||
      c.smoothingWindows < 1 ||
      c.smoothingWindows > 9 ||
      !(c.windowSeconds > 0) ||
      !Number.isInteger(c.minPeaks) ||
      c.minPeaks < 2 ||
      c.minPeaks > 8 ||
      !(c.minIntervalSeconds > 0) ||
      !(c.maxIntervalSeconds >= c.minIntervalSeconds) ||
      !(c.analysisWindowSeconds >= c.maxIntervalSeconds) ||
      !(c.burstQuietSeconds > 0)
    )
      throw new Error("Invalid breathing-cycle gate configuration.");
    this.alpha = 2 / (c.smoothingWindows + 1);
  }

  add(score: number, startSecond: number): void {
    if (
      !validProbability(score) ||
      !Number.isFinite(startSecond) ||
      startSecond < 0 ||
      startSecond < this.lastInputTime
    )
      return;
    this.lastInputTime = startSecond;
    this.ema = this.hasEma
      ? this.alpha * score + (1 - this.alpha) * this.ema
      : score;
    this.hasEma = true;
    const time = startSecond + this.config.windowSeconds / 2;

    if (this.ema >= this.config.threshold) {
      if (
        !this.burst ||
        time - this.burst.lastAbove > this.config.burstQuietSeconds + 1e-9
      ) {
        if (this.burst) this.finishBurst();
        this.burst = {
          start: time,
          lastAbove: time,
          peakTime: time,
          peakScore: this.ema,
        };
      } else {
        this.burst.lastAbove = time;
        if (this.ema > this.burst.peakScore) {
          this.burst.peakScore = this.ema;
          this.burst.peakTime = time;
        }
      }
    } else if (
      this.burst &&
      time - this.burst.lastAbove > this.config.burstQuietSeconds + 1e-9
    ) {
      this.finishBurst();
    }

    if (
      this.active &&
      time - this.lastConfirmedPeak > this.config.maxIntervalSeconds
    )
      this.finishEvent();
  }

  flush(): void {
    if (this.burst) this.finishBurst();
    this.finishEvent();
    this.peaks = [];
    this.ema = 0;
    this.hasEma = false;
  }

  private finishBurst(): void {
    const burst = this.burst;
    this.burst = null;
    if (!burst) return;
    this.peaks.push({ time: burst.peakTime, score: burst.peakScore });
    const earliest = burst.peakTime - this.config.analysisWindowSeconds;
    this.peaks = this.peaks.filter((peak) => peak.time >= earliest);

    const rhythm = this.peaks.slice(-this.config.minPeaks);
    if (rhythm.length < this.config.minPeaks) return;
    if (
      rhythm[rhythm.length - 1].time - rhythm[0].time >
      this.config.analysisWindowSeconds
    )
      return;
    const regular = rhythm.slice(1).every((peak, index) => {
      const interval = peak.time - rhythm[index].time;
      return (
        interval >= this.config.minIntervalSeconds &&
        interval <= this.config.maxIntervalSeconds
      );
    });
    if (!regular) return;

    const first = rhythm[0];
    const last = rhythm[rhythm.length - 1];
    if (
      !this.active ||
      first.time > this.active.endSecond + this.config.maxIntervalSeconds
    ) {
      if (this.active) this.finishEvent();
      this.active = {
        id: this.makeId(),
        startSecond: Math.max(0, first.time - this.config.windowSeconds / 2),
        endSecond: last.time + this.config.windowSeconds / 2,
        score: Math.max(...rhythm.map((peak) => peak.score)),
        model: this.modelVersion,
      };
    } else {
      this.active.endSecond = last.time + this.config.windowSeconds / 2;
      this.active.score = Math.max(
        this.active.score,
        ...rhythm.map((peak) => peak.score),
      );
    }
    this.lastConfirmedPeak = last.time;
    if (this.active.endSecond !== this.lastEmittedEnd) {
      this.lastEmittedEnd = this.active.endSecond;
      this.onEvent({ ...this.active });
    }
  }

  private finishEvent(): void {
    if (this.active && this.active.endSecond !== this.lastEmittedEnd) {
      this.lastEmittedEnd = this.active.endSecond;
      this.onEvent({ ...this.active });
    }
    this.active = null;
    this.lastEmittedEnd = -1;
    this.lastConfirmedPeak = -Infinity;
  }
}
