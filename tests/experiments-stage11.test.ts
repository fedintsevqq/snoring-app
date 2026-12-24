import "fake-indexeddb/auto";
import test, { afterEach, beforeEach } from "node:test";
import assert from "node:assert/strict";
import {
  exportExperimentBundle,
  mergeExperimentBundle,
  saveExperiment,
  saveExperimentPreferences,
  type ExperimentDataBundle,
  type PersonalExperiment,
} from "../src/lib/experiments";
import { indexedDB } from "fake-indexeddb";

const DB = "hrapanet-experiments";
const clear = () =>
  new Promise<void>((resolve, reject) => {
    const request = indexedDB.deleteDatabase(DB);
    request.onsuccess = () => resolve();
    request.onerror = () => reject(request.error);
    request.onblocked = () =>
      reject(new Error("Experiment fixture DB is still open"));
  });
beforeEach(clear);
afterEach(clear);
const sample: PersonalExperiment = {
  id: "same-id",
  title: "Наблюдение дома",
  category: "other",
  description: "",
  startDate: "2026-01-01",
  plannedEndDate: "2026-01-14",
  baselineFrom: "2025-12-01",
  baselineThrough: "2025-12-14",
  metric: "snoreShare",
  notes: "",
  status: "planned",
  archived: false,
  createdAt: 1,
  updatedAt: 1,
};

test("experiment restore is add-only and keeps local choices on colliding IDs", async () => {
  await saveExperiment(sample);
  await saveExperimentPreferences({
    remedies: [
      {
        id: "local",
        label: "Местная отметка",
        category: "other",
        favorite: true,
      },
    ],
    lastUsed: [{ id: "local", label: "Местная отметка" }],
  });
  const incoming: ExperimentDataBundle = {
    experiments: [
      { ...sample, title: "Значение из архива" },
      { ...sample, id: "new-id", title: "Импортировано" },
    ],
    preferences: {
      remedies: [
        {
          id: "local",
          label: "Чужое значение",
          category: "other",
          favorite: false,
        },
        {
          id: "incoming",
          label: "Новый вариант",
          category: "pillow",
          favorite: false,
        },
      ],
      lastUsed: [{ id: "incoming", label: "Новый вариант" }],
    },
  };
  await mergeExperimentBundle(incoming);
  const bundle = await exportExperimentBundle();
  assert.equal(
    bundle.experiments.find((item) => item.id === "same-id")?.title,
    "Наблюдение дома",
  );
  assert.equal(
    bundle.experiments.some((item) => item.id === "new-id"),
    true,
  );
  assert.equal(
    bundle.preferences.remedies.find((item) => item.id === "local")?.label,
    "Местная отметка",
  );
  assert.equal(
    bundle.preferences.remedies.some((item) => item.id === "incoming"),
    true,
  );
  assert.deepEqual(bundle.preferences.lastUsed, [
    { id: "local", label: "Местная отметка" },
  ]);
});
