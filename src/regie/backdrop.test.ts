import { describe, expect, it } from 'vitest';
import { seaColor } from '../render/sea';
import {
  coverRect,
  farSeaPixels,
  growRect,
  rectContains,
  unionRect,
  visibleWorldRect,
} from './backdrop';

describe('farSeaPixels', () => {
  const rect = { x: -300, y: 120, width: 640, height: 400 };
  const px = farSeaPixels(rect, 8, 32);

  it('is opaque and deterministic', () => {
    expect(px.length).toBe(8 * 8 * 4);
    for (let i = 3; i < px.length; i += 4) expect(px[i]).toBe(255);
    expect(Array.from(farSeaPixels(rect, 8, 32))).toEqual(Array.from(px));
  });

  it('equals the deep sea color at the texel centers', () => {
    const i = 5;
    const j = 2;
    const x = rect.x + ((i + 0.5) * rect.width) / 8;
    const y = rect.y + ((j + 0.5) * rect.height) / 8;
    const c = seaColor(8, x, y, 32);
    const o = (j * 8 + i) * 4;
    expect([px[o], px[o + 1], px[o + 2]]).toEqual([(c >> 16) & 255, (c >> 8) & 255, c & 255]);
  });
});

describe('visibleWorldRect', () => {
  it('inverts screen = world * zoom + offset', () => {
    const r = visibleWorldRect({ zoom: 2, x: -100, y: 40 }, { width: 400, height: 800 });
    expect(r).toEqual({ x: 50, y: -20, width: 200, height: 400 });
  });
});

describe('cover rectangle logic', () => {
  const a = { x: 0, y: 0, width: 100, height: 100 };

  it('contains, unions and grows', () => {
    expect(rectContains(a, { x: 10, y: 10, width: 50, height: 50 })).toBe(true);
    expect(rectContains(a, { x: 10, y: 10, width: 95, height: 50 })).toBe(false);
    expect(unionRect(a, { x: 50, y: -20, width: 100, height: 50 })).toEqual({
      x: 0,
      y: -20,
      width: 150,
      height: 120,
    });
    expect(growRect(a, 2)).toEqual({ x: -50, y: -50, width: 200, height: 200 });
  });

  it('does nothing when already covered', () => {
    expect(coverRect(a, { x: 1, y: 1, width: 10, height: 10 })).toBeNull();
  });

  it('grows around the need and keeps the old area', () => {
    const next = coverRect(a, { x: 90, y: 40, width: 40, height: 20 }, 1.5);
    expect(next).not.toBeNull();
    expect(rectContains(next!, a)).toBe(true);
    expect(rectContains(next!, { x: 90, y: 40, width: 40, height: 20 })).toBe(true);
    expect(coverRect(null, a, 1)).toEqual(a);
  });
});
