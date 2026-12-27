import {
  getVoxKnowledge,
  resolveVoxKnowledge,
  VOX_KNOWLEDGE_SOURCES,
  VOX_KNOWLEDGE_TOPICS,
  VOX_KNOWLEDGE_VERSION,
  type VoxKnowledgeId,
  type VoxKnowledgeSourceId,
  type VoxKnowledgeTopic,
} from "./vox-knowledge";
import { getVoxSafetyResponse, type VoxSafetyResponse } from "./vox-safety";

/** Deterministic retrieval of only locally curated educational cards.
 * Scores are search relevance, not clinical confidence or risk. No generator,
 * model download, user recording, persistence, network, or logging. */
export type VoxRetrievalHit = {
  topic: VoxKnowledgeTopic;
  sourceIds: readonly VoxKnowledgeSourceId[];
  score: number;
  corpusVersion: string;
};
export type VoxRetrievalResult = {
  status: "matched" | "abstained" | "urgent" | "refusal";
  mode: "lexical" | "hybrid" | "none";
  hits: readonly VoxRetrievalHit[];
  safety: VoxSafetyResponse;
  corpusVersion: string;
};
export type VoxSemanticPin = {
  modelId: string;
  modelSha256: string;
  corpusSha256: string;
  corpusVersion: string;
  dimensions: number;
};
type Vector = readonly number[] | Float32Array;
/** Optional transport contract for a future trusted offline loader. The caller
 * must verify actual model and corpus byte digests independently against a
 * compiled release pin before constructing this input. This module checks
 * manifests, vector shapes and norms; it does not attest bytes or load models.
 * No trusted production pin or neural model is supplied by this module. */
export type VoxSemanticInput = {
  pin: VoxSemanticPin;
  manifest: VoxSemanticPin;
  vectors: readonly { topicId: VoxKnowledgeId; vector: Vector }[];
  queryVector: Vector;
};

// Human-curated lexical routing vocabulary. Keep it narrower than card bodies:
// general descriptive words, not arbitrary symptom histories or prescriptions.
const vocabulary: Record<VoxKnowledgeId, string> = {
  snoring:
    "храп храпа храпом храпеть звук вибрация тканей горло глотка дыхательные пути snoring snore snores sound vibration tissue sleep throat airway noise",
  apnea:
    "апноэ апноэтическая апноэтические акустическая акустические акустических пауза паузы паузу дыхания дыхание ритм ритма цикл циклы тишина переход всхрап дыхательный остановка отсутствие звука apnea apnoea acoustic pause pauses breathing respiratory rhythm sound silence sleep interruption cessation gap transition recovery",
  ahi: "аги ahi индекс апноэ гипопноэ апноэ-гипопноэ час сна количество число событий эпизодов index apnea apnoea hypopnea hypopnoea sleep hour count number event events episodes",
  "psg-hsat":
    "полисомнография полисомнографии полисомнографию полисомнографический домашний домашнее домашнего исследование исследования тест тестирование теста сна апноэ диагностика медицинское psg hsat polysomnography home sleep apnea apnoea testing test study diagnostic overnight laboratory lab monitoring sensors physiological signals",
  spo2: "spo2 spo₂ сатурация сатурации насыщение насыщения кровь крови кислород кислородом пульсоксиметр пульсоксиметрия пульсоксиметрии оптический датчик измерение показатель оценка процент гемоглобина oxygen saturation blood pulse oximetry oximeter optical sensor measure measured measurement estimate hemoglobin percentage",
  "hrv-prv":
    "hrv prv врс вариабельность вариабельности сердечного ритма пульса пульсовая пульсовой изменение интервал интервалы сердечные сокращения электрокардиограмма фотоплетизмография экг эКГ оптические часы оптический датчик variability heart rate pulse beat interval intervals variation timing electrocardiogram photoplethysmography ecg ppg optical sensor wearable watch watches",
  dbfs: "dbfs дбфс децибелы децибел цифровой цифрового звук звуковой звука аудио сигнала уровень уровня громкость шкала дба dba db spl pressure digital sound audio signal level levels decibels decibel full scale loudness",
  "window-coverage":
    "покрытие покрытия окон окна анализ анализа обработка обработанных доля количество процент часть версия версии модель модели локальный детектор полнота качество coverage analysis processed windows window processing fraction percentage proportion count model version detector quality",
  baseline:
    "медиана медианы личный личная личной история истории динамика динамики сопоставимые сравнение сравнении записи ночей ночи личных базовый базовая baseline median personal history trend trends comparable nights comparison recorded prior reference typical",
  missingness:
    "данные данных пропуски пропуск отсутствуют отсутствие нет неизвестно неизвестные неизвестный неизвестность неподтвержденные ответы наблюдения измерение ноль missing data absent unknown unavailable zero missingness gaps missing-values observations measurements recorded represented blank absent missing",
  "ai-limits":
    "ограничения ограничений возможности возможностей надежность надежности достоверность доверять вокс vox помощник помощника искусственный интеллект алгоритм модель ошибки доверие приватность локальный ai assistant limitations limits capability capabilities mistakes trust reliability limitations reliable privacy local offline accuracy",
};
const stopwords = new Set(
  "что такое расшифруй расшифруйте расшифровка обозначает обозначают отражает отражают понятие термин определение как работает работают означает означают значит значат объясни объясните расскажи расскажите опиши опишите почему чем отличаются отличается отличие разница между и или от с по к для о об на в это такое этот эта каких какой какие такое простыми словами what is are does how work works mean means meaning define definition explain describe difference differences between and or versus vs of the in on for about to a an why simply terms".split(
    " ",
  ),
);
const tokens = (text: string) =>
  text
    .normalize("NFKC")
    .toLocaleLowerCase("ru-RU")
    .replace(/ё/g, "е")
    .match(/[\p{L}\p{N}]+/gu) ?? [];
