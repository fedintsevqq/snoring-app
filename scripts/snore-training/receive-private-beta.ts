import {
  lstat,
  mkdir,
  open,
  readFile,
  realpath,
  rmdir,
  unlink,
} from "node:fs/promises";
import { isAbsolute, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  contributionSha256,
  MAX_PRIVATE_BETA_ENVELOPE_BYTES,
  openPrivateBetaContribution,
  type PrivateBetaReceipt,
} from "../../src/lib/private-beta-contribution";

// The recipient chooses an existing local directory explicitly. No network
// requests, no automatic training, no overwrite of an existing package.
async function localInbox(path: string) {
  if (!isAbsolute(path) || /^(?:\\\\|\/\/)/.test(path))
    throw new Error(
      "Укажите существующую абсолютную папку на локальном диске.",
    );
  const meta = await lstat(path);
  if (!meta.isDirectory() || meta.isSymbolicLink())
    throw new Error("Папка приёма должна быть обычной локальной папкой.");
  const canonical = await realpath(path);
  if (/^(?:\\\\|\/\/)/.test(canonical))
    throw new Error("Сетевые пути не поддерживаются.");
  return canonical;
}

export async function receivePrivateBetaContribution(
  inboxPath: string,
  envelope: Uint8Array,
  key: string,
): Promise<PrivateBetaReceipt> {
  const inbox = await localInbox(inboxPath);
  const opened = await openPrivateBetaContribution(envelope, key);
  const directory = join(inbox, opened.manifest.packageId);
  // Claim the package exclusively. Do not retry or overwrite a prior receipt.
  const written: string[] = [];
  let created = false;
  async function writeNew(name: string, data: Uint8Array | string) {
    const path = join(directory, name);
    const file = await open(path, "wx", 0o600);
    written.push(path);
    try {
      await file.writeFile(data);
      await file.sync();
    } finally {
      await file.close();
    }
  }
  try {
    await mkdir(directory, { mode: 0o700 });
    created = true;
    const candidateRows = [];
    const verifiedHashes = [];
    for (let i = 0; i < opened.clips.length; i++) {
      const entry = opened.manifest.clips[i];
      const filename = entry.clipId + ".wav";
      await writeNew(filename, opened.clips[i]);
      const verified = await contributionSha256(
        await readFile(join(directory, filename)),
      );
      if (verified !== entry.sha256)
        throw new Error("Не совпала контрольная сумма сохранённого файла.");
      verifiedHashes.push(verified);
      // Quarantined candidates only. Keep the stable participant group intact
      // during train/calibration/holdout split; no automatic ingest or training.
      candidateRows.push({
        audio: filename,
        source: "private-beta-voluntary-v1",
        subjectId: opened.manifest.participantId,
        label: entry.label,
        labelProvenance: entry.labelProvenance,
        sha256: entry.sha256,
        consentPackageId: opened.manifest.packageId,
        privateUseOnly: true,
      });
    }
    await writeNew(
      "manifest.json",
      JSON.stringify(opened.manifest, null, 2) + "\n",
    );
    await writeNew(
      "candidate-manifest.jsonl",
      candidateRows.map((row) => JSON.stringify(row)).join("\n") + "\n",
    );
    const receipt: PrivateBetaReceipt = {
      format: "xrapa-private-beta-receipt",
      version: 1,
      packageId: opened.manifest.packageId,
      verified: true,
      envelopeSha256: opened.envelopeSha256,
      clipCount: opened.clips.length,
      clipSha256: verifiedHashes,
    };
    // A package is eligible for manual review only after this commit marker.
    await writeNew("receipt.json", JSON.stringify(receipt, null, 2) + "\n");
    return receipt;
  } catch (error) {
    // Roll back only paths this invocation created; don't recursively remove
    // an existing package, and don't delete the participant's encrypted file.
    if (created) {
      for (const path of written.reverse())
        await unlink(path).catch(() => undefined);
      await rmdir(directory).catch(() => undefined);
    }
    throw error;
  } finally {
    for (const clip of opened.clips) clip.fill(0);
  }
}

async function readKey(): Promise<string> {
  const input = process.stdin;
  if (!input.isTTY) {
    let value = "";
    input.setEncoding("utf8");
    for await (const chunk of input) {
      value += chunk;
      if (value.length > 128) throw new Error("Некорректный ключ.");
    }
    return value.trim();
  }
  process.stderr.write("Введите отдельный ключ (ввод скрыт): ");
  const wasRaw = input.isRaw;
  return new Promise((resolve, reject) => {
    let value = "";
    const finish = (error?: Error) => {
      input.removeListener("data", onData);
      input.removeListener("error", finish);
      input.setRawMode(wasRaw);
      input.pause();
      process.stderr.write("\n");
      if (error) reject(error);
      else resolve(value);
    };
    const onData = (chunk: Buffer) => {
      for (const byte of chunk) {
        if (byte === 3) {
          finish(new Error("Приём отменён."));
          return;
        }
        if (byte === 10 || byte === 13) {
          finish();
          return;
        }
        if (byte === 8 || byte === 127) {
          value = value.slice(0, -1);
          continue;
        }
        if (
          value.length >= 64 ||
          !/[a-fA-F0-9]/.test(String.fromCharCode(byte))
        ) {
          finish(new Error("Некорректный ключ."));
          return;
        }
        value += String.fromCharCode(byte).toLowerCase();
      }
    };
    input.setRawMode(true);
    input.on("data", onData);
    input.once("error", finish);
    input.resume();
  });
}

async function main() {
  const args = process.argv.slice(2);
  if (args.length !== 4 || args[0] !== "--inbox" || args[2] !== "--file")
    throw new Error(
      'Usage: tsx scripts/snore-training/receive-private-beta.ts --inbox "E:\\private-inbox" --file "E:\\transfer\\contribution.xrc"',
    );
  const inbox = args[1];
  const file = resolve(args[3]);
  const metadata = await lstat(file);
  if (
    !metadata.isFile() ||
    metadata.isSymbolicLink() ||
    metadata.size > MAX_PRIVATE_BETA_ENVELOPE_BYTES
  )
    throw new Error("Некорректный входной файл или превышен лимит архива.");
  const key = await readKey();
  // Only print the receipt (no key, participant ID, clinical fields or paths).
  const receipt = await receivePrivateBetaContribution(
    inbox,
    await readFile(file),
    key,
  );
  process.stdout.write(JSON.stringify(receipt, null, 2) + "\n");
}

if (
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.message : "Импорт не удался.");
    process.exitCode = 1;
  });
}
