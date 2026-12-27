import assert from "node:assert/strict";
import { test } from "node:test";
import {
  reconcileSettingsAfterSave,
  reconcileStartupSnapshot,
  settingsPatchBetween,
} from "../src/lib/settings-sync";
import { DEFAULT_SETTINGS } from "../src/lib/recordings";

test("snore threshold is included in settings patches and survives save reconciliation", () => {
  const baseline = structuredClone(DEFAULT_SETTINGS);
  const submitted = { ...baseline, snoreThreshold: 0.85 };
  assert.deepEqual(settingsPatchBetween(baseline, submitted), {
    snoreThreshold: 0.85,
  });
  const saved = { ...baseline, snoreThreshold: 0.85 };
  const visible = reconcileSettingsAfterSave(
    saved,
    submitted,
    submitted,
    false,
    baseline,
  );
  assert.equal(visible.snoreThreshold, 0.85);
});

test("equivalent normalized alarm arrays do not create a false unsaved-settings patch", () => {
  const persisted = structuredClone(DEFAULT_SETTINGS);
  const visible = structuredClone(DEFAULT_SETTINGS);
  assert.deepEqual(settingsPatchBetween(persisted, visible), {});
});

test("settings edits made while a save is pending remain visible instead of being discarded", () => {
  const baseline = structuredClone(DEFAULT_SETTINGS);
  const submitted = {
    ...baseline,
    bitrate: 32_000,
    profile: { ...baseline.profile, name: "Submitted profile draft" },
  };
  const latestDraft = {
    ...submitted,
    bitrate: 16_000,
    profile: { ...submitted.profile, name: "Newer profile draft" },
    alarm: { ...submitted.alarm, time: "06:45" },
  };
  const savedSettings = {
    ...baseline,
    bitrate: 32_000,
  };

  const visible = reconcileSettingsAfterSave(
    savedSettings,
    submitted,
    latestDraft,
    false,
    baseline,
  );
  assert.equal(visible.bitrate, 16_000);
  assert.equal(visible.profile.name, "Newer profile draft");
  assert.equal(visible.alarm.time, "06:45");
});

test("profile edits made during a profile save remain available as an unsaved draft", () => {
  const baseline = structuredClone(DEFAULT_SETTINGS);
  const submitted = {
    ...baseline,
    profile: { ...baseline.profile, name: "Submitted name" },
  };
  const latestDraft = {
    ...submitted,
    profile: { ...submitted.profile, name: "Edited while saving" },
  };
  const savedSettings = {
    ...baseline,
    profile: submitted.profile,
  };

  const visible = reconcileSettingsAfterSave(
    savedSettings,
    submitted,
    latestDraft,
    true,
    baseline,
  );
  assert.equal(visible.profile.name, "Edited while saving");
});

test("a non-profile save does not roll back a profile change from another tab", () => {
  const baseline = structuredClone(DEFAULT_SETTINGS);
  const submitted = { ...baseline, keepAwake: false };
  const savedSettings = {
    ...submitted,
    profile: { ...baseline.profile, sex: "female" as const },
  };

  const visible = reconcileSettingsAfterSave(
    savedSettings,
    submitted,
    submitted,
    false,
    baseline,
  );
  assert.equal(visible.profile.sex, "female");
});

test("a non-profile save merges newer cross-tab profile fields with a local profile draft", () => {
  const baseline = structuredClone(DEFAULT_SETTINGS);
  const submitted = {
    ...baseline,
    keepAwake: false,
    profile: { ...baseline.profile, name: "Local unsaved name" },
  };
  const latestDraft = submitted;
  const savedSettings = {
    ...baseline,
    keepAwake: false,
    profile: { ...baseline.profile, sex: "female" as const },
  };

  const visible = reconcileSettingsAfterSave(
    savedSettings,
    submitted,
    latestDraft,
    false,
    baseline,
  );
  assert.equal(visible.profile.name, "Local unsaved name");
  assert.equal(visible.profile.sex, "female");
});

test("startup rereads settings when a focus refresh overlaps initialization", async () => {
  let revision = 1;
  let reads = 0;
  const snapshot = await reconcileStartupSnapshot(
    "stale startup value",
    0,
    () => revision,
    async () => {
      reads += 1;
      if (reads === 1) {
        revision = 2;
        return "value read before the latest refresh";
      }
      return "latest stored value";
    },
  );

  assert.equal(snapshot, "latest stored value");
  assert.equal(reads, 2);
});

test("startup keeps its last valid settings snapshot if a reconciliation read fails", async () => {
  const snapshot = await reconcileStartupSnapshot(
    "valid startup value",
    0,
    () => 1,
    async () => {
      throw new Error("temporary storage failure");
    },
  );
  assert.equal(snapshot, "valid startup value");
});

test("first-run profile submission is not mistaken for a concurrent edit", () => {
  const baseline = structuredClone(DEFAULT_SETTINGS);
  const submitted = {
    ...baseline,
    profile: { ...baseline.profile, setupComplete: true, name: "QA profile" },
  };
  const saved = structuredClone(submitted);
  const visible = reconcileSettingsAfterSave(
    saved,
    submitted,
    baseline,
    true,
    baseline,
    baseline,
  );
  assert.equal(visible.profile.setupComplete, true);
  assert.equal(visible.profile.name, "QA profile");
  assert.deepEqual(settingsPatchBetween(saved, visible), {});
});

test("actual concurrent edits survive a programmatic profile or alarm submission", () => {
  const baseline = structuredClone(DEFAULT_SETTINGS);
  const submitted = {
    ...baseline,
    alarm: { ...baseline.alarm, time: "06:45" },
  };
  const latest = { ...baseline, bedroomMode: "partner" as const };
  const visible = reconcileSettingsAfterSave(
    submitted,
    submitted,
    latest,
    false,
    baseline,
    baseline,
  );
  assert.equal(visible.alarm.time, "06:45");
  assert.equal(visible.bedroomMode, "partner");
});

test("explicitly disabling morning check-in persists as a settings patch", () => {
  const baseline = structuredClone(DEFAULT_SETTINGS);
  const disabled = { ...baseline, morningCheckInQuestions: [] };
  assert.deepEqual(settingsPatchBetween(baseline, disabled), {
    morningCheckInQuestions: [],
  });
});
