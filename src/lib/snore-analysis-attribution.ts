type ModelAttribution = {
  family: "ast" | "yamnet" | "unknown";
  label: string;
  yamnetCredit: boolean;
};

const AST_VERSIONS = new Set([
  "v6.2",
  "v6.2-ast-finetuned",
  "v6-ast-finetuned",
]);
const YAMNET_VERSIONS = new Set([
  "approved-snore-head-v4",
  "v5-clinical",
  "yamnet-audioset-fallback",
  "yamnet-tfjs-v1",
]);

/** Use recorded runtime provenance, not package contents, event count, or today's configuration. */
export function snoreAnalysisAttribution(
  version: string | undefined,
  hasAudioAnalysis: boolean,
): ModelAttribution {
  if (!version)
    return {
      family: "unknown",
      label: hasAudioAnalysis ? "ВЕРСИЯ НЕИЗВЕСТНА" : "АНАЛИЗ НЕ ВЫПОЛНЕН",
      yamnetCredit: false,
    };
  if (AST_VERSIONS.has(version))
    return { family: "ast", label: `AST ${version}`, yamnetCredit: false };
  if (YAMNET_VERSIONS.has(version))
    return {
      family: "yamnet",
      label: `YAMNet · ${version}`,
      yamnetCredit: true,
    };
  return { family: "unknown", label: version, yamnetCredit: false };
}

/** A loaded optional model is not evidence that a complete 60-second context was scored. */
export function rhythmAnalysisDescription(
  available: boolean | undefined,
  durationSeconds: number,
): string {
  if (available === undefined)
    return "Доступность контекстной модели ритма для этой записи неизвестна.";
  if (!available)
    return "Контекстная модель ритма не была доступна или её анализ прервался; проверка могла быть неполной.";
  if (
    Number.isFinite(durationSeconds) &&
    durationSeconds >= 0 &&
    durationSeconds < 60
  )
    return "Контекстная модель ритма была доступна, но запись менее 60 секунд: анализ полного контекстного окна не выполнен.";
  return "Контекстная модель ритма была доступна. Выполнение всех 60-секундных окон не подтверждено; отсутствие отметок не исключает события.";
}
