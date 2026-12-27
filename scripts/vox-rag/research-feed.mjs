// Public scholarly metadata only. Never accepts a personal question, clinical
// observation, file path, abstract, patient record or arbitrary request URL.
import { mkdir, writeFile, rename } from "node:fs/promises";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { randomUUID } from "node:crypto";

export const RESEARCH_TOPICS = Object.freeze([
  {
    id: "sleep-apnea-acoustics",
    pubmed:
      '("Sleep Apnea, Obstructive"[Mesh] OR obstructive sleep apnea[tiab]) AND (audio[tiab] OR acoustic[tiab] OR snoring[tiab] OR smartphone[tiab])',
    europe:
      '(TITLE_ABS:"obstructive sleep apnea" OR TITLE_ABS:"obstructive sleep apnoea") AND (TITLE_ABS:audio OR TITLE_ABS:acoustic OR TITLE_ABS:snoring)',
  },
  {
    id: "sleep-apnea-acoustic-evidence",
    pubmed:
      '("Sleep Apnea, Obstructive"[Mesh] OR obstructive sleep apnea[tiab]) AND (audio[tiab] OR acoustic[tiab] OR snoring[tiab]) AND (systematic review[pt] OR meta-analysis[pt] OR validation study[pt])',
    europe:
      '(TITLE_ABS:"obstructive sleep apnea" OR TITLE_ABS:"obstructive sleep apnoea") AND (TITLE_ABS:audio OR TITLE_ABS:acoustic OR TITLE_ABS:snoring) AND (PUB_TYPE:"systematic review" OR PUB_TYPE:"meta-analysis" OR TITLE_ABS:validation)',
  },
  {
    id: "wearables-sleep",
    pubmed:
      "(sleep[tiab] OR apnea[tiab]) AND (wearable[tiab] OR smartwatch[tiab]) AND (validation[tiab] OR oximetry[tiab])",
    europe:
      "(TITLE_ABS:sleep OR TITLE_ABS:apnea) AND (TITLE_ABS:wearable OR TITLE_ABS:smartwatch) AND (TITLE_ABS:validation OR TITLE_ABS:oximetry)",
  },
  {
    id: "sleep-clinical-guidelines",
    pubmed:
      '("Sleep Apnea, Obstructive"[Mesh] OR obstructive sleep apnea[tiab]) AND (practice guideline[pt] OR guideline[pt] OR consensus[tiab])',
    europe:
      '(TITLE_ABS:"obstructive sleep apnea" OR TITLE_ABS:"obstructive sleep apnoea") AND (PUB_TYPE:"practice guideline" OR PUB_TYPE:guideline OR TITLE_ABS:consensus)',
  },
  {
    id: "sleep-cardiovascular",
    pubmed:
      '("Sleep Apnea, Obstructive"[Mesh] OR obstructive sleep apnea[tiab]) AND (blood pressure[tiab] OR cardiovascular[tiab])',
    europe:
      'TITLE_ABS:"obstructive sleep apnea" AND (TITLE_ABS:"blood pressure" OR TITLE_ABS:cardiovascular)',
  },
]);
const MAX_RECORDS_PER_SOURCE = 5;
const MAX_BYTES = 2 * 1024 * 1024;
const ALLOWED_ORIGINS = new Set([
  "https://eutils.ncbi.nlm.nih.gov",
  "https://www.ebi.ac.uk",
  "https://api.crossref.org",
]);
const text = (value, limit = 350) =>
  typeof value === "string"
    ? value
        .replace(/[\u0000-\u001f\u007f]/g, " ")
        .replace(/<[^>]*>/g, "")
        .trim()
        .slice(0, limit)
    : null;
const pmid = (value) =>
  /^\d{1,12}$/.test(String(value ?? "")) ? String(value) : null;
