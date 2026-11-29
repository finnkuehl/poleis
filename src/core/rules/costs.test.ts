import { describe, expect, it } from 'vitest';
import { BUILDINGS } from '../../data';
import { applyAction } from '../actions';
import { addBuilding, addCity, at, makeTestState } from '../testing';
import { buildingCost } from './costs';

/** A Polis with room for temples; the player has `goods`. */
function polisState(goods: Parameters<typeof makeTestState>[1] extends infer O ? O : never) {
  const s = makeTestState(['ppppppp'], { ...goods, ownAll: false });
  addCity(s, at(0, 0), { level: 'polis', radius: 3 });
  return s;
}

describe('buildingCost', () => {
  it('a temple costs its base cost, then 2x, 3x ...', () => {
    const s = polisState({ goods: {} });
    const base = BUILDINGS.temple.cost;
    expect(buildingCost(s, 0, 'temple')).toEqual(base);
    addBuilding(s, 'temple', at(1, 0));
    expect(buildingCost(s, 0, 'temple')).toEqual({ stone: 20, oil: 8 });
    addBuilding(s, 'temple', at(2, 0));
    expect(buildingCost(s, 0, 'temple')).toEqual({ stone: 30, oil: 12 });
  });
  it('a demolished temple lowers the cost again, a foreign one does not count', () => {
    const s = polisState({ goods: {} });
    const id = addBuilding(s, 'temple', at(1, 0));
    addBuilding(s, 'temple', at(2, 0), 1);
    expect(buildingCost(s, 0, 'temple')).toEqual({ stone: 20, oil: 8 });
    s.buildings = s.buildings.filter((b) => b.id !== id);
    expect(buildingCost(s, 0, 'temple')).toEqual(BUILDINGS.temple.cost);
  });
  it('other buildings keep their base cost', () => {
    const s = polisState({ goods: {} });
    addBuilding(s, 'house', at(1, 0));
    addBuilding(s, 'house', at(2, 0));
    expect(buildingCost(s, 0, 'house')).toEqual(BUILDINGS.house.cost);
  });
  it('building a 2nd temple fails with only the base cost in stock', () => {
    const s = polisState({ goods: { stone: 10, oil: 4 } });
    addBuilding(s, 'temple', at(1, 0));
    const r = applyAction(s, { type: 'build', building: 'temple', hex: at(2, 0) });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.code).toBe('notAffordable');
  });
  it('building a 2nd temple pays the doubled cost', () => {
    const s = polisState({ goods: { stone: 25, oil: 9 } });
    addBuilding(s, 'temple', at(1, 0));
    const r = applyAction(s, { type: 'build', building: 'temple', hex: at(2, 0) });
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.state.players[0].goods.stone).toBe(5);
      expect(r.state.players[0].goods.oil).toBe(1);
    }
  });
});
