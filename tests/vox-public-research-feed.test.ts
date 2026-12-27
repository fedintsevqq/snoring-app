import { test } from "node:test";
import assert from "node:assert/strict";
import {
  parsePublicResearchFeed,
  fetchPublicResearchFeed,
  publicResearchFreshness,
  PUBLIC_RESEARCH_FEED_MAX_BYTES,
  PUBLIC_RESEARCH_FEED_PATH,
} from "../src/lib/vox-public-research-feed";

const generatedAt = "2026-12-27T09:00:00.000Z";
const topicIds = [
  "sleep-apnea-acoustics",
  "wearables-sleep",
  "sleep-cardiovascular",
  "sleep-clinical-guidelines",
  "sleep-apnea-acoustic-evidence",
];
const sourceChecks = topicIds.flatMap((topicId) =>
  ["pubmed", "europe-pmc"].map((source) => ({ topicId, source, status: "ok" })),
);
const fixture = () => ({
  schema: "vox-public-research-feed/1",
  generatedAt,
  freshnessTargetHours: 24,
  queryPolicy: "fixed-public-topics-no-personal-data",
  clinicalRagEligible: false,
  reviewPolicy:
    "human-review-required; metadata-only; no abstract or full text",
  complete: true,
  sourceChecks,
  retractionChecks: [
    { doi: "10.1234/qa", status: "no-indicator-in-crossref-at-check" },
  ],
  records: [
    {
      pmid: "12345",
      doi: "10.1234/qa",
      title: "Synthetic publication metadata",
      journal: "Synthetic journal",
      published: "2027/01/01 00:00",
      publicationTypes: ["Preprint"],
      evidenceClass: "publication-candidate",
      sources: ["pubmed"],
      topicIds: [topicIds[0]],
      referenceUrl: "https://invalid.example/never-open",
      reviewStatus: "unreviewed",
      clinicalRagEligible: false,
      retractionStatus: "no-indicator-in-crossref-at-check",
    },
  ],
});
const parse = (data: unknown) => parsePublicResearchFeed(JSON.stringify(data));
test("metadata only: recompute canonical URL, future date, preprint and quarantine", () => {
  const feed = parse(fixture());
  assert.equal(feed.complete, true);
  assert.equal(feed.clinicalRagEligible, false);
  const row = feed.records[0];
  assert.equal(row.referenceUrl, "https://pubmed.ncbi.nlm.nih.gov/12345/");
  assert.equal(row.publicationDateStatus, "future-reported-date");
  assert.equal(row.evidenceClass, "preprint");
  assert.equal(row.reviewStatus, "unreviewed");
  assert.equal(row.clinicalRagEligible, false);
  assert.doesNotMatch(JSON.stringify(feed), /invalid\.example/);
});
test("older three-topic manifests are partial and unverified retraction cannot be promoted", () => {
  const input = fixture();
  input.sourceChecks = sourceChecks.slice(0, 6);
  input.retractionChecks = [];
  const feed = parse(input);
  assert.equal(feed.complete, false);
  assert.equal(feed.records[0].retractionStatus, "unknown");
});
test("reject malformed identities, duplicates, unknown topic/source, forged clinical eligibility and extra payload", () => {
  for (const mutate of [
    (f: ReturnType<typeof fixture>) => {
      f.records[0].pmid = "../evil";
    },
    (f: ReturnType<typeof fixture>) => {
      f.records[0].doi = "https://evil.invalid";
    },
    (f: ReturnType<typeof fixture>) => {
      f.records.push({ ...f.records[0] });
    },
    (f: ReturnType<typeof fixture>) => {
      f.records[0].topicIds = ["private-diary"];
    },
    (f: ReturnType<typeof fixture>) => {
      f.records[0].sources = ["untrusted"];
    },
    (f: ReturnType<typeof fixture>) => {
      f.clinicalRagEligible = true;
    },
    (f: ReturnType<typeof fixture>) => {
      f.records[0].clinicalRagEligible = true;
    },
    (f: ReturnType<typeof fixture>) => {
      Object.assign(f.records[0], { abstractText: "SENSITIVE_SENTINEL" });
    },
    (f: ReturnType<typeof fixture>) => {
      f.generatedAt = "2026-02-31T12:00:00.000Z";
    },
    (f: ReturnType<typeof fixture>) => {
      f.records[0].published = "2026-02-31";
    },
  ]) {
    const data = fixture();
    mutate(data);
    assert.throws(() => parse(data));
  }
  assert.throws(() =>
    parsePublicResearchFeed(" ".repeat(PUBLIC_RESEARCH_FEED_MAX_BYTES + 1)),
  );
});
test("only fixed same-origin public feed GET; reject redirect, status, content type, declared or actual size", async () => {
  let calls = 0;
  const result = await fetchPublicResearchFeed(async (input, init) => {
    calls++;
    assert.equal(input, PUBLIC_RESEARCH_FEED_PATH);
    assert.equal(init?.method, "GET");
    assert.equal(init?.credentials, "omit");
    assert.equal(init?.mode, "same-origin");
    assert.equal(init?.redirect, "error");
    assert.equal(init?.referrerPolicy, "no-referrer");
    assert.equal(init?.body, undefined);
    assert.ok(init?.signal);
    return new Response(JSON.stringify(fixture()), {
      headers: { "content-type": "application/json" },
    });
  });
  assert.equal(calls, 1);
  assert.equal(result.records.length, 1);
  for (const response of [
    new Response("not found", { status: 404 }),
    new Response("<html>fallback</html>", {
      headers: { "content-type": "text/html" },
    }),
    new Response("{}", {
      headers: {
        "content-type": "application/json",
        "content-length": String(PUBLIC_RESEARCH_FEED_MAX_BYTES + 1),
      },
    }),
    new Response(" ".repeat(PUBLIC_RESEARCH_FEED_MAX_BYTES + 1), {
      headers: { "content-type": "application/json" },
    }),
  ])
    await assert.rejects(() => fetchPublicResearchFeed(async () => response));
  await assert.rejects(() =>
    fetchPublicResearchFeed(async () =>
      Response.redirect("https://invalid.example/"),
    ),
  );
});

test("explicit cancellation bounds a hung fetch and future/stale snapshots never claim freshness", async () => {
  const controller = new AbortController();
  let signal: AbortSignal | undefined;
  const pending = fetchPublicResearchFeed(async (_input, init) => {
    signal = init?.signal ?? undefined;
    return await new Promise<Response>(() => {});
  }, controller.signal);
  controller.abort();
  await assert.rejects(() => pending);
  assert.equal(signal?.aborted, true);
  const feed = parse(fixture());
  assert.equal(
    publicResearchFreshness(feed, Date.parse(generatedAt) - 1).state,
    "future",
  );
  assert.equal(
    publicResearchFreshness(feed, Date.parse(generatedAt) + 25 * 3600000).state,
    "stale",
  );
});
