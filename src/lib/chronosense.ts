import {
  hasContinuousAudioClock,
  type BiometricSample,
  type NightJournal,
  type Recording,
} from "./recordings";
import {
  getNightAudioMetrics,
  getValidRespiratoryAcousticEvents,
  getValidSnoreEvents,
} from "./sleep-insights";
import { observedCheckIn, type Observation } from "./morning-check-in";

/** Provider boundary for future HealthKit/watch imports. Samples use Unix epoch ms. */
export interface ChronoSenseDataProvider {
  getBiometrics(recording: Recording): readonly BiometricSample[];
}

export const sessionBiometricsProvider: ChronoSenseDataProvider = {
  getBiometrics: (recording) => recording.biometrics ?? [],
};

// Keep the same input bounds for imports and external wearable providers.
const validHeartRate = (value: unknown): value is number =>
  typeof value === "number" &&
  Number.isFinite(value) &&
  value >= 20 &&
  value <= 250;

const validSpo2 = (value: unknown): value is number =>
  typeof value === "number" &&
  Number.isFinite(value) &&
  value >= 50 &&
  value <= 100;

/**
 * Accepts the native BiometricSample[] format and Health Auto Export JSON.
 * Invalid timestamps/values are discarded; all retained timestamps are epoch ms.
 */
