/** Offline educational cards, not clinical advice. Reference metadata only:
 * no fetch, telemetry, user inputs, or imported health data. Review date is
 * source verification, not approval by a medical professional. */
export const VOX_KNOWLEDGE_VERSION = "2026-12-27.1";
const verifiedOn = "2026-12-27";
const source = <T extends string>(
  id: T,
  title: string,
  url: string,
  publication: string,
) => ({ id, title, url, publication, verifiedOn }) as const;
export const VOX_KNOWLEDGE_SOURCES = {
  "aasm-osa": source(
    "aasm-osa",
    "AASM — Diagnostic Testing for Adult Obstructive Sleep Apnea",
    "https://pubmed.ncbi.nlm.nih.gov/28162150/",
    "2017 · clinical practice guideline, DOI 10.5664/jcsm.6506",
  ),
  "nhs-snoring": source(
    "nhs-snoring",
    "NHS — Snoring",
    "https://www.nhs.uk/symptoms/snoring/",
    "Patient information",
  ),
  "nhs-apnea": source(
    "nhs-apnea",
    "NHS — Sleep apnoea",
    "https://www.nhs.uk/conditions/sleep-apnoea/",
    "Patient information",
  ),
  "fda-oximetry": source(
    "fda-oximetry",
    "FDA — Pulse Oximeters",
    "https://www.fda.gov/medical-devices/products-and-medical-procedures/pulse-oximeters",
    "Consumer safety information, 2021–2025 updates",
  ),
  "hrv-prv-study": source(
    "hrv-prv-study",
    "Pulse rate variability is not the same as heart rate variability: findings from a large, diverse clinical population study",
    "https://pmc.ncbi.nlm.nih.gov/articles/PMC12343505/",
    "Comparative primary clinical study",
  ),
  "itu-dbfs": source(
    "itu-dbfs",
    "ITU-T H.872 — Safe listening for video gameplay and esports, §3.1",
    "https://www.itu.int/epublications/publication/itu-t-h-872-2024-10-safe-listening-for-video-gameplay-and-esports",
    "October 2024 · technical recommendation",
  ),
  "who-ai": source(
    "who-ai",
    "WHO — Ethics and governance of AI for health: guidance on large multi-modal models",
    "https://www.who.int/publications/i/item/9789240084759",
    "2024 · guidance",
  ),
  "nist-rmf": source(
    "nist-rmf",
    "NIST AI Risk Management Framework 1.0",
    "https://doi.org/10.6028/NIST.AI.100-1",
    "2023 · framework",
  ),
  "fda-cds": source(
    "fda-cds",
    "FDA — Clinical Decision Support Software",
    "https://www.fda.gov/regulatory-information/search-fda-guidance-documents/clinical-decision-support-software",
    "January 2026 · final guidance",
  ),
  "nhs-breathing": source(
    "nhs-breathing",
    "NHS — Shortness of breath",
    "https://www.nhs.uk/symptoms/shortness-of-breath/",
    "Reviewed January 2024",
  ),
  "nhs-chest": source(
    "nhs-chest",
    "NHS — Chest pain",
    "https://www.nhs.uk/symptoms/chest-pain/",
    "Patient information, reviewed August 2023",
  ),
  "nhs-cpr": source(
    "nhs-cpr",
    "NHS — CPR",
    "https://www.nhs.uk/tests-and-treatments/first-aid/cpr/",
    "First aid guidance",
  ),
} as const;
export type VoxKnowledgeSourceId = keyof typeof VOX_KNOWLEDGE_SOURCES;
export const VOX_KNOWLEDGE_TOPICS = [
  {
    id: "snoring",
    title: "Храп",
    summary:
      "Храп — звук, возникающий при вибрации тканей верхних дыхательных путей во сне. Он может быть заметен самому человеку или партнёру.",
    limitations:
      "Отметка звуковой модели — предположение о звуке, а не подтверждённый храп конкретного человека. Если близкие замечают паузы дыхания, удушье во сне или вас беспокоит выраженная дневная сонливость, обсудите это с врачом.",
    sourceIds: ["nhs-snoring", "nhs-apnea"],
  },
  {
    id: "apnea",
    title: "Апноэ и акустические паузы",
    summary:
      "При апноэ сна дыхание прерывается во время сна. На записи микрофона тишина может иметь разные причины, а похожие на компенсаторный вдох звуки являются лишь акустическими наблюдениями.",
    limitations:
      "Тишина или акустический цикл не подтверждает остановку дыхания; отсутствие отметок не исключает апноэ. Для диагностики нужны медицинские исследования, выбранные врачом.",
    sourceIds: ["aasm-osa", "nhs-apnea"],
  },
  {
    id: "ahi",
    title: "AHI / АГИ — индекс апноэ-гипопноэ",
    summary:
      "АГИ описывает число апноэ и гипопноэ на час сна, определённых по правилам медицинского исследования. Он используется врачом вместе с другими результатами.",
    limitations:
      "Вокс не рассчитывает АГИ по звуковым отметкам или времени записи. Часы записи не равны измеренному времени сна; акустические события не являются медицински подтверждёнными эпизодами.",
    sourceIds: ["aasm-osa", "nhs-apnea"],
  },
  {
    id: "psg-hsat",
    title: "Полисомнография и домашнее исследование сна",
    summary:
      "Полисомнография (PSG) одновременно регистрирует несколько физиологических сигналов во время сна. HSAT — специализированное домашнее тестирование на апноэ, подходящее по назначению врача для некоторых взрослых.",
    limitations:
      "Телефонный микрофон, часы и опросник не заменяют эти исследования. Если домашний медицинский тест не дал ясного результата, врач решает, нужно ли дальнейшее исследование. Вокс не выбирает метод за вас.",
    sourceIds: ["aasm-osa"],
  },
  {
    id: "spo2",
    title: "SpO₂ — насыщение крови кислородом",
    summary:
      "Оптический датчик оценивает долю гемоглобина, связанного с кислородом. Значения из часов и пульсоксиметра зависят от того, как и каким прибором выполнено измерение.",
    limitations:
      "Возможны погрешности из-за кровообращения, температуры, пигментации кожи и условий измерения. Вокс не выводит SpO₂ из звука, не диагностирует гипоксию и не заменяет оценку симптомов врачом. Нормальное показание не исключает опасные симптомы.",
    sourceIds: ["fda-oximetry"],
  },
  {
    id: "hrv-prv",
    title: "HRV, PRV и оптические часы",
    summary:
      "HRV описывает изменения интервалов между сердечными сокращениями, измеряемых по ЭКГ. PRV отражает изменения интервалов прихода пульсовых волн к оптическому датчику.",
    limitations:
      "HRV и PRV не взаимозаменяемы автоматически: метод, устройство, движение и условия измерения влияют на результат. Вокс не объединяет несопоставимые источники и не превращает их в оценку стресса или здоровья сердца.",
    sourceIds: ["hrv-prv-study"],
  },
  {
    id: "dbfs",
    title: "dBFS — уровень цифрового звука",
    summary:
      "dBFS показывает уровень цифрового аудиосигнала относительно выбранной полной шкалы; это не измерение силы физического звукового давления в комнате.",
    limitations:
      "dBFS не равно дБА (dBA). Без калибровки микрофона и условий измерения нельзя превращать цифровые пики в бытовую громкость или риск для слуха. Разные устройства могут записывать один звук по-разному.",
    sourceIds: ["itu-dbfs"],
  },
  {
    id: "window-coverage",
    title: "Покрытие анализа и версия модели",
    summary:
      "В этом приложении покрытие анализа отражает долю обработанных алгоритмом окон записи. Версия модели помогает понять, каким локальным детектором получены отметки.",
    limitations:
      "Даже 100% обработанных окон не гарантирует качество аудио или правильность каждой отметки. Неполная запись, неизвестная версия и смешанные источники ограничивают сравнение. Это техническая метрика приложения, а не клиническая оценка.",
    sourceIds: ["nist-rmf", "who-ai"],
  },
  {
    id: "baseline",
    title: "Личная история и медиана",
    summary:
      "В этом приложении личные сравнения используют медиану не менее семи подходящих прежних ночей из 28, с одинаковым происхождением данных и проверкой полноты. Для часов без сопоставимой методики вывод не формируется.",
    limitations:
      "Изменение медианы не доказывает влияние привычки или улучшение здоровья. Отчёт показывает доступные измерения, пропуски и источники, а не универсальный медицинский балл. Число ночей — техническое правило приложения, не клиническая норма.",
    sourceIds: ["nist-rmf"],
  },
  {
    id: "missingness",
    title: "Что означает «нет данных»",
    summary:
      "Пропущенные измерения, неподтверждённые ответы дневника и неизвестная принадлежность звука отличаются от явно отрицательного ответа или измеренного нуля.",
    limitations:
      "Нет данных — не значит нет симптомов. Вокс сохраняет неопределённость видимой: не заполняет пропуски вымышленными значениями, не приписывает звуки партнёра пользователю и не обещает полноту ночного наблюдения.",
    sourceIds: ["who-ai", "nist-rmf"],
  },
  {
    id: "ai-limits",
    title: "Что умеет и чего не умеет Вокс",
    summary:
      "Это локальный образовательный помощник на основе заранее заданных вопросов, сохранённых наблюдений и проверяемых источников. Он не ведёт свободный медицинский диалог и не отправляет ваши данные на сервер.",
    limitations:
      "Вокс — не врач и не сертифицированное медицинское средство. Он может ошибаться, не выбирает лечение, не назначает дозировки, не измеряет риск болезни и не следит за экстренными симптомами в реальном времени. Медицинские решения обсуждайте с врачом.",
    sourceIds: ["who-ai", "nist-rmf", "fda-cds"],
  },
] as const satisfies readonly {
  id: string;
  title: string;
  summary: string;
  limitations: string;
  sourceIds: readonly VoxKnowledgeSourceId[];
}[];
export type VoxKnowledgeTopic = (typeof VOX_KNOWLEDGE_TOPICS)[number];
export type VoxKnowledgeId = VoxKnowledgeTopic["id"];
// Runtime pins protect the locally shipped registry from missing or changed
// entries. They are not a clinical review or an external byte attestation.
const sourcePins = new Map(
  Object.entries(VOX_KNOWLEDGE_SOURCES).map(([id, entry]) => [
    id,
    JSON.stringify(entry),
  ]),
);
function isTopicShape(value: unknown): value is VoxKnowledgeTopic {
  if (!value || typeof value !== "object") return false;
  const topic = value as Record<string, unknown>;
  return (
    typeof topic.id === "string" &&
    typeof topic.title === "string" &&
    typeof topic.summary === "string" &&
    typeof topic.limitations === "string" &&
    Array.isArray(topic.sourceIds) &&
    topic.sourceIds.every((id) => typeof id === "string")
  );
}

