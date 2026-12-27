import { z } from "zod";

// Development-only preview of an UNREVIEWED editorial schema. This adapter
// deliberately cannot authorize display, retrieval, model use, or publication.
export type W1Language = "ru" | "en";
export const w1QaPreviewEnabled = (
  mode: string | undefined,
  flag: string | undefined,
) => mode === "development" && flag === "1";
const flags = {
  editorialStatus: z.literal("FINAL_V1"),
  reviewStatus: z.literal("AI_GENERATED_UNREVIEWED"),
  trainingEligible: z.literal(false),
  clinicalRagEligible: z.literal(false),
  evaluationEligible: z.literal(false),
  productionEnabled: z.literal(false),
  publicDisplayApproved: z.literal(false),
  independentReview: z.literal(false),
  rightsApproved: z.literal(false),
};
const boundedText = z
  .string()
  .min(1)
  .max(2000)
  .refine((v) => v.trim().length > 0);
const bilingual = z.object({ ru: boundedText, en: boundedText }).strict();
const digest = z.string().regex(/^[a-f0-9]{64}$/);
const date = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/)
  .refine((v) => {
    const t = Date.parse(v);
    return Number.isFinite(t) && new Date(t).toISOString().slice(0, 10) === v;
  });
const sourceId = z.string().regex(/^[A-Z][A-Z0-9+]{0,15}$/);
const identifier = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._+-]{0,39}$/);
const sourceHosts = new Set([
  "medlineplus.gov",
  "pmc.ncbi.nlm.nih.gov",
  "www.cdc.gov",
  "www.fda.gov",
  "www.frontiersin.org",
  "www.mdpi.com",
  "www.nhlbi.nih.gov",
]);
const termsHosts = new Set([
  "creativecommons.org",
  "medlineplus.gov",
  "www.cdc.gov",
  "www.fda.gov",
  "www.nhlbi.nih.gov",
]);
function checkedHttpsUrl(value: string, hosts: Set<string>) {
  try {
    const u = new URL(value);
    return (
      u.protocol === "https:" &&
      hosts.has(u.hostname) &&
      !u.username &&
      !u.password &&
      !u.port &&
      !u.search &&
      !u.hash &&
      u.href === value
    );
  } catch {
    return false;
  }
}
const creditId = z.enum(["NIH", "NLM", "FDA", "CDC", "CC4"]);
const noticeId = z.enum([
  "general",
  "preview",
  "CC4",
  "H03",
  "H07",
  "CDC",
  "neutral",
]);
const source = z
  .object({
    id: sourceId,
    reference: boundedText,
    url: z
      .string()
      .max(2048)
      .refine((v) => checkedHttpsUrl(v, sourceHosts)),
    date,
    checked: date,
    doi: boundedText.nullable(),
    creditKey: creditId,
    copyright: boundedText.nullable(),
    termsUrl: z
      .string()
      .max(2048)
      .refine((v) => checkedHttpsUrl(v, termsHosts)),
    originMetadataHash: digest,
  })
  .strict();
const claim = z
  .object({
    id: identifier,
    text: bilingual,
    sourceIds: z.array(sourceId).min(1).max(16),
    textSha256: z.object({ ru: digest, en: digest }).strict(),
  })
  .strict();
const card = z
  .object({
    id: identifier,
    version: identifier,
    number: z.number().int().min(1).max(12),
    group: z.number().int().min(0).max(3),
    topicCandidate: identifier,
    topicConfirmed: z.literal(false),
    title: bilingual,
    claims: z.array(claim).min(1).max(3),
    sources: z.array(sourceId).min(1).max(16),
    credits: z.array(creditId).min(1).max(5),
    noticeKeys: z.array(noticeId).min(1).max(7),
    ...flags,
    reviewSha256: digest,
  })
  .strict();
const documentSchema = z
  .object({
    schema: z.literal("vox.w1.bilingual.editorial/1"),
    ...flags,
    scope: boundedText,
    languages: z.tuple([z.literal("ru"), z.literal("en")]),
    authored: date,
    sections: z.array(bilingual).min(1).max(4),
    notices: z.partialRecord(noticeId, bilingual),
    credits: z.partialRecord(creditId, boundedText),
    sources: z.record(sourceId, source),
    cards: z.array(card).min(1).max(12),
  })
  .strict();
export type W1Draft = z.infer<typeof documentSchema>;
const unique = (values: readonly (string | number)[]) =>
  new Set(values).size === values.length;
const own = (record: object, key: string) => Object.hasOwn(record, key);
const sha256 = async (value: string) =>
  Array.from(
    new Uint8Array(
      await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value)),
    ),
    (b) => b.toString(16).padStart(2, "0"),
  ).join("");

// Input must be bounded plain JSON from a trusted local developer fixture.
// This parser validates structure and claim text hashes, NOT clinical evidence,
// source metadata, rights, or independent review receipts. No runtime import path.
export async function validateW1EducationalDraft(
  input: unknown,
): Promise<W1Draft | null> {
  try {
    const parsed = documentSchema.safeParse(input);
    if (!parsed.success) return null;
    const d = parsed.data;
    const ids = Object.keys(d.sources);
    if (
      ids.length < 1 ||
      ids.length > 16 ||
      !own(d.notices, "general") ||
      !own(d.notices, "preview") ||
      !unique(d.cards.map((x) => x.id)) ||
      !unique(d.cards.map((x) => x.number)) ||
      !unique(Object.values(d.sources).map((x) => x.url))
    )
      return null;
    const claims = d.cards.flatMap((c) => c.claims);
    if (
      claims.length > 24 ||
      !unique(claims.map((x) => x.id)) ||
      !unique(claims.map((x) => x.textSha256.ru)) ||
      !unique(claims.map((x) => x.textSha256.en))
    )
      return null;
    for (const [id, s] of Object.entries(d.sources))
      if (id !== s.id || !own(d.credits, s.creditKey)) return null;
    for (const c of d.cards) {
      if (
        c.group >= d.sections.length ||
        !unique(c.sources) ||
        !unique(c.credits) ||
        !unique(c.noticeKeys) ||
        !c.noticeKeys.includes("general") ||
        !c.sources.every((id) => own(d.sources, id)) ||
        !c.credits.every((id) => own(d.credits, id)) ||
        !c.noticeKeys.every((id) => own(d.notices, id))
      )
        return null;
      if (!c.sources.every((id) => c.credits.includes(d.sources[id].creditKey)))
        return null;
      for (const q of c.claims) {
        if (
          !unique(q.sourceIds) ||
          !q.sourceIds.every((id) => c.sources.includes(id))
        )
          return null;
        for (const lang of d.languages)
          if ((await sha256(q.text[lang])) !== q.textSha256[lang]) return null;
      }
    }
    return d;
  } catch {
    return null;
  }
}
