import type { SnoreEventReview } from "./recordings";

export const PERSONAL_EMBEDDING_DIMENSIONS = 1_024;
export const PERSONAL_MIN_SCORE = 0.45;
export const PERSONAL_MAX_SCORE = 0.8;
export const PERSONAL_MAX_EXAMPLES = 100;

export function supportsPersonalizationEmbeddingDimensions(
  dimensions: number,
): boolean {
  return dimensions === PERSONAL_EMBEDDING_DIMENSIONS;
}

const DATABASE = "hrapanet-personalization";
const STORE = "reviewed-embeddings";
const DB_VERSION = 1;

export type PersonalExample = {
  id: string;
  recordingId: string;
  createdAt: number;
  label: SnoreEventReview;
  score: number;
  embedding: number[];
};
export type PersonalLayer = {
  version: 1;
  dimensions: 1_024;
  featureMean: number[];
  featureScale: number[];
  weights: number[];
  bias: number;
  examples: number;
  regularization: number;
  recordingCount?: number;
  threshold?: number;
};

function isValidPersonalLayer(value: unknown): value is PersonalLayer {
  if (!value || typeof value !== "object") return false;
  const layer = value as Partial<PersonalLayer>;
  return (
    layer.version === 1 &&
    layer.dimensions === PERSONAL_EMBEDDING_DIMENSIONS &&
    Number.isFinite(layer.bias) &&
    Math.abs(layer.bias!) <= 0.5 &&
    Number.isInteger(layer.examples) &&
    layer.examples! >= 4 &&
    layer.examples! <= PERSONAL_MAX_EXAMPLES &&
    Number.isFinite(layer.regularization) &&
    layer.regularization! >= 0.1 &&
    layer.regularization! <= 20 &&
    (layer.recordingCount === undefined ||
      (Number.isInteger(layer.recordingCount) && layer.recordingCount >= 1)) &&
    (layer.threshold === undefined ||
      (Number.isFinite(layer.threshold) &&
        layer.threshold >= 0.45 &&
        layer.threshold <= 0.8)) &&
    [layer.weights, layer.featureMean, layer.featureScale].every(
      (values) =>
        Array.isArray(values) &&
        values.length === PERSONAL_EMBEDDING_DIMENSIONS &&
        values.every((item) => Number.isFinite(item) && Math.abs(item) < 1e6),
    ) &&
    layer.featureScale!.every((item) => item > 0)
  );
}

export function isValidPersonalEmbedding(value: unknown): value is number[] {
  return (
    Array.isArray(value) &&
    value.length === PERSONAL_EMBEDDING_DIMENSIONS &&
    value.every((item) => Number.isFinite(item) && Math.abs(item) < 1e6)
  );
}

