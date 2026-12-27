/**
 * Research-only evaluation of candidate event predictions against a reviewed
 * physiologic reference. Never infer reference events or sleep time from audio.
 * This module is deliberately outside src/ and is not imported by the app.
 */
import { z } from "zod";

const id = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_.-]{0,127}$/);
const sha256 = z.string().regex(/^[0-9a-f]{64}$/);
const seconds = z.number().finite().nonnegative().max(86_400);
const interval = z.strictObject({ start: seconds, end: seconds });
const event = interval.extend({ kind: z.enum(["apnea", "hypopnea"]) });
const split = z.enum(["train", "calibration", "holdout"]);
const activeConsent = {
  authorizationId: id,
  status: z.literal("active"),
  rightsCleared: z.literal(true),
};
const common = {
  participantId: id,
  householdId: id,
  recordingId: id,
  audioSha256: sha256,
  durationSeconds: seconds.positive(),
  split,
};
const gold = z.strictObject({
  ...common,
  kind: z.literal("reference"),
  consent: z.strictObject({
    ...activeConsent,
    clinicalResearchAuthorized: z.literal(true),
  }),
  reference: z.strictObject({
    modality: z.enum(["PSG", "HSAT"]),
    annotationSha256: sha256,
    scoringProtocol: z.string().trim().min(1).max(200),
    expertReviewed: z.literal(true),
    physiologicSignalsVerified: z.literal(true),
    annotationsComplete: z.literal(true),
    // All intervals are already mapped to audio-relative seconds. These
    // assertions describe the documented reference-to-audio mapping.
    alignment: z.strictObject({
      method: z.enum(["shared-clock", "measured-sync"]),
      offsetSeconds: z.number().finite().min(-86400).max(86400),
      maxResidualSeconds: z.number().finite().min(0).max(1),
      completeRecordingVerified: z.literal(true),
    }),
    scorable: z.array(interval).min(1).max(10_000),
    events: z.array(event).max(10_000),
    measuredSleep: z
      .strictObject({
        method: z.literal("physiologic-reference"),
        complete: z.boolean(),
        intervals: z.array(interval).min(1).max(10_000),
      })
      .nullable(),
  }),
});
const weak = z.strictObject({
  ...common,
  kind: z.literal("audio-only"),
  consent: z.strictObject({
    ...activeConsent,
    snoreResearchAuthorized: z.literal(true),
  }),
  annotationUse: z.literal("snore-only-weak"),
});
const manifestSchema = z.strictObject({
  format: z.literal("snorvox-clinical-reference-v1"),
  splitLockedBeforeWindowing: z.literal(true),
  recordings: z
    .array(z.discriminatedUnion("kind", [gold, weak]))
    .min(1)
    .max(100_000),
});
const candidateSchema = z.strictObject({
  format: z.literal("snorvox-clinical-candidate-v1"),
  candidateSha256: sha256,
  calibrationFrozenBeforeHoldout: z.literal(true),
  threshold: z.number().finite().min(0).max(1),
  recordings: z
    .array(
      z.strictObject({
        recordingId: id,
        analyzed: z.array(interval).min(1).max(10_000),
        events: z.array(event).max(10_000),
      }),
    )
    .max(100_000),
});
const pooledEvent = interval.extend({ kind: z.literal("respiratory") });
const pooledCandidateSchema = z.strictObject({
  format: z.literal("snorvox-clinical-pooled-candidate-v1"),
  candidateSha256: sha256,
  calibrationFrozenBeforeHoldout: z.literal(true),
  threshold: z.number().finite().min(0).max(1),
  provenance: z.strictObject({
    astSha256: z.literal(
      "5ac2c04d5d3fecbaf4a38da9556f54ed7fa3d7df13d31a4d2946e0ea53d1e77c",
    ),
    astHeadSha256: z.literal(
      "47aeb0c175efd192342cac9f7997012bd2e8ba3b99b9d0233baaaf0064b68427",
    ),
    researchMetadataSha256: sha256,
    clinicalManifestSha256: sha256,
    featureManifestSha256: sha256,
    holdoutReceiptSha256: sha256,
    evaluationProtocolSha256: sha256,
    inferenceRuntime: z.literal("torch-cpu-fp32"),
    torchVersion: z.string().min(1).max(100),
  }),
  recordings: z
    .array(
      z.strictObject({
        recordingId: id,
        analyzed: z.array(interval).min(1).max(10_000),
        events: z.array(pooledEvent).max(10_000),
      }),
    )
    .max(100_000),
});
const protocolSchema = z.strictObject({
  toleranceSeconds: z.number().finite().min(0).max(30),
  negativeWindowSeconds: z.number().finite().min(1).max(120),
});

