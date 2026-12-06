// Camera path of the director mode (pure): keyframes -> world position and zoom -> screen camera.
import { hexToPixel, offsetToAxial } from '../core/hex';
import { ownerAt } from '../core/rules/territory';
import { hexAtIndex } from '../core/map';
import type { GameState } from '../core/state';
import { hexSize } from '../render/config';
import { mapWorldBounds } from '../render/bounds';
import type { CameraState, Rect, Size } from '../render/camera';
import type { CameraKeyframe } from './scenario';

/** A keyframe in world pixels. */
export interface ResolvedKeyframe {
  t: number;
  x: number;
  y: number;
  /** Scenario zoom (1.0 = whole map fits the image width). */
  zoom: number | 'fuellend';
}

/** Camera in scenario units: world position of the screen center plus scenario zoom. */
export interface PathCamera {
  x: number;
  y: number;
  zoom: number;
}

/** Largest city (most residents; ties: lowest id) of the state, or null. */
function largestCityPos(state: GameState): { x: number; y: number } | null {
  let best: GameState['cities'][number] | null = null;
  for (const c of state.cities) {
    if (
      best === null ||
      c.residents > best.residents ||
      (c.residents === best.residents && c.id < best.id)
    ) {
      best = c;
    }
  }
  return best ? hexToPixel(best.center, hexSize) : null;
}

/** Center of the bounding box of all owned land tiles (tile centers), or null. */
function landCenter(state: GameState): { x: number; y: number } | null {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (let i = 0; i < state.map.tiles.length; i++) {
    const terrain = state.map.tiles[i];
    if (terrain === 'ocean' || terrain === 'coast') continue;
    const hex = hexAtIndex(state.map, i);
    if (ownerAt(state, hex) < 0) continue;
    const p = hexToPixel(hex, hexSize);
    minX = Math.min(minX, p.x);
    maxX = Math.max(maxX, p.x);
    minY = Math.min(minY, p.y);
    maxY = Math.max(maxY, p.y);
  }
  return minX === Infinity ? null : { x: (minX + maxX) / 2, y: (minY + maxY) / 2 };
}

/**
 * Turns the keyframe targets into world pixels. `state` is the start of the clip,
 * `endState` the state of the last frame (used by "groessteStadt" and "land"). `eventPos`
 * (world pixels) is the place "ereignis"; without it that place is the map center.
 */
export function resolveKeyframes(
  keyframes: readonly CameraKeyframe[],
  state: GameState,
  endState: GameState,
  eventPos?: { x: number; y: number } | null,
): ResolvedKeyframe[] {
  const world = mapWorldBounds(state.map, hexSize);
  const center = { x: world.x + world.width / 2, y: world.y + world.height / 2 };
  const capital = state.buildings.find((b) => b.type === 'cityCenter' && b.owner === 0);
  const capitalPos = capital ? hexToPixel(capital.hex, hexSize) : center;
  const largestPos = largestCityPos(endState) ?? center;
  const landPos = landCenter(endState) ?? center;
  return keyframes.map((k) => {
    let pos = center;
    if (k.target.kind === 'tile') {
      const hex = offsetToAxial({ col: Math.round(k.target.x), row: Math.round(k.target.y) });
      pos = hexToPixel(hex, hexSize);
    } else if (k.target.place === 'hauptstadt') {
      pos = capitalPos;
    } else if (k.target.place === 'groessteStadt') {
      pos = largestPos;
    } else if (k.target.place === 'land') {
      pos = landPos;
    } else if (k.target.place === 'ereignis') {
      pos = eventPos ?? center;
    }
    return { t: k.t, x: pos.x, y: pos.y, zoom: k.zoom };
  });
}

/** Scenario zoom at which the map covers the whole image (1 = map width fills image width). */
export function coverZoom(world: Rect, viewport: Size): number {
  return Math.max(1, (viewport.height * world.width) / (viewport.width * world.height));
}

const ease = (u: number): number => u * u * (3 - 2 * u);

/** Camera at clip position `t` (0 to 1). */
export function cameraAt(
  t: number,
  rawKeyframes: readonly ResolvedKeyframe[],
  fillZoom = 1,
): PathCamera {
  const keyframes = rawKeyframes.map((f) => ({
    ...f,
    zoom: f.zoom === 'fuellend' ? fillZoom : f.zoom,
  }));
  const first = keyframes[0];
  if (t < first.t) return { x: first.x, y: first.y, zoom: first.zoom };
  // Segment [k0, k1] with k0.t <= t < k1.t; of equal t the later keyframe wins from there on
  let idx = 0;
  for (let i = 0; i < keyframes.length; i++) if (keyframes[i].t <= t) idx = i;
  const k0 = keyframes[idx];
  const k1 = keyframes[idx + 1];
  if (k1 === undefined) return { x: k0.x, y: k0.y, zoom: k0.zoom };
  const e = ease((t - k0.t) / (k1.t - k0.t));
  return {
    x: k0.x + (k1.x - k0.x) * e,
    y: k0.y + (k1.y - k0.y) * e,
    zoom: k0.zoom * Math.pow(k1.zoom / k0.zoom, e),
  };
}

/** Scenario camera -> renderer camera. Zoom 1.0 = the map's width fills the viewport width. */
export function toScreenCamera(cam: PathCamera, world: Rect, viewport: Size): CameraState {
  const zoom = (cam.zoom * viewport.width) / world.width;
  return { zoom, x: viewport.width / 2 - cam.x * zoom, y: viewport.height / 2 - cam.y * zoom };
}