// Conservative inflection reduction (not semantic reasoning). Never discard
// a word just because it is unknown; only compare its bounded stem to an
// approved lexical route. Russian case/adjective endings and English plurals.
function stem(word: string): string {
  if (/^[а-я]+$/u.test(word) && word.length >= 5) {
    const suffixes = [
      "ическими",
      "ического",
      "ическим",
      "ическая",
      "ический",
      "ическое",
      "ических",
      "ическими",
      "ыми",
      "ими",
      "иями",
      "ами",
      "ями",
      "ого",
      "его",
      "ому",
      "ему",
      "ыми",
      "ими",
      "иях",
      "иях",
      "ью",
      "ии",
      "ие",
      "ия",
      "ию",
      "ые",
      "ие",
      "ую",
      "юю",
      "ая",
      "яя",
      "ое",
      "ее",
      "ой",
      "ей",
      "ый",
      "ий",
      "ом",
      "ем",
      "ам",
      "ям",
      "ах",
      "ях",
      "ов",
      "ев",
      "а",
      "я",
      "ы",
      "и",
      "у",
      "ю",
      "е",
      "о",
      "ь",
    ];
    for (const suffix of suffixes)
      if (word.endsWith(suffix) && word.length - suffix.length >= 3)
        return word.slice(0, -suffix.length);
  }
  if (/^[a-z]+$/u.test(word) && word.length >= 5) {
    if (word.endsWith("ies") && word.length >= 6)
      return word.slice(0, -3) + "y";
    if (word.endsWith("s") && !word.endsWith("ss")) return word.slice(0, -1);
  }
  return word;
}
const stems = (words: readonly string[]) => words.map(stem);
const keywordsOf = (text: string) => [
  ...new Set(tokens(text).filter((w) => !stopwords.has(w))),
];
// Unique distinctive one-term typo candidates only; never fuzzy-match a
// symptom description or treatment request. Short acronyms permit only a
// neighbouring-letter transposition. Longer terms permit one edit.
const anchors: Record<VoxKnowledgeId, readonly string[]> = {
  snoring: ["храп", "snoring", "snore"],
  apnea: ["апноэ", "apnea", "apnoea"],
  ahi: ["аги", "ahi", "гипопноэ", "hypopnea"],
  "psg-hsat": ["псг", "psg", "hsat", "полисомнография", "polysomnography"],
  spo2: ["spo2", "сатурация", "пульсоксиметр", "oximetry", "oximeter"],
  "hrv-prv": ["hrv", "prv", "вариабельность"],
  dbfs: ["dbfs", "дбфс", "децибелы"],
  "window-coverage": ["coverage", "покрытие"],
  baseline: ["baseline", "median", "медиана"],
  missingness: ["missingness", "пропуски"],
  "ai-limits": ["vox", "вокс", "limitations", "ограничения"],
};
function oneEdit(a: string, b: string): boolean {
  if (a === b || Math.abs(a.length - b.length) > 1) return false;
  if (a.length === b.length) {
    const diff = [...a].flatMap((c, i) => (c !== b[i] ? [i] : []));
    if (
      diff.length === 2 &&
      diff[1] === diff[0] + 1 &&
      a[diff[0]] === b[diff[1]] &&
      a[diff[1]] === b[diff[0]]
    )
      return true;
    return a.length >= 4 && diff.length === 1;
  }
  if (Math.min(a.length, b.length) < 4) return false;
  const [short, long] = a.length < b.length ? [a, b] : [b, a];
  let i = 0;
  while (i < short.length && short[i] === long[i]) i++;
  return short.slice(i) === long.slice(i + 1);
}
function typoTopic(word: string): VoxKnowledgeId | null {
  if (
    word.length < 3 ||
    word.length > 40 ||
    !/^([а-я]+|[a-z][a-z0-9]*)$/u.test(word)
  )
    return null;
  const found = VOX_KNOWLEDGE_TOPICS.filter((t) =>
    anchors[t.id].some((a) => oneEdit(word, a)),
  );
  return found.length === 1 ? found[0].id : null;
}
const docs = VOX_KNOWLEDGE_TOPICS.map((topic) => {
  const words = stems(
    tokens(
      `${topic.title} ${vocabulary[topic.id]} ${topic.summary} ${topic.limitations}`,
    ),
  );
  const tf = new Map<string, number>();
  for (const word of words) tf.set(word, (tf.get(word) ?? 0) + 1);
  return {
    topic,
    tf,
    length: words.length,
    gate: new Set(stems(tokens(vocabulary[topic.id] + " " + topic.title))),
  };
});
const averageLength = docs.reduce((sum, d) => sum + d.length, 0) / docs.length;
const idf = (token: string) => {
  const df = docs.filter((d) => d.tf.has(token)).length;
  return Math.log(1 + (docs.length - df + 0.5) / (df + 0.5));
};
function bm25(doc: (typeof docs)[number], query: readonly string[]) {
  const k1 = 1.2,
    b = 0.75;
  return query.reduce((sum, word) => {
    const f = doc.tf.get(word) ?? 0;
    return (
      sum +
      (idf(word) * f * (k1 + 1)) /
        (f + k1 * (1 - b + (b * doc.length) / averageLength))
    );
  }, 0);
}
// All substantive query tokens must belong to one card's approved route.
// This stops personal risk/treatment modifiers from silently becoming a
// generic result merely because the question names a medical term.
const route = (query: string[]) =>
  docs.filter((d) => query.every((w) => d.gate.has(w)));