type Span = z.infer<typeof interval>;
type Event = z.infer<typeof event> | z.infer<typeof pooledEvent>;
type Gold = z.infer<typeof gold>;
type Manifest = z.infer<typeof manifestSchema>;
type Partition = z.infer<typeof split>;

const overlaps = (a: Span, b: Span) => a.start < b.end && b.start < a.end;
const duration = (spans: Span[]) =>
  spans.reduce((total, span) => total + span.end - span.start, 0);

// Adjacent intervals are equivalent to one continuous interval. Their union
// is used for coverage/accounting, never to bridge an actual gap.
function continuous(spans: Span[]): Span[] {
  const merged: Span[] = [];
  for (const span of spans) {
    const last = merged[merged.length - 1];
    if (last && last.end === span.start) last.end = span.end;
    else merged.push({ ...span });
  }
  return merged;
}
function containedBy(span: Span, ranges: Span[]) {
  return ranges.some(
    (range) => range.start <= span.start && range.end >= span.end,
  );
}

function checkSpan(span: Span, limit: number, label: string) {
  if (span.end <= span.start || span.end > limit)
    throw new Error("Invalid " + label + " interval");
}
function checkOrdered(spans: Span[], limit: number, label: string) {
  let previous = 0;
  for (const span of spans) {
    checkSpan(span, limit, label);
    if (span.start < previous)
      throw new Error("Unordered or overlapping " + label + " intervals");
    previous = span.end;
  }
}

/**
 * Attestations are data intake requirements, not proof of consent or scoring.
 * Operators must verify source documents, original bytes and identity aliases
 * externally. No audio, clinical records or model files are opened here.
 */
export function validateClinicalManifest(input: unknown): Manifest {
  const manifest = manifestSchema.parse(input);
  const groups = new Map<string, Partition>();
  const recordings = new Set<string>();
  const hashes = new Map<string, Partition>();
  const goldPartitions = new Set<Partition>();
  const remember = (
    map: Map<string, Partition>,
    key: string,
    value: Partition,
  ) => {
    const prior = map.get(key);
    if (prior !== undefined && prior !== value)
      throw new Error("Duplicate hash or identity across partitions");
    map.set(key, value);
  };
  for (const record of manifest.recordings) {
    if (recordings.has(record.recordingId))
      throw new Error("Duplicate recording ID");
    recordings.add(record.recordingId);
    remember(groups, "participant:" + record.participantId, record.split);
    remember(groups, "household:" + record.householdId, record.split);
    remember(hashes, record.audioSha256, record.split);
    if (record.kind !== "reference") continue;
    goldPartitions.add(record.split);
    const reference = record.reference;
    remember(hashes, reference.annotationSha256, record.split);
    checkOrdered(reference.scorable, record.durationSeconds, "scorable");
    checkOrdered(reference.events, record.durationSeconds, "reference event");
    const scorable = continuous(reference.scorable);
    for (const item of reference.events) {
      if (!containedBy(item, scorable))
        throw new Error("Reference event outside scorable coverage");
    }
    if (reference.measuredSleep) {
      checkOrdered(
        reference.measuredSleep.intervals,
        record.durationSeconds,
        "measured sleep",
      );
    }
  }
  if (goldPartitions.size !== 3)
    throw new Error(
      "Independent gold train, calibration and holdout partitions required",
    );
  return manifest;
}