export function createJsonBiometricsProvider(
  json: string,
): ChronoSenseDataProvider {
  let root: unknown;
  try {
    root = JSON.parse(json);
  } catch {
    throw new Error("JSON биометрии повреждён или имеет неверный формат.");
  }
  const asRecord = (value: unknown): Record<string, unknown> | null =>
    value && typeof value === "object" && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : null;
  const toTimestamp = (value: unknown): number | null => {
    const timestamp =
      typeof value === "number"
        ? value < 100_000_000_000
          ? value * 1_000
          : value
        : typeof value === "string"
          ? Date.parse(value)
          : Number.NaN;
    return Number.isFinite(timestamp) &&
      Number.isFinite(new Date(timestamp).getTime())
      ? timestamp
      : null;
  };
  const numeric = (value: unknown): number | undefined => {
    if (typeof value === "number" && Number.isFinite(value)) return value;
    if (
      typeof value === "string" &&
      value.trim() &&
      Number.isFinite(Number(value))
    )
      return Number(value);
    return undefined;
  };
  const getValue = (item: Record<string, unknown>) =>
    item.qty ??
    item.quantity ??
    item.value ??
    item.average ??
    item.avg ??
    item.result;
  const normalizeStage = (value: unknown): string | undefined => {
    if (typeof value !== "string") return undefined;
    const text = value.trim().toLowerCase().replace(/[-_]+/g, " ");
    // Exact known labels only. NREM, negated or unrecognized labels must not
    // be misclassified as a specific stage by substring matching.
    switch (text) {
      case "rem":
      case "rem sleep":
      case "hkcategoryvaluesleepanalysisasleeprem":
        return "REM";
      case "deep":
      case "n3":
      case "stage 3":
      case "hkcategoryvaluesleepanalysisasleepdeep":
        return "deep";
      case "core":
      case "n2":
      case "stage 2":
      case "hkcategoryvaluesleepanalysisasleepcore":
        return "core";
      case "light":
      case "n1":
      case "stage 1":
        return "light";
      case "awake":
      case "wake":
      case "hkcategoryvaluesleepanalysisawake":
        return "awake";
      case "asleep":
      case "sleep":
      case "hkcategoryvaluesleepanalysisasleep":
      case "hkcategoryvaluesleepanalysisasleepunspecified":
        return "asleep";
    }
    return value.slice(0, 100);
  };
  const fieldFor = (
    name: string,
  ): "heartRate" | "spo2" | "motion" | "sleepStage" | null => {
    const key = name
      .toLowerCase()
      .replaceAll(/[^a-z0-9]+/g, " ")
      .trim();
    if (/heart rate|heart-rate|heartrate|pulse/.test(key)) return "heartRate";
    if (/spo2|oxygen saturation|blood oxygen|oxygen level/.test(key))
      return "spo2";
    if (/accelerometer|motion|movement/.test(key)) return "motion";
    if (/sleep stage|sleep analysis|sleepstage/.test(key)) return "sleepStage";
    return null;
  };
  const records: Array<Record<string, unknown>> = [];
  if (Array.isArray(root)) {
    for (const row of root) {
      const item = asRecord(row);
      if (item) records.push(item);
    }
  } else {
    const container = asRecord(root);
    const data = asRecord(container?.data);
    const direct =
      container?.biometrics ??
      container?.samples ??
      data?.biometrics ??
      data?.samples;
    if (Array.isArray(direct))
      for (const row of direct) {
        const item = asRecord(row);
        if (item) records.push(item);
      }
    const metrics = data?.metrics ?? container?.metrics;
    if (Array.isArray(metrics)) {
      for (const rawMetric of metrics) {
        const metric = asRecord(rawMetric);
        if (!metric || !Array.isArray(metric.data)) continue;
        const field = fieldFor(
          String(metric.name ?? metric.type ?? metric.identifier ?? ""),
        );
        if (!field) continue;
        for (const rawItem of metric.data) {
          const item = asRecord(rawItem);
          if (!item) continue;
          const timestamp =
            item.timestamp ?? item.date ?? item.startDate ?? item.start_date;
          const sample: Record<string, unknown> = { timestamp };
          const value = getValue(item);
          if (field === "sleepStage")
            sample.sleepStage = normalizeStage(
              item.stage ?? item.sleepStage ?? item.value ?? value,
            );
          else if (field === "spo2") {
            const parsed = numeric(value);
            sample.spo2 =
              parsed !== undefined && parsed > 0 && parsed <= 1
                ? parsed * 100
                : parsed;
          } else sample[field] = numeric(value);
          records.push(sample);
        }
      }
    }
    // Some exporters store each metric as its own array instead of `data.metrics`.
    for (const [key, value] of Object.entries({
      ...(container ?? {}),
      ...(data ?? {}),
    })) {
      const field = fieldFor(key);
      if (!field || !Array.isArray(value)) continue;
      for (const rawItem of value) {
        const item = asRecord(rawItem);
        if (!item) continue;
        const record: Record<string, unknown> = {
          timestamp: item.timestamp ?? item.date ?? item.startDate,
        };
        const rawValue = getValue(item);
        if (field === "sleepStage")
          record.sleepStage = normalizeStage(item.stage ?? rawValue);
        else if (field === "spo2") {
          const parsed = numeric(rawValue);
          record.spo2 =
            parsed !== undefined && parsed > 0 && parsed <= 1
              ? parsed * 100
              : parsed;
        } else record[field] = numeric(rawValue);
        records.push(record);
      }
    }
  }
  if (!records.length)
    throw new Error(
      "Не найден массив измерений или метрик Health Auto Export.",
    );
  const byTimestamp = new Map<number, BiometricSample>();
  let invalidTimestampCount = 0;
  for (const item of records) {
    const timestamp = toTimestamp(
      item.timestamp ?? item.date ?? item.startDate ?? item.start_date,
    );
    if (timestamp === null) {
      invalidTimestampCount++;
      continue;
    }
    const heartRate = numeric(item.heartRate ?? item.heart_rate ?? item.hr);
    const spo2 = numeric(
      item.spo2 ?? item.SpO2 ?? item.oxygenSaturation ?? item.oxygen_saturation,
    );
    const motion = numeric(item.motion ?? item.accelerometer ?? item.movement);
    const sleepStage = normalizeStage(
      item.sleepStage ?? item.sleep_stage ?? item.stage,
    );
    const acceptedHeartRate = validHeartRate(heartRate) ? heartRate : undefined;
    const acceptedSpo2 = validSpo2(spo2) ? spo2 : undefined;
    const validMotion =
      motion !== undefined && Math.abs(motion) < 1e6 ? motion : undefined;
    if (
      acceptedHeartRate === undefined &&
      acceptedSpo2 === undefined &&
      validMotion === undefined &&
      sleepStage === undefined
    )
      continue;
    const previous = byTimestamp.get(timestamp);
    const mergedHeartRate = acceptedHeartRate ?? previous?.heartRate;
    const mergedSpo2 = acceptedSpo2 ?? previous?.spo2;
    const mergedMotion = validMotion ?? previous?.motion;
    const mergedSleepStage = sleepStage ?? previous?.sleepStage;
    byTimestamp.set(timestamp, {
      timestamp,
      ...(mergedHeartRate !== undefined ? { heartRate: mergedHeartRate } : {}),
      ...(mergedSpo2 !== undefined ? { spo2: mergedSpo2 } : {}),
      ...(mergedMotion !== undefined ? { motion: mergedMotion } : {}),
      ...(mergedSleepStage !== undefined
        ? { sleepStage: mergedSleepStage }
        : {}),
    });
  }
  if (!byTimestamp.size)
    throw new Error(
      `Не найдено валидных измерений с timestamp. Некорректных временных меток: ${invalidTimestampCount}.`,
    );
  // Сначала выбираем нужную ночь, иначе большой экспорт теряет ранние часы.
  const normalized = [...byTimestamp.values()].sort(
    (a, b) => a.timestamp - b.timestamp,
  );
  return { getBiometrics: () => normalized };
}

