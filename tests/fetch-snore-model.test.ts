import assert from "node:assert/strict";
import { test } from "node:test";
import { parseSha256Sums } from "../scripts/fetch-snore-model.mjs";

test("model fetcher parses SHA256SUMS paths and GNU binary markers", () => {
  const sums = parseSha256Sums(
    `${"a".repeat(64)}  snore-v6.2-mac.zip\n${"b".repeat(64)} *models/snore-ast-v6.2.onnx\n${"c".repeat(64)}  ./snore-ast-v6.2-head.json\n`,
  );
  assert.equal(sums.get("snore-v6.2-mac.zip"), "a".repeat(64));
  assert.equal(sums.get("snore-ast-v6.2.onnx"), "b".repeat(64));
  assert.equal(sums.get("snore-ast-v6.2-head.json"), "c".repeat(64));
});
