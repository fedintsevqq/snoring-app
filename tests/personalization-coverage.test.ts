import assert from "node:assert/strict";
import { test } from "node:test";
import { IDBFactory } from "fake-indexeddb";
import {
  applyPersonalLayer,
  getPersonalExamples,
  getPersonalLayer,
  isValidPersonalEmbedding,
  PERSONAL_EMBEDDING_DIMENSIONS as D,
  resetPersonalExamples,
  savePersonalExample,
  trainPersonalLayer,
  type PersonalExample,
  type PersonalLayer,
} from "../src/lib/personalization";

const vector = (value = 0) => Array<number>(D).fill(value);
const row = (i: number, positive = i % 2 === 0): PersonalExample => ({
  id: "synthetic-" + i,
  recordingId: "night-" + (i % 3),
  createdAt: i,
  label: positive ? "sounds_like_snore" : "other_sound",
  score: 0.6,
  embedding: vector(positive ? 1 : -1),
});
const rows = () => [0, 1, 2, 3].map((i) => row(i));
const layer = (): PersonalLayer => ({
  version: 1,
  dimensions: D,
  featureMean: vector(),
  featureScale: vector(1),
  weights: vector(),
  bias: 0,
  examples: 4,
  regularization: 1,
});

const withDb = async (value: unknown, run: () => Promise<void>) => {
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, "indexedDB");
  Object.defineProperty(globalThis, "indexedDB", { configurable: true, value });
  try {
    await run();
  } finally {
    if (descriptor) Object.defineProperty(globalThis, "indexedDB", descriptor);
    else Reflect.deleteProperty(globalThis, "indexedDB");
  }
};

test("synthetic training retains residual norm bound and does not mutate examples", () => {
  const input = rows();
  const copy = structuredClone(input);
  const trained = trainPersonalLayer(input, {
    learningRate: 0.1,
    regularization: 0.1,
    epochs: 1,
  })!;
  assert.deepEqual(input, copy);
  assert.ok(Math.abs(Math.hypot(...trained.weights) - 0.25) < 1e-10);
  assert.ok(Math.abs(trained.bias) <= 0.5);
  assert.ok(
    applyPersonalLayer(0.6, vector(1), trained) >
      applyPersonalLayer(0.6, vector(-1), trained),
  );
  assert.equal(applyPersonalLayer(0.6, vector(1), null), 0.6);
  assert.equal(trained.recordingCount, 3);
  assert.ok(trained.threshold! >= 0.45 && trained.threshold! <= 0.8);
});

test("constant embeddings use variance floor, tie thresholds choose closest to 0.6", () => {
  const trained = trainPersonalLayer(
    rows().map((item) => ({ ...item, embedding: vector(4) })),
    { epochs: 2 },
  )!;
  assert.ok(trained.featureScale.every((scale) => scale === 0.001));
  assert.ok(trained.weights.every((weight) => weight === 0));
  assert.ok(Math.abs(trained.threshold! - 0.6) < 1e-12);
});

for (const options of [
  { learningRate: 0 },
  { learningRate: 0.101 },
  { regularization: 0.09 },
  { regularization: 20.1 },
  { epochs: 0 },
  { epochs: 1.5 },
  { epochs: 2001 },
  { epochs: NaN },
]) {
  test("invalid training options: " + Object.entries(options).join("="), () => {
    assert.throws(
      () => trainPersonalLayer(rows(), options),
      /вне безопасных границ/,
    );
  });
}

for (const score of [-0.01, 1.01, NaN, Infinity]) {
  test("invalid factory score " + score + " rejected", () =>
    assert.throws(
      () => applyPersonalLayer(score, vector(), null),
      /заводская оценка/,
    ),
  );
}
for (const value of [NaN, Infinity, -Infinity, 1e6]) {
  test("malformed training embedding value " + value + " rejected", () => {
    const bad = vector();
    bad[0] = value;
    assert.equal(isValidPersonalEmbedding(bad), false);
    assert.equal(
      trainPersonalLayer([
        row(0),
        row(1),
        row(2),
        { ...row(3), embedding: bad },
      ]),
      null,
    );
  });
}
test("wrong inference dimension and nonfinite inference coordinate rejected", () => {
  assert.throws(
    () => applyPersonalLayer(0.6, vector().slice(1), layer()),
    /неверный формат/,
  );
  const bad = vector();
  bad[D - 1] = NaN;
  assert.throws(
    () => applyPersonalLayer(0.6, bad, layer()),
    /некорректные данные/,
  );
});
test("valid Float32Array inference and bounded extremes", () => {
  const valid = layer();
  valid.weights[0] = 0.25;
  const values = Float32Array.from(vector(999999));
  const high = applyPersonalLayer(1, values, valid);
  const low = applyPersonalLayer(0, Float32Array.from(vector(-999999)), valid);
  assert.ok(high < 1 && high > 0.999);
  assert.ok(low > 0 && low < 0.001);
});

