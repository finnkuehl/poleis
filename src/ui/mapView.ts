// Decides whether the camera has to move to show a hex (pure, so it can be tested).

export interface Rect {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

/**
 * Does the camera have to move for the hex centered at `pos` (screen pixels)? True when it is
 * outside `free` (the map area between the bars, shrunk by `margin`) or closer than `margin`
 * to a blocker (e.g. the open panel card).
 */
export function needsCentering(
  pos: { x: number; y: number },
  free: Rect,
  blockers: readonly Rect[],
  margin: number,
): boolean {
  if (
    pos.x < free.left + margin ||
    pos.x > free.right - margin ||
    pos.y < free.top + margin ||
    pos.y > free.bottom - margin
  ) {
    return true;
  }
  return blockers.some(
    (r) =>
      pos.x > r.left - margin &&
      pos.x < r.right + margin &&
      pos.y > r.top - margin &&
      pos.y < r.bottom + margin,
  );
}
