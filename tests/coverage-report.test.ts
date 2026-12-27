import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, writeFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import {
  normalizeSourcePath,
  mergeLcovReports,
  collectRunReports,
} from "../scripts/run-coverage.mjs";

const root = "/project/repo";
const fixture = (source: string, lines: string) =>
  "TN:\nSF:" + source + "\n" + lines + "\nend_of_record\n";
const inventory = ["src/app/page.tsx", "src/lib/a.ts", "src/lib/unloaded.ts"];

for (const [raw, repo, expected] of [
  ["src/lib/a.ts", root, "src/lib/a.ts"],
  ["./src/lib/a.ts", root, "src/lib/a.ts"],
  ["/project/repo/src/lib/a.ts", root, "src/lib/a.ts"],
  ["file:///project/repo/src/lib/a.ts", root, "src/lib/a.ts"],
  ["src\\lib\\a.ts", "C:\\work\\repo", "src/lib/a.ts"],
  ["C:\\work\\repo\\src\\lib\\a.ts", "C:\\work\\repo", "src/lib/a.ts"],
  ["c:/WORK/repo/src/lib/a.ts", "C:\\work\\repo", "src/lib/a.ts"],
  ["file:///C:/work/repo/src/lib/a.ts", "C:\\work\\repo", "src/lib/a.ts"],
  ["file://other/project/repo/src/lib/a.ts", root, null],
  ["/project/repo-other/src/lib/a.ts", root, null],
  ["../../src/lib/a.ts", root, null],
  ["src/../../lib/a.ts", root, null],
  ["src/styles.css", root, null],
  ["tests/example.test.ts", root, null],
  ["/other/src/lib/a.ts", root, null],
  ["file:///project/repo/src/%ZZ.ts", root, null],
] as const) {
  test("coverage normalizes source path " + raw, () =>
    assert.equal(normalizeSourcePath(raw, repo), expected),
  );
}

test("LCOV union treats the same normalized source line as one obligation", () => {
  const first = fixture(
    "src/lib/a.ts",
    "DA:1,1\nDA:2,0\nDA:3,2\nBRDA:1,0,0,1\nFNDA:1,foo",
  );
  const second = fixture(
    "/project/repo/src/lib/a.ts",
    "DA:1,0\nDA:2,5\nDA:4,0\nBRDA:1,0,0,0",
  );
  const third = fixture("src/app/page.tsx", "DA:1,3\nDA:2,0");
  const result = mergeLcovReports([first, second, third], inventory, root);
  assert.equal(result.coveredLines, 4);
  assert.equal(result.reportedLines, 6);
  assert.equal(result.measuredLineCoveragePercent, (100 * 4) / 6);
  assert.deepEqual(
    result.files.find((file) => file.source === "src/lib/a.ts"),
    {
      source: "src/lib/a.ts",
      status: "measured",
      reportedLines: 4,
      coveredLines: 3,
      lineCoveragePercent: 75,
      uncoveredLines: [4],
    },
  );
  assert.equal(result.sourceFiles, 3);
  assert.equal(result.measuredFiles, 2);
  assert.deepEqual(result.missingSources, ["src/lib/unloaded.ts"]);
  assert.deepEqual(
    result.files.find((file) => file.source === "src/lib/unloaded.ts"),
    {
      source: "src/lib/unloaded.ts",
      status: "unmeasured",
      reportedLines: 0,
      coveredLines: 0,
      lineCoveragePercent: null,
      uncoveredLines: [],
    },
  );
  assert.ok(!("branchCoveragePercent" in result));
  assert.ok(!("functionCoveragePercent" in result));
  assert.match(result.methodology, /source maps/);
});

test("LCOV keeps executed zero-hit sources distinct from never loaded sources", () => {
  const result = mergeLcovReports(
    [fixture("src/lib/a.ts", "DA:1,0\nDA:2,0")],
    inventory,
    root,
  );
  assert.equal(
    result.files.find((file) => file.source === "src/lib/a.ts")
      ?.lineCoveragePercent,
    0,
  );
  assert.equal(
    result.files.find((file) => file.source === "src/lib/unloaded.ts")
      ?.lineCoveragePercent,
    null,
  );
  assert.equal(result.measuredLineCoveragePercent, 0);
});

