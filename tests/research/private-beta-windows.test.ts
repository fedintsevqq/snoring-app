import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import {
  mkdtemp,
  mkdir,
  writeFile,
  readFile,
  rm,
  stat,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomUUID, createHash } from "node:crypto";
import { createPrivateBetaContribution } from "../../src/lib/private-beta-contribution";
import { makeNightWavHeader } from "../../src/lib/mobile-night-recorder";
import { receivePrivateBetaContribution } from "../../scripts/snore-training/receive-private-beta";
import { adaptPrivateBetaWindows } from "../../scripts/snore-training/private-beta-windows";
const sha = (b: Uint8Array) => createHash("sha256").update(b).digest("hex");
async function fixture(t: TestContext) {
  const root = await mkdtemp(join(tmpdir(), "xrapa-window-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const inbox = join(root, "inbox");
  await mkdir(inbox);
  const output = join(root, "new-output");
  const reviewPath = join(root, "review.json");
  const participantId = randomUUID();
  const pcm = Buffer.alloc(10 * 32000);
  pcm.fill(3, 0, 160000);
  pcm.fill(7, 160000);
  const wav = Buffer.concat([makeNightWavHeader(pcm.length), pcm]);
  const contribution = await createPrivateBetaContribution(
    participantId,
    {
      consentVersion: 1,
      purpose: "private-snore-training",
      optIn: true,
      selectedClipsReviewed: true,
      allAudiblePersonsConsented: true,
      noPrivateConversation: true,
      understoodWithdrawalLimits: true,
    },
    [
      {
        wav: new Blob([wav]),
        label: "snore",
        labelProvenance: "participant-self-review",
      },
    ],
  );
  await receivePrivateBetaContribution(
    inbox,
    new Uint8Array(await contribution.blob.arrayBuffer()),
    contribution.key,
  );
  const packageDir = join(inbox, contribution.packageId);
  const manifest = JSON.parse(
    await readFile(join(packageDir, "manifest.json"), "utf8"),
  );
  const entry = manifest.clips[0];
  const review = {
    version: 1,
    splitPlanFrozen: true,
    withdrawalLedgerReviewed: true,
    priorRegistryComplete: true,
    groups: [{ participantId, householdId: "household-A", split: "train" }],
    withdrawnPackageIds: [] as string[],
    priorRegistry: [] as Array<Record<string, unknown>>,
    windows: [
      {
        packageId: contribution.packageId,
        clipId: entry.clipId as string,
        participantId,
        originalLineageId: "original-A",
        clipSha256: sha(wav),
        startMs: 0,
        endMs: 5000,
        label: "other",
        humanReviewed: true,
        rightsCleared: true,
        consentStillValid: true,
      },
      {
        packageId: contribution.packageId,
        clipId: entry.clipId as string,
        participantId,
        originalLineageId: "original-A",
        clipSha256: sha(wav),
        startMs: 5000,
        endMs: 10000,
        label: "uncertain",
        humanReviewed: true,
        rightsCleared: true,
        consentStillValid: true,
      },
    ],
  };
  const run = async () => {
    await writeFile(reviewPath, JSON.stringify(review));
    return adaptPrivateBetaWindows(inbox, reviewPath, output);
  };
  return { run, root, output, review, packageDir, entry, wav };
}
test("explicit reviewed label differs from whole-clip label; exact 5s PCM; uncertain excluded", async (t) => {
  const f = await fixture(t);
  assert.equal((await f.run()).created, 1);
  const row = JSON.parse(
    await readFile(join(f.output, "candidate-five-second.jsonl"), "utf8"),
  );
  assert.equal(row.label, "other");
  assert.equal(row.split, "train");
  assert.equal(row.householdId, "household-A");
  assert.equal(row.clipSha256, sha(f.wav));
  const audio = await readFile(join(f.output, row.audio));
  assert.equal(audio.length, 160044);
  assert.equal(sha(audio), row.sha256);
  assert.ok(audio.subarray(44).every((b) => b === 3));
  await assert.rejects(f.run());
});
for (const kind of [
  "consent",
  "human",
  "withdrawn",
  "household",
  "duration",
  "lineage",
  "duplicate-clip",
  "prior-window",
  "corruption",
  "candidate-mismatch",
] as const)
  test(`reject ${kind} before publishing output`, async (t) => {
    const f = await fixture(t);
    const w = f.review.windows[0];
    const other = randomUUID();
    const prior = {
      participantId: other,
      householdId: "household-B",
      split: "holdout",
      packageId: randomUUID(),
      originalLineageId: "other-original",
      clipSha256: "a".repeat(64),
      windowSha256: "b".repeat(64),
    };
    if (kind === "consent") w.consentStillValid = false;
    if (kind === "human") w.humanReviewed = false;
    if (kind === "withdrawn") f.review.withdrawnPackageIds.push(w.packageId);
    if (kind === "household")
      f.review.groups.push({
        participantId: other,
        householdId: "household-A",
        split: "holdout",
      });
    if (kind === "duration") w.endMs = 4999;
    if (["lineage", "duplicate-clip", "prior-window"].includes(kind)) {
      f.review.groups.push({
        participantId: other,
        householdId: "household-B",
        split: "holdout",
      });
      if (kind === "lineage") prior.originalLineageId = w.originalLineageId;
      if (kind === "duplicate-clip") prior.clipSha256 = w.clipSha256;
      if (kind === "prior-window")
        prior.windowSha256 = sha(
          Buffer.concat([
            makeNightWavHeader(160000),
            f.wav.subarray(44, 160044),
          ]),
        );
      f.review.priorRegistry.push(prior);
    }
    if (kind === "corruption")
      await writeFile(
        join(f.packageDir, `${f.entry.clipId}.wav`),
        Buffer.alloc(f.wav.length),
      );
    if (kind === "candidate-mismatch")
      await writeFile(join(f.packageDir, "candidate-manifest.jsonl"), "{}\n");
    await assert.rejects(f.run());
    await assert.rejects(stat(f.output), { code: "ENOENT" });
  });
