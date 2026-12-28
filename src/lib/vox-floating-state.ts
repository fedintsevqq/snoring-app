export type VoxFloatingBlockers = {
  recording: boolean;
  otherModal: boolean;
  keyboard: boolean;
};

/** The host owns recording, modal and keyboard truth. No inferred voice state. */
export function voxFloatingVisibility(
  blockers: VoxFloatingBlockers,
  open: boolean,
) {
  const hardBlocked = blockers.recording || blockers.otherModal;
  return {
    launcherHidden: hardBlocked || blockers.keyboard,
    canOpen: !hardBlocked && !blockers.keyboard && !open,
    // The assistant's own text field may bring up the keyboard. Do not lose
    // its local draft or conversation just because the viewport shrank.
    mustClose: hardBlocked && open,
  };
}

/** Clamp a visual viewport measurement before using it as a CSS dimension. */
export function voxSheetViewport(
  layoutHeight: number,
  visualHeight: number,
  visualTop: number,
): { height: number; top: number } | null {
  if (
    ![layoutHeight, visualHeight, visualTop].every(Number.isFinite) ||
    layoutHeight < 1 ||
    visualHeight < 1
  )
    return null;
  const height = Math.min(layoutHeight, visualHeight);
  return {
    height,
    top: Math.max(0, Math.min(visualTop, layoutHeight - height)),
  };
}