export function importBiometricsIntoSession(
  recording: Recording,
  json: string,
): Recording {
  const provider = createJsonBiometricsProvider(json);
  const end = recording.startedAt + Math.max(0, recording.duration) * 1_000;
  const biometrics = provider
    .getBiometrics(recording)
    .filter(
      (sample) =>
        sample.timestamp >= recording.startedAt && sample.timestamp < end,
    );
  if (biometrics.length > 100_000)
    throw new Error(
      "В этой ночи более 100 000 измерений. Выберите экспорт с меньшей частотой.",
    );
  return { ...recording, biometrics: [...biometrics] };
}

export type EventBiometricAssociation = {
  eventId: string;
  eventKind: "snore-marker" | "respiratory-acoustic-pattern";
  timestamp: number;
  baselineHeartRate: number | null;
  nearbyHeartRate: number | null;
  heartRateChange: number | null;
  baselineSpo2: number | null;
  nearbySpo2: number | null;
  spo2Change: number | null;
  baselineSamples: number;
  nearbySamples: number;
};
export type ChronoSenseNightAnalysis = {
  eventCount: number;
  pauseLikePatternCount: number;
  alignedEventCount: number;
  heartRateChangeBpm: number | null;
  spo2ChangePercentagePoints: number | null;
  eventAssociations: EventBiometricAssociation[];
  limitations: string[];
};

const average = (values: number[]) =>
  values.length
    ? values.reduce((sum, value) => sum + value, 0) / values.length
    : null;

/**
 * Describes timestamp-proximate associations only. It is not an apnea detector,
 * clinical risk score, or AASM scoring: wearable signals can be sparse/noisy.
 */
