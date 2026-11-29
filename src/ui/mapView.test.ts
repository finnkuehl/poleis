import { describe, expect, it } from 'vitest';
import { needsCentering } from './mapView';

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