const badLayers: [string, Partial<PersonalLayer>][] = [
  ["version", { version: 2 as 1 }],
  ["dimensions", { dimensions: 768 as 1024 }],
  ["bias", { bias: 0.51 }],
  ["examples", { examples: 101 }],
  ["too few examples", { examples: 3 }],
  ["regularization", { regularization: 0 }],
  ["recordingCount", { recordingCount: 0 }],
  ["threshold", { threshold: 0.81 }],
  ["weights", { weights: [] }],
  ["featureMean", { featureMean: vector(Infinity) }],
  ["featureScale", { featureScale: vector(0) }],
];
for (const [label, patch] of badLayers) {
  test("corrupt layer " + label + " rejected", () =>
    assert.throws(
      () => applyPersonalLayer(0.6, vector(), { ...layer(), ...patch }),
      /неверный формат/,
    ),
  );
}

const invalidExamples: [string, Partial<PersonalExample>][] = [
  ["empty id", { id: "" }],
  ["oversized id", { id: "x".repeat(257) }],
  ["empty recordingId", { recordingId: "" }],
  ["oversized recordingId", { recordingId: "x".repeat(129) }],
  ["invalid timestamp", { createdAt: Infinity }],
  ["invalid embedding", { embedding: [] }],
  ["invalid score", { score: NaN }],
  ["low score", { score: 0.449 }],
  ["high score", { score: 0.801 }],
];
for (const [label, patch] of invalidExamples) {
  test(
    "invalid persisted example " + label + " rejected before database access",
    async () => {
      await withDb(undefined, async () => {
        await assert.rejects(
          savePersonalExample({ ...row(0), ...patch }),
          /пограничные окна/,
        );
      });
    },
  );
}
test("unreviewed example rejected before database access", async () => {
  await withDb(undefined, () =>
    assert.rejects(
      savePersonalExample({
        ...row(0),
        label: "unknown" as PersonalExample["label"],
      }),
      /явная пользовательская метка/,
    ),
  );
});
test("all database APIs reject clearly without IndexedDB", async () => {
  await withDb(undefined, async () => {
    for (const action of [
      getPersonalExamples,
      getPersonalLayer,
      resetPersonalExamples,
      () => savePersonalExample(row(0)),
    ]) {
      await assert.rejects(action(), /хранилище недоступно/);
    }
  });
});

// Minimal asynchronous IDB double tests request/transaction errors without touching a disk.
type Callbacks = {
  onerror?: () => void;
  onsuccess?: () => void;
  onblocked?: () => void;
  onupgradeneeded?: () => void;
  oncomplete?: () => void;
  onabort?: () => void;
  error?: Error;
  result?: unknown;
};

const dbDouble = (
  scenario:
    | "open-error"
    | "blocked"
    | "read-error"
    | "abort"
    | "corrupt-result"
    | "complete-without-read",
  error?: Error,
) => {
  let closed = 0;
  let aborted = 0;
  const request: Callbacks = { error, result: null };
  const transaction: Callbacks & {
    abort: () => void;
    objectStore: () => unknown;
  } = {
    error,
    abort: () => {
      aborted++;
      transaction.onabort?.();
    },
    objectStore: () => ({
      get: read,
      getAll: read,
      put: () => {},
      delete: () => {},
      clear: () => {},
    }),
  };
  function read() {
    queueMicrotask(() => {
      if (scenario === "read-error") request.onerror?.();
      else if (scenario === "corrupt-result") request.onsuccess?.();
    });
    return request;
  }
  return {
    closed: () => closed,
    aborted: () => aborted,
    factory: {
      open() {
        const open: Callbacks = {
          error,
          result: {
            close: () => {
              closed++;
            },
            transaction: () => {
              if (scenario === "abort")
                queueMicrotask(() => transaction.onabort?.());
              if (scenario === "complete-without-read")
                queueMicrotask(() => transaction.oncomplete?.());
              return transaction;
            },
          },
        };
        queueMicrotask(() => {
          if (scenario === "open-error") open.onerror?.();
          else if (scenario === "blocked") open.onblocked?.();
          else open.onsuccess?.();
        });
        return open;
      },
    },
  };
};

