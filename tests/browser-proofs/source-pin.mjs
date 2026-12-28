// Exact, fixed path source binding. No arbitrary path or environment secrets.
import { readFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const hex = /^[a-f0-9]{40}$/u;
const treeSpecs = Object.freeze({
  sourceTree: "HEAD:src",
  packageBlob: "HEAD:package.json",
  lockBlob: "HEAD:package-lock.json",
  tsconfigBlob: "HEAD:tsconfig.json",
});
const repo = "fedintsevqq/snoring-app";
const ref = "refs/heads/feat/mobile-local";
const markerPath = "tests/browser-proofs/run-request.json";
function require(condition, code) {
  if (!condition) throw new Error(code);
}

export function validateMarker(marker) {
  require(marker &&
    typeof marker === "object" &&
    !Array.isArray(marker) &&
    Object.keys(marker).sort().join(",") ===
      ["schema", "request", "reviewedSourceCommit", ...Object.keys(treeSpecs)]
        .sort()
        .join(","), "source-pin-marker-shape");
  require(marker.schema === "synthetic-browser-proof-request/1" &&
    typeof marker.request === "string" &&
    /^[a-z0-9-]{1,80}$/u.test(marker.request), "source-pin-marker-invalid");
  for (const key of ["reviewedSourceCommit", ...Object.keys(treeSpecs)])
    require(typeof marker[key] === "string" &&
      hex.test(marker[key]), "source-pin-marker-invalid");
  return marker;
}

// runGit is injectable only for pure contract tests. Real caller uses fixed Git
// argv without a shell; no untrusted marker input becomes a path or argument.
export function verifyPinnedCheckout(
  marker,
  env,
  runGit = (args) =>
    execFileSync("git", args, { encoding: "utf8", timeout: 10000 }).trim(),
) {
  validateMarker(marker);
  const actualCommit = runGit(["rev-parse", "HEAD"]);
  require(hex.test(actualCommit), "source-pin-head-invalid");
  if (env.GITHUB_ACTIONS === "true") {
    require(env.GITHUB_REPOSITORY === repo &&
      env.GITHUB_REF === ref &&
      ["push", "workflow_dispatch"].includes(env.GITHUB_EVENT_NAME) &&
      env.GITHUB_SHA === actualCommit, "source-pin-unauthorized-hosted-ref");
  }
  for (const [key, spec] of Object.entries(treeSpecs))
    require(runGit(["rev-parse", spec]) ===
      marker[key], "source-pin-content-changed");
  // Refuse stale checkout or untracked content in source/lock or proof files.
  require(runGit([
    "status",
    "--porcelain",
    "--untracked-files=all",
    "--",
    "src",
    "package.json",
    "package-lock.json",
    "tsconfig.json",
    "tests/browser-proofs",
    ".github/workflows/browser-lifecycle-print-proof.yml",
  ]) === "", "source-pin-dirty-checkout");
  return {
    actualCommit,
    reviewedSourceCommit: marker.reviewedSourceCommit,
    sourceTree: marker.sourceTree,
    sourcePinsVerified: true,
  };
}

export function readAndVerifySourcePin() {
  return verifyPinnedCheckout(
    JSON.parse(readFileSync(markerPath, "utf8")),
    process.env,
  );
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  // Only fixed SHA/status metadata, never file content.
  console.log(JSON.stringify(readAndVerifySourcePin()));
}
