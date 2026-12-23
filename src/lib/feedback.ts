import packageMetadata from "../../package.json";

export function buildSupportReport(
  description: string,
  reproductionSteps: string,
  platform: string,
): string {
  return [
    "Отчёт о проблеме в ХрапаНет",
    `Версия приложения: ${packageMetadata.version}`,
    `Платформа: ${platform.trim() || "не указана"}`,
    "",
    "Описание:",
    description.trim(),
    "",
    "Шаги для воспроизведения:",
    reproductionSteps.trim() || "Не указаны",
    "",
    "Отчёт сформирован локально. Аудиозаписи, данные профиля и дневника автоматически не добавлялись.",
  ].join("\n");
}
