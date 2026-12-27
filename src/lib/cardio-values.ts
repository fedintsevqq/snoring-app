export type CardioAcoustics = {
  jitterPct: number | null;
  shimmerPct: number | null;
  mfcc: number[];
  tiltDb: number;
  hnrDb: number | null;
};

export function isCardioAcoustics(value: unknown): value is CardioAcoustics {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const a = value as CardioAcoustics;
  return (
    [a.jitterPct, a.shimmerPct].every(
      (x) => x === null || (Number.isFinite(x) && x >= 0 && x <= 200),
    ) &&
    Array.isArray(a.mfcc) &&
    a.mfcc.length === 13 &&
    Array.from(a.mfcc).every((x) => Number.isFinite(x) && Math.abs(x) < 1000) &&
    Number.isFinite(a.tiltDb) &&
    Math.abs(a.tiltDb) <= 200 &&
    (a.hnrDb === null || (Number.isFinite(a.hnrDb) && Math.abs(a.hnrDb) <= 100))
  );
}
