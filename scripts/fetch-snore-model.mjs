#!/usr/bin/env node
import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import {
  copyFile,
  mkdir,
  mkdtemp,
  open,
  readFile,
  readdir,
  rename,
  rm,
  stat,
} from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { pipeline } from "node:stream/promises";
import { createInflateRaw } from "node:zlib";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const modelsDirectory = path.join(root, "public", "models");
const archiveName = "snore-v6.2-mac.zip";
const modelAssets = [
  {
    archiveName: "snore-ast-v6.2.onnx",
    destinationName: "snore-ast-v6.onnx",
    size: 348469591,
    sha: "5ac2c04d5d3fecbaf4a38da9556f54ed7fa3d7df13d31a4d2946e0ea53d1e77c",
  },
  {
    archiveName: "snore-ast-v6.2-head.json",
    destinationName: "snore-ast-v6-head.json",
    size: 43629,
    sha: "47aeb0c175efd192342cac9f7997012bd2e8ba3b99b9d0233baaaf0064b68427",
  },
];

export function parseSha256Sums(text) {
  const entries = new Map();
  for (const line of text.split(/\r?\n/)) {
    const match = line.match(/^\s*([a-f\d]{64})\s+[* ]?(.+?)\s*$/i);
    if (match) {
      const key = path.posix.basename(match[2].replaceAll("\\", "/"));
      const value = match[1].toLowerCase();
      if (entries.has(key) && entries.get(key) !== value)
        throw new Error("Conflicting checksums.");
      entries.set(key, value);
    }
  }
  return entries;
}

export async function sha256File(file) {
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(file)) hash.update(chunk);
  return hash.digest("hex");
}
async function verify(file, size, sha) {
  if ((await stat(file)).size !== size || (await sha256File(file)) !== sha)
    throw new Error("Model does not match pinned size/SHA-256.");
}

// Bounded classic ZIP reader (no shell, no unzip dependency). Only exact expected members are read.
// ZIP64/encrypted/multidisk or malformed archives fail closed; no filesystem paths are taken from ZIP.
async function readAt(handle, size, offset) {
  const data = Buffer.alloc(size);
  const { bytesRead } = await handle.read(data, 0, size, offset);
  if (bytesRead !== size) throw new Error("Truncated ZIP.");
  return data;
}
export async function extractModelMember(archive, basename, output, size) {
  const handle = await open(archive, "r");
  let outputCreated = false;
  try {
    const length = (await handle.stat()).size;
    if (length < 22 || length > 1024 * 1024 * 1024)
      throw new Error("Unsupported archive size.");
    const tailLength = Math.min(length, 65557);
    const tail = await readAt(handle, tailLength, length - tailLength);
    let eocd = -1;
    for (let i = tail.length - 22; i >= 0; i--)
      if (
        tail.readUInt32LE(i) === 0x06054b50 &&
        i + 22 + tail.readUInt16LE(i + 20) === tail.length
      ) {
        eocd = i;
        break;
      }
    if (
      eocd < 0 ||
      tail.readUInt16LE(eocd + 4) !== 0 ||
      tail.readUInt16LE(eocd + 6) !== 0 ||
      tail.readUInt16LE(eocd + 8) !== tail.readUInt16LE(eocd + 10)
    )
      throw new Error("Unsupported ZIP directory.");
    const entries = tail.readUInt16LE(eocd + 10),
      bytes = tail.readUInt32LE(eocd + 12),
      offset = tail.readUInt32LE(eocd + 16);
    if (
      entries > 4096 ||
      bytes > 8 * 1024 * 1024 ||
      offset + bytes > length - tailLength + eocd
    )
      throw new Error("Invalid ZIP directory.");
    const dir = await readAt(handle, bytes, offset);
    let pos = 0,
      selected;
    for (let i = 0; i < entries; i++) {
      if (pos + 46 > dir.length || dir.readUInt32LE(pos) !== 0x02014b50)
        throw new Error("Invalid ZIP entry.");
      const flags = dir.readUInt16LE(pos + 8),
        method = dir.readUInt16LE(pos + 10);
      const packed = dir.readUInt32LE(pos + 20),
        unpacked = dir.readUInt32LE(pos + 24);
      const nl = dir.readUInt16LE(pos + 28),
        extra = dir.readUInt16LE(pos + 30),
        comment = dir.readUInt16LE(pos + 32),
        local = dir.readUInt32LE(pos + 42);
      const end = pos + 46 + nl + extra + comment;
      if (end > dir.length) throw new Error("Invalid ZIP filename.");
      const name = dir.subarray(pos + 46, pos + 46 + nl).toString("utf8");
      if (path.posix.basename(name) === basename) {
        if (
          selected ||
          flags & 1 ||
          (method !== 0 && method !== 8) ||
          unpacked !== size ||
          !packed ||
          (method === 0 && packed !== size) ||
          name.includes("\\") ||
          name.includes("\0") ||
          name.startsWith("/") ||
          /^[A-Za-z]:/.test(name) ||
          name.split("/").includes("..")
        )
          throw new Error("Unsafe, duplicate or wrong-size model ZIP entry.");
        selected = { name, method, packed, local };
      }
      pos = end;
    }
    if (!selected || pos !== dir.length)
      throw new Error("Required model ZIP member not found.");
    const local = await readAt(handle, 30, selected.local);
    if (
      local.readUInt32LE(0) !== 0x04034b50 ||
      local.readUInt16LE(6) & 1 ||
      local.readUInt16LE(8) !== selected.method
    )
      throw new Error("Invalid ZIP local header.");
    const nameLength = local.readUInt16LE(26);
    if (
      (await readAt(handle, nameLength, selected.local + 30)).toString(
        "utf8",
      ) !== selected.name
    )
      throw new Error("ZIP member mismatch.");
    const start = selected.local + 30 + nameLength + local.readUInt16LE(28);
    if (start + selected.packed > offset)
      throw new Error("ZIP member out of bounds.");
    const input = createReadStream(archive, {
      start,
      end: start + selected.packed - 1,
    });
    let count = 0;
    const capped = async function* (source) {
      for await (const chunk of source) {
        count += chunk.length;
        if (count > size) throw new Error("ZIP inflated size exceeded.");
        yield chunk;
      }
      if (count !== size) throw new Error("ZIP inflated size mismatch.");
    };
    const out = await open(output, "wx");
    outputCreated = true;
    const stream = out.createWriteStream();
    if (selected.method === 8)
      await pipeline(input, createInflateRaw(), capped, stream);
    else await pipeline(input, capped, stream);
  } catch (error) {
    if (outputCreated) await rm(output, { force: true });
    throw error;
  } finally {
    await handle.close();
  }
}

