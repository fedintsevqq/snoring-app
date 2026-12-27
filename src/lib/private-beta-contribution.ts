import { z } from "zod";

// This browser module constructs schemas at import time. Zod's standard
// CSP-safe interpreter avoids the optional Function() JIT probe entirely;
// do not relax script-src or suppress genuine security-policy violations.
z.config({ jitless: true });

// Offline, authenticated envelope. There is deliberately no fetch/upload API.
const MAGIC = new TextEncoder().encode("XRAPAC01");
const IV_BYTES = 12;
const TAG_BYTES = 16;
const SAMPLE_RATE = 16_000;
const HEADER_BYTES = 44;
const MIN_SAMPLES = SAMPLE_RATE;
const MAX_SAMPLES = SAMPLE_RATE * 30;
const MAX_CLIPS = 12;
const MAX_MANIFEST_BYTES = 32 * 1024;
export const MAX_PRIVATE_BETA_ENVELOPE_BYTES =
  MAGIC.length +
  IV_BYTES +
  TAG_BYTES +
  4 +
  MAX_MANIFEST_BYTES +
  MAX_CLIPS * (HEADER_BYTES + MAX_SAMPLES * 2);
const uuid = z
  .string()
  .regex(
    /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/,
  );
const hexSha = z.string().regex(/^[a-f0-9]{64}$/);

const consentSchema = z.strictObject({
  consentVersion: z.literal(1),
  purpose: z.literal("private-snore-training"),
  optIn: z.literal(true),
  selectedClipsReviewed: z.literal(true),
  allAudiblePersonsConsented: z.literal(true),
  noPrivateConversation: z.literal(true),
  understoodWithdrawalLimits: z.literal(true),
});
export type ContributionConsent = z.infer<typeof consentSchema>;
const labels = z.enum(["snore", "other", "uncertain"]);
const provenance = z.enum(["participant-self-review", "unreviewed"]);
type Selection = {
  wav: Blob;
  label: z.infer<typeof labels>;
  labelProvenance: z.infer<typeof provenance>;
};
const clipSchema = z
  .strictObject({
    clipId: uuid,
    bytes: z
      .number()
      .int()
      .min(HEADER_BYTES + MIN_SAMPLES * 2)
      .max(HEADER_BYTES + MAX_SAMPLES * 2),
    sha256: hexSha,
    sampleRate: z.literal(SAMPLE_RATE),
    sampleCount: z.number().int().min(MIN_SAMPLES).max(MAX_SAMPLES),
    channels: z.literal(1),
    encoding: z.literal("pcm_s16le"),
    label: labels,
    labelProvenance: provenance,
  })
  .refine(
    (clip) =>
      clip.bytes === HEADER_BYTES + clip.sampleCount * 2 &&
      (clip.labelProvenance !== "unreviewed" || clip.label === "uncertain"),
  );
const manifestSchema = z
  .strictObject({
    format: z.literal("xrapa-private-beta"),
    version: z.literal(1),
    packageId: uuid,
    participantId: uuid,
    consent: consentSchema,
    clips: z.array(clipSchema).min(1).max(MAX_CLIPS),
  })
  .refine(
    (manifest) =>
      new Set(manifest.clips.map((clip) => clip.clipId)).size ===
      manifest.clips.length,
  );
export type PrivateBetaManifest = z.infer<typeof manifestSchema>;
export type PrivateBetaClip = PrivateBetaManifest["clips"][number];

const receiptSchema = z
  .strictObject({
    format: z.literal("xrapa-private-beta-receipt"),
    version: z.literal(1),
    packageId: uuid,
    verified: z.literal(true),
    envelopeSha256: hexSha,
    clipCount: z.number().int().min(1).max(MAX_CLIPS),
    clipSha256: z.array(hexSha).min(1).max(MAX_CLIPS),
  })
  .refine((receipt) => receipt.clipCount === receipt.clipSha256.length);
export type PrivateBetaReceipt = z.infer<typeof receiptSchema>;

/** Match a manually returned receipt to this exact selected encrypted package.
 * This is integrity confirmation, not evidence of the recipient's identity. */
