export function isMacOSPlatform(platform: string | undefined): boolean {
  return typeof platform === "string" && /^mac/i.test(platform.trim());
}

export function usesMacNativeServices(
  isDesktopApp: boolean,
  platform: string | undefined,
): boolean {
  return isDesktopApp && isMacOSPlatform(platform);
}

export async function writeMirrorChunks(
  blob: Blob,
  write: (bytes: number[]) => Promise<void>,
) {
  const limit = 512 * 1024;
  for (let offset = 0; offset < blob.size; offset += limit) {
    const data = await blob.slice(offset, offset + limit).arrayBuffer();
    await write(Array.from(new Uint8Array(data)));
  }
}
