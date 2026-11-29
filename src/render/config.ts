// Settings for the camera feel (panning, zooming, tapping).
// All values can be adjusted freely; pixels are CSS pixels on the screen.
export const cameraConfig = {
  /** Movement up to this distance counts as a tap, anything beyond as a drag */
  tapThresholdPx: 8,
  /** Maximum zoom: a tile is at most this big (radius in screen pixels) */
  maxHexScreenRadiusPx: 90,
  /** Minimum zoom: the whole map fits in (0.9 = a bit of margin) */
  minZoomFitFactor: 0.9,
  /** How much sea you may pan beyond the map edge */
  panMarginPx: 80,
  /** Mouse wheel sensitivity (larger = faster zooming) */
  wheelZoomSpeed: 0.0015,
  /** After an attack the camera stays on the fight this long before it glides to the next unit */
  attackHoldMs: 1000,
  /**
   * Selecting a unit or tile only moves the camera if the hex is outside the free map area or
   * closer than this to its edge (top bar, bottom bar, open panel, screen edge), in CSS pixels.
   */
  keepVisibleMarginPx: 36,
  /**
   * When a building is chosen to place, the camera moves so that all possible spots fit into the
   * free map area, keeping at least this gap to its edges (CSS pixels). Small, because the free
   * area of a phone in landscape is not big.
   */
  fitMarginPx: 12,
  // After the phone is rotated (or the browser bar shows/hides), the canvas is fitted to the
  // window again after this many ms (some phones report the new size a little late).
  resizeSettleMs: 250,
} as const;

/** Start zoom: a hex has this radius (center to corner) on the screen, in CSS pixels */
export const startHexScreenRadiusPx = 26;

/** Size of the hex tiles: radius from center to corner in world pixels (at zoom 1) */
export const hexSize = 32;
