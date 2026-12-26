#!/usr/bin/env node
import { createHash } from "node:crypto";
import { createReadStream, createWriteStream, existsSync } from "node:fs";
import {
  copyFile,
  mkdir,
  mkdtemp,
  readFile,
  rename,
  rm,
  stat,
  writeFile,
} from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { spawn, spawnSync } from "node:child_process";
import { pipeline } from "node:stream/promises";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const modelsDirectory = path.join(root, "public", "models");
const repository = "fedintsevqq/snore-ast-model";
const releaseTag = "v6.2";
const archiveName = "snore-v6.2-mac.zip";
const modelAssets = [
  {
    archiveName: "snore-ast-v6.2.onnx",
    destinationName: "snore-ast-v6.onnx",
  },
  {
    archiveName: "snore-ast-v6.2-head.json",
    destinationName: "snore-ast-v6-head.json",
  },
];

export function parseSha256Sums(text) {
  const entries = new Map();
  for (const line of text.split(/\r?\n/)) {
    const match = line.match(/^\s*([a-f\d]{64})\s+[* ]?(.+?)\s*$/i);
    if (match)
      entries.set(
        path.posix.basename(match[2].replaceAll("\\", "/")),
        match[1].toLowerCase(),
      );
  }
  return entries;
}

function run(command, args, { optional = false, cwd = root } = {}) {
  const result = spawnSync(command, args, {
    cwd,
    encoding: "utf8",
    maxBuffer: 8 * 1024 * 1024,
    windowsHide: true,
  });
  if (result.error) {
    if (optional) return null;
    throw new Error(`Could not run ${command}: ${result.error.message}`);
  }
  if (result.status !== 0) {
    if (optional) return null;
    throw new Error(
      result.stderr?.trim() ||
        `${command} exited with status ${result.status}.`,
    );
  }
  return result.stdout;
}

async function streamZipMember(archivePath, memberName, outputPath) {
  const output = createWriteStream(outputPath, { flags: "wx" });
  const child = spawn("unzip", ["-p", archivePath, memberName], {
    windowsHide: true,
  });
  let stderr = "";
  child.stderr.setEncoding("utf8");
  child.stderr.on("data", (chunk) => {
    stderr = (stderr + chunk).slice(-4_000);
  });
  const exit = new Promise((resolve, reject) => {
    child.once("error", reject);
    child.once("close", resolve);
  });
  try {
    const [, exitCode] = await Promise.all([
      pipeline(child.stdout, output),
      exit,
    ]);
    if (exitCode !== 0)
      throw new Error(
        stderr.trim() || `Failed to extract ${memberName} from ZIP.`,
      );
  } catch (error) {
    child.kill();
    await rm(outputPath, { force: true });
    throw error;
  }
}

async function sha256File(filePath) {
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(filePath)) hash.update(chunk);
  return hash.digest("hex");
}

function listZipMembers(archivePath) {
  return run("unzip", ["-Z1", archivePath]).split(/\r?\n/).filter(Boolean);
}

function findUniqueMember(names, basename) {
  const matches = names.filter(
    (name) => path.posix.basename(name) === basename,
  );
  if (matches.length !== 1)
    throw new Error(
      `Expected exactly one ${basename} in the model ZIP, found ${matches.length}.`,
    );
  const member = matches[0];
  if (
    member.startsWith("/") ||
    member.split("/").includes("..") ||
    member.includes("\\")
  )
    throw new Error(`Unsafe ZIP member path: ${member}`);
  return member;
}

async function getChecksumManifest(archivePath, temporaryDirectory) {
  const sumsPath = path.join(temporaryDirectory, "SHA256SUMS");
  run(
    "gh",
    [
      "release",
      "download",
      releaseTag,
      "--repo",
      repository,
      "--pattern",
      "SHA256SUMS",
      "--dir",
      temporaryDirectory,
    ],
    { optional: true },
  );
  if (existsSync(sumsPath)) return readFile(sumsPath, "utf8");

  const names = listZipMembers(archivePath);
  const member = names.find(
    (name) => path.posix.basename(name) === "SHA256SUMS",
  );
  if (!member)
    throw new Error("No SHA256SUMS release asset or archive member was found.");
  await streamZipMember(archivePath, member, sumsPath);
  return readFile(sumsPath, "utf8");
}

