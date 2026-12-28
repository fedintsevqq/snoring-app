import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { validateMarker, verifyPinnedCheckout } from "./source-pin.mjs";
const workflow = readFileSync(
  ".github/workflows/browser-lifecycle-print-proof.yml",
  "utf8",
);
const runner = readFileSync("tests/browser-proofs/run.mjs", "utf8");
const fixture = readFileSync("tests/browser-proofs/fixture.tsx", "utf8");

test("workflow triggers only exact QA marker/workflow paths and is read-only summary-only", () => {
  assert.match(
    workflow,
    /^on:\n  workflow_dispatch:\n  push:\n    branches: \[feat\/mobile-local\]\n    paths:\n      - "\.github\/workflows\/browser-lifecycle-print-proof\.yml"\n      - "tests\/browser-proofs\/run-request\.json"\n\npermissions:\n  contents: read$/m,
  );
  assert.match(
    workflow,
    /if: github\.repository == 'fedintsevqq\/snoring-app' && github\.ref == 'refs\/heads\/feat\/mobile-local' && \(github\.event_name == 'push' \|\| github\.event_name == 'workflow_dispatch'\)/,
  );
  assert.match(workflow, /run: node tests\/browser-proofs\/source-pin\.mjs/);
  assert.match(workflow, /persist-credentials: false/);
  assert.match(workflow, /npm ci --ignore-scripts/);
  assert.doesNotMatch(
    workflow,
    /contents: write|secrets\.|continue-on-error|\|\| true|npm test|test:research|gh release|model:fetch|tauri build/,
  );
  assert.deepEqual(
    [...workflow.matchAll(/^          path: (.+)$/gm)].map((m) => m[1]),
    [".qa/browser-lifecycle-print-proof/summary.json"],
  );
});
test("actual navigation, isolated Chromium safety and no secret-bearing artifacts", () => {
  assert.match(runner, /summary\.sourcePin = readAndVerifySourcePin\(\)/);
  assert.match(runner, /page\.goBack\(/);
  assert.match(runner, /event\.persisted/);
  assert.match(runner, /sameDocument: p\.token === token/);
  assert.match(runner, /chromiumSandbox: true/);
  assert.match(runner, /ignoreDefaultArgs: \["--disable-back-forward-cache"\]/);
  assert.match(runner, /server\.listen\(0, "127\.0\.0\.1"/);
  assert.match(runner, /connect-src 'none'/);
  assert.match(runner, /page\.pdf\(\{/);
  assert.doesNotMatch(
    runner,
    /dispatchEvent|PageTransitionEvent|page\.screenshot|tracing\.start|chromiumSandbox: false|--no-sandbox|enable-features=BackForwardCache/,
  );
  assert.match(fixture, /PrivateBetaContributionPanel/);
  assert.match(fixture, /PrintNightReportButton/);
  assert.match(fixture, /new Uint8Array\(32000\)/);
  assert.doesNotMatch(
    fixture,
    /getUserMedia|fetch\(|writeFile|localStorage\.getItem/,
  );
});

const marker = JSON.parse(
  readFileSync("tests/browser-proofs/run-request.json", "utf8"),
);
const current = "a".repeat(40); // synthetic later commit with identical source tree
const hosted = {
  GITHUB_ACTIONS: "true",
  GITHUB_REPOSITORY: "fedintsevqq/snoring-app",
  GITHUB_REF: "refs/heads/feat/mobile-local",
  GITHUB_EVENT_NAME: "push",
  GITHUB_SHA: current,
};
const gitAnswers = {
  HEAD: current,
  "HEAD:src": marker.sourceTree,
  "HEAD:package.json": marker.packageBlob,
  "HEAD:package-lock.json": marker.lockBlob,
  "HEAD:tsconfig.json": marker.tsconfigBlob,
};
function makeGit(changed = {}, dirty = "") {
  return (args) => {
    if (args[0] === "rev-parse" && Object.hasOwn(gitAnswers, args[1]))
      return changed[args[1]] ?? gitAnswers[args[1]];
    if (args[0] === "status") return dirty;
    throw new Error("unexpected-git-argument");
  };
}
test("QA proof accepts later exact unchanged source tree, records actual commit and rejects stale source", () => {
  assert.equal(validateMarker(marker), marker);
  assert.deepEqual(verifyPinnedCheckout(marker, hosted, makeGit()), {
    actualCommit: current,
    reviewedSourceCommit: marker.reviewedSourceCommit,
    sourceTree: marker.sourceTree,
    sourcePinsVerified: true,
  });
  assert.notEqual(current, marker.reviewedSourceCommit);
  for (const spec of [
    "HEAD:src",
    "HEAD:package.json",
    "HEAD:package-lock.json",
    "HEAD:tsconfig.json",
  ])
    assert.throws(
      () =>
        verifyPinnedCheckout(
          marker,
          hosted,
          makeGit({ [spec]: "b".repeat(40) }),
        ),
      /source-pin-content-changed/,
    );
  assert.throws(
    () =>
      verifyPinnedCheckout(marker, hosted, makeGit({}, " M src/app/page.tsx")),
    /source-pin-dirty-checkout/,
  );
  assert.throws(
    () => validateMarker({ ...marker, path: "../private" }),
    /source-pin-marker-shape/,
  );
});
test("QA proof rejects unauthorized repo, main, event and SHA before execution", () => {
  for (const [key, value] of [
    ["GITHUB_REPOSITORY", "other/repo"],
    ["GITHUB_REF", "refs/heads/main"],
    ["GITHUB_EVENT_NAME", "pull_request"],
    ["GITHUB_SHA", "b".repeat(40)],
  ])
    assert.throws(
      () =>
        verifyPinnedCheckout(marker, { ...hosted, [key]: value }, makeGit()),
      /source-pin-unauthorized-hosted-ref/,
    );
  assert.ok(
    verifyPinnedCheckout(
      marker,
      { ...hosted, GITHUB_EVENT_NAME: "workflow_dispatch" },
      makeGit(),
    ).sourcePinsVerified,
  );
});

test("stable browser has a fail-closed read-only host and actual sandbox proof", () => {
  assert.match(runner, /channel: "chrome"/);
  assert.match(runner, /summary\.chromeStable = verifyChromeStableHost\(\)/);
  assert.match(
    runner,
    /summary\.sandboxAdequate = await verifyActualSandbox\(browser\)/,
  );
  assert.match(runner, /browser\.version\(\)/);
  assert.doesNotMatch(
    workflow,
    /install --with-deps chromium|apparmor_parser|sysctl|--no-sandbox/,
  );
});