export function analyzeChronoSenseNight(
  recording: Recording,
  provider: ChronoSenseDataProvider = sessionBiometricsProvider,
): ChronoSenseNightAnalysis {
  const duration =
    Number.isFinite(recording.duration) && recording.duration > 0
      ? recording.duration
      : 0;
  const samples = provider
    .getBiometrics(recording)
    .filter(
      (sample) =>
        Number.isFinite(sample.timestamp) &&
        sample.timestamp >= recording.startedAt &&
        sample.timestamp < recording.startedAt + duration * 1_000 &&
        (validHeartRate(sample.heartRate) ||
          validSpo2(sample.spo2) ||
          Number.isFinite(sample.motion) ||
          typeof sample.sleepStage === "string"),
    )
    .sort((a, b) => a.timestamp - b.timestamp);
  const acousticEvents = [
    ...getValidSnoreEvents(recording).map((event) => ({
      id: event.id,
      startSecond: event.startSecond,
      endSecond: event.endSecond,
      eventKind: "snore-marker" as const,
    })),
    ...getValidRespiratoryAcousticEvents(recording)
      .filter((event) => event.kind !== "rhythm-cycle")
      .map((event) => ({
        id: event.id,
        startSecond: event.startSecond,
        endSecond: event.endSecond,
        eventKind: "respiratory-acoustic-pattern" as const,
      })),
  ];
  const associations = (
    hasContinuousAudioClock(recording) ? acousticEvents : []
  )
    .filter(
      (event) =>
        !recording.abpm?.readings.some(({ timestamp }) => {
          const offset = (timestamp - recording.startedAt) / 1000;
          return (
            offset >= event.startSecond - 180 && offset <= event.endSecond + 180
          );
        }),
    )
    .map((event) => {
      const timestamp =
        recording.startedAt +
        ((event.startSecond + event.endSecond) / 2) * 1_000;
      const baseline = samples.filter(
        (sample) =>
          sample.timestamp >= timestamp - 120_000 &&
          sample.timestamp < timestamp - 30_000,
      );
      const nearby = samples.filter(
        (sample) =>
          sample.timestamp >= timestamp - 30_000 &&
          sample.timestamp <= timestamp + 120_000,
      );
      const baselineHeartRate = average(
        baseline.flatMap((sample) =>
          validHeartRate(sample.heartRate) ? [sample.heartRate] : [],
        ),
      );
      const nearbyHeartRate = average(
        nearby.flatMap((sample) =>
          validHeartRate(sample.heartRate) ? [sample.heartRate] : [],
        ),
      );
      const baselineSpo2 = average(
        baseline.flatMap((sample) =>
          validSpo2(sample.spo2) ? [sample.spo2] : [],
        ),
      );
      const nearbySpo2 = average(
        nearby.flatMap((sample) =>
          validSpo2(sample.spo2) ? [sample.spo2] : [],
        ),
      );
      return {
        eventId: event.id,
        eventKind: event.eventKind,
        timestamp,
        baselineHeartRate,
        nearbyHeartRate,
        heartRateChange:
          baselineHeartRate === null || nearbyHeartRate === null
            ? null
            : nearbyHeartRate - baselineHeartRate,
        baselineSpo2,
        nearbySpo2,
        spo2Change:
          baselineSpo2 === null || nearbySpo2 === null
            ? null
            : nearbySpo2 - baselineSpo2,
        baselineSamples: baseline.length,
        nearbySamples: nearby.length,
      };
    });
  const aligned = associations.filter(
    (item) => item.heartRateChange !== null || item.spo2Change !== null,
  );
  return {
    eventCount: associations.length,
    pauseLikePatternCount: getValidRespiratoryAcousticEvents(recording).filter(
      (event) => event.kind === "pause-like-transition",
    ).length,
    alignedEventCount: aligned.length,
    heartRateChangeBpm: average(
      aligned.flatMap((item) =>
        item.heartRateChange === null ? [] : [item.heartRateChange],
      ),
    ),
    spo2ChangePercentagePoints: average(
      aligned.flatMap((item) =>
        item.spo2Change === null ? [] : [item.spo2Change],
      ),
    ),
    eventAssociations: associations,
    limitations: samples.length
      ? [
          "Совпадение по времени не доказывает причинную связь.",
          "Носимые датчики могут иметь пропуски, задержки и погрешность; показатели не подтверждают апноэ и не заменяют медицинское исследование.",
        ]
      : [
          "Биометрия часов не подключена к этой ночи.",
          "Аудиометки сами по себе не измеряют поток воздуха, кислород или фазы сна.",
        ],
  };
}

