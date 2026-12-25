import { describe, expect, it } from 'vitest';
import { hexToPixel } from '../core/hex';
import { hexAtIndex } from '../core/map';
import { createGameState, type City, type GameState } from '../core/state';
import { hexSize } from '../render/config';
import { mapWorldBounds } from '../render/bounds';
import {
  cameraAt,
  coverZoom,
  resolveKeyframes,
  toScreenCamera,
  type ResolvedKeyframe,
} from './cameraPath';
import type { CameraKeyframe } from './scenario';

const k = (t: number, x: number, y: number, zoom: number | 'fuellend'): ResolvedKeyframe => ({
  t,
  x,
  y,
  zoom,
});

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

describe('cameraAt with "fuellend"', () => {
  it('holds the fill zoom and interpolates between a number and the fill zoom', () => {
    expect(cameraAt(0.5, [k(0, 0, 0, 'fuellend'), k(1, 0, 0, 'fuellend')], 2.5).zoom).toBe(2.5);
    const f = [k(0, 0, 0, 1), k(1, 0, 0, 'fuellend')];
    expect(cameraAt(0, f, 4).zoom).toBeCloseTo(1);
    expect(cameraAt(0.5, f, 4).zoom).toBeCloseTo(2);
    expect(cameraAt(1, f, 4).zoom).toBeCloseTo(4);
    expect(cameraAt(0.5, f).zoom).toBeCloseTo(1); // default fill zoom 1
  });
});

describe('coverZoom', () => {
  const world = { x: 0, y: 0, width: 1000, height: 800 };
  it('is above 1 in portrait (map fills the image height)', () => {
    const z = coverZoom(world, { width: 400, height: 800 });
    expect(z).toBeCloseTo(2.5);
    // Visible world height at that zoom equals the map height
    expect(800 / ((z * 400) / world.width)).toBeCloseTo(world.height);
  });
  it('is 1 in a wide window', () => {
    expect(coverZoom(world, { width: 1600, height: 800 })).toBe(1);
  });
});

describe('resolveKeyframes with end state', () => {
  const start = createGameState('cam-test', { settings: { aiCount: 1, mapSize: 'small' } });
  const place = (p: 'groessteStadt' | 'land' | 'hauptstadt' | 'ereignis'): CameraKeyframe[] => [
    { t: 0, target: { kind: 'place', place: p }, zoom: 1 },
  ];
  const city = (id: number, residents: number, i: number): City => ({
    ...start.cities[0],
    id,
    residents,
    center: hexAtIndex(start.map, i),
  });
  const withCities = (cities: City[]): GameState => ({ ...start, cities });
  const posOf = (c: City) => hexToPixel(c.center, hexSize);

  it('groessteStadt picks the biggest city of the END state', () => {
    const a = city(1, 5, 10);
    const b = city(2, 9, 200);
    const [r] = resolveKeyframes(place('groessteStadt'), start, withCities([a, b]));
    expect(r.x).toBeCloseTo(posOf(b).x);
    expect(r.y).toBeCloseTo(posOf(b).y);
  });

  it('ereignis resolves to the event position, or the map center without one', () => {
    const world = mapWorldBounds(start.map, hexSize);
    const [r] = resolveKeyframes(place('ereignis'), start, start, { x: 12, y: 34 });
    expect(r).toMatchObject({ x: 12, y: 34 });
    for (const none of [null, undefined]) {
      const [c] = resolveKeyframes(place('ereignis'), start, start, none);
      expect(c.x).toBeCloseTo(world.x + world.width / 2);
      expect(c.y).toBeCloseTo(world.y + world.height / 2);
    }
  });

  it('groessteStadt breaks ties by the lowest id', () => {
    const a = city(7, 5, 10);
    const b = city(3, 5, 200);
    const [r] = resolveKeyframes(place('groessteStadt'), start, withCities([a, b]));
    expect(r.x).toBeCloseTo(posOf(b).x);
    expect(r.y).toBeCloseTo(posOf(b).y);
  });

  it('groessteStadt falls back to the map center without cities', () => {
    const world = mapWorldBounds(start.map, hexSize);
    const [r] = resolveKeyframes(place('groessteStadt'), start, withCities([]));
    expect(r.x).toBeCloseTo(world.x + world.width / 2);
    expect(r.y).toBeCloseTo(world.y + world.height / 2);
  });

  it('land uses the bbox center of owned non-water tiles and ignores water', () => {
    const land: number[] = [];
    const water: number[] = [];
    start.map.tiles.forEach((t, i) => {
      if (t === 'ocean' || t === 'coast') water.push(i);
      else land.push(i);
    });
    const territory = start.map.tiles.map(() => -1);
    const ownedLand = [land[0], land[land.length - 1]];
    for (const i of ownedLand) territory[i] = 0;
    territory[water[0]] = 1; // owned water must not count
    territory[water[water.length - 1]] = 1;
    const end = { ...start, territory };
    const pts = ownedLand.map((i) => hexToPixel(hexAtIndex(start.map, i), hexSize));
    const [r] = resolveKeyframes(place('land'), start, end);
    expect(r.x).toBeCloseTo((Math.min(pts[0].x, pts[1].x) + Math.max(pts[0].x, pts[1].x)) / 2);
    expect(r.y).toBeCloseTo((Math.min(pts[0].y, pts[1].y) + Math.max(pts[0].y, pts[1].y)) / 2);
  });

  it('land falls back to the map center when nothing is owned', () => {
    const world = mapWorldBounds(start.map, hexSize);
    const end = { ...start, territory: start.map.tiles.map(() => -1) };
    const [r] = resolveKeyframes(place('land'), start, end);
    expect(r.x).toBeCloseTo(world.x + world.width / 2);
    expect(r.y).toBeCloseTo(world.y + world.height / 2);
  });
});