test("LCOV union is commutative and idempotent over duplicate reports and duplicate inventory", () => {
  const a = fixture("src/lib/a.ts", "DA:1,1\nDA:2,0");
  const b = fixture("src/lib/a.ts", "DA:1,0\nDA:2,1\nDA:3,0");
  assert.deepEqual(
    mergeLcovReports([a, b, a], [...inventory, inventory[0]], root),
    mergeLcovReports([b, a], inventory, root),
  );
});

test("LCOV malformed or outside records do not pollute measured source lines", () => {
  const result = mergeLcovReports(
    [
      "DA:99,1\n" +
        fixture(
          "src/lib/a.ts",
          "DA:1,0\nDA:1,5,checksum\nDA:0,1\nDA:2,-1\nDA:3,a\nDA:undefined,3\nDA:9007199254740992,1\nDA:4,9007199254740992",
        ) +
        "DA:99,1\n" +
        fixture("src/lib/deleted.ts", "DA:10,1") +
        fixture("/other/src/lib/a.ts", "DA:20,1"),
    ],
    inventory,
    root,
  );
  assert.equal(result.reportedLines, 1);
  assert.equal(result.coveredLines, 1);
  assert.deepEqual(result.unknownReportedSources, ["src/lib/deleted.ts"]);
});

test("LCOV empty reports do not pretend coverage of unloaded files", () => {
  const result = mergeLcovReports([], inventory, root);
  assert.equal(result.measuredLineCoveragePercent, null);
  assert.equal(result.measuredFiles, 0);
  assert.equal(result.unmeasuredFiles, 3);
  assert.equal(result.reportedLines, 0);
});

test("coverage collection never includes stale or unexpected prior-run data", async () => {
  const temp = await mkdtemp(path.join(os.tmpdir(), "xrapa-coverage-fixture-"));
  try {
    const current = path.join(temp, "run-current");
    const prior = path.join(temp, "run-prior");
    await mkdir(current);
    await mkdir(prior);
    const stale = fixture("src/lib/unloaded.ts", "DA:1,1");
    const fresh = fixture("src/lib/a.ts", "DA:2,1");
    await writeFile(path.join(prior, "ui-001.lcov"), stale);
    await writeFile(path.join(current, "unexpected.lcov"), stale);
    await writeFile(path.join(current, "node.lcov"), fresh);
    await writeFile(
      path.join(current, "tsx.lcov"),
      "SF:src/app/page.tsx\nDA:1,1\n",
    );
    const collected = await collectRunReports(current, [
      "ui-001.lcov",
      "node.lcov",
      "tsx.lcov",
    ]);
    assert.deepEqual(collected, {
      reports: [fresh],
      missingReports: ["ui-001.lcov", "tsx.lcov"],
    });
    const result = mergeLcovReports(collected.reports, inventory, root);
    assert.deepEqual(result.missingSources, [
      "src/app/page.tsx",
      "src/lib/unloaded.ts",
    ]);
    await assert.rejects(
      collectRunReports(current, ["../run-prior/ui-001.lcov"]),
      /Invalid coverage report name/,
    );
  } finally {
    await rm(temp, { recursive: true, force: true });
  }
});

test("TSX inventory includes new regression files but isolates the large Home UI suite", async () => {
  const { discoverTsxTests } = await import("../scripts/run-tsx-tests.mjs");
  const files = await discoverTsxTests();
  assert.ok(files.includes("tests/alarm-panel.test.tsx"));
  assert.ok(files.includes("tests/mobile-recorder-ui.test.tsx"));
  assert.ok(files.includes("tests/archive-uploader.test.tsx"));
  assert.ok(!files.includes("tests/ui.test.tsx"));
  assert.deepEqual(files, [...new Set(files)].sort());
});
