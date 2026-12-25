// Overlay of the "moment" format: tile fills and rings drawn above the map view.
import { Container, Graphics } from 'pixi.js';
import { hexCorners, hexToPixel, type Hex } from '../core/hex';
import type { StageFrame } from './moment';

export interface Overlay {
  layer: Container;
  draw(frame: Pick<StageFrame, 'rings' | 'fills'> | null): void;
}

/** Look of the staging overlay. */
const OVERLAY = {
  /** Dark rim under a ring so it reads on any terrain. */
  rimColor: 0x1c1410,
  rimWidth: 7,
  /** Rim alpha as a share of the ring alpha. */
  rimAlpha: 0.55,
  /** Width of the colored ring line. */
  ringWidth: 4,
  /** Ring hexagon size relative to the tile, so neighbouring rings do not overlap. */
  ringInset: 0.94,
};

/** Corners of the tile's hexagon; `scale` shrinks the hexagon around the tile center. */
function flat(hex: Hex, size: number, scale = 1): number[] {
  return hexCorners(hexToPixel(hex, size), size * scale).flatMap((p) => [p.x, p.y]);
}

export function createOverlay(size: number): Overlay {
  const layer = new Container();
  const g = new Graphics();
  layer.addChild(g);

  return {
    layer,
    draw(frame) {
      g.clear();
      if (!frame) return;
      for (const fill of frame.fills) {
        if (fill.alpha <= 0) continue;
        for (const tile of fill.tiles) {
          g.poly(flat(tile, size)).fill({ color: fill.color, alpha: fill.alpha });
        }
      }
      for (const ring of frame.rings) {
        if (ring.alpha <= 0) continue;
        const points = flat(ring.hex, size, OVERLAY.ringInset);
        g.poly(points).stroke({
          color: OVERLAY.rimColor,
          width: OVERLAY.rimWidth,
          alpha: OVERLAY.rimAlpha * ring.alpha,
          join: 'round',
        });
        g.poly(points).stroke({
          color: ring.color,
          width: OVERLAY.ringWidth,
          alpha: ring.alpha,
          join: 'round',
        });
      }
    },
  };
}