function absolute(file) {
  if (!file || !path.isAbsolute(file))
    throw new Error("Specify an absolute local model file path.");
  return file;
}

export async function verifyLocalAst() {
  for (const a of modelAssets)
    await verify(path.join(modelsDirectory, a.destinationName), a.size, a.sha);
}

async function fetchModel() {
  const temporaryDirectory = await mkdtemp(
    path.join(os.tmpdir(), "snore-v6-fetch-"),
  );
  const ready = [];
  try {
    let archive;
    if (process.env.SNORE_AST_V62_ARCHIVE)
      archive = absolute(process.env.SNORE_AST_V62_ARCHIVE);
    else {
      const result = spawnSync(
        "gh",
        [
          "release",
          "download",
          "v6.2",
          "--repo",
          "fedintsevqq/snore-ast-model",
          "--pattern",
          archiveName,
          "--dir",
          temporaryDirectory,
        ],
        { windowsHide: true, stdio: "ignore" },
      );
      if (result.error || result.status !== 0)
        throw new Error(
          "AST release retrieval unavailable. Set an authorized local archive or use bundled YAMNet fallback.",
        );
      archive = path.join(temporaryDirectory, archiveName);
    }
    const extracted = [];
    for (const a of modelAssets) {
      const staged = path.join(temporaryDirectory, a.destinationName);
      await extractModelMember(archive, a.archiveName, staged, a.size);
      await verify(staged, a.size, a.sha);
      extracted.push({ a, staged });
    }
    await mkdir(modelsDirectory, { recursive: true });
    for (const { a, staged } of extracted) {
      const target = path.join(modelsDirectory, a.destinationName);
      const tempTarget = target + ".tmp-" + process.pid;
      await copyFile(staged, tempTarget, 1);
      ready.push({ tempTarget, target });
    }
    for (const f of ready) await rename(f.tempTarget, f.target);
    await verifyLocalAst();
    console.log("Installed verified AST v6.2 pair.");
  } finally {
    await Promise.all(ready.map((f) => rm(f.tempTarget, { force: true })));
    await rm(temporaryDirectory, { recursive: true, force: true });
  }
}

