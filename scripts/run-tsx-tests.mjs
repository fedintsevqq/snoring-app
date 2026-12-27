#!/usr/bin/env node
import { spawnSync } from "node:child_process";
import { readdir } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const scriptFile =
  typeof __filename === "string" ? __filename : fileURLToPath(import.meta.url);
const root = path.resolve(path.dirname(scriptFile), "..");

export async function discoverTsxTests(repoRoot = root) {
  const entries = await readdir(path.join(repoRoot, "tests"), {
    withFileTypes: true,
  });
  return entries
    .filter(
      (entry) =>
        entry.isFile() &&
        entry.name.endsWith(".test.tsx") &&
        entry.name !== "ui.test.tsx",
    )
    .map((entry) => "tests/" + entry.name)
    .sort();
}

async function main() {
  const files = await discoverTsxTests();
  if (!files.length) throw new Error("No dedicated TSX tests found");
  const result = spawnSync(
    process.execPath,
    [
      "--max-old-space-size=512",
      path.join(root, "node_modules/tsx/dist/cli.mjs"),
      "--test",
      "--test-concurrency=1",
      ...files,
    ],
    { cwd: root, stdio: "inherit" },
  );
  if (result.error) throw result.error;
  process.exitCode = result.status ?? 1;
}
if (process.argv[1] && path.resolve(process.argv[1]) === scriptFile) {
  main().catch((error) => {
    console.error(error);
    process.exitCode = 1;
  });
}
