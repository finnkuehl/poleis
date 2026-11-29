import { describe, expect, it } from 'vitest';
import { BUILDINGS, type BuildingCategory } from '../data';
import { activeGroupIndex, CATEGORY_ORDER } from './buildMenu';

describe('build menu order', () => {
  it('starts with food, then raw materials, processing and city', () => {
    expect(CATEGORY_ORDER).toEqual(['food', 'raw', 'processing', 'city']);
  });
  it('lists every building category', () => {
    const used = new Set<BuildingCategory>(Object.values(BUILDINGS).map((b) => b.category));
    for (const c of used) expect(CATEGORY_ORDER).toContain(c);
  });
});

describe('activeGroupIndex', () => {
  it('is the first group at the top of the list', () => {
    expect(activeGroupIndex([0, 300, 700], false)).toBe(0);
  });
  it('switches once a group reaches the top edge', () => {
    expect(activeGroupIndex([-310, -10, 390], false)).toBe(1);
    expect(activeGroupIndex([-300, 5, 400], false)).toBe(1);
  });
  it('picks the last group when scrolled to the end, even if it never reaches the top', () => {
    expect(activeGroupIndex([-500, -200, 120], true)).toBe(2);
  });
  it('handles an empty list', () => {
    expect(activeGroupIndex([], false)).toBe(0);
  });
});