const rhythmV72Name = "snore-rhythm-v7.2.onnx";
const rhythmV72Size = 531330;
export const rhythmV72Sha256 =
  "c963611208d0274fb91423930f20463ff76acc708923e5cc4246dac0fba56043";
/** @param {Record<string, string | undefined>} env */
export function parseRhythmModelConfig(env = process.env) {
  const url = env.SNORE_RHYTHM_V72_URL?.trim(),
    file = env.SNORE_RHYTHM_V72_FILE?.trim();
  const sha = env.SNORE_RHYTHM_V72_SHA256?.trim().toLowerCase();
  const flag = env.SNORE_RHYTHM_V72_RELEASE?.trim();
  if (flag && flag !== "0" && flag !== "1")
    throw new Error("Rhythm release flag must be 0 or 1.");
  const release = flag === "1";
  if (!url && !file && !release && !sha) return null;
  if (
    [url, file, release].filter(Boolean).length !== 1 ||
    sha !== rhythmV72Sha256
  )
    throw new Error("Specify exactly one rhythm source and pinned SHA-256.");
  if (url) {
    let parsed;
    try {
      parsed = new URL(url);
    } catch {
      throw new Error("Rhythm model URL must be credential-free HTTPS.");
    }
    if (
      parsed.protocol !== "https:" ||
      parsed.username ||
      parsed.password ||
      parsed.hash
    )
      throw new Error("Rhythm model URL must be credential-free HTTPS.");
  }
  if (file) absolute(file);
  return { url, file, release, sha };
}
/** Download one named asset using gh's authenticated API; no credentials in args or output. */
export function downloadRhythmRelease(directory, run = spawnSync) {
  const result = run(
    "gh",
    [
      "release",
      "download",
      "v6.2",
      "--repo",
      "fedintsevqq/snore-ast-model",
      "--pattern",
      rhythmV72Name,
      "--dir",
      directory,
    ],
    {
      windowsHide: true,
      stdio: "ignore",
      timeout: 120_000,
      env: { ...process.env, GH_PROMPT_DISABLED: "1" },
    },
  );
  if (result.error || result.status !== 0)
    throw new Error("Optional rhythm release retrieval unavailable.");
  return path.join(directory, rhythmV72Name);
}
export async function verifyLocalRhythm(directory = modelsDirectory) {
  await verify(
    path.join(directory, rhythmV72Name),
    rhythmV72Size,
    rhythmV72Sha256,
  );
}
export async function fetchOptionalRhythm(
  config = parseRhythmModelConfig(),
  {
    directory = modelsDirectory,
    downloadRelease = downloadRhythmRelease,
    request = fetch,
  } = {},
) {
  if (!config) return false;
  config = parseRhythmModelConfig({
    SNORE_RHYTHM_V72_FILE: config.file,
    SNORE_RHYTHM_V72_URL: config.url,
    SNORE_RHYTHM_V72_RELEASE: config.release ? "1" : "0",
    SNORE_RHYTHM_V72_SHA256: config.sha,
  });
  if (!config)
    throw new Error("Specify exactly one rhythm source and pinned SHA-256.");
  await mkdir(directory, { recursive: true });
  const target = path.join(directory, rhythmV72Name),
    staged = target + ".tmp-" + process.pid;
  let created = false;
  let releaseDirectory;
  try {
    if (config.file || config.release) {
      let source = config.file;
      if (config.release) {
        releaseDirectory = await mkdtemp(
          path.join(os.tmpdir(), "snore-rhythm-fetch-"),
        );
        source = downloadRelease(releaseDirectory);
      }
      await verify(source, rhythmV72Size, rhythmV72Sha256);
      await copyFile(source, staged, 1);
      created = true;
    } else {
      let response;
      try {
        response = await request(config.url, {
          redirect: "error",
          signal: AbortSignal.timeout(30000),
        });
      } catch {
        throw new Error("Could not retrieve optional rhythm model.");
      }
      if (!response.ok || !response.body)
        throw new Error("Could not retrieve optional rhythm model.");
      let count = 0;
      const cap = async function* (source) {
        for await (const chunk of source) {
          count += chunk.length;
          if (count > rhythmV72Size) throw new Error("Unexpected rhythm size.");
          yield chunk;
        }
      };
      const h = await open(staged, "wx");
      created = true;
      await pipeline(response.body, cap, h.createWriteStream());
    }
    await verify(staged, rhythmV72Size, rhythmV72Sha256);
    await rename(staged, target);
    console.log("Installed verified optional rhythm v7.2 locally.");
    return true;
  } finally {
    if (created) await rm(staged, { force: true });
    if (releaseDirectory)
      await rm(releaseDirectory, { recursive: true, force: true });
  }
}
// Research checksum only: no copying, inference or publication.
export const cardioResearchSha256 =
  "694b324a3b18438f4573be394d5c2fcda3d604b529f9a3bb227ec3a927ab35ad";
