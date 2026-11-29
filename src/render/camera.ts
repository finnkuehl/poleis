import type { Container } from 'pixi.js';
import { cameraConfig } from './config';

/** world.position = (x, y), world.scale = zoom; screen = world * zoom + (x, y) */
export interface CameraState {
  x: number;
  y: number;
  zoom: number;
}
/** Rectangle in world coordinates (pixels at zoom 1) */
export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}
/** Viewport in CSS pixels */
export interface Size {
  width: number;
  height: number;
}
export interface ZoomLimits {
  min: number;
  max: number;
}

export function screenToWorld(cam: CameraState, sx: number, sy: number): { x: number; y: number } {
  return { x: (sx - cam.x) / cam.zoom, y: (sy - cam.y) / cam.zoom };
}

export function worldToScreen(cam: CameraState, wx: number, wy: number): { x: number; y: number } {
  return { x: wx * cam.zoom + cam.x, y: wy * cam.zoom + cam.y };
}

export function zoomLimits(world: Rect, viewport: Size, hexSize: number): ZoomLimits {
  const fit = Math.min(viewport.width / world.width, viewport.height / world.height);
  const min = cameraConfig.minZoomFitFactor * fit;
  const max = Math.max(cameraConfig.maxHexScreenRadiusPx / hexSize, min);
  return { min, max };
}

/** Zooms so that the world point under (sx, sy) stays at the same screen position. */
export function zoomAt(cam: CameraState, sx: number, sy: number, newZoom: number): CameraState {
  const w = screenToWorld(cam, sx, sy);
  return { x: sx - w.x * newZoom, y: sy - w.y * newZoom, zoom: newZoom };
}

/** Clamps one axis: center a small map, let a large one go at most panMarginPx past the edge. */
function clampAxis(
  pos: number,
  worldStart: number,
  worldLen: number,
  zoom: number,
  view: number,
): number {
  const mapLen = worldLen * zoom;
  const offset = worldStart * zoom;
  if (mapLen <= view) return (view - mapLen) / 2 - offset;
  const margin = cameraConfig.panMarginPx;
  const lo = view - margin - mapLen - offset;
  const hi = margin - offset;
  return Math.min(hi, Math.max(lo, pos));
}

export function clampCamera(
  cam: CameraState,
  world: Rect,
  viewport: Size,
  limits: ZoomLimits,
): CameraState {
  const zoom = Math.min(limits.max, Math.max(limits.min, cam.zoom));
  let c = cam;
  if (zoom !== cam.zoom) c = zoomAt(cam, viewport.width / 2, viewport.height / 2, zoom);
  return {
    zoom,
    x: clampAxis(c.x, world.x, world.width, zoom, viewport.width),
    y: clampAxis(c.y, world.y, world.height, zoom, viewport.height),
  };
}

/** Start view: minimum zoom, map centered. */
export function fitCamera(world: Rect, viewport: Size, limits: ZoomLimits): CameraState {
  return clampCamera({ x: 0, y: 0, zoom: limits.min }, world, viewport, limits);
}

/** Camera that shows world point (wx, wy) in the viewport center; the zoom is clamped first. */
export function centeredCamera(
  wx: number,
  wy: number,
  zoom: number,
  viewport: Size,
  limits: ZoomLimits,
): CameraState {
  const z = Math.min(limits.max, Math.max(limits.min, zoom));
  return { zoom: z, x: viewport.width / 2 - wx * z, y: viewport.height / 2 - wy * z };
}

