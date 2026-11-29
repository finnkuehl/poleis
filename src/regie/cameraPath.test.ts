import { describe, expect, it } from 'vitest';
import { cameraAt, toScreenCamera, type ResolvedKeyframe } from './cameraPath';

const k = (t: number, x: number, y: number, zoom: number): ResolvedKeyframe => ({ t, x, y, zoom });

describe('cameraAt', () => {
  const frames = [k(0.2, 0, 0, 1), k(0.8, 100, 50, 4)];

  it('holds before the first and after the last keyframe', () => {
    expect(cameraAt(0, frames)).toEqual({ x: 0, y: 0, zoom: 1 });
    expect(cameraAt(1, frames)).toEqual({ x: 100, y: 50, zoom: 4 });
  });

  it('eases in and out and interpolates zoom geometrically', () => {
    const mid = cameraAt(0.5, frames);
    expect(mid.x).toBeCloseTo(50);
    expect(mid.y).toBeCloseTo(25);
    expect(mid.zoom).toBeCloseTo(2); // sqrt(1 * 4)
    // Ease-in: a quarter of the way in time is less than a quarter in distance
    expect(cameraAt(0.35, frames).x).toBeLessThan(25);
  });

  it('lets the later of two keyframes with the same t win', () => {
    const f = [k(0, 0, 0, 1), k(0.5, 10, 0, 1), k(0.5, 90, 0, 2), k(1, 100, 0, 2)];
    expect(cameraAt(0.5, f).x).toBeCloseTo(90);
    expect(cameraAt(0.4999, f).x).toBeLessThan(11);
    expect(Number.isFinite(cameraAt(0.75, f).x)).toBe(true);
  });

  it('handles two keyframes at t = 0', () => {
    expect(cameraAt(0, [k(0, 1, 1, 1), k(0, 5, 5, 2), k(1, 9, 9, 2)]).x).toBe(5);
  });
});

describe('toScreenCamera', () => {
  it('zoom 1 makes the map width fill the viewport width', () => {
    const world = { x: -16, y: -32, width: 1000, height: 800 };
    const viewport = { width: 500, height: 900 };
    const cam = toScreenCamera({ x: 484, y: 368, zoom: 1 }, world, viewport);
    expect(cam.zoom * world.width).toBeCloseTo(viewport.width);
    // The map center lands in the viewport center
    expect(484 * cam.zoom + cam.x).toBeCloseTo(250);
    expect(368 * cam.zoom + cam.y).toBeCloseTo(450);
  });
});
