/** Local research CLI. Inputs are explicitly supplied JSON metadata only;
 * output goes to stdout. Never reads audio, clinical source records or weights. */
import { createHash } from "node:crypto";
import { open } from "node:fs/promises";
import {
  evaluateClinicalCandidate,
  validateClinicalManifest,
} from "./clinical-reference-eval";

const MAX_JSON_BYTES = 32 * 1024 * 1024;

async function jsonInput(filename: string) {
  if (!filename.toLowerCase().endsWith(".json"))
    throw new Error("Expected a JSON input");
  const handle = await open(filename, "r");
  try {
    const stat = await handle.stat();
    if (!stat.isFile() || stat.size < 1 || stat.size > MAX_JSON_BYTES)
      throw new Error("Invalid JSON file size");
    const buffer = Buffer.alloc(stat.size);
    for (let offset = 0; offset < buffer.length;) {
      const { bytesRead } = await handle.read(
        buffer,
        offset,
        buffer.length - offset,
        offset,
      );
      if (!bytesRead) throw new Error("Truncated input");
      offset += bytesRead;
    }
    const extra = await handle.read(Buffer.alloc(1), 0, 1, buffer.length);
    if (extra.bytesRead) throw new Error("Input length changed");
    return {
      data: JSON.parse(
        new TextDecoder("utf-8", { fatal: true }).decode(buffer),
      ) as unknown,
      sha256: createHash("sha256").update(buffer).digest("hex"),
    };
  } finally {
    await handle.close();
  }
}

async function main(args: string[]) {
  if (args[0] === "validate" && args.length === 2) {
    const input = await jsonInput(args[1]);
    const manifest = validateClinicalManifest(input.data);
    const goldByPartition = { train: 0, calibration: 0, holdout: 0 };
    let weakAudioOnly = 0;
    for (const record of manifest.recordings) {
      if (record.kind === "reference") goldByPartition[record.split]++;
      else weakAudioOnly++;
    }
    return {
      valid: true,
      // Valid schema and declared isolation are not proof of clinical quality.
      inputSha256: { manifest: input.sha256 },
      goldByPartition,
      weakAudioOnly,
    };
  }
  if (args[0] === "evaluate" && args.length === 4) {
    const manifest = await jsonInput(args[1]);
    const candidate = await jsonInput(args[2]);
    const protocol = await jsonInput(args[3]);
    const report = evaluateClinicalCandidate(
      manifest.data,
      candidate.data,
      protocol.data,
    );
    if (
      report.provenance &&
      (report.provenance.clinicalManifestSha256 !== manifest.sha256 ||
        report.provenance.evaluationProtocolSha256 !== protocol.sha256)
    )
      throw new Error("Pooled evaluation input provenance mismatch");
    return {
      ...report,
      inputSha256: {
        manifest: manifest.sha256,
        candidate: candidate.sha256,
        protocol: protocol.sha256,
      },
    };
  }
  throw new Error("Invalid command");
}

void main(process.argv.slice(2))
  .then((report) =>
    process.stdout.write(JSON.stringify(report, null, 2) + "\n"),
  )
  .catch(() => {
    // Invalid content and filesystem exceptions can contain private paths,
    // free text or identifier values. Never relay arbitrary input or errors.
    process.stderr.write(
      "Invalid clinical research input or command. Check local JSON files, the research schema, declared coverage and isolation. No report was generated.\n",
    );
    process.exitCode = 1;
  });
