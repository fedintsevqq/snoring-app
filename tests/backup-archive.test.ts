import test from "node:test";
import assert from "node:assert/strict";
import {
  BACKUP_FORMAT,
  readZipStream,
  safeArchiveName,
  utf8Json,
  writeZipStream,
} from "../src/lib/backup-archive";
import {
  checksumPayloads,
  validateBackupFile,
  type BackupManifest,
} from "../src/lib/backup-format";

const recording = {
  id: "fixture-night-1",
  startedAt: 1_700_000_000_000,
  duration: 120,
  mimeType: "audio/webm",
  status: "ready",
};
async function makeArchive(alterPayload = false) {
  const payloads = [
    { name: "metadata/recordings.json", bytes: utf8Json([recording]) },
    {
      name: "metadata/journals.json",
      bytes: utf8Json([
        { recordingId: recording.id, note: "Проверка кириллицы", updatedAt: 1 },
      ]),
    },
    {
      name: "audio/fixture-night-1/0.bin",
      bytes: new Uint8Array([0, 1, 2, 3, 250, 255]),
    },
  ];
  const checksums = await checksumPayloads(payloads);
  if (alterPayload)
    payloads[0]!.bytes = utf8Json([{ ...recording, duration: 999 }]);
  const manifest: BackupManifest = {
    format: BACKUP_FORMAT,
    formatVersion: 1,
    appVersion: "test",
    schemaVersion: 2,
    createdAt: new Date("2026-01-01T00:00:00Z").toISOString(),
    kind: "full",
    recordingsCount: 1,
    journalsCount: 1,
    audioPartsCount: 1,
    estimatedBytes: payloads.reduce((sum, item) => sum + item.bytes.length, 0),
    contents: payloads.map((item) => item.name),
    audioIndex: [
      {
        name: payloads[2]!.name,
        recordingId: recording.id,
        index: 0,
        size: payloads[2]!.bytes.length,
      },
    ],
  };
  const output: Uint8Array[] = [];
  await writeZipStream(
    (async function* () {
      for (const item of payloads) yield item;
      yield { name: "manifest.json", bytes: utf8Json(manifest) };
      yield { name: "checksums.json", bytes: utf8Json(checksums) };
    })(),
    async (chunk) => {
      output.push(chunk.slice());
    },
  );
  return new Blob(output as BlobPart[], { type: "application/zip" });
}

test("backup archive validates its manifest, checksums, audio link, and Cyrillic journal in a round trip", async () => {
  const archive = await makeArchive();
  const checked = await validateBackupFile(archive);
  assert.equal(checked.manifest.recordingsCount, 1);
  assert.equal(checked.audioIndex[0]?.recordingId, recording.id);
  assert.equal(
    (checked.metadata.journals as Array<{ note: string }>)[0]?.note,
    "Проверка кириллицы",
  );
  assert.ok(checked.expandedBytes > 0);
});

test("archive names reject traversal, absolute paths, backslashes, and empty components", () => {
  for (const unsafe of [
    "../escape",
    "audio/../../escape",
    "/absolute",
    "audio\\clip",
    "audio//clip",
    "audio/./clip",
    "",
  ])
    assert.equal(safeArchiveName(unsafe), false, unsafe);
  assert.equal(safeArchiveName("audio/night_1/0.bin"), true);
});

test("ZIP parser refuses duplicate entry paths", async () => {
  const output: Uint8Array[] = [];
  await writeZipStream(
    (async function* () {
      yield { name: "metadata/recordings.json", bytes: utf8Json([]) };
      yield { name: "metadata/recordings.json", bytes: utf8Json([]) };
    })(),
    async (chunk) => {
      output.push(chunk.slice());
    },
  );
  const archive = new Blob(output as BlobPart[]);
  await assert.rejects(
    () => readZipStream(archive, async () => undefined),
    /повторяется имя файла/,
  );
});

test("backup validation refuses altered payload bytes", async () => {
  const tampered = await makeArchive(true);
  await assert.rejects(
    () => validateBackupFile(tampered),
    /Проверка целостности не пройдена/,
  );
});