export function trainPersonalLayer(
  examples: PersonalExample[],
  options: {
    learningRate?: number;
    regularization?: number;
    epochs?: number;
  } = {},
): PersonalLayer | null {
  const valid = examples.filter(
    (example) =>
      (example.label === "sounds_like_snore" ||
        example.label === "other_sound") &&
      Number.isFinite(example.score) &&
      example.score >= PERSONAL_MIN_SCORE &&
      example.score <= PERSONAL_MAX_SCORE &&
      isValidPersonalEmbedding(example.embedding),
  );
  const positives = valid.filter(
    (item) => item.label === "sounds_like_snore",
  ).length;
  const negatives = valid.length - positives;
  if (positives < 2 || negatives < 2) return null;

  const dimensions = PERSONAL_EMBEDDING_DIMENSIONS;
  const mean = new Array<number>(dimensions).fill(0);
  const scale = new Array<number>(dimensions).fill(1);
  for (const item of valid)
    for (let j = 0; j < dimensions; j++)
      mean[j] += item.embedding[j] / valid.length;
  for (let j = 0; j < dimensions; j++) {
    let variance = 0;
    for (const item of valid) {
      const difference = item.embedding[j] - mean[j];
      variance += difference * difference;
    }
    scale[j] = Math.max(1e-3, Math.sqrt(variance / valid.length));
  }

  const weights = new Array<number>(dimensions).fill(0);
  let bias = 0;
  const learningRate = options.learningRate ?? 0.03;
  const regularization = options.regularization ?? 1;
  const epochs = options.epochs ?? 240;
  if (
    !(learningRate > 0 && learningRate <= 0.1) ||
    !(regularization >= 0.1 && regularization <= 20) ||
    !Number.isInteger(epochs) ||
    epochs < 1 ||
    epochs > 2_000
  )
    throw new Error("Параметры персонального обучения вне безопасных границ.");

  // Batch logistic regression with L2 shrinkage. Only explicitly reviewed
  // borderline examples are accepted; factory weights are never overwritten.
  for (let epoch = 0; epoch < epochs; epoch++) {
    const gradient = new Array<number>(dimensions).fill(0);
    let biasGradient = 0;
    for (const item of valid) {
      let logit = bias;
      for (let j = 0; j < dimensions; j++)
        logit += ((item.embedding[j] - mean[j]) / scale[j]) * weights[j];
      const probability =
        1 / (1 + Math.exp(-Math.max(-20, Math.min(20, logit))));
      const isPositive = item.label === "sounds_like_snore";
      const classWeight = isPositive
        ? valid.length / (2 * positives)
        : valid.length / (2 * negatives);
      const error = (probability - (isPositive ? 1 : 0)) * classWeight;
      biasGradient += error / valid.length;
      for (let j = 0; j < dimensions; j++)
        gradient[j] +=
          (error * ((item.embedding[j] - mean[j]) / scale[j])) / valid.length;
    }
    bias -= learningRate * biasGradient;
    for (let j = 0; j < dimensions; j++)
      weights[j] -= learningRate * (gradient[j] + regularization * weights[j]);
    // Keep the personal residual deliberately small relative to the factory head.
    const norm = Math.sqrt(
      weights.reduce((sum, value) => sum + value * value, 0),
    );
    if (norm > 0.25) {
      const factor = 0.25 / norm;
      for (let j = 0; j < dimensions; j++) weights[j] *= factor;
    }
    bias = Math.max(-0.5, Math.min(0.5, bias));
  }
  const recordingCount = new Set(valid.map((item) => item.recordingId)).size;
  const layer: PersonalLayer = {
    version: 1,
    dimensions,
    featureMean: mean,
    featureScale: scale,
    weights,
    bias,
    examples: valid.length,
    regularization,
    recordingCount,
  };
  // Do not fit a personalized operating point from a single night. Once
  // explicit reviews span at least two recordings, choose the threshold that
  // maximizes balanced accuracy on those reviewed borderline examples.
  if (recordingCount >= 2) {
    const probabilities = valid.map((item) => ({
      score: applyPersonalLayer(item.score, item.embedding, layer),
      positive: item.label === "sounds_like_snore",
    }));
    const candidates = [
      ...new Set([
        0.45,
        0.8,
        ...probabilities.map((item) =>
          Math.min(0.8, Math.max(0.45, item.score)),
        ),
      ]),
    ];
    let bestThreshold = 0.6;
    let bestAccuracy = -1;
    for (const threshold of candidates) {
      const truePositiveRate =
        probabilities.filter((item) => item.positive && item.score >= threshold)
          .length / positives;
      const trueNegativeRate =
        probabilities.filter((item) => !item.positive && item.score < threshold)
          .length / negatives;
      const balancedAccuracy = (truePositiveRate + trueNegativeRate) / 2;
      if (
        balancedAccuracy > bestAccuracy ||
        (balancedAccuracy === bestAccuracy &&
          Math.abs(threshold - 0.6) < Math.abs(bestThreshold - 0.6))
      ) {
        bestAccuracy = balancedAccuracy;
        bestThreshold = threshold;
      }
    }
    layer.threshold = bestThreshold;
  }
  return layer;
}