/** Screen rectangle in CSS pixels. */
export interface ScreenRect {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

/**
 * Camera that shows all `points` (world coordinates, e.g. hex centers) inside `free` (the part of
 * the screen not covered by bars and panels). Returns null when they are all in view already.
 *
 * - Only moves: the zoom stays unless the points do not fit, then it zooms out (never in).
 * - The zoom never goes below `limits.min`. If the points still do not fit at that zoom, the view
 *   shows those nearest to `anchors` (e.g. the player's cities) that fit.
 * - `radius` (world pixels) is the size of one point (the hex radius) and `margin` (screen
 *   pixels) the gap kept to the edges of `free`.
 */
export function fitPointsCamera(
  cam: CameraState,
  points: readonly { x: number; y: number }[],
  free: ScreenRect,
  limits: ZoomLimits,
  anchors: readonly { x: number; y: number }[],
  radius: number,
  margin: number,
): CameraState | null {
  if (points.length === 0) return null;
  const freeW = Math.max(1, free.right - free.left - 2 * margin);
  const freeH = Math.max(1, free.bottom - free.top - 2 * margin);
  const visible = (p: { x: number; y: number }): boolean => {
    const s = worldToScreen(cam, p.x, p.y);
    const r = radius * cam.zoom;
    return (
      s.x - r >= free.left + margin &&
      s.x + r <= free.right - margin &&
      s.y - r >= free.top + margin &&
      s.y + r <= free.bottom - margin
    );
  };
  if (points.every(visible)) return null;

  const boundsOf = (pts: readonly { x: number; y: number }[]): Rect => {
    const xs = pts.map((p) => p.x);
    const ys = pts.map((p) => p.y);
    const x = Math.min(...xs) - radius;
    const y = Math.min(...ys) - radius;
    return { x, y, width: Math.max(...xs) + radius - x, height: Math.max(...ys) + radius - y };
  };
  const fitZoom = (b: Rect): number => Math.min(freeW / b.width, freeH / b.height);

  let bounds = boundsOf(points);
  // Never zoom in; zoom out as far as needed, but not past the limit.
  let zoom = Math.max(limits.min, Math.min(cam.zoom, limits.max, fitZoom(bounds)));
  if (fitZoom(bounds) < zoom) {
    // Does not fit even at the limit: stay at the limit and take the points nearest to a city,
    // as many as fit.
    zoom = limits.min;
    const dist = (p: { x: number; y: number }): number =>
      anchors.length === 0 ? 0 : Math.min(...anchors.map((a) => Math.hypot(a.x - p.x, a.y - p.y)));
    const sorted = [...points].sort((a, b) => dist(a) - dist(b));
    let shown = [sorted[0] as { x: number; y: number }];
    for (const p of sorted.slice(1)) {
      if (fitZoom(boundsOf([...shown, p])) < zoom) break;
      shown = [...shown, p];
    }
    bounds = boundsOf(shown);
  }
  const cx = bounds.x + bounds.width / 2;
  const cy = bounds.y + bounds.height / 2;
  return {
    zoom,
    x: (free.left + free.right) / 2 - cx * zoom,
    y: (free.top + free.bottom) / 2 - cy * zoom,
  };
}

export interface CameraOptions {
  /** World bounds of the map */
  world: Rect;
  /** Hex radius in world pixels (for the zoom limit) */
  hexSize: number;
  /** Tap/click at a screen position (relative to the canvas corner) */
  onTap: (sx: number, sy: number) => void;
  /**
   * Called once when a single pointer crosses the tap threshold, with the PRESS position.
   * Return true to take over the gesture (no panning); then onDragMove/onDragEnd follow.
   */
  onDragStart?: (sx: number, sy: number) => boolean;
  onDragMove?: (sx: number, sy: number) => void;
  onDragEnd?: (sx: number, sy: number) => void;
  /** A taken-over drag was aborted (second finger or pointercancel). */
  onDragCancel?: () => void;
}

interface PointerInfo {
  x: number;
  y: number;
}

/** Controls the camera via pointer events (mouse, touch, pen) and mouse wheel. */
export class CameraController {
  private readonly canvas: HTMLCanvasElement;
  private readonly target: Container;
  private readonly options: CameraOptions;
  private viewport: Size;
  private limits: ZoomLimits;
  private cam: CameraState;

  private readonly pointers = new Map<number, PointerInfo>();
  /** Start position of the single finger (for the tap threshold) */
  private startX = 0;
  private startY = 0;
  private lastX = 0;
  private lastY = 0;
  private dragging = false;
  /** The gesture was taken over by onDragStart (e.g. dragging a unit) */
  private taken = false;
  /** Two fingers were involved in this gesture: no longer a tap */
  private multiTouch = false;
  private pinchDist = 0;
  private pinchMidX = 0;
  private pinchMidY = 0;