export function verifyPrivateBetaReceipt(
  value: unknown,
  expected: {
    packageId: string;
    envelopeSha256: string;
    clipSha256: readonly string[];
  },
): boolean {
  const receipt = receiptSchema.safeParse(value);
  return (
    receipt.success &&
    receipt.data.packageId === expected.packageId &&
    receipt.data.envelopeSha256 === expected.envelopeSha256 &&
    receipt.data.clipCount === expected.clipSha256.length &&
    receipt.data.clipSha256.every((hash, i) => hash === expected.clipSha256[i])
  );
}

const cryptoApi = () => {
  if (
    !globalThis.crypto?.subtle ||
    !globalThis.crypto.getRandomValues ||
    !globalThis.crypto.randomUUID
  )
    throw new Error(
      "Локальная защищённая криптография недоступна на этом устройстве.",
    );
  return globalThis.crypto;
};
const hex = (bytes: Uint8Array) =>
  Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
function copyBytes(bytes: Uint8Array): Uint8Array<ArrayBuffer> {
  const result = new Uint8Array(bytes.length);
  result.set(bytes);
  return result;
}
export async function contributionSha256(bytes: Uint8Array) {
  return hex(
    new Uint8Array(
      await cryptoApi().subtle.digest("SHA-256", copyBytes(bytes)),
    ),
  );
}
export function makeTrainingParticipantId(): string {
  return cryptoApi().randomUUID();
}
function parseConsent(value: unknown): ContributionConsent {
  const result = consentSchema.safeParse(value);
  if (!result.success)
    throw new Error(
      "Не получено явное согласие на передачу выбранных фрагментов.",
    );
  return result.data;
}

const fourCC = (header: Uint8Array, offset: number) =>
  String.fromCharCode(...header.subarray(offset, offset + 4));
/** Strict native recorder protocol: canonical 44-byte WAV, no extra metadata chunks. */
function nativeWavSampleCount(header: Uint8Array, size: number): number {
  if (
    header.length !== HEADER_BYTES ||
    !Number.isSafeInteger(size) ||
    size <= HEADER_BYTES ||
    size > 0xffffffff + 8
  )
    throw new Error("Некорректный WAV-фрагмент.");
  const view = new DataView(
    header.buffer,
    header.byteOffset,
    header.byteLength,
  );
  if (
    fourCC(header, 0) !== "RIFF" ||
    view.getUint32(4, true) !== size - 8 ||
    fourCC(header, 8) !== "WAVE" ||
    fourCC(header, 12) !== "fmt " ||
    view.getUint32(16, true) !== 16 ||
    view.getUint16(20, true) !== 1 ||
    view.getUint16(22, true) !== 1 ||
    view.getUint32(24, true) !== SAMPLE_RATE ||
    view.getUint32(28, true) !== SAMPLE_RATE * 2 ||
    view.getUint16(32, true) !== 2 ||
    view.getUint16(34, true) !== 16 ||
    fourCC(header, 36) !== "data" ||
    view.getUint32(40, true) !== size - HEADER_BYTES ||
    (size - HEADER_BYTES) % 2 !== 0
  )
    throw new Error(
      "Фрагмент должен быть каноническим WAV PCM16 mono 16 кГц без посторонних метаданных.",
    );
  return (size - HEADER_BYTES) / 2;
}

/** User selects an exact slice for local review. No database or complete-night read. */
export async function selectNativeWavClip(
  source: Blob,
  startSample: number,
  sampleCount: number,
): Promise<Blob> {
  if (
    !Number.isSafeInteger(startSample) ||
    startSample < 0 ||
    !Number.isSafeInteger(sampleCount) ||
    sampleCount < MIN_SAMPLES ||
    sampleCount > MAX_SAMPLES
  )
    throw new Error("Выберите фрагмент длительностью от 1 до 30 секунд.");
  const header = new Uint8Array(
    await source.slice(0, HEADER_BYTES).arrayBuffer(),
  );
  const total = nativeWavSampleCount(header, source.size);
  if (startSample + sampleCount > total)
    throw new Error("Выбранный фрагмент выходит за границы записи.");
  const view = new DataView(header.buffer);
  view.setUint32(4, HEADER_BYTES + sampleCount * 2 - 8, true);
  view.setUint32(40, sampleCount * 2, true);
  const from = HEADER_BYTES + startSample * 2;
  return new Blob([header, source.slice(from, from + sampleCount * 2)], {
    type: "audio/wav",
  });
}

