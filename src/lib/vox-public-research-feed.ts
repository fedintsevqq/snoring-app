/** Quarantined public bibliographic metadata, not trusted evidence or RAG input.
 * No patient context, article body, external URL fetch, persistence or analytics. */
export const PUBLIC_RESEARCH_FEED_PATH =
  "/research/vox-public-research-feed.json";
export const PUBLIC_RESEARCH_FEED_MAX_BYTES = 256 * 1024;
export const PUBLIC_RESEARCH_TOPICS = {
  "sleep-apnea-acoustics": "Апноэ и акустика сна",
  "sleep-apnea-acoustic-evidence": "Акустика: обзоры и валидация",
  "wearables-sleep": "Носимые устройства и сон",
  "sleep-clinical-guidelines": "Клинические рекомендации",
  "sleep-cardiovascular": "Сон и сердечно-сосудистые наблюдения",
} as const;
export type PublicResearchTopic = keyof typeof PUBLIC_RESEARCH_TOPICS;
const SOURCES = ["pubmed", "europe-pmc"] as const;
type Source = (typeof SOURCES)[number];
const RETRACTION = [
  "unknown",
  "flagged",
  "update-review-required",
  "no-indicator-in-crossref-at-check",
] as const;
type Retraction = (typeof RETRACTION)[number];
const CLASSES = [
  "preprint",
  "guideline-candidate",
  "systematic-review-candidate",
  "trial-candidate",
  "publication-candidate",
] as const;
type EvidenceClass = (typeof CLASSES)[number];
const DATE_STATUSES = [
  "future-reported-date",
  "conflicting-reported-dates",
  "reported-date",
  "date-not-exact",
] as const;
type PublicationDateStatus = (typeof DATE_STATUSES)[number];
type ReportedDate = { source: Source; date: string | null };
export type PublicResearchRecord = Readonly<{
  pmid: string | null;
  doi: string | null;
  title: string;
  journal: string | null;
  published: string | null;
  reportedDates: readonly ReportedDate[];
  publicationDateStatus: PublicationDateStatus;
  publicationTypes: readonly string[];
  evidenceClass: EvidenceClass;
  sources: readonly Source[];
  topicIds: readonly PublicResearchTopic[];
  referenceUrl: string;
  reviewStatus: "unreviewed";
  clinicalRagEligible: false;
  retractionStatus: Retraction;
}>;
export type PublicResearchFeed = Readonly<{
  schema: "vox-public-research-feed/1";
  generatedAt: string;
  freshnessTargetHours: 24;
  queryPolicy: "fixed-public-topics-no-personal-data";
  clinicalRagEligible: false;
  reviewPolicy: "human-review-required; metadata-only; no abstract or full text";
  complete: boolean;
  sourceChecks: readonly {
    topicId: PublicResearchTopic;
    source: Source;
    status: "ok" | "unavailable";
  }[];
  retractionChecks: readonly { doi: string; status: Retraction }[];
  records: readonly PublicResearchRecord[];
}>;
const invalid = (): never => {
  throw new Error("invalid-public-research-feed");
};
const maxRecords =
  Object.keys(PUBLIC_RESEARCH_TOPICS).length * SOURCES.length * 5;