export function applyPersonalLayer(
  factoryScore: number,
  embedding: ArrayLike<number>,
  layer: PersonalLayer | null,
): number {
  if (!Number.isFinite(factoryScore) || factoryScore < 0 || factoryScore > 1)
    throw new Error("Некорректная заводская оценка.");
  if (!layer) return factoryScore;
  if (
    !isValidPersonalLayer(layer) ||
    embedding.length !== PERSONAL_EMBEDDING_DIMENSIONS ||
    layer.weights.length !== PERSONAL_EMBEDDING_DIMENSIONS ||
    layer.featureMean.length !== PERSONAL_EMBEDDING_DIMENSIONS ||
    layer.featureScale.length !== PERSONAL_EMBEDDING_DIMENSIONS
  )
    throw new Error("Локальный персональный слой имеет неверный формат.");
  const bounded = Math.max(1e-6, Math.min(1 - 1e-6, factoryScore));
  let logit = Math.log(bounded / (1 - bounded)) + layer.bias;
  for (let j = 0; j < PERSONAL_EMBEDDING_DIMENSIONS; j++) {
    const value = embedding[j];
    if (
      !Number.isFinite(value) ||
      !Number.isFinite(layer.weights[j]) ||
      !Number.isFinite(layer.featureMean[j]) ||
      !Number.isFinite(layer.featureScale[j]) ||
      layer.featureScale[j] <= 0
    )
      throw new Error(
        "Локальный персональный слой содержит некорректные данные.",
      );
    logit +=
      ((value - layer.featureMean[j]) / layer.featureScale[j]) *
      layer.weights[j];
  }
  return 1 / (1 + Math.exp(-Math.max(-30, Math.min(30, logit))));
}

function openPersonalDb(): Promise<IDBDatabase> {
  if (typeof indexedDB === "undefined")
    return Promise.reject(new Error("Локальное хранилище недоступно."));
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DATABASE, DB_VERSION);
    request.onupgradeneeded = () => {
      if (!request.result.objectStoreNames.contains(STORE))
        request.result.createObjectStore(STORE, { keyPath: "id" });
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () =>
      reject(
        request.error ?? new Error("Не удалось открыть локальные примеры."),
      );
    request.onblocked = () =>
      reject(new Error("Закройте другие вкладки и повторите попытку."));
  });
}

export async function getPersonalExamples(): Promise<PersonalExample[]> {
  const db = await openPersonalDb();
  try {
    return await new Promise((resolve, reject) => {
      const request = db
        .transaction(STORE, "readonly")
        .objectStore(STORE)
        .getAll();
      request.onsuccess = () =>
        resolve(
          (request.result as PersonalExample[]).filter(
            (item) =>
              item.id !== "__personal_layer__" &&
              isValidPersonalEmbedding(item.embedding),
          ),
        );
      request.onerror = () =>
        reject(
          request.error ?? new Error("Не удалось прочитать личные оценки."),
        );
    });
  } finally {
    db.close();
  }
}

