import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

const workflow = readFileSync(".github/workflows/desktop-release.yml", "utf8");

for (const platform of ["macos", "windows", "linux"]) {
  test(`desktop ${platform} runs after successful fallback frontend with optional model job skipped`, () => {
    const job = workflow.match(
      new RegExp(
        `^  ${platform}:\\n([\\s\\S]*?)(?=^  [a-z]+:|$(?![\\s\\S]))`,
        "m",
      ),
    )?.[1];
    assert.ok(job, `missing job ${platform}`);
    assert.match(job, /^    needs: \[frontend\]$/m);
    assert.match(
      job,
      /^    if: \$\{\{ !cancelled\(\) && needs\.frontend\.result == 'success' \}\}$/m,
      "the implicit success() propagates a skipped transitive dependency, skipping all installers on the YAMNet path",
    );
  });
}
