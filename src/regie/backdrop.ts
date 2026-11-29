// Director mode only: open sea beyond the map edge, so the picture is filled at any camera
// position and zoom. Two parts: the sea next to the map is painted by the terrain layer itself
// (`SEA_MARGIN` hex sizes around the map, see `RendererOptions.seaMargin`); beyond it this layer
// paints the deepest sea color (`seaColor(8, ...)`, exactly what the map's sea turns into far from
// land) on a big rectangle, with the same global swell texture over it, so the swells and the
// colors run on from the map into the far field without a seam.
import { BufferImageSource, Graphics, Matrix, Texture } from 'pixi.js';
import { reliefTexture } from '../render/reliefPaint';
import type { CameraState, Rect, Size } from '../render/camera';
import { seaColor } from '../render/sea';
import { theme } from '../render/theme';

/**
 * How far (in hex sizes) the terrain layer paints sea around the map in director mode. The
 * depth field then reaches this far, so everything beyond it is already the deepest color (the
 * ramp ends about 7.3 hex sizes from land) and the far field below joins it without a seam.
 */
export const SEA_MARGIN = 9;

/** Texels per side of the coarse far-field color texture. */
const FAR_TEXELS = 512;

/** Distance to land (hex sizes) that stands for "deep sea" in the far field. */
const FAR_DEPTH = 8;

/** How much larger than the needed rectangle a repaint covers (around its center). */
const GROWTH = 2;

/** The world rectangle a screen camera sees (screen = world * zoom + (x, y)). */
export function visibleWorldRect(cam: CameraState, viewport: Size): Rect {
  return {
    x: -cam.x / cam.zoom,
    y: -cam.y / cam.zoom,
    width: viewport.width / cam.zoom,
    height: viewport.height / cam.zoom,
  };
}

/** Does `outer` contain `inner` completely? */
export function rectContains(outer: Rect, inner: Rect): boolean {
  return (
    inner.x >= outer.x &&
    inner.y >= outer.y &&
    inner.x + inner.width <= outer.x + outer.width &&
    inner.y + inner.height <= outer.y + outer.height
  );
}

/** The smallest rectangle containing both. */
export function unionRect(a: Rect, b: Rect): Rect {
  const x0 = Math.min(a.x, b.x);
  const y0 = Math.min(a.y, b.y);
  const x1 = Math.max(a.x + a.width, b.x + b.width);
  const y1 = Math.max(a.y + a.height, b.y + b.height);
  return { x: x0, y: y0, width: x1 - x0, height: y1 - y0 };
}

/** `rect` scaled by `factor` around its center. */
export function growRect(rect: Rect, factor: number): Rect {
  const width = rect.width * factor;
  const height = rect.height * factor;
  return {
    x: rect.x + rect.width / 2 - width / 2,
    y: rect.y + rect.height / 2 - height / 2,
    width,
    height,
  };
}

/**
 * The rectangle to paint so that `need` is covered: null when `current` already covers it,
 * else `need` grown generously, joined with `current` (so repaints stay rare).
 */
export function coverRect(current: Rect | null, need: Rect, growth = GROWTH): Rect | null {
  if (current && rectContains(current, need)) return null;
  const grown = growRect(need, growth);
  return current ? unionRect(current, grown) : grown;
}

/**
 * Opaque RGBA pixels (n x n) of the far sea over `rect`: the deepest sea color at every texel
 * center, in the same world space as the map's own sea.
 */
export function farSeaPixels(rect: Rect, n: number, size: number): Uint8Array {
  const px = new Uint8Array(n * n * 4);
  for (let j = 0; j < n; j++) {
    const y = rect.y + ((j + 0.5) * rect.height) / n;
    for (let i = 0; i < n; i++) {
      const x = rect.x + ((i + 0.5) * rect.width) / n;
      const c = seaColor(FAR_DEPTH, x, y, size);
      const o = (j * n + i) * 4;
      px[o] = (c >> 16) & 255;
      px[o + 1] = (c >> 8) & 255;
      px[o + 2] = c & 255;
      px[o + 3] = 255;
    }
  }
  return px;
}

export interface Backdrop {
  /** Add this below the map view in the camera-moved world container. */
  layer: Graphics;
  /** Makes sure the painted rectangle contains `rect` (repaints only when it does not). */
  cover(rect: Rect): void;
}

export function createBackdrop(size: number): Backdrop {
  const layer = new Graphics();
  let painted: Rect | null = null;
  let texture: Texture | null = null;

  const paint = (rect: Rect): void => {
    layer.clear();
    texture?.destroy(true);
    texture = new Texture({
      source: new BufferImageSource({
        resource: farSeaPixels(rect, FAR_TEXELS, size),
        width: FAR_TEXELS,
        height: FAR_TEXELS,
        format: 'rgba8unorm',
        alphaMode: 'premultiplied-alpha',
      }),
    });
    layer.rect(rect.x, rect.y, rect.width, rect.height).fill({
      texture,
      matrix: new Matrix(rect.width / FAR_TEXELS, 0, 0, rect.height / FAR_TEXELS, rect.x, rect.y),
      textureSpace: 'global',
    });
    const k = size / theme.terrainPaint.sea.swellTexels;
    layer.rect(rect.x, rect.y, rect.width, rect.height).fill({
      texture: reliefTexture('swell'),
      matrix: new Matrix(k, 0, 0, k, 0, 0),
      textureSpace: 'global',
    });
    painted = rect;
  };

  return {
    layer,
    cover(rect) {
      const next = coverRect(painted, rect);
      if (next) paint(next);
    },
  };
}
