import { describe, expect, it } from 'vitest';
import {
  centeredCamera,
  clampCamera,
  fitCamera,
  fitPointsCamera,
  screenToWorld,
  worldToScreen,
  zoomAt,
  zoomLimits,
  type Rect,
  type Size,
} from './camera';
import { cameraConfig } from './config';

const viewport: Size = { width: 400, height: 800 };
const bigWorld: Rect = { x: -100, y: -50, width: 2000, height: 1500 };
const smallWorld: Rect = { x: 0, y: 0, width: 100, height: 100 };
const hexSize = 30;

describe('screenToWorld / worldToScreen', () => {
  it('are inverses of each other', () => {
    const cam = { x: 37, y: -12, zoom: 1.7 };
    const s = worldToScreen(cam, 123, 456);
    const w = screenToWorld(cam, s.x, s.y);
    expect(w.x).toBeCloseTo(123);
    expect(w.y).toBeCloseTo(456);
  });
});

describe('zoomAt', () => {
  it('keeps the world point under the pointer fixed', () => {
    let cam = { x: 20, y: 40, zoom: 1 };
    const before = screenToWorld(cam, 150, 220);
    for (const z of [0.5, 2, 3.3, 0.8]) {
      cam = zoomAt(cam, 150, 220, z);
      const after = screenToWorld(cam, 150, 220);
      expect(after.x).toBeCloseTo(before.x);
      expect(after.y).toBeCloseTo(before.y);
      expect(cam.zoom).toBe(z);
    }
  });
});

describe('zoomLimits', () => {
  it('computes min and max', () => {
    const l = zoomLimits(bigWorld, viewport, hexSize);
    expect(l.min).toBeCloseTo(cameraConfig.minZoomFitFactor * Math.min(400 / 2000, 800 / 1500));
    expect(l.max).toBeCloseTo(cameraConfig.maxHexScreenRadiusPx / hexSize);
    expect(l.max).toBeGreaterThanOrEqual(l.min);
  });
  it('max is never smaller than min', () => {
    const l = zoomLimits(smallWorld, { width: 4000, height: 4000 }, 1000);
    expect(l.max).toBe(l.min);
  });
});

describe('clampCamera', () => {
  const limits = zoomLimits(bigWorld, viewport, hexSize);

  it('clamps the zoom', () => {
    expect(clampCamera({ x: 0, y: 0, zoom: 0.0001 }, bigWorld, viewport, limits).zoom).toBe(
      limits.min,
    );
    expect(clampCamera({ x: 0, y: 0, zoom: 99 }, bigWorld, viewport, limits).zoom).toBe(limits.max);
  });

  it('centers a small map', () => {
    const l = { min: 1, max: 1 };
    const c = clampCamera({ x: 500, y: -500, zoom: 1 }, smallWorld, viewport, l);
    const mid = worldToScreen(c, 50, 50);
    expect(mid.x).toBeCloseTo(200);
    expect(mid.y).toBeCloseTo(400);
  });

  it('lets a large map go at most panMarginPx past the edge', () => {
    const zoom = limits.max;
    const m = cameraConfig.panMarginPx;
    const edge = (c: { x: number; y: number; zoom: number }) => ({
      left: worldToScreen(c, bigWorld.x, bigWorld.y),
      right: worldToScreen(c, bigWorld.x + bigWorld.width, bigWorld.y + bigWorld.height),
    });
    const far = 1e6;
    const a = edge(clampCamera({ x: far, y: far, zoom }, bigWorld, viewport, limits));
    expect(a.left.x).toBeCloseTo(m);
    expect(a.left.y).toBeCloseTo(m);
    const b = edge(clampCamera({ x: -far, y: -far, zoom }, bigWorld, viewport, limits));
    expect(b.right.x).toBeCloseTo(viewport.width - m);
    expect(b.right.y).toBeCloseTo(viewport.height - m);
  });
});

describe('fitCamera', () => {
  it('shows the map centered at minimum zoom', () => {
    const limits = zoomLimits(bigWorld, viewport, hexSize);
    const c = fitCamera(bigWorld, viewport, limits);
    expect(c.zoom).toBe(limits.min);
    const mid = worldToScreen(c, bigWorld.x + bigWorld.width / 2, bigWorld.y + bigWorld.height / 2);
    expect(mid.x).toBeCloseTo(viewport.width / 2);
    expect(mid.y).toBeCloseTo(viewport.height / 2);
  });
});

describe('centeredCamera', () => {
  it('puts the world point in the viewport center and clamps the zoom', () => {
    const limits = zoomLimits(bigWorld, viewport, hexSize);
    const c = centeredCamera(300, 400, 99, viewport, limits);
    expect(c.zoom).toBe(limits.max);
    const s = worldToScreen(c, 300, 400);
    expect(s.x).toBeCloseTo(viewport.width / 2);
    expect(s.y).toBeCloseTo(viewport.height / 2);
  });
});

describe('fitPointsCamera', () => {
  const limits = { min: 0.5, max: 3 };
  const free = { left: 0, top: 100, right: 400, bottom: 600 };
  const cam = { x: 0, y: 0, zoom: 1 };
  const fit = (points: { x: number; y: number }[], c = cam, anchors = [{ x: 0, y: 0 }]) =>
    fitPointsCamera(c, points, free, limits, anchors, 10, 20);

  it('does nothing when every point is already in the free area', () => {
    expect(
      fit([
        { x: 200, y: 300 },
        { x: 300, y: 400 },
      ]),
    ).toBeNull();
  });
  it('pans without zooming when the points fit at the current zoom', () => {
    // Points far left/up of the view: pan only
    const result = fit([
      { x: -300, y: -200 },
      { x: -200, y: -100 },
    ]);
    expect(result?.zoom).toBe(1);
    // The middle of the points lands on the middle of the free area
    expect((result?.x ?? 0) + -250).toBeCloseTo(200);
    expect((result?.y ?? 0) + -150).toBeCloseTo(350);
  });
  it('zooms out so that all points fit, with the point size and margin', () => {
    const result = fit([
      { x: 0, y: 300 },
      { x: 600, y: 300 },
    ]);
    // Width 600 + 2 * 10 radius must fit into 400 - 2 * 20 margin
    expect(result?.zoom).toBeCloseTo(360 / 620);
    for (const p of [
      { x: 0, y: 300 },
      { x: 600, y: 300 },
    ]) {
      const s = worldToScreen(result!, p.x, p.y);
      expect(s.x).toBeGreaterThanOrEqual(0);
      expect(s.x).toBeLessThanOrEqual(400);
    }
  });
  it('never zooms in', () => {
    const zoomedOut = { x: 0, y: 0, zoom: 0.8 };
    const result = fit(
      [
        { x: -100, y: -100 },
        { x: -90, y: -90 },
      ],
      zoomedOut,
    );
    expect(result?.zoom).toBe(0.8);
  });
  it('stops at the zoom limit and shows the points nearest to the city', () => {
    const near = { x: 10, y: 10 };
    const nearer = { x: 20, y: 0 };
    const far = { x: 5000, y: 0 };
    const result = fit([far, near, nearer], cam, [{ x: 0, y: 0 }]);
    expect(result?.zoom).toBe(limits.min);
    // The far point is left out; the view is centered on the two near ones
    const s = worldToScreen(result!, 15, 5);
    expect(s.x).toBeCloseTo(200);
    expect(s.y).toBeCloseTo(350);
  });
});