export async function createPrivateBetaContribution(
  participantId: string,
  consent: ContributionConsent,
  selections: readonly Selection[],
): Promise<{
  blob: Blob;
  fileName: string;
  key: string;
  envelopeSha256: string;
  packageId: string;
  clipSha256: string[];
}> {
  const approved = parseConsent(consent);
  if (!uuid.safeParse(participantId).success)
    throw new Error("Некорректный псевдонимный идентификатор участника.");
  if (
    !Array.isArray(selections) ||
    selections.length < 1 ||
    selections.length > MAX_CLIPS
  )
    throw new Error("Выберите от 1 до 12 фрагментов.");
  // Validate all descriptors before reading any audio. No arbitrary metadata
  // is accepted (including filenames, original recording IDs or diary fields).
  for (const clip of selections) {
    if (
      !clip ||
      Object.keys(clip).sort().join(",") !== "label,labelProvenance,wav" ||
      !(clip.wav instanceof Blob) ||
      clip.wav.size < HEADER_BYTES + MIN_SAMPLES * 2 ||
      clip.wav.size > HEADER_BYTES + MAX_SAMPLES * 2 ||
      !labels.safeParse(clip.label).success ||
      !provenance.safeParse(clip.labelProvenance).success ||
      (clip.labelProvenance === "unreviewed" && clip.label !== "uncertain")
    )
      throw new Error("Некорректный выбранный фрагмент или метка.");
  }
  // Snapshot selected immutable Blob references and reviewed labels before any
  // awaited operation; callers must not be able to swap the approved selection.
  const selected = selections.map(({ wav, label, labelProvenance }) => ({
    wav,
    label,
    labelProvenance,
  }));
  const api = cryptoApi();
  const clips: PrivateBetaClip[] = [];
  const audio: Uint8Array<ArrayBuffer>[] = [];
  for (const selection of selected) {
    const data = new Uint8Array(await selection.wav.arrayBuffer());
    const sampleCount = nativeWavSampleCount(
      data.subarray(0, HEADER_BYTES),
      data.length,
    );
    if (sampleCount < MIN_SAMPLES || sampleCount > MAX_SAMPLES)
      throw new Error("Некорректный размер выбранного фрагмента.");
    clips.push({
      clipId: api.randomUUID(),
      bytes: data.length,
      sha256: await contributionSha256(data),
      sampleRate: SAMPLE_RATE,
      sampleCount,
      channels: 1,
      encoding: "pcm_s16le",
      label: selection.label,
      labelProvenance: selection.labelProvenance,
    });
    audio.push(data);
  }
  const manifest: PrivateBetaManifest = manifestSchema.parse({
    format: "xrapa-private-beta",
    version: 1,
    packageId: api.randomUUID(),
    participantId,
    consent: approved,
    clips,
  });
  const metadata = new TextEncoder().encode(JSON.stringify(manifest));
  if (metadata.length > MAX_MANIFEST_BYTES)
    throw new Error("Метаданные превышают допустимый размер.");
  const plaintext = new Uint8Array(
    4 + metadata.length + audio.reduce((sum, item) => sum + item.length, 0),
  );
  new DataView(plaintext.buffer).setUint32(0, metadata.length, false);
  plaintext.set(metadata, 4);
  let offset = 4 + metadata.length;
  for (const data of audio) {
    plaintext.set(data, offset);
    offset += data.length;
    data.fill(0);
  }
  // Standard Web Crypto AES-GCM; each package gets a new 256-bit random key and
  // 96-bit nonce. Never derive from someone's name, phone or short PIN.
  const keyBytes = api.getRandomValues(new Uint8Array(32));
  const iv = api.getRandomValues(new Uint8Array(IV_BYTES));
  try {
    const key = await api.subtle.importKey(
      "raw",
      keyBytes,
      { name: "AES-GCM" },
      false,
      ["encrypt"],
    );
    const encrypted = new Uint8Array(
      await api.subtle.encrypt(
        { name: "AES-GCM", iv, additionalData: MAGIC, tagLength: 128 },
        key,
        plaintext,
      ),
    );
    const envelope = new Uint8Array(MAGIC.length + IV_BYTES + encrypted.length);
    envelope.set(MAGIC, 0);
    envelope.set(iv, MAGIC.length);
    envelope.set(encrypted, MAGIC.length + IV_BYTES);
    return {
      blob: new Blob([envelope], { type: "application/octet-stream" }),
      fileName: `xrapa-contribution-${manifest.packageId}.xrc`,
      key: hex(keyBytes),
      envelopeSha256: await contributionSha256(envelope),
      packageId: manifest.packageId,
      clipSha256: clips.map((clip) => clip.sha256),
    };
  } finally {
    plaintext.fill(0);
    keyBytes.fill(0);
  }
}

