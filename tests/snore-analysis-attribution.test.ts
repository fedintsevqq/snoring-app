import assert from "node:assert/strict";
import { test } from "node:test";
import {
  snoreAnalysisAttribution,
  rhythmAnalysisDescription,
} from "../src/lib/snore-analysis-attribution";

for (const version of ["v6.2", "v6.2-ast-finetuned", "v6-ast-finetuned"]) {
  test(
    "AST attribution reflects the persisted backend without inventing a YAMNet result: " +
      version,
    () => {
      const attribution = snoreAnalysisAttribution(version, true);
      assert.equal(attribution.family, "ast");
      assert.equal(attribution.label, "AST " + version);
      assert.equal(attribution.yamnetCredit, false);
    },
  );
}

for (const version of [
  "approved-snore-head-v4",
  "v5-clinical",
  "yamnet-audioset-fallback",
  "yamnet-tfjs-v1",
]) {
  test(
    "YAMNet attribution uses actual persisted fallback/head version: " +
      version,
    () => {
      const attribution = snoreAnalysisAttribution(version, true);
      assert.equal(attribution.family, "yamnet");
      assert.ok(attribution.label.includes(version));
      assert.equal(attribution.yamnetCredit, true);
    },
  );
}

test("legacy zero-mark analysis with missing version remains unknown; no model is guessed", () => {
  assert.deepEqual(snoreAnalysisAttribution(undefined, true), {
    family: "unknown",
    label: "ВЕРСИЯ НЕИЗВЕСТНА",
    yamnetCredit: false,
  });
});

test("no analysis is not attributed to a bundled model", () => {
  assert.deepEqual(snoreAnalysisAttribution(undefined, false), {
    family: "unknown",
    label: "АНАЛИЗ НЕ ВЫПОЛНЕН",
    yamnetCredit: false,
  });
});
test("unrecognized historical version is displayed honestly without guessed family or licensing", () => {
  assert.deepEqual(snoreAnalysisAttribution("future-experiment", true), {
    family: "unknown",
    label: "future-experiment",
    yamnetCredit: false,
  });
});

for (const duration of [0, 9, 59]) {
  test(
    "available rhythm model cannot analyze a full 60-second context in a " +
      duration +
      "s recording",
    () => {
      const description = rhythmAnalysisDescription(true, duration);
      assert.match(description, /менее 60 секунд/);
      assert.match(description, /не выполнен/);
      assert.doesNotMatch(description, /события отсутствуют/);
    },
  );
}
test("available model on a long recording does not assert every context was scored", () => {
  const description = rhythmAnalysisDescription(true, 60);
  assert.match(description, /доступна/);
  assert.match(description, /не подтверждено/);
  assert.match(description, /не исключает/);
});
test("missing and legacy rhythm availability remain distinct", () => {
  assert.match(rhythmAnalysisDescription(false, 600), /не была доступна/);
  assert.match(rhythmAnalysisDescription(undefined, 600), /неизвестна/);
});
test("invalid legacy duration does not imply a verified full window", () => {
  assert.match(rhythmAnalysisDescription(true, NaN), /не подтверждено/);
});
