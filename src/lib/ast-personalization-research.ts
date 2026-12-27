/**
 * Isolated acoustic review experiment, deliberately NOT imported by the detector.
 * No storage, network, automatic labeling, threshold update or clinical output.
 */
export const AST_PERSONALIZATION_MODEL = Object.freeze({
  version: "v6.2",
  encoderSha256:
    "5ac2c04d5d3fecbaf4a38da9556f54ed7fa3d7df13d31a4d2946e0ea53d1e77c",
  headSha256:
    "47aeb0c175efd192342cac9f7997012bd2e8ba3b99b9d0233baaaf0064b68427",
  dimensions: 768,
  feature: "embedding",
  windowSeconds: 5,
  sampleRate: 16_000,
  factoryThreshold: 0.84,
});
type Model = {
  [
    K in keyof typeof AST_PERSONALIZATION_MODEL
  ]: (typeof AST_PERSONALIZATION_MODEL)[K] extends number ? number : string;
};
type Consent = {
  personId: string;
  consentId: string;
  purpose: "acoustic-snore-review";
  confirmed: boolean;
  solo: boolean;
};
type Label = "sounds_like_snore" | "other_sound";
type Split = "fit" | "calibration" | "verification";
export type AstReviewExample = Consent & {
  model: Model;
  id: string;
  recordingId: string;
  /** Original capture lineage shared by copies, retimings and derived windows. */
  recordingGroupId: string;
  split: Split;
  label: Label;
  factoryScore: number;
  embedding: number[];
};
type Checked = AstReviewExample & { unit: number[] };
type Confusion = {
  truePositive: number;
  falsePositive: number;
  trueNegative: number;
  falseNegative: number;
};
type Metrics = {
  baseline: Confusion;
  candidate: Confusion;
  suggestedPositive: number;
  suggestedNegative: number;
  correctPositiveSuggestions: number;
  correctNegativeSuggestions: number;
  wrongSuggestions: number;
  regressions: number;
  recordings: number;
  examples: number;
};
type Result = {
  state:
    | "invalid"
    | "insufficient"
    | "failed-calibration"
    | "failed-verification"
    | "verified-research-only";
  enabled: false;
  margin?: number;
  calibration?: Metrics;
  verification?: Metrics;
};
const dimensions = AST_PERSONALIZATION_MODEL.dimensions;
const threshold = AST_PERSONALIZATION_MODEL.factoryThreshold;
const splits: readonly Split[] = ["fit", "calibration", "verification"];
const labels: readonly Label[] = ["sounds_like_snore", "other_sound"];
const identifier = (v: unknown): v is string =>
  typeof v === "string" && /^[A-Za-z0-9._:-]{1,128}$/.test(v);
function validConsent(value: Consent) {
  return (
    !!value &&
    identifier(value.personId) &&
    identifier(value.consentId) &&
    value.purpose === "acoustic-snore-review" &&
    value.confirmed === true &&
    value.solo === true
  );
}
function sameModel(model: Model) {
  return (
    !!model &&
    Object.entries(AST_PERSONALIZATION_MODEL).every(
      ([k, v]) => model[k as keyof Model] === v,
    )
  );
}
function unit(vector: number[]): number[] | null {
  if (
    !Array.isArray(vector) ||
    vector.length !== dimensions ||
    Array.from(vector).some((v) => !Number.isFinite(v) || Math.abs(v) > 1e6)
  )
    return null;
  const norm = Math.hypot(...vector);
  if (!Number.isFinite(norm) || norm < 1e-8) return null;
  return vector.map((v) => v / norm);
}
function centroid(examples: Checked[], label: Label) {
  const members = examples.filter((x) => x.label === label);
  const mean = Array.from(
    { length: dimensions },
    (_, j) =>
      members.reduce((sum, item) => sum + item.unit[j], 0) / members.length,
  );
  return unit(mean);
}
const dot = (a: number[], b: number[]) =>
  a.reduce((sum, v, j) => sum + v * b[j], 0);
const empty = (): Confusion => ({
  truePositive: 0,
  falsePositive: 0,
  trueNegative: 0,
  falseNegative: 0,
});
function count(c: Confusion, guess: boolean, positive: boolean) {
  if (guess) c[positive ? "truePositive" : "falsePositive"]++;
  else c[positive ? "falseNegative" : "trueNegative"]++;
}
function metrics(
  rows: Checked[],
  positive: number[],
  negative: number[],
  margin: number,
): Metrics {
  const result: Metrics = {
    baseline: empty(),
    candidate: empty(),
    suggestedPositive: 0,
    suggestedNegative: 0,
    correctPositiveSuggestions: 0,
    correctNegativeSuggestions: 0,
    wrongSuggestions: 0,
    regressions: 0,
    recordings: new Set(rows.map((r) => r.recordingGroupId)).size,
    examples: rows.length,
  };
  for (const row of rows) {
    const actual = row.label === "sounds_like_snore";
    const baseline = row.factoryScore >= threshold;
    const similarity = (dot(row.unit, positive) - dot(row.unit, negative)) / 2;
    // Near-boundary acoustic review only; far-away scores abstain.
    const suggested =
      Math.abs(row.factoryScore - threshold) <= 0.1 &&
      Math.abs(similarity) >= margin;
    const candidate = suggested ? similarity > 0 : baseline;
    count(result.baseline, baseline, actual);
    count(result.candidate, candidate, actual);
    if (suggested) {
      if (candidate) result.suggestedPositive++;
      else result.suggestedNegative++;
      if (candidate !== actual) result.wrongSuggestions++;
      else if (candidate) result.correctPositiveSuggestions++;
      else result.correctNegativeSuggestions++;
    }
    // Per-example no regression, not merely aggregate net improvement.
    if (baseline === actual && candidate !== actual) result.regressions++;
  }
  return result;
}
const improvement = (m: Metrics) =>
  m.baseline.falsePositive +
  m.baseline.falseNegative -
  m.candidate.falsePositive -
  m.candidate.falseNegative;