// Maximum-cardinality matching. Paths through an already matched reference
// may reassign earlier predictions. Class, overlap, and both endpoint
// tolerances must match. Event counts alone cannot reward duplicates.
function matchedCount(
  reference: Event[],
  predicted: Event[],
  tolerance: number,
) {
  const sorted = predicted.sort((a, b) => a.start - b.start || a.end - b.end);
  let lower = 0;
  const edges = sorted.map((p) => {
    while (
      lower < reference.length &&
      reference[lower].start < p.start - tolerance
    )
      lower++;
    const matches: number[] = [];
    for (
      let j = lower;
      j < reference.length && reference[j].start <= p.start + tolerance;
      j++
    ) {
      const r = reference[j];
      if (
        p.kind === r.kind &&
        overlaps(p, r) &&
        Math.abs(p.end - r.end) <= tolerance
      )
        matches.push(j);
    }
    // Deterministic preference; cardinality, rather than greediness, wins.
    return matches.sort(
      (a, b) =>
        Math.abs(reference[a].start - p.start) +
          Math.abs(reference[a].end - p.end) -
          Math.abs(reference[b].start - p.start) -
          Math.abs(reference[b].end - p.end) || a - b,
    );
  });
  const matchedReference = new Array<number>(reference.length).fill(-1);
  let count = 0;
  for (let first = 0; first < edges.length; first++) {
    // Iterative augmenting path to avoid deep recursion on a long recording.
    const queue = [first];
    const from = new Map<number, number>();
    const parents = new Map<number, number>();
    parents.set(first, -1);
    let free = -1;
    for (let k = 0; k < queue.length && free < 0; k++) {
      const p = queue[k];
      for (const r of edges[p]) {
        if (from.has(r)) continue;
        from.set(r, p);
        const occupied = matchedReference[r];
        if (occupied === -1) {
          free = r;
          break;
        }
        if (!parents.has(occupied)) {
          parents.set(occupied, r);
          queue.push(occupied);
        }
      }
    }
    if (free < 0) continue;
    while (free !== -1) {
      const p = from.get(free)!;
      matchedReference[free] = p;
      free = parents.get(p)!;
    }
    count++;
  }
  return count;
}

type Counts = {
  tp: number;
  fp: number;
  fn: number;
  negativeWindows: number;
  falsePositiveNegativeWindows: number;
  scorableSeconds: number;
  excludedPredictions: number;
};
const empty = (): Counts => ({
  tp: 0,
  fp: 0,
  fn: 0,
  negativeWindows: 0,
  falsePositiveNegativeWindows: 0,
  scorableSeconds: 0,
  excludedPredictions: 0,
});
function sumCounts(rows: Counts[]): Counts {
  return rows.reduce((a, b) => {
    for (const key of Object.keys(a) as (keyof Counts)[]) a[key] += b[key];
    return a;
  }, empty());
}
const ratio = (num: number, denom: number) => (denom > 0 ? num / denom : null);
function metrics(c: Counts) {
  return {
    ...c,
    sensitivity: ratio(c.tp, c.tp + c.fn),
    precision: ratio(c.tp, c.tp + c.fp),
    negativeWindowFpr: ratio(c.falsePositiveNegativeWindows, c.negativeWindows),
    falsePositiveEventsPerScorableHour: ratio(c.fp * 3600, c.scorableSeconds),
    referenceEventsPerScorableHour: ratio(
      (c.tp + c.fn) * 3600,
      c.scorableSeconds,
    ),
  };
}
function referenceAhi(row: Gold): number | null {
  const sleep = row.reference.measuredSleep;
  if (!sleep?.complete) return null;
  const sleepSpans = continuous(sleep.intervals);
  const scorable = continuous(row.reference.scorable);
  if (
    !sleepSpans.every((s) => containedBy(s, scorable)) ||
    !row.reference.events.every((e) => containedBy(e, sleepSpans))
  )
    return null;
  // Reference-only AHI, never divide candidate counts by sleep or recording time.
  return ratio(row.reference.events.length * 3600, duration(sleepSpans));
}

