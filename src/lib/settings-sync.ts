import type { AlarmSettings, AppSettings, UserProfile } from "./recordings";

export type AppSettingsPatch = Partial<
  Omit<AppSettings, "profile" | "alarm">
> & {
  profile?: Partial<UserProfile>;
  alarm?: Partial<AlarmSettings>;
};

function structurallyEqual(left: unknown, right: unknown): boolean {
  if (Object.is(left, right)) return true;
  if (Array.isArray(left) || Array.isArray(right))
    return (
      Array.isArray(left) &&
      Array.isArray(right) &&
      left.length === right.length &&
      left.every((value, index) => structurallyEqual(value, right[index]))
    );
  if (
    typeof left !== "object" ||
    left === null ||
    typeof right !== "object" ||
    right === null
  )
    return false;
  const leftRecord = left as Record<string, unknown>;
  const rightRecord = right as Record<string, unknown>;
  const leftKeys = Object.keys(leftRecord).sort();
  const rightKeys = Object.keys(rightRecord).sort();
  return (
    leftKeys.length === rightKeys.length &&
    leftKeys.every(
      (key, index) =>
        key === rightKeys[index] &&
        structurallyEqual(leftRecord[key], rightRecord[key]),
    )
  );
}

export function settingsPatchBetween(
  current: AppSettings,
  next: AppSettings,
): AppSettingsPatch {
  const patch: AppSettingsPatch = {};
  if (current.bedroomMode !== next.bedroomMode)
    patch.bedroomMode = next.bedroomMode;
  if (current.deviceId !== next.deviceId) patch.deviceId = next.deviceId;
  if (current.bitrate !== next.bitrate) patch.bitrate = next.bitrate;
  if (current.keepAwake !== next.keepAwake) patch.keepAwake = next.keepAwake;
  if (current.snoreThreshold !== next.snoreThreshold)
    patch.snoreThreshold = next.snoreThreshold;
  if (
    !structurallyEqual(
      current.morningCheckInQuestions,
      next.morningCheckInQuestions,
    )
  )
    patch.morningCheckInQuestions = next.morningCheckInQuestions;

  const profile = Object.fromEntries(
    Object.entries(next.profile).filter(
      ([key, value]) => current.profile[key as keyof UserProfile] !== value,
    ),
  ) as Partial<UserProfile>;
  if (Object.keys(profile).length) patch.profile = profile;

  const alarm = Object.fromEntries(
    Object.entries(next.alarm).filter(
      ([key, value]) =>
        !structurallyEqual(current.alarm[key as keyof AlarmSettings], value),
    ),
  ) as Partial<AlarmSettings>;
  if (Object.keys(alarm).length) patch.alarm = alarm;
  return patch;
}

export function applySettingsPatch(
  settings: AppSettings,
  patch: AppSettingsPatch,
): AppSettings {
  return {
    ...settings,
    ...patch,
    profile: { ...settings.profile, ...patch.profile },
    alarm: { ...settings.alarm, ...patch.alarm },
  };
}

export function reconcileSettingsAfterSave(
  savedSettings: AppSettings,
  submittedSettings: AppSettings,
  latestDraft: AppSettings,
  includeProfile: boolean,
  persistedBeforeSave: AppSettings,
  draftAtSubmit = submittedSettings,
): AppSettings {
  const editsMadeDuringSave = settingsPatchBetween(draftAtSubmit, latestDraft);
  const visibleSettings = applySettingsPatch(
    savedSettings,
    editsMadeDuringSave,
  );
  if (!includeProfile) {
    const localProfileEdits = settingsPatchBetween(
      persistedBeforeSave,
      latestDraft,
    ).profile;
    visibleSettings.profile = {
      ...savedSettings.profile,
      ...localProfileEdits,
    };
  }
  return visibleSettings;
}

export async function reconcileStartupSnapshot<T>(
  initialSnapshot: T,
  initialRevision: number,
  getCurrentRevision: () => number,
  readCurrentSnapshot: () => Promise<T>,
): Promise<T> {
  let snapshot = initialSnapshot;
  let revision = initialRevision;
  while (revision !== getCurrentRevision()) {
    const revisionBeingRead = getCurrentRevision();
    try {
      snapshot = await readCurrentSnapshot();
    } catch {
      // Preserve the last usable snapshot if storage is temporarily unavailable.
    }
    revision = revisionBeingRead;
  }
  return snapshot;
}