const initialTopics = VOX_KNOWLEDGE_TOPICS.filter(isTopicShape);
const topicPins = new Map(
  initialTopics.map((topic) => [topic.id, JSON.stringify(topic)]),
);
// Menu labels and alias identities are the original shipped strings, not
// mutable card objects. Missing/corrupt cards retain a safe navigation label.
export const VOX_KNOWLEDGE_MENU = Object.freeze(
  initialTopics.map((topic) =>
    Object.freeze({ id: topic.id, title: topic.title }),
  ),
);

function matchesPin(pin: string | undefined, value: unknown): boolean {
  if (pin === undefined) return false;
  try {
    return pin === JSON.stringify(value);
  } catch {
    return false;
  }
}

export function hasVoxKnowledgeSource(id: VoxKnowledgeSourceId): boolean {
  return (
    Object.hasOwn(VOX_KNOWLEDGE_SOURCES, id) &&
    matchesPin(sourcePins.get(id), VOX_KNOWLEDGE_SOURCES[id])
  );
}

export function hasVoxKnowledgeProvenance(
  topic: unknown,
  corpusVersion: string = VOX_KNOWLEDGE_VERSION,
): topic is VoxKnowledgeTopic {
  return (
    corpusVersion === VOX_KNOWLEDGE_VERSION &&
    isTopicShape(topic) &&
    matchesPin(topicPins.get(topic.id), topic) &&
    VOX_KNOWLEDGE_TOPICS.some(
      (entry) =>
        isTopicShape(entry) &&
        entry.id === topic.id &&
        matchesPin(topicPins.get(entry.id), entry),
    ) &&
    topic.sourceIds.length > 0 &&
    topic.sourceIds.every(hasVoxKnowledgeSource)
  );
}