export function evaluateClinicalCandidate(
  manifestInput: unknown,
  candidateInput: unknown,
  protocolInput: unknown,
) {
  const manifest = validateClinicalManifest(manifestInput);
  const candidate = z
    .discriminatedUnion("format", [candidateSchema, pooledCandidateSchema])
    .parse(candidateInput);
  const pooled = candidate.format === "snorvox-clinical-pooled-candidate-v1";
  const protocol = protocolSchema.parse(protocolInput);
  const holdout = manifest.recordings.filter(
    (r): r is Gold => r.kind === "reference" && r.split === "holdout",
  );
  const records = new Map(holdout.map((r) => [r.recordingId, r]));
  const seen = new Set<string>();
  const rows = candidate.recordings.map((prediction) => {
    const reference = records.get(prediction.recordingId);
    if (!reference || seen.has(prediction.recordingId))
      throw new Error(
        "Candidate includes duplicate or non-gold-holdout recording",
      );
    seen.add(prediction.recordingId);
    const rev = reference.reference;
    checkOrdered(prediction.analyzed, reference.durationSeconds, "analysis");
    for (const item of prediction.events) {
      checkSpan(item, reference.durationSeconds, "prediction");
    }
    const analyzed = continuous(prediction.analyzed);
    const scorable = continuous(rev.scorable);
    if (
      !scorable.every((s) => containedBy(s, analyzed)) ||
      !prediction.events.every((e) => containedBy(e, analyzed))
    )
      throw new Error("Insufficient candidate analysis coverage");
    const predicted = prediction.events.filter((e) => containedBy(e, scorable));
    const matchingReference: Event[] = pooled
      ? rev.events.map((e) => ({
          start: e.start,
          end: e.end,
          kind: "respiratory" as const,
        }))
      : rev.events;
    const tp = matchedCount(
      matchingReference,
      predicted,
      protocol.toleranceSeconds,
    );
    const counts: Counts = {
      ...empty(),
      tp,
      fp: predicted.length - tp,
      fn: rev.events.length - tp,
      scorableSeconds: duration(scorable),
      excludedPredictions: prediction.events.length - predicted.length,
    };
    // Specificity/FPR denominator is explicit negative time windows, not the
    // number of negative people. Count any predicted overlap including a
    // partial masked event; do not hide false alarms in negative windows.
    const actual = rev.events;
    const allPred = prediction.events.slice().sort((a, b) => a.start - b.start);
    let ai = 0;
    let pi = 0;
    for (const range of scorable) {
      for (
        let k = 0;
        range.start + (k + 1) * protocol.negativeWindowSeconds <= range.end;
        k++
      ) {
        const window = {
          start: range.start + k * protocol.negativeWindowSeconds,
          end: range.start + (k + 1) * protocol.negativeWindowSeconds,
        };
        while (ai < actual.length && actual[ai].end <= window.start) ai++;
        if (ai < actual.length && overlaps(actual[ai], window)) continue;
        counts.negativeWindows++;
        while (pi < allPred.length && allPred[pi].end <= window.start) pi++;
        if (pi < allPred.length && overlaps(allPred[pi], window))
          counts.falsePositiveNegativeWindows++;
      }
    }
    return {
      recordingId: reference.recordingId,
      participantId: reference.participantId,
      modality: rev.modality,
      referenceAhi: pooled ? null : referenceAhi(reference),
      ...metrics(counts),
    };
  });
  if (seen.size !== holdout.length)
    throw new Error("Missing gold holdout recording prediction");
  const groups = new Map<string, Counts[]>();
  for (const row of rows) {
    const list = groups.get(row.participantId) ?? [];
    list.push(row);
    groups.set(row.participantId, list);
  }
  return {
    format: "snorvox-clinical-research-eval-v1",
    candidateSha256: candidate.candidateSha256,
    eventMode: pooled ? "pooled-respiratory" : "typed-reference",
    ...(pooled ? { provenance: candidate.provenance } : {}),
    threshold: candidate.threshold,
    protocol,
    aggregate: metrics(sumCounts(rows)),
    perParticipant: [...groups.entries()].map(([participantId, nights]) => ({
      participantId,
      recordingCount: nights.length,
      ...metrics(sumCounts(nights)),
    })),
    recordings: rows,
    limitations:
      "Descriptive, unweighted event and negative-window estimates; not a diagnostic test or regulatory evidence. No confidence intervals, no population inference, and no clinical severity or candidate AHI. Participant and household dependence, prevalence and sampling can change estimates.",
  };
}
