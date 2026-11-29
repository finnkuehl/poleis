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

/** Screens at most this tall (px), in landscape, are "short landscape" phones. Must match the
 *  `max-height: 500px` media queries in ui.css. */
export const SHORT_SCREEN_MAX_HEIGHT_PX = 500;
/** From this width (px) sheets are a card at the bottom left, not a full-width bottom sheet.
 *  Must match the `min-width: 700px` media queries in ui.css. */
export const WIDE_SCREEN_MIN_WIDTH_PX = 700;
/** Media query for short landscape screens (phones), where sheets are a full-height right panel.
 *  Must match the `(orientation: landscape) and (max-height: 500px)` block in ui.css. */
export const SIDE_PANEL_QUERY = `(orientation: landscape) and (max-height: ${SHORT_SCREEN_MAX_HEIGHT_PX}px)`;

/**
 * Screen point to put a hex on when a full-height panel covers the right part of the screen:
 * the middle of the free map area to the left of the panel (not above it).
 */
export function sidePanelFreeCenter(free: Rect, panel: Rect): { x: number; y: number } {
  return { x: (free.left + panel.left) / 2, y: (free.top + free.bottom) / 2 };
}

/**
 * The part of the map area that no open panel covers. `layout` says where sheets sit: 'side' =
 * full-height panel on the right (short landscape), 'card' = card at the bottom left (wide
 * screens), 'bottom' = sheet along the bottom (portrait).
 */
export function freeAreaBesidePanels(
  free: Rect,
  sheets: readonly Rect[],
  layout: 'side' | 'card' | 'bottom',
): Rect {
  if (sheets.length === 0) return free;
  if (layout === 'side') {
    return { ...free, right: Math.min(free.right, ...sheets.map((r) => r.left)) };
  }
  if (layout === 'card') {
    return { ...free, left: Math.max(free.left, ...sheets.map((r) => r.right)) };
  }
  return { ...free, bottom: Math.min(free.bottom, ...sheets.map((r) => r.top)) };
}
