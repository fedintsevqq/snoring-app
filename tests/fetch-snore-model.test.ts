import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdtemp, writeFile, readFile, readdir, rm } from "node:fs/promises";
import path from "node:path";
import { writeFileSync } from "node:fs";
import os from "node:os";
import { execFileSync, type spawnSync } from "node:child_process";
import { parseSha256Sums } from "../scripts/fetch-snore-model.mjs";

test("model fetcher parses SHA256SUMS paths and GNU binary markers", () => {
  const sums = parseSha256Sums(
    `${"a".repeat(64)}  snore-v6.2-mac.zip\n${"b".repeat(64)} *models/snore-ast-v6.2.onnx\n${"c".repeat(64)}  ./snore-ast-v6.2-head.json\n`,
  );
  assert.equal(sums.get("snore-v6.2-mac.zip"), "a".repeat(64));
  assert.equal(sums.get("snore-ast-v6.2.onnx"), "b".repeat(64));
  assert.equal(sums.get("snore-ast-v6.2-head.json"), "c".repeat(64));
});

import {
  parseRhythmModelConfig,
  downloadRhythmRelease,
  fetchOptionalRhythm,
  verifyLocalRhythm,
  rhythmV72Sha256,
} from "../scripts/fetch-snore-model.mjs";
test("optional rhythm requires explicit HTTPS or absolute file and pinned hash", () => {
  assert.equal(parseRhythmModelConfig({}), null);
  assert.throws(() =>
    parseRhythmModelConfig({
      SNORE_RHYTHM_V72_URL: "https://example.test/model",
    }),
  );
  assert.throws(() =>
    parseRhythmModelConfig({
      SNORE_RHYTHM_V72_URL: "http://example.test/model",
      SNORE_RHYTHM_V72_SHA256: rhythmV72Sha256,
    }),
  );
  assert.equal(
    parseRhythmModelConfig({
      SNORE_RHYTHM_V72_URL: "https://example.test/model",
      SNORE_RHYTHM_V72_SHA256: rhythmV72Sha256,
    })?.sha,
    rhythmV72Sha256,
  );
});

test("rhythm release source requires exactly one explicit source and pinned hash", () => {
  const sha = { SNORE_RHYTHM_V72_SHA256: rhythmV72Sha256 };
  const release = { SNORE_RHYTHM_V72_RELEASE: "1" };
  const file = { SNORE_RHYTHM_V72_FILE: path.resolve("synthetic.onnx") };
  const url = { SNORE_RHYTHM_V72_URL: "https://example.test/model" };
  assert.deepEqual(parseRhythmModelConfig({ ...sha, ...release }), {
    url: undefined,
    file: undefined,
    release: true,
    sha: rhythmV72Sha256,
  });
  assert.equal(
    parseRhythmModelConfig({ ...sha, ...file })?.file,
    file.SNORE_RHYTHM_V72_FILE,
  );
  assert.equal(parseRhythmModelConfig({ SNORE_RHYTHM_V72_RELEASE: "0" }), null);
  for (const env of [
    release,
    sha,
    { ...sha, ...release, ...file },
    { ...sha, ...release, ...url },
    { ...sha, ...file, ...url },
    { ...sha, ...release, ...file, ...url },
    { ...sha, SNORE_RHYTHM_V72_RELEASE: "true" },
    { ...release, SNORE_RHYTHM_V72_SHA256: "f".repeat(64) },
    { ...sha, SNORE_RHYTHM_V72_FILE: "relative.onnx" },
  ])
    assert.throws(() => parseRhythmModelConfig(env));
  assert.throws(
    () =>
      parseRhythmModelConfig({
        ...sha,
        SNORE_RHYTHM_V72_URL: "https://test:secret@example.test/model",
      }),
    (error) => error instanceof Error && !error.message.includes("secret"),
  );
});

test("rhythm release uses fixed gh arguments and generic errors without exposing credentials", () => {
  const directory = path.resolve("synthetic-release");
  const calls: unknown[][] = [];
  const fake = ((
    command: string,
    args: string[],
    options: { stdio: string; windowsHide: boolean; env: NodeJS.ProcessEnv },
  ) => {
    calls.push([
      command,
      args,
      options.stdio,
      options.windowsHide,
      options.env.GH_PROMPT_DISABLED,
    ]);
    return { status: 0 };
  }) as typeof spawnSync;
  assert.equal(
    downloadRhythmRelease(directory, fake),
    path.join(directory, "snore-rhythm-v7.2.onnx"),
  );
  assert.deepEqual(calls, [
    [
      "gh",
      [
        "release",
        "download",
        "v6.2",
        "--repo",
        "fedintsevqq/snore-ast-model",
        "--pattern",
        "snore-rhythm-v7.2.onnx",
        "--dir",
        directory,
      ],
      "ignore",
      true,
      "1",
    ],
  ]);
  const failed = (() => ({
    status: 1,
    error: new Error("secret credentials"),
    stderr: Buffer.from("secret credentials"),
  })) as unknown as typeof spawnSync;
  assert.throws(
    () => downloadRhythmRelease(directory, failed),
    (error) =>
      error instanceof Error &&
      error.message === "Optional rhythm release retrieval unavailable.",
  );
});

test("wrong release bytes never replace existing rhythm model; temporary download removed", async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), "rhythm-test-"));
  const existing = path.join(directory, "snore-rhythm-v7.2.onnx");
  const temporary: string[] = [];
  try {
    await writeFile(existing, "preexisting synthetic file");
    const config = parseRhythmModelConfig({
      SNORE_RHYTHM_V72_RELEASE: "1",
      SNORE_RHYTHM_V72_SHA256: rhythmV72Sha256,
    });
    assert.ok(config);
    // The injected gh mock succeeds, but cannot produce the pinned digest.

    await assert.rejects(
      fetchOptionalRhythm(config, {
        directory,
        downloadRelease: (dir: string) => {
          temporary.push(dir);
          // Make an incorrect same-length file synchronously, before returning its path.
          const file = path.join(dir, "snore-rhythm-v7.2.onnx");
          writeFileSync(file, Buffer.alloc(531330));

          return file;
        },
      }),
      /pinned size\/SHA-256/,
    );

    assert.equal(
      await readFile(existing, "utf8"),
      "preexisting synthetic file",
    );
    assert.deepEqual(await readdir(directory), ["snore-rhythm-v7.2.onnx"]);
    assert.equal(temporary.length, 1);
    await assert.rejects(readdir(temporary[0]), { code: "ENOENT" });
    await assert.rejects(verifyLocalRhythm(directory), /pinned size\/SHA-256/);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("YAMNet attribution tracks exact Git bytes regardless of Windows autocrlf", async () => {
  for (const file of [
    "public/models/yamnet/LICENSE-Apache-2.0.txt",
    "public/models/yamnet/provenance.json",
  ]) {
    const attrs = execFileSync("git", ["check-attr", "text", "--", file], {
      encoding: "utf8",
    });
    assert.match(attrs, /text: unset/);
    const bytes = await readFile(file);
    const gitBytes = execFileSync("git", ["show", "HEAD:" + file]);
    assert.deepEqual(
      bytes,
      gitBytes,
      "Attribution must retain the Git blob bytes: " + file,
    );
  }
});
