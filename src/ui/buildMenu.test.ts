import { describe, expect, it } from 'vitest';
import { BUILDINGS, type BuildingCategory } from '../data';
import { CATEGORY_ORDER } from './buildMenu';

describe('build menu order', () => {
  it('starts with food, then raw materials, processing and city', () => {
    expect(CATEGORY_ORDER).toEqual(['food', 'raw', 'processing', 'city']);
  });
  it('lists every building category', () => {
    const used = new Set<BuildingCategory>(Object.values(BUILDINGS).map((b) => b.category));
    for (const c of used) expect(CATEGORY_ORDER).toContain(c);
  });
});
