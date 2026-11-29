import { describe, expect, it } from 'vitest';
import { needsCentering, sidePanelFreeCenter } from './mapView';

const free = { left: 0, top: 100, right: 400, bottom: 700 };

describe('needsCentering', () => {
  it('stays put for a hex in the free area', () => {
    expect(needsCentering({ x: 200, y: 400 }, free, [], 30)).toBe(false);
  });
  it('moves for a hex under the top bar or near the screen edge', () => {
    expect(needsCentering({ x: 200, y: 110 }, free, [], 30)).toBe(true);
    expect(needsCentering({ x: 10, y: 400 }, free, [], 30)).toBe(true);
    expect(needsCentering({ x: 200, y: 690 }, free, [], 30)).toBe(true);
  });
  it('moves for a hex under or next to a panel', () => {
    const panel = { left: 0, top: 500, right: 400, bottom: 700 };
    expect(needsCentering({ x: 200, y: 600 }, free, [panel], 30)).toBe(true);
    expect(needsCentering({ x: 200, y: 480 }, free, [panel], 30)).toBe(true);
    expect(needsCentering({ x: 200, y: 400 }, free, [panel], 30)).toBe(false);
  });
});

describe('right-side panel (short landscape)', () => {
  const landscapeFree = { left: 0, top: 50, right: 800, bottom: 360 };
  const side = { left: 420, top: 50, right: 800, bottom: 375 };
  it('moves for a hex under or right next to the panel, stays for one on the left', () => {
    expect(needsCentering({ x: 600, y: 200 }, landscapeFree, [side], 30)).toBe(true);
    expect(needsCentering({ x: 400, y: 200 }, landscapeFree, [side], 30)).toBe(true);
    expect(needsCentering({ x: 200, y: 200 }, landscapeFree, [side], 30)).toBe(false);
  });
  it('centers in the free area to the left of the panel', () => {
    expect(sidePanelFreeCenter(landscapeFree, side)).toEqual({ x: 210, y: 205 });
  });
});
