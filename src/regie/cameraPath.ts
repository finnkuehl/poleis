// Camera path of the director mode (pure): keyframes -> world position and zoom -> screen camera.
import { hexToPixel, offsetToAxial } from '../core/hex';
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
  zoom: number;
}

/** Camera in scenario units: world position of the screen center plus scenario zoom. */
export interface PathCamera {
  x: number;
  y: number;
  zoom: number;
}

/** Turns the keyframe targets into world pixels, using the state at the start of the clip. */
export function resolveKeyframes(
  keyframes: readonly CameraKeyframe[],
  state: GameState,
): ResolvedKeyframe[] {
  const world = mapWorldBounds(state.map, hexSize);
  const center = { x: world.x + world.width / 2, y: world.y + world.height / 2 };
  const capital = state.buildings.find((b) => b.type === 'cityCenter' && b.owner === 0);
  const capitalPos = capital ? hexToPixel(capital.hex, hexSize) : center;
  return keyframes.map((k) => {
    let pos = center;
    if (k.target.kind === 'tile') {
      const hex = offsetToAxial({ col: Math.round(k.target.x), row: Math.round(k.target.y) });
      pos = hexToPixel(hex, hexSize);
    } else if (k.target.place === 'hauptstadt') {
      pos = capitalPos;
    }
    return { t: k.t, x: pos.x, y: pos.y, zoom: k.zoom };
  });
}

const ease = (u: number): number => u * u * (3 - 2 * u);

/** Camera at clip position `t` (0 to 1). */
export function cameraAt(t: number, keyframes: readonly ResolvedKeyframe[]): PathCamera {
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
