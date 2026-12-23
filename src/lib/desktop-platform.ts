export function isMacOSPlatform(platform: string | undefined): boolean {
  return typeof platform === "string" && /^mac/i.test(platform.trim());
}

export function usesMacNativeServices(
  isDesktopApp: boolean,
  platform: string | undefined,
): boolean {
  return isDesktopApp && isMacOSPlatform(platform);
}