export async function verifyCardioResearch(file) {
  await verify(absolute(file), 16395, cardioResearchSha256);
  console.log(
    "Verified private research model; not staged in app or release assets.",
  );
}
export async function verifyPackaged(expectAst, expectRhythm) {
  if (expectRhythm && !expectAst) throw new Error("Rhythm requires AST v6.2.");
  const packed = path.join(root, "out", "models");
  const expected = new Set(["yamnet"]);
  if (expectAst)
    for (const a of modelAssets) {
      await verify(path.join(packed, a.destinationName), a.size, a.sha);
      expected.add(a.destinationName);
    }
  if (expectRhythm) {
    await verify(
      path.join(packed, "snore-rhythm-v7.2.onnx"),
      531330,
      rhythmV72Sha256,
    );
    expected.add("snore-rhythm-v7.2.onnx");
  }
  const keys = await readdir(packed);
  if (keys.some((key) => !expected.has(key)))
    throw new Error("Unapproved model in static package.");
  const provenance = JSON.parse(
    await readFile(
      path.join(root, "public", "models", "yamnet", "provenance.json"),
      "utf8",
    ),
  );
  const yamnetExpected = new Set([
    ...Object.keys(provenance.files),
    "LICENSE-Apache-2.0.txt",
    "provenance.json",
  ]);
  if (
    (await readdir(path.join(packed, "yamnet"))).some(
      (name) => !yamnetExpected.has(name),
    )
  )
    throw new Error("Unapproved YAMNet directory entry.");
  for (const [name, value] of Object.entries(provenance.files)) {
    if (path.basename(name) !== name)
      throw new Error("Unsafe YAMNet manifest.");
    await verify(path.join(packed, "yamnet", name), value.bytes, value.sha256);
  }
  for (const name of ["LICENSE-Apache-2.0.txt", "provenance.json"]) {
    if (
      (await sha256File(path.join(packed, "yamnet", name))) !==
      (await sha256File(path.join(root, "public", "models", "yamnet", name)))
    )
      throw new Error(`YAMNet attribution missing or changed: ${name}.`);
  }
  const config = JSON.parse(
    await readFile(
      path.join(root, "src-tauri", "security.generated.conf.json"),
      "utf8",
    ),
  );
  if (config.build?.beforeBuildCommand !== "")
    throw new Error("Tauri would rebuild the verified frontend.");
  console.log(
    "Verified exact allowed static model payload and disabled redundant build hook.",
  );
}
async function main() {
  const args = process.argv.slice(2);
  if (args.includes("--verify-packaged")) {
    await verifyPackaged(
      args.includes("--expect-ast"),
      args.includes("--expect-rhythm"),
    );
    return;
  }
  if (args.includes("--cardio-research-only")) {
    await verifyCardioResearch(process.env.SNORE_CARDIO_RESEARCH_FILE);
    return;
  }
  if (args.includes("--verify-local")) {
    if (!args.includes("--rhythm-only")) await verifyLocalAst();
    if (
      args.includes("--rhythm-only") ||
      args.includes("--expect-rhythm") ||
      parseRhythmModelConfig()
    )
      await verifyLocalRhythm();
    console.log("Local model hashes verified.");
    return;
  }
  const config = parseRhythmModelConfig();
  if (!args.includes("--rhythm-only")) await fetchModel();
  if (config) await fetchOptionalRhythm(config);
  else if (args.includes("--rhythm-only"))
    throw new Error("Configure optional rhythm model first.");
}
if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href
) {
  main().catch((error) => {
    console.error(
      "Model fetch failed: " +
        (error instanceof Error ? error.message : String(error)),
    );
    process.exitCode = 1;
  });
}