  constructor(canvas: HTMLCanvasElement, target: Container, options: CameraOptions) {
    this.canvas = canvas;
    this.target = target;
    this.options = options;
    const rect = canvas.getBoundingClientRect();
    this.viewport = { width: rect.width, height: rect.height };
    this.limits = zoomLimits(options.world, this.viewport, options.hexSize);
    this.cam = fitCamera(options.world, this.viewport, this.limits);
    this.apply();

    canvas.addEventListener('pointerdown', this.onPointerDown);
    canvas.addEventListener('pointermove', this.onPointerMove);
    canvas.addEventListener('pointerup', this.onPointerUp);
    canvas.addEventListener('pointercancel', this.onPointerCancel);
    canvas.addEventListener('wheel', this.onWheel, { passive: false });
    canvas.addEventListener('contextmenu', this.onContextMenu);
  }

  get state(): CameraState {
    return { ...this.cam };
  }

  setViewport(size: Size): void {
    this.viewport = { ...size };
    this.limits = zoomLimits(this.options.world, this.viewport, this.options.hexSize);
    this.set(this.cam);
  }

  fit(): void {
    this.cam = fitCamera(this.options.world, this.viewport, this.limits);
    this.apply();
  }

  /** Centers the view on a world point at the given zoom (clamped like everything else). */
  centerOn(worldX: number, worldY: number, zoom: number): void {
    this.set(centeredCamera(worldX, worldY, zoom, this.viewport, this.limits));
  }

  /**
   * Moves (and if needed zooms out) so that all `points` (world coordinates) are inside `free`
   * (screen rectangle); does nothing when they are in view already. See `fitPointsCamera`.
   */
  fitPoints(
    points: readonly { x: number; y: number }[],
    free: ScreenRect,
    anchors: readonly { x: number; y: number }[],
  ): void {
    const target = fitPointsCamera(
      this.cam,
      points,
      free,
      this.limits,
      anchors,
      this.options.hexSize,
      cameraConfig.fitMarginPx,
    );
    if (!target) return;
    const c = screenToWorld(target, this.viewport.width / 2, this.viewport.height / 2);
    this.set(centeredCamera(c.x, c.y, target.zoom, this.viewport, this.limits));
  }

  /** Sets the camera exactly as given (no limits); for the director mode. */
  setUnclamped(cam: CameraState): void {
    this.cam = { ...cam };
    this.apply();
  }

  destroy(): void {
    const c = this.canvas;
    c.removeEventListener('pointerdown', this.onPointerDown);
    c.removeEventListener('pointermove', this.onPointerMove);
    c.removeEventListener('pointerup', this.onPointerUp);
    c.removeEventListener('pointercancel', this.onPointerCancel);
    c.removeEventListener('wheel', this.onWheel);
    c.removeEventListener('contextmenu', this.onContextMenu);
    this.pointers.clear();
  }

  /** Clamps the target zoom so that zoomAt does not shift the view at the limit. */
  private clampZoom(zoom: number): number {
    return Math.min(this.limits.max, Math.max(this.limits.min, zoom));
  }

  private set(cam: CameraState): void {
    this.cam = clampCamera(cam, this.options.world, this.viewport, this.limits);
    this.apply();
  }

  private apply(): void {
    this.target.position.set(this.cam.x, this.cam.y);
    this.target.scale.set(this.cam.zoom);
  }

  /** Pointer position in canvas coordinates (CSS pixels) */
  private local(e: PointerEvent | WheelEvent): PointerInfo {
    const r = this.canvas.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  }

  private readPinch(): { dist: number; midX: number; midY: number } {
    const [a, b] = [...this.pointers.values()];
    return {
      dist: Math.hypot(a.x - b.x, a.y - b.y),
      midX: (a.x + b.x) / 2,
      midY: (a.y + b.y) / 2,
    };
  }

  /** Resets the start point of the (only) remaining finger so nothing jumps. */
  private resetSingle(): void {
    const p = [...this.pointers.values()][0];
    this.startX = this.lastX = p.x;
    this.startY = this.lastY = p.y;
  }

  private readonly onPointerDown = (e: PointerEvent): void => {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    const p = this.local(e);
    this.pointers.set(e.pointerId, p);
    try {
      this.canvas.setPointerCapture(e.pointerId);
    } catch {
      // Pointer may already be gone - not critical
    }
    if (this.pointers.size === 1) {
      this.multiTouch = false;
      this.dragging = false;
      this.taken = false;
      this.resetSingle();
    } else if (this.pointers.size === 2) {
      this.cancelTaken();
      this.multiTouch = true;
      const pinch = this.readPinch();
      this.pinchDist = pinch.dist;
      this.pinchMidX = pinch.midX;
      this.pinchMidY = pinch.midY;
    }
  };