export async function openPrivateBetaContribution(
  envelope: Uint8Array,
  keyHex: string,
): Promise<{
  manifest: PrivateBetaManifest;
  clips: Uint8Array<ArrayBuffer>[];
  envelopeSha256: string;
}> {
  if (
    !(envelope instanceof Uint8Array) ||
    envelope.length < MAGIC.length + IV_BYTES + TAG_BYTES + 4 ||
    envelope.length > MAX_PRIVATE_BETA_ENVELOPE_BYTES ||
    !MAGIC.every((byte, i) => envelope[i] === byte) ||
    !hexSha.safeParse(keyHex).success
  )
    throw new Error("Некорректный защищённый архив или ключ.");
  // Hash exactly the authenticated bytes, even if a caller mutates its buffer.
  const sealed = copyBytes(envelope);
  const api = cryptoApi();
  const keyBytes = Uint8Array.from(keyHex.match(/../g)!, (part) =>
    parseInt(part, 16),
  );
  let plaintext: Uint8Array<ArrayBuffer>;
  try {
    const key = await api.subtle.importKey(
      "raw",
      keyBytes,
      { name: "AES-GCM" },
      false,
      ["decrypt"],
    );
    plaintext = new Uint8Array(
      await api.subtle.decrypt(
        {
          name: "AES-GCM",
          iv: copyBytes(sealed.subarray(MAGIC.length, MAGIC.length + IV_BYTES)),
          additionalData: MAGIC,
          tagLength: 128,
        },
        key,
        copyBytes(sealed.subarray(MAGIC.length + IV_BYTES)),
      ),
    );
  } catch {
    throw new Error(
      "Не удалось расшифровать или проверить подлинность архива.",
    );
  } finally {
    keyBytes.fill(0);
  }
  try {
    if (plaintext.length < 4) throw new Error("Некорректная структура архива.");
    const metaLength = new DataView(plaintext.buffer).getUint32(0, false);
    if (
      !metaLength ||
      metaLength > MAX_MANIFEST_BYTES ||
      metaLength > plaintext.length - 4
    )
      throw new Error("Некорректный размер метаданных.");
    let manifest: PrivateBetaManifest;
    try {
      manifest = manifestSchema.parse(
        JSON.parse(
          new TextDecoder("utf-8", { fatal: true }).decode(
            plaintext.subarray(4, 4 + metaLength),
          ),
        ),
      );
    } catch {
      throw new Error("Некорректные метаданные или согласие в архиве.");
    }
    const clips: Uint8Array<ArrayBuffer>[] = [];
    let offset = 4 + metaLength;
    for (const entry of manifest.clips) {
      if (entry.bytes > plaintext.length - offset)
        throw new Error("Неполный аудиофрагмент.");
      const data = plaintext.slice(offset, offset + entry.bytes);
      offset += entry.bytes;
      if (
        nativeWavSampleCount(data.subarray(0, HEADER_BYTES), data.length) !==
          entry.sampleCount ||
        (await contributionSha256(data)) !== entry.sha256
      )
        throw new Error("Контрольная сумма или формат аудио не совпадают.");
      clips.push(data);
    }
    if (offset !== plaintext.length) throw new Error("Лишние данные в архиве.");
    return {
      manifest,
      clips,
      envelopeSha256: await contributionSha256(sealed),
    };
  } finally {
    plaintext.fill(0);
  }
}