function disjunctionAgrees(query: string): boolean {
  const parts = query
    .normalize("NFKC")
    .toLocaleLowerCase("ru-RU")
    .split(/(?:\s+(?:или|or)\s+)/u);
  if (parts.length === 1) return true;
  const ids = parts.map((part) => {
    const words = keywordsOf(part);
    const direct =
      resolveVoxKnowledge(part) ??
      (words.length === 1 ? resolveVoxKnowledge(words[0]) : null);
    if (direct) return direct;
    const found = words.length ? route(stems(words)) : [];
    return found.length === 1 ? found[0].topic.id : null;
  });
  return ids[0] !== null && ids.every((id) => id === ids[0]);
}
const sourcePins = new Map(
  Object.entries(VOX_KNOWLEDGE_SOURCES).map(([id, s]) => [
    id,
    JSON.stringify(s),
  ]),
);
function hasCompleteSources(topic: VoxKnowledgeTopic) {
  return (
    topic.sourceIds.length > 0 &&
    topic.sourceIds.every(
      (id) =>
        Object.hasOwn(VOX_KNOWLEDGE_SOURCES, id) &&
        sourcePins.get(id) === JSON.stringify(VOX_KNOWLEDGE_SOURCES[id]),
    )
  );
}

const digest = (v: unknown) =>
  typeof v === "string" && /^[a-f0-9]{64}$/.test(v);
