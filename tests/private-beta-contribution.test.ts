import assert from "node:assert/strict";
import { mkdtemp, readFile, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import {
  createPrivateBetaContribution,
  makeTrainingParticipantId,
  openPrivateBetaContribution,
  selectNativeWavClip,
  verifyPrivateBetaReceipt,
  type ContributionConsent,
} from "../src/lib/private-beta-contribution";
import { receivePrivateBetaContribution } from "../scripts/snore-training/receive-private-beta";

const consent: ContributionConsent = {
  consentVersion: 1,
  purpose: "private-snore-training",
  optIn: true,
  selectedClipsReviewed: true,
  allAudiblePersonsConsented: true,
  noPrivateConversation: true,
  understoodWithdrawalLimits: true,
};
function wav(frames = 16_000, seed = 1): Blob {
  const bytes = new Uint8Array(44 + frames * 2);
  const view = new DataView(bytes.buffer);
  const text = (offset: number, value: string) => {
    bytes.set(new TextEncoder().encode(value), offset);
  };
  text(0, "RIFF");
  view.setUint32(4, bytes.length - 8, true);
  text(8, "WAVE");
  text(12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, 16000, true);
  view.setUint32(28, 32000, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  text(36, "data");
  view.setUint32(40, frames * 2, true);
  for (let i = 44; i < bytes.length; i++) bytes[i] = (i * seed) % 251;
  return new Blob([bytes], { type: "audio/wav" });
}
const clip = () => ({
  wav: wav(),
  label: "snore" as const,
  labelProvenance: "participant-self-review" as const,
});
const open = async () => {
  const participant = makeTrainingParticipantId();
  const created = await createPrivateBetaContribution(participant, consent, [
    clip(),
    { wav: wav(32000, 3), label: "uncertain", labelProvenance: "unreviewed" },
  ]);
  const envelope = new Uint8Array(await created.blob.arrayBuffer());
  return { participant, created, envelope };
};

test("selected synthetic WAV clips encrypt and roundtrip with exact metadata only", async () => {
  const { participant, created, envelope } = await open();
  assert.match(created.key, /^[a-f0-9]{64}$/);
  assert.match(created.envelopeSha256, /^[a-f0-9]{64}$/);
  assert.ok(!new TextDecoder().decode(envelope).includes(participant));
  assert.ok(!created.fileName.includes(participant));
  const result = await openPrivateBetaContribution(envelope, created.key);
  assert.equal(result.manifest.participantId, participant);
  assert.deepEqual(result.manifest.consent, consent);
  assert.equal(result.manifest.clips[0].sampleRate, 16000);
  assert.equal(result.manifest.clips[0].sampleCount, 16000);
  assert.equal(result.manifest.clips[0].label, "snore");
  assert.equal(result.manifest.clips[1].labelProvenance, "unreviewed");
  assert.deepEqual(result.clips[0], new Uint8Array(await wav().arrayBuffer()));
  assert.deepEqual(Object.keys(result.manifest).sort(), [
    "clips",
    "consent",
    "format",
    "packageId",
    "participantId",
    "version",
  ]);
  assert.deepEqual(Object.keys(result.manifest.clips[0]).sort(), [
    "bytes",
    "channels",
    "clipId",
    "encoding",
    "label",
    "labelProvenance",
    "sampleCount",
    "sampleRate",
    "sha256",
  ]);
});
test("no opted-in package can be created without all explicit consent confirmations", async () => {
  for (const field of [
    "optIn",
    "selectedClipsReviewed",
    "allAudiblePersonsConsented",
    "noPrivateConversation",
    "understoodWithdrawalLimits",
  ] as const) {
    await assert.rejects(
      createPrivateBetaContribution(
        makeTrainingParticipantId(),
        { ...consent, [field]: false } as unknown as ContributionConsent,
        [clip()],
      ),
      /согласие/i,
    );
  }
  await assert.rejects(
    createPrivateBetaContribution("Real Name", consent, [clip()]),
    /идентификатор/i,
  );
});
test("unknown identifying metadata is rejected rather than included", async () => {
  await assert.rejects(
    createPrivateBetaContribution(
      makeTrainingParticipantId(),
      { ...consent, name: "synthetic-name" } as ContributionConsent,
      [clip()],
    ),
    /согласие/i,
  );
  await assert.rejects(
    createPrivateBetaContribution(makeTrainingParticipantId(), consent, [
      { ...clip(), diary: "synthetic-diary" },
    ] as unknown as ReturnType<typeof clip>[]),
    /фрагмент/i,
  );
});
test("wrong key, tampering and truncated encrypted envelope fail closed", async () => {
  const { created, envelope } = await open();
  await assert.rejects(
    openPrivateBetaContribution(envelope, "0".repeat(64)),
    /проверить|расшифровать/i,
  );
  const altered = envelope.slice();
  altered[altered.length - 1] ^= 1;
  await assert.rejects(
    openPrivateBetaContribution(altered, created.key),
    /проверить|расшифровать/i,
  );
  await assert.rejects(
    openPrivateBetaContribution(envelope.slice(0, 20), created.key),
  );
});
test("selected clip extractor rewrites canonical WAV lengths without retaining whole-night data", async () => {
  const source = wav(16000 * 40, 7);
  const selected = await selectNativeWavClip(source, 16000 * 10, 16000 * 5);
  assert.equal(selected.size, 44 + 16000 * 5 * 2);
  const bytes = new Uint8Array(await selected.arrayBuffer());
  const sourceBytes = new Uint8Array(await source.arrayBuffer());
  assert.deepEqual(
    bytes.slice(44),
    sourceBytes.slice(44 + 16000 * 10 * 2, 44 + 16000 * 15 * 2),
  );
  await assert.rejects(selectNativeWavClip(source, 0, 16000 * 31), /фрагмент/i);
  await assert.rejects(
    selectNativeWavClip(source, 16000 * 39, 16000 * 2),
    /фрагмент/i,
  );
});
test("noncanonical or excessive WAV and unsupported label provenance fail closed", async () => {
  const id = makeTrainingParticipantId();
  await assert.rejects(
    createPrivateBetaContribution(id, consent, [
      { ...clip(), wav: new Blob(["synthetic"]) },
    ]),
  );
  await assert.rejects(
    createPrivateBetaContribution(id, consent, [
      { ...clip(), wav: wav(16000 * 31) },
    ]),
  );
  await assert.rejects(
    createPrivateBetaContribution(id, consent, [
      { ...clip(), labelProvenance: "unreviewed" },
    ]),
  );
  await assert.rejects(createPrivateBetaContribution(id, consent, []));
});
test("Windows receiver verifies bytes and writes a receipt after local import; replay cannot overwrite", async () => {
  const { participant, created, envelope } = await open();
  const inbox = await mkdtemp(join(tmpdir(), "xrapa-private-beta-test-"));
  try {
    const receipt = await receivePrivateBetaContribution(
      inbox,
      envelope,
      created.key,
    );
    assert.equal(receipt.verified, true);
    assert.equal(receipt.envelopeSha256, created.envelopeSha256);
    assert.equal(receipt.clipCount, 2);
    const dir = join(inbox, receipt.packageId);
    const names = await readdir(dir);
    assert.ok(names.includes("receipt.json"));
    assert.deepEqual(
      JSON.parse(await readFile(join(dir, "receipt.json"), "utf8")),
      receipt,
    );
    const rows = (await readFile(join(dir, "candidate-manifest.jsonl"), "utf8"))
      .trim()
      .split("\n")
      .map((line) => JSON.parse(line));
    assert.ok(
      rows.every(
        (row) =>
          row.subjectId === participant &&
          row.source === "private-beta-voluntary-v1",
      ),
    );
    assert.ok(
      rows.every(
        (row) => row.audio.endsWith(".wav") && !row.audio.includes(".."),
      ),
    );
    await assert.rejects(
      receivePrivateBetaContribution(inbox, envelope, created.key),
    );
    assert.deepEqual(await readdir(inbox), [receipt.packageId]);
  } finally {
    await rm(inbox, { recursive: true, force: true });
  }
});
test("receiver refuses wrong key before creating any package directory", async () => {
  const { envelope } = await open();
  const inbox = await mkdtemp(join(tmpdir(), "xrapa-private-beta-test-"));
  try {
    await assert.rejects(
      receivePrivateBetaContribution(inbox, envelope, "f".repeat(64)),
    );
    assert.deepEqual(await readdir(inbox), []);
  } finally {
    await rm(inbox, { recursive: true, force: true });
  }
});

test("receipt explicitly matches the same package and every verified clip; pending or mismatched never confirms", async () => {
  const { created, envelope } = await open();
  const inbox = await mkdtemp(join(tmpdir(), "xrapa-private-beta-test-"));
  try {
    const receipt = await receivePrivateBetaContribution(
      inbox,
      envelope,
      created.key,
    );
    assert.equal(verifyPrivateBetaReceipt(receipt, created), true);
    assert.equal(verifyPrivateBetaReceipt(undefined, created), false);
    assert.equal(
      verifyPrivateBetaReceipt({ ...receipt, verified: false }, created),
      false,
    );
    assert.equal(
      verifyPrivateBetaReceipt(
        { ...receipt, packageId: makeTrainingParticipantId() },
        created,
      ),
      false,
    );
    assert.equal(
      verifyPrivateBetaReceipt(
        { ...receipt, envelopeSha256: "0".repeat(64) },
        created,
      ),
      false,
    );
    assert.equal(
      verifyPrivateBetaReceipt(
        { ...receipt, clipSha256: ["a".repeat(64), receipt.clipSha256[1]] },
        created,
      ),
      false,
    );
    assert.equal(
      verifyPrivateBetaReceipt(
        { ...receipt, participantName: "synthetic" },
        created,
      ),
      false,
    );
  } finally {
    await rm(inbox, { recursive: true, force: true });
  }
});

// The holder of an encryption key can produce a valid AES-GCM tag, so manifest
// validation cannot rely on encryption alone. Forge only synthetic test data.
async function forgeManifest(
  envelope: Uint8Array,
  keyHex: string,
  edit: (manifest: Record<string, unknown>) => void,
) {
  const keyBytes = Uint8Array.from(keyHex.match(/../g)!, (part) =>
    parseInt(part, 16),
  );
  const key = await crypto.subtle.importKey(
    "raw",
    keyBytes,
    { name: "AES-GCM" },
    false,
    ["encrypt", "decrypt"],
  );
  const magic = new Uint8Array(envelope.slice(0, 8));
  const plaintext = new Uint8Array(
    await crypto.subtle.decrypt(
      {
        name: "AES-GCM",
        iv: new Uint8Array(envelope.slice(8, 20)),
        additionalData: magic,
        tagLength: 128,
      },
      key,
      new Uint8Array(envelope.slice(20)),
    ),
  );
  const len = new DataView(plaintext.buffer).getUint32(0, false);
  const manifest = JSON.parse(
    new TextDecoder().decode(plaintext.slice(4, 4 + len)),
  ) as Record<string, unknown>;
  edit(manifest);
  const json = new TextEncoder().encode(JSON.stringify(manifest));
  const data = plaintext.slice(4 + len);
  const modified = new Uint8Array(4 + json.length + data.length);
  new DataView(modified.buffer).setUint32(0, json.length, false);
  modified.set(json, 4);
  modified.set(data, 4 + json.length);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ciphertext = new Uint8Array(
    await crypto.subtle.encrypt(
      { name: "AES-GCM", iv, additionalData: magic, tagLength: 128 },
      key,
      modified,
    ),
  );
  const sealed = new Uint8Array(20 + ciphertext.length);
  sealed.set(magic);
  sealed.set(iv, 8);
  sealed.set(ciphertext, 20);
  return sealed;
}
const entries = (manifest: Record<string, unknown>) =>
  manifest.clips as Record<string, unknown>[];
for (const [name, edit] of [
  [
    "unknown identifying field",
    (m: Record<string, unknown>) => {
      m.name = "synthetic-name";
    },
  ],
  [
    "missing consent approval",
    (m: Record<string, unknown>) => {
      (m.consent as Record<string, unknown>).optIn = false;
    },
  ],
  [
    "traversal clip ID",
    (m: Record<string, unknown>) => {
      entries(m)[0].clipId = "../outside";
    },
  ],
  [
    "duplicate clip IDs",
    (m: Record<string, unknown>) => {
      entries(m)[1].clipId = entries(m)[0].clipId;
    },
  ],
  [
    "sample rate mismatch",
    (m: Record<string, unknown>) => {
      entries(m)[0].sampleRate = 48000;
    },
  ],
  [
    "clip SHA mismatch",
    (m: Record<string, unknown>) => {
      entries(m)[0].sha256 = "0".repeat(64);
    },
  ],
  [
    "unreviewed definitive label",
    (m: Record<string, unknown>) => {
      entries(m)[0].labelProvenance = "unreviewed";
    },
  ],
] as const) {
  test("valid AES-GCM tag does not bypass validator: " + name, async () => {
    const { created, envelope } = await open();
    const forged = await forgeManifest(envelope, created.key, edit);
    await assert.rejects(openPrivateBetaContribution(forged, created.key));
  });
}
test("creation and receiving require no fetch and random keys differ between sessions", async (t) => {
  t.mock.method(globalThis, "fetch", () =>
    assert.fail("no network is allowed"),
  );
  const first = await open();
  const second = await createPrivateBetaContribution(
    first.participant,
    consent,
    [clip()],
  );
  assert.notEqual(first.created.key, second.key);
  assert.notEqual(first.created.packageId, second.packageId);
  assert.notEqual(first.created.envelopeSha256, second.envelopeSha256);
});
