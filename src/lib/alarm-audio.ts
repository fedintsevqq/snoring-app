export const MAX_CUSTOM_ALARM_DURATION_SECONDS = 10 * 60;
export const MAX_LATE_ALARM_GRACE_MS = 60 * 60_000;

export function isMissedAlarmOccurrence(
  now: number,
  targetAt: number,
): boolean {
  return (
    Number.isFinite(now) &&
    Number.isFinite(targetAt) &&
    now - targetAt > MAX_LATE_ALARM_GRACE_MS
  );
}

export async function probeCustomAlarmDuration(
  file: Blob,
  audioFactory: () => HTMLAudioElement = () => document.createElement("audio"),
  createObjectURL: (blob: Blob) => string = (blob) => URL.createObjectURL(blob),
  revokeObjectURL: (url: string) => void = (url) => URL.revokeObjectURL(url),
): Promise<number | null> {
  const audio = audioFactory();
  if (!audio.canPlayType(file.type)) return null;
  const objectUrl = createObjectURL(file);
  let timeout: ReturnType<typeof setTimeout> | undefined;
  try {
    return await new Promise<number>((resolve, reject) => {
      audio.preload = "metadata";
      audio.onloadedmetadata = () => resolve(audio.duration);
      audio.onerror = () =>
        reject(new Error("Не удалось прочитать длительность аудиофайла."));
      timeout = setTimeout(
        () =>
          reject(
            new Error(
              "Проверка длительности аудиофайла заняла слишком много времени.",
            ),
          ),
        5_000,
      );
      audio.src = objectUrl;
      audio.load();
    });
  } finally {
    if (timeout !== undefined) clearTimeout(timeout);
    audio.onloadedmetadata = null;
    audio.onerror = null;
    try {
      audio.pause();
      audio.removeAttribute("src");
      audio.load();
    } finally {
      revokeObjectURL(objectUrl);
    }
  }
}

export function validateCustomAlarmDuration(duration: number): void {
  if (!Number.isFinite(duration) || duration <= 0)
    throw new Error("Не удалось определить длительность аудиофайла.");
  if (duration > MAX_CUSTOM_ALARM_DURATION_SECONDS)
    throw new Error(
      "Мелодия длиннее 10 минут. Выберите более короткий файл, чтобы ограничить расход памяти при воспроизведении.",
    );
}