export type MorningSleepReport = {
  audio: ReturnType<typeof getNightAudioMetrics>;
  biometrics: ChronoSenseNightAnalysis;
  diary: {
    alcohol: boolean | null;
    caffeine: boolean | null;
    congestion: boolean | null;
    position: NightJournal["position"];
    rested: number | null;
  } | null;
  diaryObservationSources: Record<
    "alcohol" | "caffeine" | "congestion" | "rested",
    Observation["source"]
  > | null;
  recommendations: string[];
  wellnessOnly: true;
};

export function buildMorningSleepReport(
  recording: Recording,
  journal?: NightJournal,
  provider: ChronoSenseDataProvider = sessionBiometricsProvider,
): MorningSleepReport {
  const biometrics = analyzeChronoSenseNight(recording, provider);
  const recommendations: string[] = [];
  const validJournal =
    journal?.recordingId === recording.id ? journal : undefined;
  const observation = (key: "alcohol" | "caffeine" | "congestion" | "rested") =>
    observedCheckIn(
      recording.id,
      key,
      validJournal,
      validJournal?.observationsV1,
    );
  const alcohol = observation("alcohol"),
    caffeine = observation("caffeine"),
    congestion = observation("congestion"),
    rested = observation("rested");
  const legacy = (o: Observation) =>
    o.source === "legacy-nondefault"
      ? "Ранее сохранённая отметка дневника. "
      : "";
  if (caffeine.value === true)
    recommendations.push(
      legacy(caffeine) +
        "Если хотите проверить личную закономерность, отмечайте время кофеина и сравнивайте самочувствие по нескольким ночам; это не означает, что кофеин был причиной.",
    );
  if (alcohol.value === true)
    recommendations.push(
      legacy(alcohol) +
        "Отметьте алкоголь как контекст для будущего сравнения; не считайте одну ночь доказательством влияния.",
    );
  if (congestion.value === true)
    recommendations.push(
      legacy(congestion) +
        "При заложенности носа можно отметить её отдельно и обсудить стойкие симптомы с медицинским специалистом.",
    );
  if (validJournal?.position === "back")
    recommendations.push(
      "Если это удобно и безопасно для вас, можно наблюдать, меняются ли ваши личные звуковые отметки в разных позах; приложение не назначает позиционное лечение.",
    );
  if (typeof rested.value === "number" && rested.value <= 2)
    recommendations.push(
      legacy(rested) +
        "Вы отметили слабое утреннее восстановление. Если усталость повторяется или мешает днём, обсудите это со специалистом по сну.",
    );
  if (biometrics.pauseLikePatternCount >= 3)
    recommendations.push(
      "Модель отметила повторяющиеся акустические переходы, похожие на паузы. Это не подтверждает остановки дыхания; обсудите наблюдения со специалистом по сну, особенно если есть дневная сонливость, удушье во сне или свидетельства близких.",
    );
  if (biometrics.alignedEventCount)
    recommendations.push(
      "В отчёте есть временные совпадения аудиометок с измерениями часов. Просмотрите исходные значения и качество датчика; корреляция не устанавливает причину и не является медицинской оценкой.",
    );
  if (!recommendations.length)
    recommendations.push(
      "Продолжайте отмечать сон и самочувствие, если это полезно вам. Пока персональных wellness-наблюдений недостаточно.",
    );
  return {
    audio: getNightAudioMetrics(recording),
    biometrics,
    diary: validJournal
      ? {
          alcohol: typeof alcohol.value === "boolean" ? alcohol.value : null,
          caffeine: typeof caffeine.value === "boolean" ? caffeine.value : null,
          congestion:
            typeof congestion.value === "boolean" ? congestion.value : null,
          position: validJournal.position,
          rested: typeof rested.value === "number" ? rested.value : null,
        }
      : null,
    diaryObservationSources: validJournal
      ? {
          alcohol: alcohol.source,
          caffeine: caffeine.source,
          congestion: congestion.source,
          rested: rested.source,
        }
      : null,
    recommendations,
    wellnessOnly: true,
  };
}