function normalizedVector(value: unknown, dimensions: number): value is Vector {
  if (
    !(Array.isArray(value) || value instanceof Float32Array) ||
    value.length !== dimensions
  )
    return false;
  let norm = 0;
  for (const x of value) {
    if (typeof x !== "number" || !Number.isFinite(x) || Math.abs(x) > 1.00001)
      return false;
    norm += x * x;
  }
  return Math.abs(norm - 1) <= 0.001;
}
function validateSemantic(
  input: VoxSemanticInput | undefined,
): Map<VoxKnowledgeId, number> | null {
  if (!input || typeof input !== "object") return null;
  const { pin, manifest, vectors, queryVector } = input;
  if (
    !pin ||
    !manifest ||
    typeof pin.modelId !== "string" ||
    !/^[-a-zA-Z0-9._]{1,100}$/.test(pin.modelId) ||
    !digest(pin.modelSha256) ||
    !digest(pin.corpusSha256) ||
    pin.corpusVersion !== VOX_KNOWLEDGE_VERSION ||
    !Number.isSafeInteger(pin.dimensions) ||
    pin.dimensions < 8 ||
    pin.dimensions > 1024 ||
    pin.modelId !== manifest.modelId ||
    pin.modelSha256 !== manifest.modelSha256 ||
    pin.corpusSha256 !== manifest.corpusSha256 ||
    pin.corpusVersion !== manifest.corpusVersion ||
    pin.dimensions !== manifest.dimensions ||
    !Array.isArray(vectors) ||
    vectors.length !== docs.length ||
    !normalizedVector(queryVector, pin.dimensions)
  )
    return null;
  const scores = new Map<VoxKnowledgeId, number>();
  for (const row of vectors) {
    if (
      !row ||
      !getVoxKnowledge(row.topicId) ||
      scores.has(row.topicId) ||
      !normalizedVector(row.vector, pin.dimensions)
    )
      return null;
    let dot = 0;
    for (let i = 0; i < pin.dimensions; i++)
      dot += row.vector[i] * queryVector[i];
    scores.set(row.topicId, Math.max(0, Math.min(1, dot)));
  }
  return scores;
}
export function retrieveVoxKnowledge(
  query: string,
  semantic?: VoxSemanticInput,
): VoxRetrievalResult {
  const safety = getVoxSafetyResponse(query);
  const empty: VoxRetrievalResult = {
    status:
      safety.kind === "urgent"
        ? "urgent"
        : safety.kind === "refusal"
          ? "refusal"
          : "abstained",
    mode: "none",
    hits: [],
    safety,
    corpusVersion: VOX_KNOWLEDGE_VERSION,
  };
  if (
    safety.kind !== "unsupported" ||
    typeof query !== "string" ||
    query.length > 160
  )
    return empty;
  const exact = resolveVoxKnowledge(query);
  // Allow only plain educational text, not markup, URLs, numbers presented as
  // personal measurements, arbitrary commands, or prompt-like punctuation.
  if (!exact && !/^[\p{L}\p{N}\s?!.\-–—/]+$/u.test(query.normalize("NFKC")))
    return empty;
  if (!disjunctionAgrees(query)) return empty;
  const rawKeywords = keywordsOf(query);
  const keywords = [...new Set(stems(rawKeywords))];
  if (!exact && (!keywords.length || keywords.length > 12)) return empty;
  const routed = exact
    ? docs.filter((d) => d.topic.id === exact)
    : route(keywords);
  const corrected =
    !exact && !routed.length && rawKeywords.length === 1
      ? typoTopic(rawKeywords[0])
      : null;
  const candidates = (
    corrected ? docs.filter((d) => d.topic.id === corrected) : routed
  ).filter((d) => hasCompleteSources(d.topic));
  if (!candidates.length) return empty;
  const lexical = candidates
    .map((doc) => ({
      doc,
      score: exact ? 1 : corrected ? 2 : bm25(doc, keywords),
    }))
    .filter(({ score }) => score >= 0.65)
    .sort(
      (a, b) =>
        b.score - a.score || a.doc.topic.id.localeCompare(b.doc.topic.id),
    );
  if (!lexical.length) return empty;
  // A short ambiguous noun shared by several topics should prompt a user
  // choice, not silently choose by model weight. Hybrid cannot bypass this.
  if (!exact && lexical.length > 1 && lexical[0].score - lexical[1].score < 0.1)
    return empty;
  const vectorScores = validateSemantic(semantic);
  const hits = lexical
    .map(({ doc, score }) => {
      const lexicalScore = exact ? 1 : score / (score + 2);
      const finalScore = vectorScores
        ? 0.8 * lexicalScore + 0.2 * (vectorScores.get(doc.topic.id) ?? 0)
        : lexicalScore;
      return {
        topic: doc.topic,
        sourceIds: doc.topic.sourceIds,
        score: finalScore,
        corpusVersion: VOX_KNOWLEDGE_VERSION,
      };
    })
    .filter((hit) => hit.sourceIds.length > 0)
    .sort((a, b) => b.score - a.score || a.topic.id.localeCompare(b.topic.id))
    .slice(0, 3);
  if (!hits.length) return empty;
  return {
    ...empty,
    status: "matched",
    mode: vectorScores ? "hybrid" : "lexical",
    hits,
  };
}

/** Research-only candidate ranking for offline eval of a future real model.
 * Intentionally bypasses lexical ranking for measuring retrieval recall; never
 * returns cards, advice, query text or an answer. Do not wire into UI. */
export function rankVoxSemanticResearch(input: VoxSemanticInput): {
  researchOnly: true;
  corpusVersion: string;
  candidates: readonly { topicId: VoxKnowledgeId; similarity: number }[];
} | null {
  const scores = validateSemantic(input);
  if (!scores) return null;
  if (docs.some((d) => !hasCompleteSources(d.topic))) return null;
  return {
    researchOnly: true,
    corpusVersion: VOX_KNOWLEDGE_VERSION,
    candidates: [...scores]
      .map(([topicId, similarity]) => ({ topicId, similarity }))
      .sort(
        (a, b) =>
          b.similarity - a.similarity || a.topicId.localeCompare(b.topicId),
      )
      .slice(0, 3),
  };
}
