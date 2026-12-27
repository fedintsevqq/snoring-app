import { isMacOSPlatform } from "./desktop-platform";

export type CopyPlatform =
  "macos" | "windows" | "linux" | "ios" | "android" | "web" | "unknown";

// Native mobile is determined by the existing recorder capability check.
// A browser (including one on macOS, iOS or Android) retains web wording.
// Unknown/SSR must not assume a particular OS or browser.
export function resolveCopyPlatform({
  nativeApp,
  nativeMobile,
  platform,
  userAgent,
}: {
  nativeApp: boolean;
  nativeMobile: boolean;
  platform?: string;
  userAgent?: string;
}): CopyPlatform {
  if (!nativeApp) return "web";
  if (nativeMobile) return /Android/i.test(userAgent ?? "") ? "android" : "ios";
  if (isMacOSPlatform(platform)) return "macos";
  if (/^win/i.test(platform?.trim() ?? "")) return "windows";
  if (/^linux/i.test(platform?.trim() ?? "")) return "linux";
  return "unknown";
}

export function platformCopy(platform: CopyPlatform) {
  const mobile = platform === "ios" || platform === "android";
  const desktop =
    platform === "macos" || platform === "windows" || platform === "linux";
  const web = platform === "web";
  const positioning = mobile
    ? "Устойчиво разместите телефон или планшет рядом с кроватью, не закрывая микрофон."
    : desktop
      ? `Расположите микрофон ${platform === "macos" ? "Mac" : "компьютера"} рядом с кроватью.`
      : "Расположите микрофон рядом с кроватью.";
  const permissionHint =
    platform === "macos"
      ? "Разрешите доступ в настройках macOS."
      : platform === "windows"
        ? "Проверьте доступ к микрофону в настройках Windows."
        : platform === "linux"
          ? "Проверьте доступ к микрофону и выбранный аудиовход в настройках системы."
          : mobile
            ? "Разрешите приложению доступ в системных настройках."
            : web
              ? "Разрешите доступ в настройках браузера и проверьте настройки системы."
              : "Проверьте разрешение на микрофон в настройках устройства.";
  return {
    firstNightTip: `${positioning} Подключите устройство к питанию и начните запись перед сном.`,
    prepareDevice: `${positioning} Подключите устройство к питанию. Приложение старается не дать устройству уснуть во время записи, но это зависит от операционной системы.`,
    microphoneDenied: `Нет доступа к микрофону. ${permissionHint}`,
    microphoneUnavailable: web
      ? "Запись через микрофон недоступна. Откройте сайт по HTTPS в актуальном браузере."
      : "Запись через микрофон недоступна. Проверьте подключение микрофона и разрешения устройства.",
    analysisUnavailable: `Запись продолжится, но анализ аудиосигнала недоступен ${web ? "в этом браузере" : "на этом устройстве"}.`,
    recordingWarning: web
      ? "не закрывайте вкладку браузера и не выключайте устройство. Веб-браузер не может гарантировать запись при закрытой вкладке."
      : "не закрывайте приложение, не выключайте устройство и не переводите его в сон. При закрытии приложения или переходе устройства в сон запись может прерваться.",
    audioSizeHint: `за 1 час. Реальный размер зависит от ${web ? "браузера" : "устройства"} и кодека.`,
    storageStatus: (persistent: boolean | null) =>
      web
        ? persistent === true
          ? "Браузер пометил хранилище как постоянное"
          : persistent === false
            ? "Браузер может очистить хранилище автоматически"
            : "Статус хранилища неизвестен"
        : "Локальное хранилище · сохраняйте резервные копии",
  };
}
