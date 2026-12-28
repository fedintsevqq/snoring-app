import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

const workflow = readFileSync(".github/workflows/responsive-qa.yml", "utf8");
const harness = readFileSync("tests/responsive/matrix.mjs", "utf8");

test("responsive QA is manual, read-only and isolated from release workflows", () => {
  assert.match(
    workflow,
    /^on:\n  workflow_dispatch:\n\npermissions:\n  contents: read$/m,
  );
  assert.match(workflow, /persist-credentials: false/);
  assert.doesNotMatch(
    workflow,
    /gh release|MODEL_READ_TOKEN|secrets\.|contents: write|tauri build|publish-desktop/,
  );
});

test("browser QA runs on Linux, Windows and macOS with bounded independent jobs", () => {
  assert.match(workflow, /os: \[ubuntu-24\.04, windows-latest, macos-latest\]/);
  assert.match(workflow, /timeout-minutes: 90/);
  assert.match(workflow, /fail-fast: false/);
  assert.match(workflow, /node-version: "24"/);
  assert.match(workflow, /run: npm ci/);
  assert.match(
    workflow,
    /npm run build\n +node scripts\/fetch-snore-model\.mjs --verify-packaged\n/,
  );
  assert.doesNotMatch(workflow, /--expect-ast|--expect-rhythm|model:fetch/);
});

test("pinned Playwright and three browsers are installed outside the project lockfile", () => {
  assert.doesNotMatch(workflow, /\$\{\{\s*runner\.temp/);
  assert.match(
    workflow,
    /QA_PLAYWRIGHT_ROOT=\$RUNNER_TEMP\/responsive-playwright" >> "\$GITHUB_ENV"/,
  );
  assert.match(
    workflow,
    /PLAYWRIGHT_MODULE=\$RUNNER_TEMP\/responsive-playwright\/node_modules\/playwright" >> "\$GITHUB_ENV"/,
  );
  assert.match(
    workflow,
    /npm install --prefix "\$QA_PLAYWRIGHT_ROOT" --no-save --package-lock=false --ignore-scripts playwright@1\.66\.0/,
  );
  assert.match(
    workflow,
    /if: runner\.os == 'Linux'\n +run: node "\$PLAYWRIGHT_MODULE\/cli\.js" install-deps chromium webkit firefox/,
  );
  assert.match(
    workflow,
    /run: node "\$PLAYWRIGHT_MODULE\/cli\.js" install chrome webkit firefox/,
  );
});

test("QA gate runs the full matrix with no suppressed failures; only synthetic evidence is uploaded", () => {
  assert.match(
    workflow,
    /run: node tests\/responsive\/matrix\.mjs --engine chrome,webkit,firefox\n/,
  );
  assert.doesNotMatch(workflow, /continue-on-error|\|\| true/);
  assert.match(workflow, /if: always\(\)\n +uses: actions\/upload-artifact@v7/);
  const paths = workflow
    .split("path: |\n")[1]
    ?.split("          include-hidden-files:")[0];
  assert.deepEqual(paths?.trim().split(/\s+/), [
    ".qa/responsive-matrix/**/summary.json",
    ".qa/responsive-matrix/**/result.json",
    ".qa/responsive-matrix/**/*.png",
    ".qa/responsive-matrix/**/onboarding-stability-trace.zip",
    ".qa/responsive-matrix/audio-backend-probe/**/*.json",
  ]);
  assert.match(harness, /r\.status === "FAIL" \|\| r\.status === "BLOCKED"/);
  assert.match(harness, /enableArchiveUploads: false/);
  assert.match(harness, /server\.listen\(0, "127\.0\.0\.1"\)/);
});
