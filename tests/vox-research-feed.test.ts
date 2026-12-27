import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import {
  RESEARCH_TOPICS,
  collectResearchFeed,
  parseEuropePmc,
  parsePubMed,
  checkCrossref,
} from "../scripts/vox-rag/research-feed.mjs";

const json = (value: unknown) =>
  new Response(JSON.stringify(value), {
    headers: { "content-type": "application/json" },
  });
const now = new Date("2026-12-27T09:00:00Z");
const pause = async () => {};
const primary = {
  title: "Synthetic acoustic research metadata",
  pmid: "12345",
  doi: "10.1234/QA-test",
  journalTitle: "Synthetic journal",
  firstPublicationDate: "2026-12-20",
  pubType: "systematic review",
  source: "MED",
  abstractText: "PRIVATE_OR_COPYRIGHT_SENTINEL",
};

test("metadata parsers never retain abstract, full text or arbitrary provider URL", () => {
  const [row] = parseEuropePmc(
    {
      resultList: {
        result: [
          {
            ...primary,
            fullTextUrl: "https://evil.invalid",
            notes: "PRIVATE_SENTINEL",
          },
        ],
      },
    },
    RESEARCH_TOPICS[0].id,
  );
  assert.equal(row?.doi, "10.1234/qa-test");
  assert.equal(row?.referenceUrl, "https://pubmed.ncbi.nlm.nih.gov/12345/");
  assert.equal(row?.evidenceClass, "systematic-review-candidate");
  assert.equal(row?.clinicalRagEligible, false);
  assert.doesNotMatch(
    JSON.stringify(row),
    /PRIVATE|evil\.invalid|abstractText|fullTextUrl/,
  );
  assert.deepEqual(
    parseEuropePmc(
      {
        resultList: {
          result: [
            {
              title: "Invalid",
              pmid: "<script>",
              doi: "https://evil.invalid/",
            },
          ],
        },
      },
      "x",
    ),
    [],
  );
  assert.throws(() => parseEuropePmc({}, "x"), /invalid/);
});

test("PubMed only accepts IDs from bounded fixed-topic search", () => {
  const rows = parsePubMed(
    {
      result: {
        uids: ["12345", "99999"],
        "12345": {
          title: "Candidate",
          pubtype: ["Clinical Trial"],
          articleids: [{ idtype: "doi", value: "10.1234/a" }],
        },
        "99999": { title: "unrequested" },
      },
    },
    "topic",
    ["12345"],
  );
  assert.equal(rows.length, 1);
  assert.equal(rows[0]?.evidenceClass, "trial-candidate");
  assert.equal(rows[0]?.reviewStatus, "unreviewed");
});

test("Crossref update and retraction signals cannot become accepted clinical evidence", () => {
  assert.equal(
    checkCrossref(
      {
        message: {
          DOI: "10.1234/a",
          "updated-by": [{ type: "retraction", source: "retraction-watch" }],
        },
      },
      "10.1234/a",
    ),
    "flagged",
  );
  assert.equal(
    checkCrossref(
      { message: { DOI: "10.1234/a", "updated-by": [{ type: "correction" }] } },
      "10.1234/a",
    ),
    "update-review-required",
  );
  assert.equal(
    checkCrossref({ message: { DOI: "10.1234/other" } }, "10.1234/a"),
    "unknown",
  );
  assert.equal(
    checkCrossref({ message: { DOI: "10.1234/a" } }, "10.1234/a"),
    "no-indicator-in-crossref-at-check",
  );
});