export function getVoxKnowledge(id: string): VoxKnowledgeTopic | null {
  const topic = VOX_KNOWLEDGE_TOPICS.find(
    (entry) => isTopicShape(entry) && entry.id === id,
  );
  return topic && hasVoxKnowledgeProvenance(topic) ? topic : null;
}
const aliases: Record<VoxKnowledgeId, readonly string[]> = {
  snoring: ["храп", "что такое храп"],
  apnea: ["апноэ", "что такое апноэ", "акустические паузы"],
  ahi: ["аги", "ahi", "что такое аги", "что такое ahi"],
  "psg-hsat": [
    "полисомнография",
    "что такое полисомнография",
    "psg",
    "hsat",
    "псг",
  ],
  spo2: ["spo2", "spo₂", "сатурация", "что такое сатурация", "что такое spo2"],
  "hrv-prv": [
    "hrv",
    "prv",
    "hrv vs prv",
    "вариабельность пульса",
    "вариабельность сердечного ритма",
  ],
  dbfs: ["dbfs", "dBFS", "дбфс"],
  "window-coverage": [
    "покрытие",
    "покрытие анализа",
    "версия модели",
    "coverage",
  ],
  baseline: ["медиана", "личная история", "личная динамика"],
  missingness: ["нет данных", "пропуски", "unknown"],
  "ai-limits": [
    "ограничения",
    "возможности вокс",
    "что умеет вокс",
    "ai limitations",
  ],
};
function normalized(value: string) {
  return value
    .normalize("NFKC")
    .toLocaleLowerCase("ru-RU")
    .replace(/ё/g, "е")
    .trim()
    .replace(/[?!.]+$/u, "")
    .trim()
    .replace(/\s+/gu, " ");
}
export function resolveVoxKnowledge(text: string): VoxKnowledgeId | null {
  if (typeof text !== "string" || text.length > 160) return null;
  const query = normalized(text);
  return (
    VOX_KNOWLEDGE_MENU.find((t) =>
      [t.id, t.title, ...aliases[t.id]].some((x) => normalized(x) === query),
    )?.id ?? null
  );
}