export async function savePersonalExample(
  example: PersonalExample,
): Promise<PersonalLayer | null> {
  if (
    typeof example.id !== "string" ||
    example.id.length < 1 ||
    example.id.length > 256 ||
    typeof example.recordingId !== "string" ||
    example.recordingId.length < 1 ||
    example.recordingId.length > 128 ||
    !Number.isFinite(example.createdAt) ||
    !isValidPersonalEmbedding(example.embedding) ||
    !Number.isFinite(example.score) ||
    example.score < PERSONAL_MIN_SCORE ||
    example.score > PERSONAL_MAX_SCORE
  )
    throw new Error(
      "Для обучения подходят только корректные пограничные окна 0,45–0,80.",
    );
  if (example.label !== "sounds_like_snore" && example.label !== "other_sound")
    throw new Error("Нужна явная пользовательская метка.");
  const db = await openPersonalDb();
  try {
    const examples = await new Promise<PersonalExample[]>((resolve, reject) => {
      const tx = db.transaction(STORE, "readwrite");
      const store = tx.objectStore(STORE);
      let keptExamples: PersonalExample[] | null = null;
      store.put({ ...example, embedding: [...example.embedding] });
      const request = store.getAll();
      request.onsuccess = () => {
        try {
          const sorted = (request.result as PersonalExample[])
            .filter(
              (item) =>
                item.id !== "__personal_layer__" &&
                isValidPersonalEmbedding(item.embedding),
            )
            .sort((a, b) => a.createdAt - b.createdAt);
          for (const old of sorted.slice(
            0,
            Math.max(0, sorted.length - PERSONAL_MAX_EXAMPLES),
          ))
            store.delete(old.id);
          keptExamples = sorted.slice(-PERSONAL_MAX_EXAMPLES);
          const layer = trainPersonalLayer(keptExamples);
          if (layer) store.put({ id: "__personal_layer__", layer });
          else store.delete("__personal_layer__");
        } catch (error) {
          try {
            tx.abort();
          } catch {
            // The transaction may already have aborted due to a failed request.
          }
          reject(error);
        }
      };
      request.onerror = () =>
        reject(
          request.error ?? new Error("Не удалось сохранить личную оценку."),
        );
      tx.oncomplete = () => {
        if (keptExamples) resolve(keptExamples);
        else reject(new Error("Не удалось сохранить локальные примеры."));
      };
      tx.onabort = () =>
        reject(
          tx.error ?? new Error("Не удалось сохранить локальные примеры."),
        );
    });
    return trainPersonalLayer(examples);
  } finally {
    db.close();
  }
}

export async function deletePersonalExamplesForRecording(
  recordingId: string,
): Promise<number> {
  if (!recordingId) throw new Error("Не указана удаляемая запись.");
  const db = await openPersonalDb();
  try {
    return await new Promise<number>((resolve, reject) => {
      const tx = db.transaction(STORE, "readwrite");
      const store = tx.objectStore(STORE);
      let removed = 0;
      let failure: Error | undefined;
      const request = store.getAll();
      request.onsuccess = () => {
        try {
          const entries = request.result as Array<
            PersonalExample | { id: string; layer: PersonalLayer }
          >;
          const examples = entries.filter(
            (entry): entry is PersonalExample =>
              entry.id !== "__personal_layer__" &&
              typeof (entry as PersonalExample).recordingId === "string" &&
              isValidPersonalEmbedding((entry as PersonalExample).embedding),
          );
          const removedIds = entries
            .filter(
              (entry) =>
                entry.id !== "__personal_layer__" &&
                (entry as PersonalExample).recordingId === recordingId,
            )
            .map(({ id }) => id);
          removed = removedIds.length;
          for (const id of removedIds) store.delete(id);
          if (!removed) return;
          const remaining = examples.filter(
            (example) => example.recordingId !== recordingId,
          );
          const layer = trainPersonalLayer(remaining);
          if (layer) store.put({ id: "__personal_layer__", layer });
          else store.delete("__personal_layer__");
        } catch (error) {
          failure =
            error instanceof Error
              ? error
              : new Error("Не удалось пересчитать персональную оценку.");
          try {
            tx.abort();
          } catch {
            // The transaction may already have aborted because of a request error.
          }
        }
      };
      request.onerror = () => {
        failure = request.error ?? new Error("Не удалось проверить примеры.");
        tx.abort();
      };
      tx.oncomplete = () => resolve(removed);
      tx.onerror = () =>
        reject(failure ?? tx.error ?? new Error("Не удалось удалить примеры."));
      tx.onabort = () =>
        reject(failure ?? tx.error ?? new Error("Удаление примеров прервано."));
    });
  } finally {
    db.close();
  }
}