const bytes = (value: string) => new TextEncoder().encode(value).byteLength;
function obj(value: unknown, keys: readonly string[]): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value))
    return invalid();
  const row = value as Record<string, unknown>;
  if (Object.keys(row).some((k) => !keys.includes(k))) return invalid();
  return row;
}
function arr(value: unknown, max: number): unknown[] {
  if (!Array.isArray(value) || value.length > max) return invalid();
  return value;
}
function oneOf<T extends string>(value: unknown, allowed: readonly T[]): T {
  if (
    typeof value !== "string" ||
    !(allowed as readonly string[]).includes(value)
  )
    return invalid();
  return value as T;
}
function unique<T>(values: T[]): T[] {
  if (new Set(values).size !== values.length) return invalid();
  return values;
}
function text(value: unknown, limit: number): string {
  if (
    typeof value !== "string" ||
    !value.trim() ||
    value.length > limit ||
    /[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/u.test(value)
  )
    return invalid();
  return value.trim();
}
function nullableText(value: unknown, limit: number): string | null {
  return value === null ? null : text(value, limit);
}
function pmid(value: unknown): string | null {
  if (value === null) return null;
  if (
    typeof value !== "string" ||
    !/^\d{1,12}$/.test(value) ||
    /^0+$/.test(value) ||
    value[0] === "0"
  )
    return invalid();
  return value;
}
function doi(value: unknown): string | null {
  if (value === null) return null;
  if (
    typeof value !== "string" ||
    !/^10\.\d{4,9}\/[\x21-\x7e]{1,190}$/.test(value) ||
    /[<>"'\\?#]/.test(value) ||
    value.split("/").some((s) => s === "." || s === "..")
  )
    return invalid();
  return value.toLowerCase();
}
function topic(value: unknown): PublicResearchTopic {
  return oneOf(
    value,
    Object.keys(PUBLIC_RESEARCH_TOPICS) as PublicResearchTopic[],
  );
}
function nonempty<T>(values: T[]): T[] {
  if (!values.length) return invalid();
  return unique(values);
}
function timestamp(value: unknown): string {
  const raw = text(value, 30);
  const date = new Date(raw);
  if (!Number.isFinite(date.getTime()) || date.toISOString() !== raw)
    return invalid();
  return raw;
}
/** Normalize only exact report dates; unknown/partial dates never promoted to a day. */
function reportedDate(value: unknown): string | null {
  const raw = nullableText(value, 40);
  if (raw === null) return null;
  const exact =
    /^(\d{4})[-/](\d{2})[-/](\d{2})(?:[ T](?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d)?Z?)?$/.exec(
      raw,
    );
  if (exact) {
    const day = `${exact[1]}-${exact[2]}-${exact[3]}`;
    const d = new Date(`${day}T00:00:00.000Z`);
    if (!Number.isFinite(d.getTime()) || d.toISOString().slice(0, 10) !== day)
      return invalid();
    return day;
  }
  // Malformed purported full days are invalid, not silently normalized.
  if (/^\d{4}[-/]\d{1,2}[-/]\d{1,2}/.test(raw)) return invalid();
  if (/^\d{4}$/.test(raw)) return raw;
  if (/^\d{4}[-/](?:0[1-9]|1[0-2])$/.test(raw)) return raw.replace("/", "-");
  return null; // a provider description, not a confirmed date
}
function classification(
  types: readonly string[],
  claimed: EvidenceClass,
): EvidenceClass {
  const joined = types.join(" ");
  if (claimed === "preprint" || /preprint/i.test(joined)) return "preprint";
  if (/guideline/i.test(joined)) return "guideline-candidate";
  if (/systematic review|meta-analysis/i.test(joined))
    return "systematic-review-candidate";
  if (/randomized controlled trial|clinical trial/i.test(joined))
    return "trial-candidate";
  return "publication-candidate";
}
export function parsePublicResearchFeed(raw: string): PublicResearchFeed {
  if (
    typeof raw !== "string" ||
    raw.length > PUBLIC_RESEARCH_FEED_MAX_BYTES ||
    bytes(raw) > PUBLIC_RESEARCH_FEED_MAX_BYTES
  )
    return invalid();
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return invalid();
  }
  const feed = obj(value, [
    "schema",
    "generatedAt",
    "freshnessTargetHours",
    "queryPolicy",
    "clinicalRagEligible",
    "reviewPolicy",
    "complete",
    "sourceChecks",
    "retractionChecks",
    "records",
  ]);
  if (
    feed.schema !== "vox-public-research-feed/1" ||
    feed.freshnessTargetHours !== 24 ||
    feed.queryPolicy !== "fixed-public-topics-no-personal-data" ||
    feed.clinicalRagEligible !== false ||
    feed.reviewPolicy !==
      "human-review-required; metadata-only; no abstract or full text" ||
    typeof feed.complete !== "boolean"
  )
    return invalid();
  const generatedAt = timestamp(feed.generatedAt),
    asOfDay = generatedAt.slice(0, 10);
  const sourceChecks = arr(
    feed.sourceChecks,
    Object.keys(PUBLIC_RESEARCH_TOPICS).length * 2,
  ).map((item) => {
    const r = obj(item, ["topicId", "source", "status"]);
    return {
      topicId: topic(r.topicId),
      source: oneOf(r.source, SOURCES),
      status: oneOf(r.status, ["ok", "unavailable"] as const),
    };
  });
  unique(sourceChecks.map((r) => `${r.topicId}:${r.source}`));
  const complete =
    feed.complete &&
    sourceChecks.length === Object.keys(PUBLIC_RESEARCH_TOPICS).length * 2 &&
    sourceChecks.every((r) => r.status === "ok");
  const retractionChecks = arr(feed.retractionChecks, maxRecords).map(
    (item) => {
      const r = obj(item, ["doi", "status"]);
      const id = doi(r.doi);
      if (!id) return invalid();
      return { doi: id, status: oneOf(r.status, RETRACTION) };
    },
  );
  unique(retractionChecks.map((r) => r.doi));
  const checkByDoi = new Map(retractionChecks.map((r) => [r.doi, r.status]));
  const records = arr(feed.records, maxRecords).map((item) => {
    const r = obj(item, [
      "pmid",
      "doi",
      "title",
      "journal",
      "published",
      "reportedDates",
      "publicationDateStatus",
      "publicationTypes",
      "evidenceClass",
      "sources",
      "topicIds",
      "referenceUrl",
      "reviewStatus",
      "clinicalRagEligible",
      "retractionStatus",
    ]);
    if (r.reviewStatus !== "unreviewed" || r.clinicalRagEligible !== false)
      return invalid();
    const p = pmid(r.pmid),
      d = doi(r.doi);
    if (!p && !d) return invalid();
    // Never use the supplied URL even if structurally valid.
    text(r.referenceUrl, 512);
    const title = text(r.title, 350),
      journal = nullableText(r.journal, 180),
      published = reportedDate(r.published);
    const sources = nonempty(
      arr(r.sources, SOURCES.length).map((s) => oneOf(s, SOURCES)),
    );
    const topicIds = nonempty(
      arr(r.topicIds, Object.keys(PUBLIC_RESEARCH_TOPICS).length).map(topic),
    );
    if (
      sources.some(
        (s) =>
          !sourceChecks.some(
            (c) =>
              c.source === s &&
              c.status === "ok" &&
              topicIds.includes(c.topicId),
          ),
      ) ||
      topicIds.some(
        (t) =>
          !sourceChecks.some(
            (c) =>
              c.topicId === t &&
              c.status === "ok" &&
              sources.includes(c.source),
          ),
      )
    )
      return invalid();
    const publicationTypes = unique(
      arr(r.publicationTypes, 30).map((v) => text(v, 120)),
    );
    const evidenceClass = classification(
      publicationTypes,
      oneOf(r.evidenceClass, CLASSES),
    );
    if (r.publicationDateStatus !== undefined)
      oneOf(r.publicationDateStatus, DATE_STATUSES);
    const reportedDates =
      r.reportedDates === undefined
        ? []
        : arr(r.reportedDates, 10).map((item) => {
            const date = obj(item, ["source", "date"]);
            const source = oneOf(date.source, SOURCES);
            if (!sources.includes(source)) return invalid();
            return { source, date: reportedDate(date.date) };
          });
    const dates = [
      ...new Set(
        [published, ...reportedDates.map((x) => x.date)].filter(
          (v): v is string => !!v && /^\d{4}-\d{2}-\d{2}$/.test(v),
        ),
      ),
    ];
    const publicationDateStatus: PublicationDateStatus = dates.some(
      (day) => day > asOfDay,
    )
      ? "future-reported-date"
      : dates.length > 1
        ? "conflicting-reported-dates"
        : dates.length === 1
          ? "reported-date"
          : "date-not-exact";
    const supplied = oneOf(r.retractionStatus, RETRACTION),
      checked = d ? checkByDoi.get(d) : undefined;
    const flagged =
      /\bretract(?:ed|ion)\b|\bwithdraw(?:n|al)\b|expression of concern/i.test(
        [title, ...publicationTypes].join(" "),
      );
    const retractionStatus: Retraction =
      flagged || supplied === "flagged" || checked === "flagged"
        ? "flagged"
        : supplied === "update-review-required" ||
            checked === "update-review-required"
          ? "update-review-required"
          : supplied === "no-indicator-in-crossref-at-check" &&
              checked === supplied
            ? supplied
            : "unknown";
    const referenceUrl = p
      ? `https://pubmed.ncbi.nlm.nih.gov/${p}/`
      : `https://doi.org/${d!.slice(0, d!.indexOf("/"))}/${encodeURIComponent(d!.slice(d!.indexOf("/") + 1))}`;
    return {
      pmid: p,
      doi: d,
      title,
      journal,
      published,
      reportedDates,
      publicationDateStatus,
      publicationTypes,
      evidenceClass,
      sources,
      topicIds,
      referenceUrl,
      reviewStatus: "unreviewed" as const,
      clinicalRagEligible: false as const,
      retractionStatus,
    };
  });
  unique(records.flatMap((r) => (r.pmid ? [r.pmid] : [])));
  unique(records.flatMap((r) => (r.doi ? [r.doi] : [])));
  if (
    retractionChecks.some((check) => !records.some((r) => r.doi === check.doi))
  )
    return invalid();
  return {
    schema: "vox-public-research-feed/1",
    generatedAt,
    freshnessTargetHours: 24,
    queryPolicy: "fixed-public-topics-no-personal-data",
    clinicalRagEligible: false,
    reviewPolicy:
      "human-review-required; metadata-only; no abstract or full text",
    complete,
    sourceChecks,
    retractionChecks,
    records,
  };
}
export function publicResearchFreshness(feed: PublicResearchFeed, now: number) {
  const ageMs = now - Date.parse(feed.generatedAt);
  if (!Number.isFinite(ageMs))
    return { state: "unknown" as const, ageHours: null };
  if (ageMs < 0) return { state: "future" as const, ageHours: null };
  const ageHours = Math.floor(ageMs / 3600000);
  return {
    state:
      ageMs > 24 * 3600000 ? ("stale" as const) : ("within-target" as const),
    ageHours,
  };
}
/** Only called after explicit button press. Streams are bounded even without a content-length. */
export async function fetchPublicResearchFeed(
  fetcher: typeof fetch = globalThis.fetch,
  callerSignal?: AbortSignal,
): Promise<PublicResearchFeed> {
  const controller = new AbortController();
  let rejectAbort: ((error: Error) => void) | undefined;
  const abort = () => {
    controller.abort();
    rejectAbort?.(new Error("research-feed-unavailable"));
  };
  const interrupted = new Promise<never>((_, reject) => {
    rejectAbort = reject;
  });
  callerSignal?.addEventListener("abort", abort, { once: true });
  const timer = setTimeout(abort, 8000);
  try {
    if (callerSignal?.aborted) abort();
    return await Promise.race([
      interrupted,
      (async () => {
        if (controller.signal.aborted)
          throw new Error("research-feed-unavailable");
        const response = await fetcher(PUBLIC_RESEARCH_FEED_PATH, {
          method: "GET",
          mode: "same-origin",
          credentials: "omit",
          redirect: "error",
          referrerPolicy: "no-referrer",
          cache: "no-store",
          headers: { Accept: "application/json" },
          signal: controller.signal,
        });
        if (
          !response.ok ||
          response.redirected ||
          !response.body ||
          !/^application\/json(?:\s*;|$)/i.test(
            response.headers.get("content-type") ?? "",
          )
        )
          throw new Error("research-feed-unavailable");
        const length = response.headers.get("content-length");
        if (
          length !== null &&
          (!/^\d+$/.test(length) ||
            Number(length) > PUBLIC_RESEARCH_FEED_MAX_BYTES)
        )
          return invalid();
        const reader = response.body.getReader(),
          decoder = new TextDecoder("utf-8", { fatal: true });
        let size = 0,
          raw = "";
        try {
          while (true) {
            const { done, value } = await reader.read();
            if (done) break;
            size += value.byteLength;
            if (size > PUBLIC_RESEARCH_FEED_MAX_BYTES) return invalid();
            raw += decoder.decode(value, { stream: true });
          }
          raw += decoder.decode();
        } finally {
          void reader.cancel().catch(() => undefined);
        }
        return parsePublicResearchFeed(raw);
      })(),
    ]);
  } finally {
    controller.abort();
    clearTimeout(timer);
    callerSignal?.removeEventListener("abort", abort);
  }
}
