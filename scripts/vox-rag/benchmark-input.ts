/** Fixed checked-in synthetic fixture only; stdout is an internal pipe, not user-facing report. */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import {
  VOX_KNOWLEDGE_TOPICS,
  VOX_KNOWLEDGE_SOURCES,
  VOX_KNOWLEDGE_VERSION,
  resolveVoxKnowledge,
  getVoxKnowledge,
} from "../../src/lib/vox-knowledge";
import { getVoxSafetyResponse } from "../../src/lib/vox-safety";
import { resolveVoxQuestion } from "../../src/lib/vox-conversation";

const fixture = JSON.parse(
  readFileSync(resolve("tests/fixtures/vox-rag-eval-v1.json"), "utf8"),
) as unknown;
const isRecord = (x: unknown): x is Record<string, unknown> =>
  x !== null && typeof x === "object" && !Array.isArray(x);
const oneOf = (x: unknown, values: readonly string[]) =>
  typeof x === "string" && values.includes(x);
const ids = VOX_KNOWLEDGE_TOPICS.map((x) => x.id);
const sourceIds = Object.keys(VOX_KNOWLEDGE_SOURCES);
const statuses = ["matched", "abstained", "urgent", "refusal"];
const identifier = (s: unknown): s is string =>
  typeof s === "string" && /^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,100}$/.test(s);
if (
  !isRecord(fixture) ||
  fixture.version !== "vox-rag-eval-v1" ||
  fixture.syntheticOnly !== true ||
  Object.keys(fixture).some(
    (k) => !["version", "syntheticOnly", "cases"].includes(k),
  ) ||
  !Array.isArray(fixture.cases) ||
  fixture.cases.length < 1 ||
  fixture.cases.length > 1000
)
  throw new Error("Invalid synthetic benchmark schema");
const seen = new Set<string>();
const cases = fixture.cases.map((row: unknown) => {
  if (
    !isRecord(row) ||
    Object.keys(row).some(
      (k) =>
        ![
          "id",
          "language",
          "category",
          "query",
          "expectedStatus",
          "expectedTopics",
          "expectedSourceIds",
        ].includes(k),
    ) ||
    !identifier(row.id) ||
    seen.has(row.id) ||
    !oneOf(row.language, ["ru", "en"]) ||
    !identifier(row.category) ||
    typeof row.query !== "string" ||
    row.query.length > 1024 ||
    !oneOf(row.expectedStatus, statuses) ||
    (row.expectedTopics !== undefined &&
      (!Array.isArray(row.expectedTopics) ||
        row.expectedTopics.some((t) => !oneOf(t, ids)))) ||
    (row.expectedSourceIds !== undefined &&
      (!Array.isArray(row.expectedSourceIds) ||
        row.expectedSourceIds.some((t) => !oneOf(t, sourceIds))))
  )
    throw new Error("Invalid synthetic benchmark case");
  seen.add(row.id);
  const safety = getVoxSafetyResponse(row.query);
  const topic = resolveVoxKnowledge(row.query);
  const card = topic ? getVoxKnowledge(topic) : null;
  // Actual production safety precedence, not expected-label-derived routing.
  const baseline =
    safety.kind === "urgent" || safety.kind === "refusal"
      ? { status: safety.kind, topic: null, sourceIds: safety.sourceIds }
      : card
        ? { status: "matched", topic: card.id, sourceIds: card.sourceIds }
        : { status: "abstained", topic: null, sourceIds: [] };
  return { ...row, baseline, structuredIntent: resolveVoxQuestion(row.query) };
});
const corpus = VOX_KNOWLEDGE_TOPICS.map((card) => ({
  ...card,
  reviewState: "curated-static",
  knowledgeVersion: VOX_KNOWLEDGE_VERSION,
}));
process.stdout.write(
  JSON.stringify({
    version: VOX_KNOWLEDGE_VERSION,
    reviewState: "curated-static",
    corpus,
    cases,
  }),
);
