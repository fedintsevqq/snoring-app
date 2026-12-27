// System picker limits access to the precise user-selected destination. No configured directory scope.
export type MobileFileWriter = {
  write: (data: Uint8Array) => Promise<number>;
  close: () => Promise<void>;
};
export type MobileExportBridge = {
  choose: (name: string) => Promise<string | null>;
  open: (path: string) => Promise<MobileFileWriter>;
};
async function systemExportBridge(): Promise<MobileExportBridge> {
  const { save } = await import("@tauri-apps/plugin-dialog");
  const { open } = await import("@tauri-apps/plugin-fs");
  return {
    choose: (name) => save({ defaultPath: name }),
    open: (path) => open(path, { write: true, create: true, truncate: true }),
  };
}
export async function saveMobileBlob(
  blob: Blob,
  fileName: string,
  bridge?: MobileExportBridge,
  onProgress?: (percent: number) => void,
): Promise<boolean> {
  if (
    !fileName ||
    /[\\/\u0000-\u001f]/.test(fileName) ||
    fileName === "." ||
    fileName === ".."
  )
    throw new Error("Недопустимое имя файла.");
  const api = bridge ?? (await systemExportBridge());
  const path = await api.choose(fileName);
  if (!path) return false;
  const writer = await api.open(path);
  try {
    const chunkSize = 256 * 1024;
    for (let offset = 0; offset < blob.size; offset += chunkSize) {
      const bytes = new Uint8Array(
        await blob.slice(offset, offset + chunkSize).arrayBuffer(),
      );
      if ((await writer.write(bytes)) !== bytes.length)
        throw new Error(
          "Не удалось записать файл целиком. Исходная запись сохранена.",
        );
      onProgress?.(Math.floor(((offset + bytes.length) * 100) / blob.size));
    }
  } finally {
    await writer.close();
  }
  return true;
}
