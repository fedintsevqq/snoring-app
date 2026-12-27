import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const workflow = readFileSync(".github/workflows/research-qa.yml", "utf8");

test("research CPU workflow only pushes from the authorized feature branch or manual dispatch", () => {
  assert.match(
    workflow,
    /^on:\n  workflow_dispatch:\n  push:\n    branches:\n      - feat\/mobile-local\n    paths:\n      - "\.github\/workflows\/research-qa\.yml"\n      - "scripts\/snore-training\/\*\*"\n      - "tests\/research\/\*\*"\n\npermissions:\n  contents: read\s*$/m,
  );
  assert.match(
    workflow,
    /test "\$GITHUB_REPOSITORY" = "fedintsevqq\/snoring-app"/,
  );
  assert.match(workflow, /refs\/heads\/main\|refs\/heads\/feat\/mobile-local/);
  assert.match(workflow, /persist-credentials: false/);
  assert.match(workflow, /lfs: false/);
  assert.match(workflow, /submodules: false/);
  assert.doesNotMatch(
    workflow,
    /secrets\.|upload-artifact|download-artifact|gh release|model:fetch|--train-research|pull_request(?:_target)?|schedule:|workflow_run:|permissions:\s*write-all/,
  );
});

test("research workflow pins official actions, Node, Python, NumPy and CPU torch", () => {
  const actions = [
    ...workflow.matchAll(/uses: (actions\/[a-z-]+)@([a-f0-9]{40})/g),
  ];
  assert.deepEqual(
    actions.map((entry) => entry[1]),
    ["actions/checkout", "actions/setup-node", "actions/setup-python"],
  );
  assert.equal((workflow.match(/uses:/g) ?? []).length, 3);
  assert.match(workflow, /node-version: "24\.24\.0"/);
  assert.match(workflow, /python-version: "3\.11\.18"/);
  assert.match(
    workflow,
    /--index-url https:\/\/pypi\.org\/simple numpy==2\.2\.6/,
  );
  assert.match(
    workflow,
    /--index-url https:\/\/download\.pytorch\.org\/whl\/cpu 'torch==2\.9\.1\+cpu'/,
  );
  assert.match(
    workflow,
    /torch\.version\.cuda is None and torch\.version\.hip is None/,
  );
  assert.match(workflow, /not torch\.cuda\.is_available\(\)/);
});

test("both actual CPU smoke tests are mandatory and every skipped Python test fails", () => {
  assert.match(workflow, /npm run test:research/);
  assert.match(
    workflow,
    /discover\("tests\/research", pattern="test_\*\.py"\)/,
  );
  assert.match(workflow, /test_cpu_head_forward_backward_synthetic/);
  assert.match(
    workflow,
    /test_real_cpu_checkpoint_roundtrip_when_torch_available/,
  );
  assert.match(workflow, /not required\.issubset\(set\(ids\(suite\)\)\)/);
  assert.match(workflow, /not result\.wasSuccessful\(\) or result\.skipped/);
});