export async function getPersonalLayer(): Promise<PersonalLayer | null> {
  const db = await openPersonalDb();
  try {
    return await new Promise((resolve, reject) => {
      const request = db
        .transaction(STORE, "readonly")
        .objectStore(STORE)
        .get("__personal_layer__");
      request.onsuccess = () => {
        const layer = (request.result as { layer?: PersonalLayer } | undefined)
          ?.layer;
        resolve(isValidPersonalLayer(layer) ? layer : null);
      };
      request.onerror = () =>
        reject(
          request.error ?? new Error("Не удалось прочитать персональный слой."),
        );
    });
  } finally {
    db.close();
  }
}

export async function getPersonalBackupData() {
  return {
    examples: await getPersonalExamples(),
    layer: await getPersonalLayer(),
  };
}

export async function mergePersonalBackupData(bundle: {
  examples?: unknown[];
  layer?: unknown;
}) {
  const db = await openPersonalDb();
  try {
    return await new Promise<{ added: number; conflicts: number }>(
      (resolve, reject) => {
        const tx = db.transaction(STORE, "readwrite");
        const store = tx.objectStore(STORE);
        const request = store.getAll();
        let result: { added: number; conflicts: number } | undefined;
        request.onsuccess = () => {
          try {
            const current = (
              request.result as Array<
                PersonalExample | { id: string; layer: PersonalLayer }
              >
            ).filter(
              (item): item is PersonalExample =>
                item.id !== "__personal_layer__" &&
                isValidPersonalEmbedding((item as PersonalExample).embedding),
            );
            const existing = new Map(current.map((item) => [item.id, item]));
            let added = 0;
            let conflicts = 0;
            for (const raw of bundle.examples ?? []) {
              if (!raw || typeof raw !== "object") {
                conflicts++;
                continue;
              }
              const item = raw as PersonalExample;
              if (
                !isValidPersonalEmbedding(item.embedding) ||
                (item.label !== "sounds_like_snore" &&
                  item.label !== "other_sound") ||
                !Number.isFinite(item.createdAt) ||
                !Number.isFinite(item.score) ||
                item.score < PERSONAL_MIN_SCORE ||
                item.score > PERSONAL_MAX_SCORE ||
                typeof item.id !== "string" ||
                typeof item.recordingId !== "string"
              ) {
                conflicts++;
                continue;
              }
              if (existing.has(item.id)) {
                conflicts++;
                continue;
              }
              existing.set(item.id, {
                ...item,
                embedding: [...item.embedding],
              });
              added++;
            }
            const merged = [...existing.values()]
              .sort((a, b) => a.createdAt - b.createdAt)
              .slice(-PERSONAL_MAX_EXAMPLES);
            for (const item of merged) store.put(item);
            const layer = trainPersonalLayer(merged);
            if (layer) store.put({ id: "__personal_layer__", layer });
            else if (!current.length && isValidPersonalLayer(bundle.layer))
              store.put({ id: "__personal_layer__", layer: bundle.layer });
            result = { added, conflicts };
          } catch (error) {
            try {
              tx.abort();
            } catch {}
            reject(error);
          }
        };
        request.onerror = () => {
          tx.abort();
          reject(
            request.error ??
              new Error("Не удалось прочитать локальные примеры."),
          );
        };
        tx.oncomplete = () =>
          result
            ? resolve(result)
            : reject(new Error("Импорт личных примеров не завершился."));
        tx.onerror = () =>
          reject(
            tx.error ?? new Error("Не удалось импортировать личные примеры."),
          );
        tx.onabort = () =>
          reject(tx.error ?? new Error("Импорт личных примеров прерван."));
      },
    );
  } finally {
    db.close();
  }
}

export async function resetPersonalExamples(): Promise<void> {
  const db = await openPersonalDb();
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE, "readwrite");
      tx.objectStore(STORE).clear();
      tx.oncomplete = () => resolve();
      tx.onabort = () =>
        reject(
          tx.error ?? new Error("Не удалось сбросить персональные оценки."),
        );
    });
  } finally {
    db.close();
  }
}