const qualifies = (m: Metrics) =>
  m.regressions === 0 &&
  m.wrongSuggestions === 0 &&
  m.correctPositiveSuggestions >= 3 &&
  m.correctNegativeSuggestions >= 3 &&
  improvement(m) > 0;

/**
 * Caller must provide independently reviewed, explicitly consented solo-night
 * examples, actual verified model hashes, factory scores and original lineage.
 * This only verifies a supplied experiment; it cannot establish data provenance,
 * real-night FPR or clinical validity and can NEVER turn on personalization.
 */
export function evaluateAstPersonalization(
  consent: Consent,
  examples: readonly AstReviewExample[],
): Result {
  const fail = (state: Result["state"]): Result => ({ state, enabled: false });
  if (
    !validConsent(consent) ||
    !Array.isArray(examples) ||
    examples.length > 100
  )
    return fail("invalid");
  const checked: Checked[] = [];
  const ids = new Set<string>();
  const groups = new Map<string, Split>();
  const recordings = new Map<string, Split>();
  const lineage = new Map<string, string>();
  const vectors = new Set<string>();
  for (const row of examples) {
    if (
      !validConsent(row) ||
      row.personId !== consent.personId ||
      row.consentId !== consent.consentId ||
      !sameModel(row.model) ||
      !identifier(row.id) ||
      !identifier(row.recordingId) ||
      !identifier(row.recordingGroupId) ||
      !splits.includes(row.split) ||
      !labels.includes(row.label) ||
      !Number.isFinite(row.factoryScore) ||
      row.factoryScore < 0 ||
      row.factoryScore > 1 ||
      ids.has(row.id)
    )
      return fail("invalid");
    const normalized = unit(row.embedding);
    if (!normalized) return fail("invalid");
    // Prevent exact/proportional cloned vectors inflating counts. Capture
    // lineage remains mandatory; approximate copy detection is not perfect.
    const signature = normalized.map((v) => v.toFixed(12)).join(",");
    if (vectors.has(signature)) return fail("invalid");
    if (
      (groups.has(row.recordingGroupId) &&
        groups.get(row.recordingGroupId) !== row.split) ||
      (recordings.has(row.recordingId) &&
        recordings.get(row.recordingId) !== row.split)
    )
      return fail("invalid");
    if (
      lineage.has(row.recordingId) &&
      lineage.get(row.recordingId) !== row.recordingGroupId
    )
      return fail("invalid");
    lineage.set(row.recordingId, row.recordingGroupId);
    ids.add(row.id);
    vectors.add(signature);
    groups.set(row.recordingGroupId, row.split);
    recordings.set(row.recordingId, row.split);
    checked.push({ ...row, unit: normalized });
  }
  // Every split needs both classes across independent original captures.
  for (const split of splits)
    for (const label of labels) {
      const rows = checked.filter(
        (r) => r.split === split && r.label === label,
      );
      if (
        rows.length < 6 ||
        new Set(rows.map((r) => r.recordingGroupId)).size < 2 ||
        new Set(rows.map((r) => r.recordingId)).size < 2
      )
        return fail("insufficient");
    }
  const fit = checked.filter((r) => r.split === "fit");
  const calibration = checked.filter((r) => r.split === "calibration");
  const verification = checked.filter((r) => r.split === "verification");
  if (
    calibration.filter((r) => Math.abs(r.factoryScore - threshold) <= 0.1)
      .length < 6
  )
    return fail("insufficient");
  const positive = centroid(fit, "sounds_like_snore");
  const negative = centroid(fit, "other_sound");
  if (!positive || !negative) return fail("failed-calibration");
  // Fixed margin grid, calibrated exclusively on calibration captures.
  // Ties prefer larger abstention margin.
  let best: { metrics: Metrics; margin: number } | null = null;
  for (const margin of [0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8, 0.9]) {
    const m = metrics(calibration, positive, negative, margin);
    if (qualifies(m) && (!best || improvement(m) >= improvement(best.metrics)))
      best = { metrics: m, margin };
  }
  if (!best) return fail("failed-calibration");
  const holdout = metrics(verification, positive, negative, best.margin);
  return {
    state: qualifies(holdout)
      ? "verified-research-only"
      : "failed-verification",
    enabled: false,
    margin: best.margin,
    calibration: best.metrics,
    verification: holdout,
  };
}