const doi = (value) =>
  typeof value === "string" &&
  /^10\.\d{4,9}\/[\x21-\x7e]{1,190}$/.test(value.trim()) &&
  !/[<>"'\\?#]/.test(value.trim())
    ? value.trim().toLowerCase()
    : null;
const pubTypes = (values) =>
  [
    ...new Set(
      (Array.isArray(values)
        ? values
        : typeof values === "string"
          ? values.split(/[;,]/)
          : []
      )
        .map((v) => text(v, 120))
        .filter(Boolean),
    ),
  ].slice(0, 15);
const dateText = (value) => text(value, 40);
function flag(record) {
  return /\bretract(?:ed|ion)\b|\bwithdraw(?:n|al)\b|expression of concern/i.test(
    [record.title, ...record.publicationTypes].join(" "),
  );
}
function classify(types, source) {
  const combined = types.join(" ");
  if (/preprint/i.test(combined) || source === "PPR") return "preprint";
  if (/guideline|practice guideline/i.test(combined))
    return "guideline-candidate";
  if (/systematic review|meta-analysis/i.test(combined))
    return "systematic-review-candidate";
  if (/randomized controlled trial|clinical trial/i.test(combined))
    return "trial-candidate";
  return "publication-candidate";
}
function baseRecord({
  title,
  journal,
  published,
  pmidValue,
  doiValue,
  types,
  source,
  topic,
  recordSource,
}) {
  const p = pmid(pmidValue),
    d = doi(doiValue),
    safeTitle = text(title);
  if ((!p && !d) || !safeTitle) return null;
  return {
    pmid: p,
    doi: d,
    title: safeTitle,
    journal: text(journal, 180),
    published: dateText(published),
    reportedDates: [{ source, date: dateText(published) }],
    publicationDateStatus: "date-not-exact",
    publicationTypes: types,
    evidenceClass: classify(types, recordSource),
    sources: [source],
    topicIds: [topic],
    referenceUrl: p
      ? `https://pubmed.ncbi.nlm.nih.gov/${p}/`
      : `https://doi.org/${d}`,
    reviewStatus: "unreviewed",
    clinicalRagEligible: false,
    retractionStatus: "unknown",
  };
}
export function parseEuropePmc(payload, topic) {
  const rows = payload?.resultList?.result;
  if (!Array.isArray(rows)) throw new Error("invalid-europe-pmc-schema");
  return rows
    .slice(0, MAX_RECORDS_PER_SOURCE)
    .map((r) =>
      baseRecord({
        title: r?.title,
        journal: r?.journalTitle,
        published: r?.firstPublicationDate ?? r?.pubYear,
        pmidValue: r?.pmid ?? (r?.source === "MED" ? r?.id : null),
        doiValue: r?.doi,
        types: pubTypes(r?.pubType),
        source: "europe-pmc",
        topic,
        recordSource: r?.source,
      }),
    )
    .filter(Boolean);
}
export function parsePubMed(payload, topic, requestedIds) {
  const result = payload?.result;
  if (!result || !Array.isArray(result.uids))
    throw new Error("invalid-pubmed-schema");
  const allowed = new Set(requestedIds);
  return result.uids
    .slice(0, MAX_RECORDS_PER_SOURCE)
    .filter((id) => allowed.has(String(id)))
    .map((uid) => {
      const r = result[uid];
      const ids = Array.isArray(r?.articleids) ? r.articleids : [];
      return baseRecord({
        title: r?.title,
        journal: r?.fulljournalname ?? r?.source,
        published: r?.sortpubdate ?? r?.pubdate,
        pmidValue: uid,
        doiValue: ids.find((x) => x?.idtype === "doi")?.value,
        types: pubTypes(r?.pubtype),
        source: "pubmed",
        topic,
        recordSource: "MED",
      });
    })
    .filter(Boolean);
}
export function checkCrossref(payload, expectedDoi) {
  const message = payload?.message;
  if (doi(message?.DOI) !== expectedDoi) return "unknown";
  const updates = [
    ...(Array.isArray(message?.["updated-by"]) ? message["updated-by"] : []),
    ...(Array.isArray(message?.["update-to"]) ? message["update-to"] : []),
  ];
  if (
    updates.some((x) =>
      /retract|withdraw|expression.of.concern/i.test(
        String(x?.type ?? x?.["update-type"] ?? ""),
      ),
    )
  )
    return "flagged";
  // Treat any correction/update as a hold, never treat a registry miss as proof of validity.
  if (updates.length) return "update-review-required";
  return "no-indicator-in-crossref-at-check";
}
function dedupe(rows) {
  const records = [];
  for (const record of rows) {
    const existing = records.find(
      (r) =>
        (r.pmid && record.pmid && r.pmid === record.pmid) ||
        (r.doi && record.doi && r.doi === record.doi),
    );
    if (!existing) {
      records.push(record);
      continue;
    }
    existing.pmid ??= record.pmid;
    existing.doi ??= record.doi;
    existing.sources = [...new Set([...existing.sources, ...record.sources])];
    for (const date of record.reportedDates)
      if (
        !existing.reportedDates.some(
          (x) => x.source === date.source && x.date === date.date,
        )
      )
        existing.reportedDates.push(date);
    existing.topicIds = [
      ...new Set([...existing.topicIds, ...record.topicIds]),
    ];
    existing.publicationTypes = [
      ...new Set([...existing.publicationTypes, ...record.publicationTypes]),
    ];
    existing.evidenceClass = classify(
      existing.publicationTypes,
      existing.evidenceClass === "preprint" ||
        record.evidenceClass === "preprint"
        ? "PPR"
        : "MED",
    );
    if (flag(record)) existing.retractionStatus = "flagged";
    if (existing.pmid)
      existing.referenceUrl = `https://pubmed.ncbi.nlm.nih.gov/${existing.pmid}/`;
  }
  return records;
}
function url(base, params) {
  const u = new URL(base);
  for (const [k, v] of Object.entries(params)) u.searchParams.set(k, String(v));
  return u;
}
async function boundedJson(fetcher, target) {
  if (
    !ALLOWED_ORIGINS.has(target.origin) ||
    target.protocol !== "https:" ||
    target.username ||
    target.password
  )
    throw new Error("source-not-allowed");
  const response = await fetcher(target, {
    method: "GET",
    headers: { Accept: "application/json" },
    redirect: "error",
    signal: AbortSignal.timeout(10_000),
  });
  if (!response.ok || !response.body) throw new Error("source-unavailable");
  const declared = Number(response.headers.get("content-length"));
  if (declared > MAX_BYTES) throw new Error("source-too-large");
  const reader = response.body.getReader(),
    chunks = [];
  let size = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > MAX_BYTES) throw new Error("source-too-large");
      chunks.push(value);
    }
  } finally {
    await reader.cancel().catch(() => undefined);
  }
  return JSON.parse(Buffer.concat(chunks).toString("utf8"));
}
const wait = (ms) => new Promise((resolveWait) => setTimeout(resolveWait, ms));
export async function collectResearchFeed({
  fetcher = globalThis.fetch,
  now = new Date(),
  pause = wait,
} = {}) {
  const rows = [],
    sourceChecks = [];
  for (const topic of RESEARCH_TOPICS) {
    try {
      await pause(1_000);
      const p = await boundedJson(
        fetcher,
        url("https://www.ebi.ac.uk/europepmc/webservices/rest/search", {
          query: topic.europe,
          format: "json",
          resultType: "lite",
          pageSize: MAX_RECORDS_PER_SOURCE,
          sort: "FIRST_PDATE_D desc",
        }),
      );
      rows.push(...parseEuropePmc(p, topic.id));
      sourceChecks.push({
        topicId: topic.id,
        source: "europe-pmc",
        status: "ok",
      });
    } catch {
      sourceChecks.push({
        topicId: topic.id,
        source: "europe-pmc",
        status: "unavailable",
      });
    }
    try {
      // Fixed public topic; sequential requests and delay stay below NCBI's unkeyed limit.
      await pause(1_000);
      const found = await boundedJson(
        fetcher,
        url("https://eutils.ncbi.nlm.nih.gov/entrez/eutils/esearch.fcgi", {
          db: "pubmed",
          term: topic.pubmed,
          retmode: "json",
          retmax: MAX_RECORDS_PER_SOURCE,
          sort: "pub date",
          tool: "snorvox-qa-research",
        }),
      );
      if (!Array.isArray(found?.esearchresult?.idlist))
        throw new Error("invalid-pubmed-search");
      const ids = found.esearchresult.idlist
        .map(pmid)
        .filter(Boolean)
        .slice(0, MAX_RECORDS_PER_SOURCE);
      if (ids.length) {
        await pause(1_000);
        const p = await boundedJson(
          fetcher,
          url("https://eutils.ncbi.nlm.nih.gov/entrez/eutils/esummary.fcgi", {
            db: "pubmed",
            id: ids.join(","),
            retmode: "json",
            tool: "snorvox-qa-research",
          }),
        );
        rows.push(...parsePubMed(p, topic.id, ids));
      }
      sourceChecks.push({ topicId: topic.id, source: "pubmed", status: "ok" });
    } catch {
      sourceChecks.push({
        topicId: topic.id,
        source: "pubmed",
        status: "unavailable",
      });
    }
  }
  const records = dedupe(rows);
  const retractionChecks = [];
  const exactDate = (value) => {
    const m =
      typeof value === "string" &&
      value.match(/^(\d{4})[-/](\d{2})[-/](\d{2})(?:$|[ T])/);
    if (!m) return null;
    const d = new Date(`${m[1]}-${m[2]}-${m[3]}T00:00:00Z`);
    const day = `${m[1]}-${m[2]}-${m[3]}`;
    return Number.isFinite(d.getTime()) && d.toISOString().slice(0, 10) === day
      ? day
      : null;
  };
  const asOfDay = now.toISOString().slice(0, 10);
  for (const record of records) {
    const dates = [
      ...new Set(
        record.reportedDates.map((x) => exactDate(x.date)).filter(Boolean),
      ),
    ];
    record.publicationDateStatus = dates.some((day) => day > asOfDay)
      ? "future-reported-date"
      : dates.length > 1
        ? "conflicting-reported-dates"
        : dates.length === 1
          ? "reported-date"
          : "date-not-exact";
    if (record.retractionStatus === "flagged" || flag(record)) {
      record.retractionStatus = "flagged";
      continue;
    }
    if (!record.doi) continue;
    try {
      await pause(1_000);
      const p = await boundedJson(
        fetcher,
        url(
          "https://api.crossref.org/works/" + encodeURIComponent(record.doi),
          {},
        ),
      );
      record.retractionStatus = checkCrossref(p, record.doi);
      retractionChecks.push({
        doi: record.doi,
        status: record.retractionStatus,
      });
    } catch {
      retractionChecks.push({ doi: record.doi, status: "unknown" });
    }
  }
  return {
    schema: "vox-public-research-feed/1",
    generatedAt: now.toISOString(),
    freshnessTargetHours: 24,
    queryPolicy: "fixed-public-topics-no-personal-data",
    clinicalRagEligible: false,
    reviewPolicy:
      "human-review-required; metadata-only; no abstract or full text",
    complete: sourceChecks.every((x) => x.status === "ok"),
    sourceChecks,
    retractionChecks,
    records,
  };
}
const root = fileURLToPath(new URL("../../", import.meta.url));
export async function refreshResearchFeed() {
  const feed = await collectResearchFeed();
  if (!feed.records.length)
    throw new Error("No metadata returned; previous cache left unchanged");
  const out = resolve(
    root,
    ".qa/vox-rag",
    feed.complete
      ? "public-research-feed.json"
      : "public-research-feed-partial.json",
  );
  await mkdir(dirname(out), { recursive: true });
  const temporary = out + "." + randomUUID() + ".tmp";
  await writeFile(temporary, JSON.stringify(feed, null, 2) + "\n", {
    flag: "wx",
  });
  await rename(temporary, out);
  return {
    output: out,
    records: feed.records.length,
    complete: feed.complete,
    generatedAt: feed.generatedAt,
    sourceChecks: feed.sourceChecks,
  };
}
if (
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  if (
    process.argv.length !== 3 ||
    process.argv[2] !== "--refresh-public-metadata"
  ) {
    console.log(
      "Opt-in public research metadata only: node scripts/vox-rag/research-feed.mjs --refresh-public-metadata",
    );
    process.exitCode = 2;
  } else {
    refreshResearchFeed()
      .then((result) => console.log(JSON.stringify(result, null, 2)))
      .catch((error) => {
        console.error(
          error instanceof Error ? error.message : "Research refresh failed",
        );
        process.exitCode = 1;
      });
  }
}
