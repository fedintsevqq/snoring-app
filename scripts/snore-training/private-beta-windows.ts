/** Quarantine adapter: explicit reviewed five-second PCM cuts, never a trainer. */
import { createHash } from "node:crypto";
import { lstat, open, realpath, mkdir, unlink, rmdir } from "node:fs/promises";
import { basename, dirname, isAbsolute, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { z } from "zod";
import { makeNightWavHeader } from "../../src/lib/mobile-night-recorder";
import {
  verifyPrivateBetaReceipt,
  selectNativeWavClip,
} from "../../src/lib/private-beta-contribution";

const uuid = z
  .string()
  .regex(
    /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/,
  );
const hash = z.string().regex(/^[a-f0-9]{64}$/);
const opaque = z.string().regex(/^[A-Za-z0-9_-]{1,128}$/);
const split = z.enum(["train", "calibration", "holdout"]);
const label = z.enum(["snore", "other", "uncertain"]);
const provenance = z.enum(["participant-self-review", "unreviewed"]);
const group = z.strictObject({
  participantId: uuid,
  householdId: opaque,
  split,
});
const lineage = z.strictObject({
  participantId: uuid,
  householdId: opaque,
  split,
  packageId: uuid,
  originalLineageId: opaque,
  clipSha256: hash,
  windowSha256: hash,
});
const reviewSchema = z.strictObject({
  version: z.literal(1),
  // Human-controlled snapshot including previously extracted cuts, even from other batches.
  splitPlanFrozen: z.literal(true),
  withdrawalLedgerReviewed: z.literal(true),
  priorRegistryComplete: z.literal(true),
  groups: z.array(group).min(1).max(10000),
  withdrawnPackageIds: z.array(uuid).max(10000),
  priorRegistry: z.array(lineage).max(100000),
  windows: z
    .array(
      z
        .strictObject({
          packageId: uuid,
          clipId: uuid,
          participantId: uuid,
          originalLineageId: opaque,
          clipSha256: hash,
          startMs: z.number().int().min(0).max(25000),
          endMs: z.number().int().min(5000).max(30000),
          label,
          humanReviewed: z.literal(true),
          rightsCleared: z.literal(true),
          consentStillValid: z.literal(true),
        })
        .refine((w) => w.endMs - w.startMs === 5000),
    )
    .min(1)
    .max(256),
});
const consent = z.strictObject({
  consentVersion: z.literal(1),
  purpose: z.literal("private-snore-training"),
  optIn: z.literal(true),
  selectedClipsReviewed: z.literal(true),
  allAudiblePersonsConsented: z.literal(true),
  noPrivateConversation: z.literal(true),
  understoodWithdrawalLimits: z.literal(true),
});
const manifestSchema = z
  .strictObject({
    format: z.literal("xrapa-private-beta"),
    version: z.literal(1),
    packageId: uuid,
    participantId: uuid,
    consent,
    clips: z
      .array(
        z
          .strictObject({
            clipId: uuid,
            bytes: z.number().int().min(32044).max(960044),
            sha256: hash,
            sampleRate: z.literal(16000),
            sampleCount: z.number().int().min(16000).max(480000),
            channels: z.literal(1),
            encoding: z.literal("pcm_s16le"),
            label,
            labelProvenance: provenance,
          })
          .refine(
            (c) =>
              c.bytes === 44 + 2 * c.sampleCount &&
              (c.labelProvenance !== "unreviewed" || c.label === "uncertain"),
          ),
      )
      .min(1)
      .max(12),
  })
  .refine((m) => new Set(m.clips.map((c) => c.clipId)).size === m.clips.length);
const rowSchema = z.strictObject({
  audio: z.string(),
  source: z.literal("private-beta-voluntary-v1"),
  subjectId: uuid,
  label,
  labelProvenance: provenance,
  sha256: hash,
  consentPackageId: uuid,
  privateUseOnly: z.literal(true),
});
const sha = (bytes: Uint8Array) =>
  createHash("sha256").update(bytes).digest("hex");
const networkPath = (p: string) => /^(?:\\\\|\/\/)/.test(p);
async function directory(path: string) {
  if (!isAbsolute(path) || networkPath(path))
    throw new Error("Absolute local directory required");
  const st = await lstat(path);
  if (!st.isDirectory() || st.isSymbolicLink())
    throw new Error("Invalid directory");
  const canonical = await realpath(path);
  if (networkPath(canonical)) throw new Error("Network path forbidden");
  return canonical;
}
async function bounded(path: string, max: number) {
  const st = await lstat(path);
  if (!st.isFile() || st.isSymbolicLink() || st.size < 1 || st.size > max)
    throw new Error("Invalid bounded input");
  const handle = await open(path, "r");
  try {
    const info = await handle.stat();
    if (
      !info.isFile() ||
      info.size !== st.size ||
      info.ino !== st.ino ||
      info.dev !== st.dev
    )
      throw new Error("Input changed");
    const bytes = Buffer.alloc(st.size);
    for (let i = 0; i < bytes.length;) {
      const { bytesRead } = await handle.read(bytes, i, bytes.length - i, i);
      if (!bytesRead) throw new Error("Truncated input");
      i += bytesRead;
    }
    if ((await handle.read(Buffer.alloc(1), 0, 1, bytes.length)).bytesRead)
      throw new Error("Input grew");
    return bytes;
  } finally {
    await handle.close();
  }
}
const parse = (bytes: Uint8Array): unknown =>
  JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
function put<K, V>(map: Map<K, V>, key: K, value: V) {
  if (map.has(key) && map.get(key) !== value)
    throw new Error("Cross-partition or identity conflict");
  map.set(key, value);
}

export async function adaptPrivateBetaWindows(
  inboxPath: string,
  reviewPath: string,
  outputPath: string,
) {
  const inbox = await directory(inboxPath);
  if (
    !isAbsolute(reviewPath) ||
    networkPath(reviewPath) ||
    !isAbsolute(outputPath) ||
    networkPath(outputPath)
  )
    throw new Error("Absolute local paths required");
  const reviewBytes = await bounded(reviewPath, 16 * 1024 * 1024);
  const review = reviewSchema.parse(parse(reviewBytes));
  const parent = await directory(dirname(outputPath));
  const out = join(parent, basename(resolve(outputPath)));
  // Explicit split plan independent of labels. Validate *before* audio extraction.
  const groups = new Map<string, z.infer<typeof group>>(),
    household = new Map<string, string>(),
    participant = new Map<string, string>();
  for (const g of review.groups) {
    if (groups.has(g.participantId))
      throw new Error("Duplicate participant assignment");
    groups.set(g.participantId, g);
    put(household, g.householdId, g.split);
    put(participant, g.participantId, g.split);
  }
  const lineageSplit = new Map<string, string>(),
    clipSplit = new Map<string, string>(),
    cutSplit = new Map<string, string>();
  const withdrawn = new Set(review.withdrawnPackageIds);
  for (const p of review.priorRegistry) {
    const g = groups.get(p.participantId);
    if (!g || g.householdId !== p.householdId || g.split !== p.split)
      throw new Error("Prior registry split mismatch");
    put(lineageSplit, p.originalLineageId, p.split);
    put(clipSplit, p.clipSha256, p.split);
    put(cutSplit, p.windowSha256, p.split);
  }
  const manifests = new Map<
    string,
    { dir: string; manifest: z.infer<typeof manifestSchema> }
  >();
  const seen = new Set<string>();
  for (const w of review.windows) {
    const g = groups.get(w.participantId);
    if (!g || withdrawn.has(w.packageId))
      throw new Error("Missing group or withdrawn package");
    const key = `${w.packageId}/${w.clipId}/${w.startMs}`;
    if (seen.has(key)) throw new Error("Duplicate window review");
    seen.add(key);
    put(lineageSplit, w.originalLineageId, g.split);
    put(clipSplit, w.clipSha256, g.split);
    let entry = manifests.get(w.packageId);
    if (!entry) {
      const dir = await directory(join(inbox, w.packageId));
      if (dirname(dir) !== inbox) throw new Error("Package outside inbox");
      const manifest = manifestSchema.parse(
        parse(await bounded(join(dir, "manifest.json"), 32768)),
      );
      if (manifest.packageId !== w.packageId)
        throw new Error("Package ID mismatch");
      const receipt = parse(await bounded(join(dir, "receipt.json"), 32768));
      const envelopeSha256 = hash.parse(
        (receipt as { envelopeSha256?: unknown })?.envelopeSha256,
      );
      if (
        !verifyPrivateBetaReceipt(receipt, {
          packageId: w.packageId,
          envelopeSha256,
          clipSha256: manifest.clips.map((c) => c.sha256),
        })
      )
        throw new Error("Invalid receiver receipt");
      const rows = new TextDecoder("utf-8", { fatal: true })
        .decode(await bounded(join(dir, "candidate-manifest.jsonl"), 32768))
        .trim()
        .split(/\r?\n/)
        .map((line) => rowSchema.parse(JSON.parse(line)));
      if (
        rows.length !== manifest.clips.length ||
        !manifest.clips.every(
          (c) =>
            rows.filter(
              (r) =>
                r.audio === `${c.clipId}.wav` &&
                r.subjectId === manifest.participantId &&
                r.consentPackageId === manifest.packageId &&
                r.sha256 === c.sha256 &&
                r.label === c.label &&
                r.labelProvenance === c.labelProvenance,
            ).length === 1,
        )
      )
        throw new Error("Receiver manifest mismatch");
      entry = { dir, manifest };
      manifests.set(w.packageId, entry);
    }
    const c = entry.manifest.clips.find((c) => c.clipId === w.clipId);
    if (
      entry.manifest.participantId !== w.participantId ||
      !c ||
      c.sha256 !== w.clipSha256 ||
      w.endMs * 16 > c.sampleCount
    )
      throw new Error("Review mismatches source clip");
  }
  const candidates: Array<{ row: Record<string, unknown>; wav: Buffer }> = [];
  let excluded = 0;
  for (const w of review.windows) {
    const g = groups.get(w.participantId)!;
    const entry = manifests.get(w.packageId)!;
    const c = entry.manifest.clips.find((c) => c.clipId === w.clipId)!;
    const source = await bounded(join(entry.dir, `${w.clipId}.wav`), 960044);
    if (
      source.length !== c.bytes ||
      sha(source) !== c.sha256 ||
      !source
        .subarray(0, 44)
        .equals(Buffer.from(makeNightWavHeader(source.length - 44)))
    )
      throw new Error("Source integrity mismatch");
    const wav = Buffer.from(
      await (
        await selectNativeWavClip(
          new Blob([new Uint8Array(source)]),
          w.startMs * 16,
          80000,
        )
      ).arrayBuffer(),
    );
    const digest = sha(wav);
    if (cutSplit.has(digest))
      throw new Error("Duplicate reviewed audio or cross-partition duplicate");
    put(cutSplit, digest, g.split);
    if (w.label === "uncertain") {
      excluded++;
      continue;
    }
    candidates.push({
      wav,
      row: {
        audio: `${digest}.wav`,
        source: "private-beta-voluntary-v1",
        subjectId: w.participantId,
        householdId: g.householdId,
        split: g.split,
        label: w.label,
        labelProvenance: "human-reviewed-five-second-window",
        rightsCleared: true,
        privateUseOnly: true,
        consentPackageId: w.packageId,
        clipId: w.clipId,
        originalLineageId: w.originalLineageId,
        clipSha256: w.clipSha256,
        sha256: digest,
        startMs: w.startMs,
        endMs: w.endMs,
        reviewSha256: sha(reviewBytes),
      },
    });
  }
  const written: string[] = [];
  await mkdir(out, { mode: 0o700 });
  async function write(name: string, data: Buffer | string) {
    const p = join(out, name);
    const f = await open(p, "wx", 0o600);
    written.push(p);
    try {
      await f.writeFile(data);
      await f.sync();
    } finally {
      await f.close();
    }
  }
  try {
    for (const c of candidates) await write(String(c.row.audio), c.wav);
    await write(
      "candidate-five-second.jsonl",
      candidates.map((c) => JSON.stringify(c.row)).join("\n") +
        (candidates.length ? "\n" : ""),
    );
    const result = {
      created: candidates.length,
      excludedUncertain: excluded,
      reviewSha256: sha(reviewBytes),
    };
    await write("receipt.json", JSON.stringify(result, null, 2) + "\n");
    return result;
  } catch (error) {
    for (const p of written.reverse()) await unlink(p).catch(() => undefined);
    await rmdir(out).catch(() => undefined);
    throw error;
  }
}
if (
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  const [inbox, review, out, ...extra] = process.argv.slice(2);
  if (!inbox || !review || !out || extra.length) {
    console.error(
      "Usage: private-beta-windows.ts <absolute inbox> <absolute review.json> <new output directory>",
    );
    process.exitCode = 1;
  } else
    adaptPrivateBetaWindows(inbox, review, out)
      .then((r) => console.log(JSON.stringify(r)))
      .catch(() => {
        console.error(
          "Adapter refused input or output. No automatic training; review the local metadata and paths.",
        );
        process.exitCode = 1;
      });
}