async function fetchModel() {
  const temporaryDirectory = await mkdtemp(
    path.join(os.tmpdir(), "snore-v6-fetch-"),
  );
  const readyFiles = [];
  try {
    run("gh", [
      "release",
      "download",
      releaseTag,
      "--repo",
      repository,
      "--pattern",
      archiveName,
      "--dir",
      temporaryDirectory,
    ]);
    const archivePath = path.join(temporaryDirectory, archiveName);
    await stat(archivePath);

    const checksums = parseSha256Sums(
      await getChecksumManifest(archivePath, temporaryDirectory),
    );
    const archiveChecksum = checksums.get(archiveName);
    if (archiveChecksum) {
      const actual = await sha256File(archivePath);
      if (actual !== archiveChecksum)
        throw new Error(
          `SHA-256 mismatch for ${archiveName}: expected ${archiveChecksum}, got ${actual}.`,
        );
    }

    const names = listZipMembers(archivePath);
    const extracted = [];
    for (const asset of modelAssets) {
      const member = findUniqueMember(names, asset.archiveName);
      const stagedPath = path.join(temporaryDirectory, asset.destinationName);
      await streamZipMember(archivePath, member, stagedPath);
      if ((await stat(stagedPath)).size === 0)
        throw new Error(`${asset.archiveName} is empty.`);
      const expected = checksums.get(asset.archiveName);
      if (expected) {
        const actual = await sha256File(stagedPath);
        if (actual !== expected)
          throw new Error(
            `SHA-256 mismatch for ${asset.archiveName}: expected ${expected}, got ${actual}.`,
          );
      }
      extracted.push({ ...asset, stagedPath });
    }
    if (
      !archiveChecksum &&
      modelAssets.some((asset) => !checksums.has(asset.archiveName))
    )
      throw new Error(
        "SHA256SUMS must checksum the ZIP or both extracted model files.",
      );

    const head = JSON.parse(await readFile(extracted[1].stagedPath, "utf8"));
    const headThreshold = head.threshold ?? head.outputs?.snore?.threshold;
    if (
      headThreshold !== undefined &&
      (typeof headThreshold !== "number" ||
        !Number.isFinite(headThreshold) ||
        headThreshold < 0 ||
        headThreshold > 1)
    )
      throw new Error("Model head contains an invalid probability threshold.");
    if (
      head.embeddingDimensions !== undefined &&
      head.embeddingDimensions !== 768
    )
      throw new Error("AST v6.2 head must declare 768 embedding dimensions.");

    await mkdir(modelsDirectory, { recursive: true });
    for (const asset of extracted) {
      const target = path.join(modelsDirectory, asset.destinationName);
      const tempTarget = `${target}.tmp-${process.pid}`;
      await copyFile(asset.stagedPath, tempTarget);
      readyFiles.push({ tempTarget, target });
    }
    for (const file of readyFiles) await rename(file.tempTarget, file.target);
    console.log(
      `Installed ${extracted.length} verified AST v6.2 model files in public/models/.`,
    );
  } finally {
    await Promise.all(
      readyFiles.map((file) => rm(file.tempTarget, { force: true })),
    );
    await rm(temporaryDirectory, { recursive: true, force: true });
  }
}

export const rhythmV72Sha256 =
  "c963611208d0274fb91423930f20463ff76acc708923e5cc4246dac0fba56043";
/** @param {Record<string, string | undefined>} env */
export function parseRhythmModelConfig(env = process.env) {
  const url = env.SNORE_RHYTHM_V72_URL?.trim();
  const file = env.SNORE_RHYTHM_V72_FILE?.trim();
  const sha = env.SNORE_RHYTHM_V72_SHA256?.trim().toLowerCase();
  if (!url && !file && !sha) return null;
  if (Boolean(url) === Boolean(file) || sha !== rhythmV72Sha256)
    throw new Error(
      "Specify exactly one rhythm URL or local file and its pinned SHA-256.",
    );
  if (url) {
    const parsed = new URL(url);
    if (
      parsed.protocol !== "https:" ||
      parsed.username ||
      parsed.password ||
      parsed.hash
    )
      throw new Error("Rhythm model URL must be a credential-free HTTPS URL.");
  }
  if (file && !path.isAbsolute(file))
    throw new Error("Rhythm model local file must be absolute.");
  return { url, file, sha };
}
export async function fetchOptionalRhythm(config = parseRhythmModelConfig()) {
  if (!config) return false;
  await mkdir(modelsDirectory, { recursive: true });
  const target = path.join(modelsDirectory, "snore-rhythm-v7.2.onnx");
  const staged = target + ".tmp-" + process.pid;
  try {
    let bytes;
    if (config.file) {
      if ((await stat(config.file)).size !== 531330)
        throw new Error("Unexpected rhythm model size.");
      bytes = await readFile(config.file);
    } else {
      const response = await fetch(config.url, {
        redirect: "error",
        signal: AbortSignal.timeout(30000),
      });
      if (!response.ok || !response.body)
        throw new Error("Could not retrieve optional rhythm model.");
      const reader = response.body.getReader(),
        chunks = [];
      let length = 0;
      try {
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          length += value.length;
          if (length > 531330) throw new Error("Unexpected rhythm model size.");
          chunks.push(value);
        }
      } finally {
        await reader.cancel();
      }
      bytes = Buffer.concat(chunks);
    }
    if (
      bytes.length !== 531330 ||
      createHash("sha256").update(bytes).digest("hex") !== rhythmV72Sha256 ||
      config.sha !== rhythmV72Sha256
    )
      throw new Error("Optional rhythm model SHA-256/size mismatch.");
    await writeFile(staged, bytes, { flag: "wx" });
    await rename(staged, target);
    console.log("Installed verified optional rhythm v7.2 model locally.");
    return true;
  } finally {
    await rm(staged, { force: true });
  }
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href
) {
  (async () => {
    const config = parseRhythmModelConfig();
    if (!process.argv.includes("--rhythm-only")) await fetchModel();
    if (config) await fetchOptionalRhythm(config);
    else if (process.argv.includes("--rhythm-only"))
      throw new Error("Configure the optional rhythm model first.");
  })().catch((error) => {
    console.error(
      `Model fetch failed: ${error instanceof Error ? error.message : String(error)}`,
    );
    process.exitCode = 1;
  });
}