  private readonly onPointerMove = (e: PointerEvent): void => {
    if (!this.pointers.has(e.pointerId)) return;
    const p = this.local(e);
    this.pointers.set(e.pointerId, p);

    if (this.pointers.size === 1) {
      if (!this.dragging) {
        const moved = Math.hypot(p.x - this.startX, p.y - this.startY);
        if (moved <= cameraConfig.tapThresholdPx) return;
        this.dragging = true;
        if (
          !this.multiTouch &&
          this.options.onDragStart &&
          this.options.onDragStart(this.startX, this.startY)
        ) {
          this.taken = true;
        }
      }
      if (this.taken) {
        this.options.onDragMove?.(p.x, p.y);
        this.lastX = p.x;
        this.lastY = p.y;
        return;
      }
      this.set({
        ...this.cam,
        x: this.cam.x + (p.x - this.lastX),
        y: this.cam.y + (p.y - this.lastY),
      });
      this.lastX = p.x;
      this.lastY = p.y;
    } else if (this.pointers.size === 2) {
      const pinch = this.readPinch();
      let cam = this.cam;
      if (this.pinchDist > 0 && pinch.dist > 0) {
        const zoom = this.clampZoom(cam.zoom * (pinch.dist / this.pinchDist));
        cam = zoomAt(cam, this.pinchMidX, this.pinchMidY, zoom);
      }
      cam = {
        ...cam,
        x: cam.x + (pinch.midX - this.pinchMidX),
        y: cam.y + (pinch.midY - this.pinchMidY),
      };
      this.pinchDist = pinch.dist;
      this.pinchMidX = pinch.midX;
      this.pinchMidY = pinch.midY;
      this.set(cam);
    }
  };

  private cancelTaken(): void {
    if (!this.taken) return;
    this.taken = false;
    this.options.onDragCancel?.();
  }

  private release(e: PointerEvent): boolean {
    if (!this.pointers.has(e.pointerId)) return false;
    this.pointers.delete(e.pointerId);
    try {
      this.canvas.releasePointerCapture(e.pointerId);
    } catch {
      // already released - not critical
    }
    if (this.pointers.size === 2) {
      // 3 -> 2 fingers: reset the pinch starting values so nothing jumps
      const pinch = this.readPinch();
      this.pinchDist = pinch.dist;
      this.pinchMidX = pinch.midX;
      this.pinchMidY = pinch.midY;
    } else if (this.pointers.size === 1) {
      // 2 -> 1 finger: the remaining one keeps dragging, without a jump
      this.dragging = true;
      this.resetSingle();
    }
    return true;
  }

  private readonly onPointerUp = (e: PointerEvent): void => {
    const p = this.local(e);
    const wasSingle = this.pointers.size === 1;
    const wasTaken = this.taken && wasSingle && this.pointers.has(e.pointerId);
    if (!this.release(e)) return;
    if (wasTaken) {
      this.taken = false;
      this.options.onDragEnd?.(p.x, p.y);
    }
    if (wasSingle && !this.multiTouch && !this.dragging) {
      this.options.onTap(p.x, p.y);
    }
    if (this.pointers.size === 0) {
      this.dragging = false;
      this.multiTouch = false;
    }
  };

  private readonly onPointerCancel = (e: PointerEvent): void => {
    if (this.pointers.has(e.pointerId)) this.cancelTaken();
    this.release(e);
    if (this.pointers.size === 0) {
      this.dragging = false;
      this.multiTouch = false;
    }
  };

  private readonly onWheel = (e: WheelEvent): void => {
    e.preventDefault();
    const delta = e.deltaMode === 1 ? e.deltaY * 16 : e.deltaY;
    const p = this.local(e);
    const zoom = this.cam.zoom * Math.exp(-delta * cameraConfig.wheelZoomSpeed);
    this.set(zoomAt(this.cam, p.x, p.y, this.clampZoom(zoom)));
  };

  private readonly onContextMenu = (e: Event): void => {
    e.preventDefault();
  };
}
