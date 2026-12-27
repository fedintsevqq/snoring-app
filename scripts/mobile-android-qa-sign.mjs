// Local QA APK signing only. Never use the QA key for distribution releases.
import { execFileSync } from "node:child_process";
import {
  appendFileSync,
  copyFileSync,
  lstatSync,
  mkdirSync,
  readdirSync,
} from "node:fs";
import { dirname, join, relative, resolve, sep } from "node:path";
import { pathToFileURL } from "node:url";

class QaSigningError extends Error {}

/** @param {string} output */
export function signerDigests(output) {
  const digests = [];
  for (const line of output.split(/\r?\n/)) {
    // SDK 37 moved from generic "Signer #N" to scheme-prefixed labels
    // ("V3.0 Signer:", "V2 Signer:", etc.). See AOSP ApkSignerTool:
    // https://android.googlesource.com/platform/tools/apksig/+/refs/tags/studio-2026.3.2-alpha01%5E1..refs/tags/studio-2026.3.2-alpha01/
    const match = /^\s*(.*?)\s+certificate SHA-256 digest:\s*(.*?)\s*$/.exec(
      line,
    );
    if (!match) continue;
    const label = match[1];
    // A source stamp proves distribution provenance, not app signing identity.
    if (/^Source Stamp Signer:?$/.test(label)) continue;
    const legacy =
      /^Signer (?:#\d+|\(minSdkVersion=\d+(?: \(dev release=true\))?, maxSdkVersion=\d+\))$/.test(
        label,
      );
    const v12 = /^V[12] Signer(?: #\d+)?:$/.test(label);
    const v3 =
      /^V3\.(?:[01] Signer|2 Hybrid (?:Classical|PQC) Signer):(?: \(minSdkVersion=\d+(?: \(dev release=true\))?, maxSdkVersion=\d+\))?$/.test(
        label,
      );
    if (!legacy && !v12 && !v3)
      throw new QaSigningError("Unknown APK signer certificate label.");
    // Never silently discard an unknown certificate line when another known
    // signer matches: that could hide an additional mismatched signer.
    const digest = match[2].replace(/:/g, "").toLowerCase();
    if (!/^[a-f0-9]{64}$/.test(digest))
      throw new QaSigningError("Malformed APK signer certificate digest.");
    digests.push(digest);
  }
  if (!digests.length)
    throw new QaSigningError("APK signer certificate digest missing.");
  return digests;
}

function apkFiles(root) {
  if (!lstatSync(root).isDirectory())
    throw new QaSigningError("APK output directory is unavailable.");
  const files = [];
  for (const item of readdirSync(root, { withFileTypes: true })) {
    const path = join(root, item.name);
    if (item.isSymbolicLink())
      throw new QaSigningError("Unexpected link in APK output.");
    if (item.isDirectory()) files.push(...apkFiles(path));
    else if (item.isFile() && item.name.endsWith(".apk")) files.push(path);
  }
  return files;
}

function requireDigest(output, expected) {
  const digests = signerDigests(output);
  if (digests.some((digest) => digest !== expected))
    throw new QaSigningError(
      "APK signing certificate does not match the persistent QA key.",
    );
}

/**
 * @param {{source: string, destination: string, apksigner: string,
 * fingerprint?: string, key: string, run?: (args: string[]) => string}} options
 */
export function stageQaApks({
  source,
  destination,
  apksigner,
  fingerprint = "",
  key,
  run = (args) => {
    try {
      return execFileSync(apksigner, args, {
        encoding: "utf8",
        stdio: ["ignore", "pipe", "pipe"],
      });
    } catch {
      throw new QaSigningError(
        args[0] === "sign"
          ? "apksigner signing failed."
          : "apksigner verification failed.",
      );
    }
  },
}) {
  const expected = fingerprint.toLowerCase();
  if (
    expected &&
    (!/^[a-f0-9]{64}$/.test(expected) || !key || !lstatSync(key).isFile())
  )
    throw new QaSigningError("Persistent QA signing configuration is invalid.");
  const files = apkFiles(source);
  if (!files.length) throw new QaSigningError("No APK output to verify.");
  if (
    files.some((file) => !relative(source, file).split(sep).includes("debug"))
  ) {
    throw new QaSigningError("Unexpected non-debug APK output.");
  }
  // Fresh output only; raw Gradle artifacts never enter the upload path.
  mkdirSync(destination);
  for (const apk of files) {
    const target = join(destination, relative(source, apk));
    mkdirSync(dirname(target), { recursive: true });
    if (expected) {
      // Validate input; an unexpected corrupt Gradle build is not silently fixed by signing.
      signerDigests(run(["verify", "--print-certs", apk]));
      run([
        "sign",
        "--ks",
        key,
        "--ks-type",
        "JKS",
        "--ks-key-alias",
        "androiddebugkey",
        "--ks-pass",
        "pass:android",
        "--key-pass",
        "pass:android",
        "--v4-signing-enabled",
        "false",
        "--out",
        target,
        apk,
      ]);
      requireDigest(run(["verify", "--print-certs", target]), expected);
    } else {
      copyFileSync(apk, target);
      signerDigests(run(["verify", "--print-certs", target]));
    }
    if (!lstatSync(target).isFile())
      throw new QaSigningError("Verified APK output missing.");
  }
  return expected ? "stable-qa" : "ephemeral-qa";
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(resolve(process.argv[1])).href
) {
  try {
    const runnerTemp = process.env.RUNNER_TEMP;
    const androidHome = process.env.ANDROID_HOME;
    if (!runnerTemp || !androidHome || !process.env.GITHUB_OUTPUT)
      throw new QaSigningError("Expected GitHub Actions Android toolchain.");
    const mode = stageQaApks({
      source: "src-tauri/gen/android/app/build/outputs/apk",
      destination: join(runnerTemp, "xrapa-qa-apks"),
      apksigner: join(androidHome, "build-tools/37.0.0/apksigner"),
      fingerprint: process.env.EXPECTED_QA_FINGERPRINT ?? "",
      key: join(runnerTemp, "xrapa-qa-debug.keystore"),
    });
    appendFileSync(process.env.GITHUB_OUTPUT, `mode=${mode}\n`);
    console.log(
      mode === "stable-qa"
        ? "All staged APKs verified against the persistent QA certificate."
        : "Ephemeral debug signature: not guaranteed to update an installed QA app.",
    );
  } catch (error) {
    // Only our fixed diagnostics; never echo command output or filesystem paths.
    console.error(
      error instanceof QaSigningError
        ? error.message
        : "Android QA APK staging/signature verification failed.",
    );
    process.exitCode = 1;
  }
}