test("database open error surfaced, null error uses localized fallback", async () => {
  for (const error of [new Error("synthetic-open"), undefined]) {
    const db = dbDouble("open-error", error);
    await withDb(db.factory, () =>
      assert.rejects(
        getPersonalExamples(),
        error ?? /открыть локальные примеры/,
      ),
    );
    assert.equal(db.closed(), 0);
  }
});
test("blocked schema upgrade gives recovery message", async () => {
  const db = dbDouble("blocked");
  await withDb(db.factory, () =>
    assert.rejects(getPersonalLayer(), /Закройте другие вкладки/),
  );
});
for (const [name, action, fallback] of [
  ["examples", getPersonalExamples, /прочитать личные оценки/],
  ["layer", getPersonalLayer, /прочитать персональный слой/],
  ["save", () => savePersonalExample(row(0)), /сохранить личную оценку/],
] as const) {
  for (const error of [new Error("synthetic-request"), undefined]) {
    test(
      name +
        " request failure " +
        (error ? "original" : "fallback") +
        " closes database",
      async () => {
        const db = dbDouble("read-error", error);
        await withDb(db.factory, () =>
          assert.rejects(action() as Promise<unknown>, error ?? fallback),
        );
        assert.equal(db.closed(), 1);
      },
    );
  }
}
for (const [name, action, fallback] of [
  ["save", () => savePersonalExample(row(0)), /сохранить локальные примеры/],
  ["reset", resetPersonalExamples, /сбросить персональные оценки/],
] as const) {
  for (const error of [new Error("synthetic-abort"), undefined]) {
    test(
      name + " abort " + (error ? "original" : "fallback") + " closes database",
      async () => {
        const db = dbDouble("abort", error);
        await withDb(db.factory, () =>
          assert.rejects(action() as Promise<unknown>, error ?? fallback),
        );
        assert.equal(db.closed(), 1);
      },
    );
  }
}
test("save refuses incomplete transaction acknowledgment", async () => {
  const db = dbDouble("complete-without-read");
  await withDb(db.factory, () =>
    assert.rejects(savePersonalExample(row(0)), /сохранить локальные примеры/),
  );
  assert.equal(db.closed(), 1);
});
test("corrupt save result aborts transaction and closes database", async () => {
  const db = dbDouble("corrupt-result");
  await withDb(db.factory, () => assert.rejects(savePersonalExample(row(0))));
  assert.equal(db.aborted(), 1);
  assert.equal(db.closed(), 1);
});

test("local persistence retains latest 100, excludes layer and malformed rows, re-review replaces, reset removes all", async () => {
  const factory = new IDBFactory();
  await withDb(factory, async () => {
    await resetPersonalExamples();
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = factory.open("hrapanet-personalization", 1);
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction("reviewed-embeddings", "readwrite");
      const store = tx.objectStore("reviewed-embeddings");
      for (let i = 0; i < 100; i++) store.put(row(i));
      store.put({ id: "corrupt", embedding: [] });
      store.put({ id: "__personal_layer__", layer: { version: 99 } });
      tx.oncomplete = () => resolve();
      tx.onabort = () => reject(tx.error);
    });
    db.close();
    assert.equal(await getPersonalLayer(), null);
    assert.equal((await getPersonalExamples()).length, 100);
    const newest = row(100);
    const trained = await savePersonalExample(newest);
    assert.ok(trained);
    newest.embedding[0] = 77;
    const saved = await getPersonalExamples();
    assert.equal(saved.length, 100);
    assert.ok(!saved.some((item) => item.id === row(0).id));
    assert.equal(saved.find((item) => item.id === newest.id)?.embedding[0], 1);
    assert.deepEqual(await getPersonalLayer(), trained);
    await savePersonalExample({ ...row(100), label: "other_sound" });
    assert.equal((await getPersonalExamples()).length, 100);
    assert.equal(
      (await getPersonalExamples()).find((item) => item.id === newest.id)
        ?.label,
      "other_sound",
    );
    await resetPersonalExamples();
    assert.deepEqual(await getPersonalExamples(), []);
    assert.equal(await getPersonalLayer(), null);
  });
});

test("reserved layer ID rejected before opening IndexedDB", async () => {
  await withDb(undefined, () =>
    assert.rejects(
      savePersonalExample({ ...row(0), id: "__personal_layer__" }),
      /зарезервирован/,
    ),
  );
});

test("personal example persistence allows only six reviewed DTO fields", async () => {
  const factory = new IDBFactory();
  await withDb(factory, async () => {
    const input = {
      ...row(0),
      extraSyntheticAudio: "synthetic-only",
      metadata: { arbitrary: "synthetic-only" },
    };
    await savePersonalExample(input);
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = factory.open("hrapanet-personalization", 1);
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    try {
      const raw = await new Promise<unknown>((resolve, reject) => {
        const request = db
          .transaction("reviewed-embeddings", "readonly")
          .objectStore("reviewed-embeddings")
          .get(input.id);
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
      assert.deepEqual(raw, row(0));
      assert.deepEqual(await getPersonalExamples(), [row(0)]);
    } finally {
      db.close();
    }
  });
});

for (const singleNight of [true, false]) {
  test(
    "trainer explicitly rejects 101 valid examples " +
      (singleNight ? "one night" : "multiple nights"),
    () => {
      const input = Array.from({ length: 101 }, (_, i) =>
        singleNight ? { ...row(i), recordingId: "night" } : row(i),
      );
      assert.throws(
        () => trainPersonalLayer(input, { epochs: 1 }),
        /не более 100/,
      );
    },
  );
}
test("training limit accepts 100 valid examples and ignores invalid examples", () => {
  const input = Array.from({ length: 100 }, (_, i) => row(i));
  input.push({ ...row(100), score: 0.1 });
  assert.equal(trainPersonalLayer(input, { epochs: 1 })?.examples, 100);
});
