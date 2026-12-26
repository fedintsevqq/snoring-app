import type {
  BedroomMode,
  LocalSpeakerProfile,
  SnoreEvent,
  SpeakerLabel,
} from "./recordings";

export function normalizePartnerEmbedding(
  value: unknown,
): number[] | undefined {
  if (
    !Array.isArray(value) ||
    value.length !== 768 ||
    !value.every(
      (n) => typeof n === "number" && Number.isFinite(n) && Math.abs(n) < 1e6,
    )
  )
    return undefined;
  const norm = Math.hypot(...value);
  return norm > 1e-8 ? value.map((n) => n / norm) : undefined;
}

const cosine = (a: number[], b: number[]) =>
  a.reduce((sum, value, i) => sum + value * b[i], 0);
const center = (items: number[][]) =>
  normalizePartnerEmbedding(
    Array.from(
      { length: 768 },
      (_, i) => items.reduce((sum, item) => sum + item[i], 0) / items.length,
    ),
  );
const median = (values: number[]) => {
  const sorted = values.slice().sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length
    ? (sorted[mid] + sorted[Math.floor((sorted.length - 1) / 2)]) / 2
    : undefined;
};
export function validMedianDbfs(value: unknown): value is number {
  return (
    typeof value === "number" &&
    Number.isFinite(value) &&
    value >= -160 &&
    value <= 0
  );
}
export type SpeakerCluster = {
  id: 0 | 1;
  eventCount: number;
  medianDbfs?: number;
  speakerLabel: SpeakerLabel;
};
export type BedroomDiarization = {
  status: "solo" | "insufficient" | "ambiguous" | "separated";
  events: SnoreEvent[];
  clusters: SpeakerCluster[];
};
export function stripPartnerMetadata(event: SnoreEvent): SnoreEvent {
  const {
    partnerEmbedding: _embedding,
    medianDbfs: _dbfs,
    speakerLabel: _label,
    speakerClusterId: _cluster,
    ...rest
  } = event;
  void [_embedding, _dbfs, _label, _cluster];
  return rest;
}
export function clusterCentroid(
  events: SnoreEvent[],
  id: 0 | 1,
): number[] | undefined {
  const embeddings = events
    .filter((event) => event.speakerClusterId === id)
    .map((event) => normalizePartnerEmbedding(event.partnerEmbedding))
    .filter((value): value is number[] => value !== undefined);
  return embeddings.length >= 3 ? center(embeddings) : undefined;
}
/** Research-only separation. Two groups are not proof of two people. Reject weak partitions and do not infer identity from loudness. */
export function diarizeBedPartner(
  events: SnoreEvent[],
  mode: BedroomMode,
  profile?: LocalSpeakerProfile | null,
): BedroomDiarization {
  if (mode !== "partner")
    return {
      status: "solo",
      clusters: [],
      events: events.map((event) => ({
        ...stripPartnerMetadata(event),
        speakerLabel: "user",
      })),
    };
  const clean = events.map((event) => ({
    ...event,
    speakerLabel: "unknown" as const,
    speakerClusterId: undefined,
  }));
  const known = clean.flatMap((event, index) => {
    const vector = normalizePartnerEmbedding(event.partnerEmbedding);
    return vector && event.userReview !== "other_sound"
      ? [{ index, vector }]
      : [];
  });
  const uncertain = (
    status: "insufficient" | "ambiguous",
  ): BedroomDiarization => ({ status, events: clean, clusters: [] });
  if (known.length < 6) return uncertain("insufficient");
  // Bound memory/CPU for long nights: deterministic evenly-spaced seed events.
  const seeds = Array.from(
    { length: Math.min(known.length, 128) },
    (_, i) =>
      known[Math.floor((i * known.length) / Math.min(known.length, 128))],
  );
  const groups = seeds.map((item) => [item]);
  // Centroid-linkage agglomerative cosine. Similarity of unaffected groups is cached.
  const centroids = groups.map((group) =>
    center(group.map((item) => item.vector))!,
  );
  const similarities = centroids.map((a, i) =>
    centroids.map((b, j) => (i === j ? -Infinity : cosine(a, b))),
  );
  while (groups.length > 2) {
    let best = -Infinity,
      left = 0,
      right = 1;
    for (let i = 0; i < groups.length; i++)
      for (let j = i + 1; j < groups.length; j++) {
        if (similarities[i][j] > best) {
          best = similarities[i][j];
          left = i;
          right = j;
        }
      }
    groups[left].push(...groups[right]);
    groups.splice(right, 1);
    const updated = center(groups[left].map((item) => item.vector));
    if (!updated) return uncertain("ambiguous");
    centroids[left] = updated;
    centroids.splice(right, 1);
    similarities.splice(right, 1);
    similarities.forEach((row) => row.splice(right, 1));
    for (let i = 0; i < centroids.length; i++) {
      const s = i === left ? -Infinity : cosine(updated, centroids[i]);
      similarities[i][left] = s;
      similarities[left][i] = s;
    }
  }
  // Stabilize IDs by first occurrence, independent of profile/loudness.
  if (
    Math.min(...groups[0].map((item) => item.index)) >
    Math.min(...groups[1].map((item) => item.index))
  )
    centroids.reverse();
  if (cosine(centroids[0], centroids[1]) >= 0.985)
    return uncertain("ambiguous");
  const assigned: [typeof known, typeof known] = [[], []];
  for (const item of known) {
    const first = cosine(item.vector, centroids[0]),
      second = cosine(item.vector, centroids[1]);
    if (Math.max(first, second) < 0.75 || Math.abs(first - second) < 0.015)
      continue;
    assigned[first >= second ? 0 : 1].push(item);
  }
  if (
    assigned.some((group) => group.length < 3) ||
    (assigned[0].length + assigned[1].length) / known.length < 0.75
  )
    return uncertain("ambiguous");
  const levels = assigned.map((group) =>
    median(
      group
        .map((item) => events[item.index].medianDbfs)
        .filter(validMedianDbfs),
    ),
  );
  const labels: SpeakerLabel[] = ["unknown", "unknown"];
  const reference = normalizePartnerEmbedding(profile?.embedding);
  if (reference) {
    const scores = centroids.map((c) => cosine(reference, c));
    const winner = scores[0] >= scores[1] ? 0 : 1;
    if (scores[winner] >= 0.96 && Math.abs(scores[0] - scores[1]) >= 0.015) {
      labels[winner] = "user";
      labels[1 - winner] = "partner";
    }
  } else if (
    levels[0] !== undefined &&
    levels[1] !== undefined &&
    Math.abs(levels[0] - levels[1]) >= 6
  ) {
    const louder = levels[0] > levels[1] ? 0 : 1;
    // Both assignments are provisional while one cluster is likely_user.
    labels[louder] = "likely_user";
    labels[1 - louder] = "partner";
  }
  const output: SnoreEvent[] = clean;
  for (const id of [0, 1] as const)
    for (const item of assigned[id]) {
      output[item.index] = {
        ...output[item.index],
        speakerLabel: labels[id],
        speakerClusterId: id,
      };
    }
  return {
    status: "separated",
    events: output,
    clusters: ([0, 1] as const).map((id) => ({
      id,
      eventCount: assigned[id].length,
      medianDbfs: levels[id],
      speakerLabel: labels[id],
    })),
  };
}
