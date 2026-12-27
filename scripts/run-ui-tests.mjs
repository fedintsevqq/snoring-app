#!/usr/bin/env node
import { readFile, rm } from "node:fs/promises";
import { spawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const testFile = path.join(root, "tests/ui.test.tsx");
const source = await readFile(testFile, "utf8");
const testCases = [...source.matchAll(/\btest\(\s*"([^"]+)"/g)].map(
  (match) => match[1],
);

if (testCases.length === 0) {
  console.error("No named UI tests found in tests/ui.test.tsx.");
  process.exit(1);
}

const escapeRegExp = (value) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const coverageDirectory = process.env.XRAPA_COVERAGE_DIR;
if (
  coverageDirectory &&
  !path
    .resolve(coverageDirectory)
    .startsWith(path.join(root, ".qa", "coverage") + path.sep)
) {
  throw new Error("Coverage output must be inside .qa/coverage/");
}
let failures = 0;
for (const [index, name] of testCases.entries()) {
  const coverageFile = coverageDirectory
    ? path.join(
        coverageDirectory,
        `ui-${String(index + 1).padStart(3, "0")}.lcov`,
      )
    : null;
  const args = [
    "--max-old-space-size=512",
    ...(coverageFile
      ? [
          "--import",
          "tsx",
          "--experimental-test-coverage",
          "--test-coverage-include=src/**/*.ts",
          "--test-coverage-include=src/**/*.tsx",
          "--test-reporter=spec",
          "--test-reporter-destination=stdout",
          "--test-reporter=lcov",
          "--test-reporter-destination=" + coverageFile,
        ]
      : [path.join(root, "node_modules/tsx/dist/cli.mjs")]),
    "--test",
    "--test-concurrency=1",
    "--test-name-pattern",
    `^${escapeRegExp(name)}$`,
    testFile,
  ];
  let result = spawnSync(process.execPath, args, {
    cwd: root,
    encoding: "utf8",
    maxBuffer: 8 * 1024 * 1024,
    timeout: 120_000,
  });
  // A transient runner OOM can kill a child before Node reports test details.
  // Retry only that signal; ordinary assertion failures remain immediate.
  if (result.signal === "SIGKILL") {
    if (coverageFile) await rm(coverageFile, { force: true });
    result = spawnSync(process.execPath, args, {
      cwd: root,
      encoding: "utf8",
      maxBuffer: 8 * 1024 * 1024,
      timeout: 120_000,
    });
  }
  const passed = result.status === 0;
  console.log(
    `${String(index + 1).padStart(2, "0")}/${testCases.length} ${passed ? "PASS" : "FAIL"} ${name}`,
  );
  if (!passed) {
    failures += 1;
    process.stdout.write(result.stdout ?? "");
    process.stderr.write(result.stderr ?? "");
    if (result.error) console.error(result.error.message);
  }
}

console.log(
  `UI tests: ${testCases.length - failures}/${testCases.length} passed`,
);
process.exitCode = failures === 0 ? 0 : 1;