test("fresh feed deduplicates fixed topics, quarantines every result, never sends a personal question", async () => {
  const calls: URL[] = [];
  const fetcher: typeof fetch = async (input, init) => {
    const target = new URL(String(input));
    calls.push(target);
    assert.equal(init?.method, "GET");
    assert.equal(init?.redirect, "error");
    if (target.hostname === "www.ebi.ac.uk")
      return json({
        resultList: {
          result: [
            primary,
            {
              title: "Retracted publication: synthetic",
              pmid: "87654",
              doi: "10.1234/retracted",
              pubType: "Retracted Publication",
            },
            {
              title: "Synthetic preprint",
              doi: "10.1234/preprint",
              firstPublicationDate: "2027-01-04",
              source: "PPR",
              pubType: "preprint",
            },
          ],
        },
      });
    if (target.pathname.endsWith("esearch.fcgi"))
      return json({ esearchresult: { idlist: ["12345"] } });
    if (target.pathname.endsWith("esummary.fcgi"))
      return json({
        result: {
          uids: ["12345"],
          "12345": {
            title: primary.title,
            pubtype: ["Systematic Review"],
            articleids: [{ idtype: "doi", value: primary.doi }],
            abstract: primary.abstractText,
          },
        },
      });
    if (target.hostname === "api.crossref.org")
      return json({
        message: {
          DOI: decodeURIComponent(target.pathname.split("/works/")[1]),
          "updated-by": [],
        },
      });
    throw Error("unexpected host");
  };
  const feed = await collectResearchFeed({ fetcher, now, pause });
  assert.equal(feed.complete, true);
  assert.equal(feed.records.length, 3);
  assert.equal(feed.generatedAt, now.toISOString());
  assert.ok(
    feed.records.every(
      (r) => !r.clinicalRagEligible && r.reviewStatus === "unreviewed",
    ),
  );
  assert.equal(feed.records.find((r) => r.pmid === "12345")?.sources.length, 2);
  assert.equal(
    feed.records.find((r) => r.pmid === "12345")?.topicIds.length,
    RESEARCH_TOPICS.length,
  );
  assert.equal(
    feed.records.find((r) => r.pmid === "87654")?.retractionStatus,
    "flagged",
  );
  assert.equal(
    feed.records.find((r) => r.doi === "10.1234/preprint")?.evidenceClass,
    "preprint",
  );
  assert.equal(
    feed.records.find((r) => r.doi === "10.1234/preprint")
      ?.publicationDateStatus,
    "future-reported-date",
  );
  assert.doesNotMatch(JSON.stringify(feed), /PRIVATE_OR_COPYRIGHT_SENTINEL/);
  assert.ok(
    calls.every((u) =>
      ["www.ebi.ac.uk", "eutils.ncbi.nlm.nih.gov", "api.crossref.org"].includes(
        u.hostname,
      ),
    ),
  );
  assert.ok(
    calls
      .filter((u) => u.pathname.endsWith("esearch.fcgi"))
      .every((u) =>
        RESEARCH_TOPICS.some((t) => t.pubmed === u.searchParams.get("term")),
      ),
  );
});

test("network errors produce partial/unknown status, never a fake verified feed", async () => {
  const fetcher: typeof fetch = async (input) => {
    const u = new URL(String(input));
    if (u.hostname === "www.ebi.ac.uk")
      return json({ resultList: { result: [primary] } });
    throw Error("offline");
  };
  const feed = await collectResearchFeed({ fetcher, now, pause });
  assert.equal(feed.complete, false);
  assert.equal(feed.records.length, 1);
  assert.equal(feed.records[0]?.retractionStatus, "unknown");
  assert.ok(feed.sourceChecks.some((x) => x.status === "unavailable"));
  const empty = await collectResearchFeed({
    fetcher: async () => new Response(null, { status: 503 }),
    now,
    pause,
  });
  assert.equal(empty.complete, false);
  assert.deepEqual(empty.records, []);
});

test("scheduled research discovery has read-only rights and uploads only unreviewed metadata", () => {
  const yaml = readFileSync(
    new URL("../.github/workflows/vox-research-refresh.yml", import.meta.url),
    "utf8",
  );
  assert.match(yaml, /permissions:\s*\n\s*contents: read/);
  assert.match(yaml, /--refresh-public-metadata/);
  assert.match(yaml, /public-research-feed(?:-partial)?\.json/);
  assert.doesNotMatch(
    yaml,
    /contents: write|gh release|git push|\$\{\{ secrets\./,
  );
});
