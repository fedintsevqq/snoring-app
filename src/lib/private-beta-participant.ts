/** Shared key only; independent of recordings and encrypted package construction. */
export const PRIVATE_BETA_PSEUDONYM_KEY = "xrapa.private-beta.participant.v1";

/** Called only after the confirmed full-data reset has committed. No new ID is
 * created until a subsequent explicit contribution. Existing packages remain
 * unchanged; same-person re-enrolment requires manual training split review. */
export function resetPrivateBetaParticipantId() {
  // Storage-only Node callers do not have a browser installation identity.
  if (typeof window === "undefined") return;
  try {
    const storage = window.localStorage;
    storage.removeItem(PRIVATE_BETA_PSEUDONYM_KEY);
    if (storage.getItem(PRIVATE_BETA_PSEUDONYM_KEY) !== null)
      throw new Error("Pseudonym retained");
  } catch {
    // IndexedDB has committed; do not claim a complete reset or expose an ID.
    throw new Error(
      "Записи и настройки удалены, но не удалось удалить локальный псевдоним приватной беты. Повторите полную очистку; до этого не отправляйте фрагменты другого участника.",
    );
  }
}
