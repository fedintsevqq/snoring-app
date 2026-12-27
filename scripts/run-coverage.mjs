#!/usr/bin/env node
import { spawnSync } from "node:child_process";
import { mkdir, mkdtemp, readdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { discoverTsxTests } from "./run-tsx-tests.mjs";

const scriptFile =
  typeof __filename === "string" ? __filename : fileURLToPath(import.meta.url);
const root = path.resolve(path.dirname(scriptFile), "..");
const coverageRoot = path.join(root, ".qa", "coverage");
const coverageCaveat =
  "V8/tsx source maps and generated helpers may not correspond exactly to physical TypeScript lines. Percentages use only measured LCOV DA entries; unloaded source files are separately marked unmeasured. Branch and function IDs are not merged across isolated processes.";

// LCOV may use absolute, relative, POSIX or Windows paths. Resolve relative
// paths inside the repository, without accepting outside paths with similar names.
export function normalizeSourcePath(raw, repoRoot) {
  if (typeof raw !== "string" || !raw.trim()) return null;
  let normalized = raw.trim().replaceAll("\\", "/");
  const base = path.posix
    .normalize(repoRoot.replaceAll("\\", "/"))
    .replace(/\/$/, "");
  if (normalized.startsWith("file://")) {
    try {
      const url = new URL(normalized);
      if (url.hostname && url.hostname !== "localhost") return null;
      normalized = decodeURIComponent(url.pathname).replace(
        /^\/(?=[A-Za-z]:\/)/,
        "",
      );
    } catch {
      return null;
    }
  }
  normalized = path.posix.normalize(normalized);
  if (/^(?:\/|[A-Za-z]:\/)/.test(normalized)) {
    const windows = /^[A-Za-z]:\//.test(base);
    const candidate = windows ? normalized.toLowerCase() : normalized;
    const prefix = windows ? base.toLowerCase() : base;
    if (!candidate.startsWith(prefix + "/")) return null;
    normalized = normalized.slice(base.length + 1);
  }
  return /^src\/.+\.tsx?$/.test(normalized) ? normalized : null;
}

export function mergeLcovReports(reports, inventory, repoRoot) {
  const sources = [...new Set(inventory)].sort();
  const bySource = new Map(sources.map((source) => [source, new Map()]));
  const unknownSources = new Set();
  for (const report of reports) {
    let source = null;
    for (const line of report.split(/\r?\n/)) {
      if (line.startsWith("SF:")) {
        source = normalizeSourcePath(line.slice(3), repoRoot);
        if (source && !bySource.has(source)) unknownSources.add(source);
        continue;
      }
      if (line === "end_of_record") {
        source = null;
        continue;
      }
      if (!source || !bySource.has(source)) continue;
      const match = /^DA:([1-9]\d*),(\d+)(?:,.*)?$/.exec(line);
      if (!match) continue;
      const number = Number(match[1]);
      const count = Number(match[2]);
      if (!Number.isSafeInteger(number) || !Number.isSafeInteger(count))
        continue;
      const lines = bySource.get(source);
      // A maximum/OR, not a sum: one line hit in any process is covered.
      lines.set(number, Boolean(lines.get(number) || count > 0));
    }
  }
  const files = sources.map((source) => {
    const lines = bySource.get(source);
    const reportedLines = lines.size;
    const coveredLines = [...lines.values()].filter(Boolean).length;
    return {
      source,
      status: reportedLines ? "measured" : "unmeasured",
      reportedLines,
      coveredLines,
      lineCoveragePercent: reportedLines
        ? (100 * coveredLines) / reportedLines
        : null,
      uncoveredLines: [...lines]
        .filter(([, hit]) => !hit)
        .map(([number]) => number)
        .sort((a, b) => a - b),
    };
  });
  const reportedLines = files.reduce(
    (total, file) => total + file.reportedLines,
    0,
  );
  const coveredLines = files.reduce(
    (total, file) => total + file.coveredLines,
    0,
  );
  const missingSources = files
    .filter((file) => file.status === "unmeasured")
    .map((file) => file.source);
  return {
    methodology: coverageCaveat,
    sourceFiles: files.length,
    measuredFiles: files.length - missingSources.length,
    unmeasuredFiles: missingSources.length,
    reportedLines,
    coveredLines,
    measuredLineCoveragePercent: reportedLines
      ? (100 * coveredLines) / reportedLines
      : null,
    missingSources,
    unknownReportedSources: [...unknownSources].sort(),
    files,
  };
}

// A run only consumes its own explicitly expected reports, never reports
// left behind by a previous interrupted or failed run.
export async function collectRunReports(runDirectory, expectedNames) {
  const reports = [];
  const missingReports = [];
  for (const name of expectedNames) {
    if (path.basename(name) !== name || !name.endsWith(".lcov"))
      throw new Error("Invalid coverage report name");
    try {
      const report = await readFile(path.join(runDirectory, name), "utf8");
      if (
        !report.includes("SF:") ||
        !report.includes("DA:") ||
        !report.includes("end_of_record")
      )
        missingReports.push(name);
      else reports.push(report);
    } catch (error) {
      if (error.code !== "ENOENT") throw error;
      missingReports.push(name);
    }
  }
  return { reports, missingReports };
}

async function sourceInventory(directory = "src") {
  const entries = await readdir(path.join(root, directory), {
    withFileTypes: true,
  });
  const nested = await Promise.all(
    entries.map(async (entry) => {
      const relative = directory + "/" + entry.name;
      return entry.isDirectory()
        ? sourceInventory(relative)
        : entry.isFile() && /\.tsx?$/.test(entry.name)
          ? [relative]
          : [];
    }),
  );
  return nested.flat().sort();
}

const testArgs = (destination, files) => [
  "--max-old-space-size=512",
  "--import",
  "tsx",
  "--experimental-test-coverage",
  "--test-coverage-include=src/**/*.ts",
  "--test-coverage-include=src/**/*.tsx",
  "--test-reporter=spec",
  "--test-reporter-destination=stdout",
  "--test-reporter=lcov",
  "--test-reporter-destination=" + destination,
  "--test",
  "--test-concurrency=1",
  ...files,
];

async function runCoverage() {
  if (Number(process.versions.node.split(".")[0]) < 24)
    throw new Error("Coverage requires Node.js 24+.");
  await mkdir(coverageRoot, { recursive: true });
  const runDirectory = await mkdtemp(path.join(coverageRoot, "run-"));
  const runId = path.basename(runDirectory);
  const reportFile = path.join(coverageRoot, "report.json");
  const startedAt = new Date().toISOString();
  const run = { runId, node: process.version, startedAt, status: "running" };
  await writeFile(reportFile, JSON.stringify(run, null, 2) + "\n");
  const results = [];
  try {
    const uiSource = await readFile(
      path.join(root, "tests", "ui.test.tsx"),
      "utf8",
    );
    const names = [...uiSource.matchAll(/\btest\(\s*"([^"]+)"/g)].map(
      (match) => match[1],
    );
    if (!names.length) throw new Error("No named UI test cases found");
    const expectedNames = names.map(
      (_, index) => "ui-" + String(index + 1).padStart(3, "0") + ".lcov",
    );
    const tsxNames = await discoverTsxTests(root);
    if (!tsxNames.length) throw new Error("No dedicated TSX test files found");
    const tsFiles = (
      await readdir(path.join(root, "tests"), { withFileTypes: true })
    )
      .filter((entry) => entry.isFile() && entry.name.endsWith(".test.ts"))
      .map((entry) => "tests/" + entry.name)
      .sort();
    if (!tsFiles.length) throw new Error("No TypeScript test files found");
    expectedNames.push("tsx.lcov", "node.lcov");

    const execute = (label, args, env = process.env) => {
      const result = spawnSync(process.execPath, args, {
        cwd: root,
        stdio: "inherit",
        env,
      });
      results.push({
        label,
        exitCode: result.status,
        signal: result.signal,
        error: result.error?.message ?? null,
      });
      return result.status === 0;
    };
    execute("isolated UI", ["scripts/run-ui-tests.mjs"], {
      ...process.env,
      XRAPA_COVERAGE_DIR: runDirectory,
    });
    execute(
      "TSX batch",
      testArgs(path.join(runDirectory, "tsx.lcov"), tsxNames),
    );
    execute(
      "Node tests",
      testArgs(path.join(runDirectory, "node.lcov"), tsFiles),
    );
    const { reports, missingReports } = await collectRunReports(
      runDirectory,
      expectedNames,
    );
    const coverage = mergeLcovReports(reports, await sourceInventory(), root);
    const failed =
      results.some((result) => result.exitCode !== 0) ||
      missingReports.length > 0 ||
      coverage.reportedLines === 0 ||
      coverage.unknownReportedSources.length > 0;
    const report = {
      ...run,
      status: failed ? "failed" : "complete",
      completedAt: new Date().toISOString(),
      results,
      expectedReports: expectedNames.length,
      receivedReports: reports.length,
      missingReports,
      ...coverage,
    };
    await writeFile(
      path.join(runDirectory, "report.json"),
      JSON.stringify(report, null, 2) + "\n",
    );
    await writeFile(reportFile, JSON.stringify(report, null, 2) + "\n");
    console.log("Coverage report: .qa/coverage/report.json");
    console.log(
      "Measured source lines: " +
        coverage.coveredLines +
        "/" +
        coverage.reportedLines +
        " (" +
        (coverage.measuredLineCoveragePercent?.toFixed(2) ?? "n/a") +
        "%); unmeasured source files: " +
        coverage.unmeasuredFiles +
        "/" +
        coverage.sourceFiles,
    );
    if (failed) process.exitCode = 1;
  } catch (error) {
    await writeFile(
      reportFile,
      JSON.stringify(
        {
          ...run,
          status: "failed",
          completedAt: new Date().toISOString(),
          results,
          error: String(error),
        },
        null,
        2,
      ) + "\n",
    );
    throw error;
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === scriptFile) {
  runCoverage().catch((error) => {
    console.error(error);
    process.exitCode = 1;
  });
}
