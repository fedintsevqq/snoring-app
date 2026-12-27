import {
  countNativeImportParts,
  getNativeImportPartInfo,
  getRecording,
  type Recording,
} from "./recordings";
import { makeNightWavHeader } from "./mobile-night-recorder";
import {
  contributionSha256,
  makeTrainingParticipantId,
} from "./private-beta-contribution";

import { PRIVATE_BETA_PSEUDONYM_KEY } from "./private-beta-participant";

const BYTE_RATE = 32_000;
const PART_BYTES = 60 * BYTE_RATE;
const HEADER_BYTES = 44;
const MAX_SESSION_BYTES = 24 * 60 * 60 * BYTE_RATE;
const UUID_V4 =
  /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
const SHA = /^[a-f0-9]{64}$/;

export type PrivateBetaRecording = Pick<
  Recording,
  "id" | "status" | "mimeType" | "size" | "duration"
>;
export type PrivateBetaClipReader = {
  getRecording: (id: string) => Promise<PrivateBetaRecording | undefined>;
  countParts: (id: string) => Promise<number>;
  getPart: (
    id: string,
    index: number,
  ) => Promise<{ data: Blob; nativeSha256?: string } | undefined>;
};
const reader: PrivateBetaClipReader = {
  getRecording,
  countParts: countNativeImportParts,
  getPart: getNativeImportPartInfo,
};

export function isPrivateBetaNativeRecording(
  row: PrivateBetaRecording,
): boolean {
  const size = row.size - HEADER_BYTES;
  return (
    /^native-night-[\w.-]{1,128}$/.test(row.id) &&
    row.status === "ready" &&
    row.mimeType === "audio/wav" &&
    Number.isSafeInteger(size) &&
    size >= BYTE_RATE &&
    size <= MAX_SESSION_BYTES &&
    size % 2 === 0 &&
    Number.isFinite(row.duration) &&
    Math.abs(row.duration * BYTE_RATE - size) < 1
  );
}

function checkActive(signal: AbortSignal) {
  if (signal.aborted) throw new Error("Выбор фрагмента отменён.");
}

function sameRecording(
  original: PrivateBetaRecording,
  current: PrivateBetaRecording | undefined,
) {
  return (
    !!current &&
    current.id === original.id &&
    current.status === original.status &&
    current.mimeType === original.mimeType &&
    current.size === original.size &&
    current.duration === original.duration
  );
}

/** Only header and at most two directly addressed native 60s parts are read.
 * Complete native imports guarantee fixed non-final PCM parts; interrupted,
 * legacy digest-less or inconsistent recordings are not eligible. */
export async function extractPrivateBetaNativeClip(
  row: PrivateBetaRecording,
  startSecond: number,
  durationSeconds: number,
  signal: AbortSignal,
  source: PrivateBetaClipReader = reader,
): Promise<Blob> {
  const recording = {
    id: row.id,
    status: row.status,
    mimeType: row.mimeType,
    size: row.size,
    duration: row.duration,
  };
  if (
    !isPrivateBetaNativeRecording(recording) ||
    !Number.isSafeInteger(startSecond) ||
    startSecond < 0 ||
    !Number.isSafeInteger(durationSeconds) ||
    durationSeconds < 1 ||
    durationSeconds > 30 ||
    (startSecond + durationSeconds) * BYTE_RATE > recording.size - HEADER_BYTES
  )
    throw new Error(
      "Выберите неповреждённую мобильную запись и фрагмент от 1 до 30 секунд в её границах.",
    );
  checkActive(signal);
  if (!sameRecording(recording, await source.getRecording(recording.id)))
    throw new Error("Запись изменилась. Выберите фрагмент заново.");
  const total = recording.size - HEADER_BYTES;
  const count = await source.countParts(recording.id);
  if (count !== Math.ceil(total / PART_BYTES) + 1)
    throw new Error("Количество частей записи не соответствует формату.");
  checkActive(signal);
  const header = await source.getPart(recording.id, 0);
  if (!header || header.data.size !== HEADER_BYTES)
    throw new Error("WAV заголовок отсутствует или повреждён.");
  const actual = new Uint8Array(await header.data.arrayBuffer());
  const expected = makeNightWavHeader(total);
  if (!actual.every((byte, i) => byte === expected[i]))
    throw new Error("WAV заголовок не соответствует сохранённой записи.");
  checkActive(signal);
  const from = startSecond * BYTE_RATE;
  const length = durationSeconds * BYTE_RATE;
  const to = from + length;
  const first = Math.floor(from / PART_BYTES) + 1;
  const last = Math.floor((to - 1) / PART_BYTES) + 1;
  const output = new Uint8Array(length);
  let copied = 0;
  try {
    for (let i = first; i <= last; i++) {
      checkActive(signal);
      const offset = (i - 1) * PART_BYTES;
      const expectedSize = Math.min(PART_BYTES, total - offset);
      const part = await source.getPart(recording.id, i);
      if (
        !part ||
        part.data.size !== expectedSize ||
        !part.nativeSha256 ||
        !SHA.test(part.nativeSha256)
      )
        throw new Error(
          "Выбранная аудиочасть отсутствует или не имеет контрольной суммы.",
        );
      // Hash each intersecting source part in memory (<=1.92 MB) so selected
      // slices cannot silently contain corrupted stored audio. Never read all parts.
      const bytes = new Uint8Array(await part.data.arrayBuffer());
      try {
        if (
          bytes.length !== expectedSize ||
          (await contributionSha256(bytes)) !== part.nativeSha256
        )
          throw new Error("Контрольная сумма аудиочасти не совпадает.");
        checkActive(signal);
        const slice = bytes.subarray(
          Math.max(0, from - offset),
          Math.min(expectedSize, to - offset),
        );
        output.set(slice, copied);
        copied += slice.length;
      } finally {
        bytes.fill(0);
      }
    }
    if (
      copied !== length ||
      !sameRecording(recording, await source.getRecording(recording.id))
    )
      throw new Error("Выбранный фрагмент неполный или запись изменилась.");
    checkActive(signal);
    return new Blob([makeNightWavHeader(length), output], {
      type: "audio/wav",
    });
  } finally {
    output.fill(0);
  }
}

/** This identifier is installation-local, never based on a profile or account.
 * Fail closed on unavailable or corrupt storage rather than silently splitting
 * one participant into several identifiers across training splits. */
export function getOrCreatePrivateBetaParticipantId(
  storage: Pick<Storage, "getItem" | "setItem"> = window.localStorage,
): string {
  const current = storage.getItem(PRIVATE_BETA_PSEUDONYM_KEY);
  if (current !== null) {
    if (!UUID_V4.test(current))
      throw new Error("Локальный псевдоним повреждён; экспорт остановлен.");
    return current;
  }
  const created = makeTrainingParticipantId();
  storage.setItem(PRIVATE_BETA_PSEUDONYM_KEY, created);
  if (storage.getItem(PRIVATE_BETA_PSEUDONYM_KEY) !== created)
    throw new Error(
      "Не удалось сохранить локальный псевдоним; экспорт остановлен.",
    );
  return created;
}
