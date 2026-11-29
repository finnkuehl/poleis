import { describe, expect, it } from 'vitest';
import { addBuilding, addCity, at, makeTestState } from '../core/testing';
import { buildOptionsFor, costWithRoad, needsConnection } from './buildOptions';
import { economyConfig } from '../data';

const rich = { wood: 50, stone: 50, planks: 50, grain: 50 };

function ids(options: ReturnType<typeof buildOptionsFor>, state?: string): string[] {
  return options.filter((o) => !state || o.state === state).map((o) => o.id);
}

describe('buildOptionsFor cost', () => {
  it('carries the rising temple cost per option', () => {
    const s = makeTestState(['pppp'], { goods: { stone: 50, oil: 20 } });
    addCity(s, at(0, 0), { level: 'polis' });
    addBuilding(s, 'temple', at(1, 0));
    const temple = buildOptionsFor(s, 0, at(2, 0)).find((o) => o.id === 'temple');
    expect(temple?.cost).toEqual({ stone: 20, oil: 8 });
  });
});

describe('buildOptionsFor', () => {
  it('lists ok buildings on a plains tile, in data order, without the city center', () => {
    const s = makeTestState(['ppp', 'ppp'], { goods: rich });
    addCity(s, at(0, 0));
    const options = buildOptionsFor(s, 0, at(2, 1));
    const ok = ids(options, 'ok');
    expect(ok).toContain('house');
    expect(ok).toContain('borderTower');
    expect(ok).not.toContain('cityCenter');
    expect(ok.indexOf('storehouse')).toBeLessThan(ok.indexOf('borderTower'));
    expect(ok.indexOf('borderTower')).toBeLessThan(ok.indexOf('house'));
  });

  it('marks unaffordable buildings with the missing goods', () => {
    const s = makeTestState(['ppp'], { goods: { wood: 1 } });
    addCity(s, at(0, 0));
    const house = buildOptionsFor(s, 0, at(2, 0)).find((o) => o.id === 'house');
    expect(house?.state).toBe('unaffordable');
    expect(house?.missing).toBeDefined();
    expect(Object.keys(house?.missing ?? {}).length).toBeGreaterThan(0);
  });

  it('marks buildings of a higher city level as locked with that level', () => {
    const s = makeTestState(['ppp'], { goods: rich });
    addCity(s, at(0, 0));
    const options = buildOptionsFor(s, 0, at(2, 0));
    const market = options.find((o) => o.id === 'temple');
    expect(market).toMatchObject({ state: 'locked', level: 'polis' });
  });

  it('leaves out buildings that do not fit the terrain, e.g. only woodcutter on a lone forest', () => {
    const s = makeTestState(['ppp', 'pfp', 'ppp'], { goods: rich });
    addCity(s, at(0, 0));
    expect(ids(buildOptionsFor(s, 0, at(1, 1)))).toEqual(['woodcutter']);
  });

  it('orders ok, then unaffordable, then locked', () => {
    const s = makeTestState(['ppp'], { goods: { wood: 4, stone: 2 } });
    addCity(s, at(0, 0));
    const states = buildOptionsFor(s, 0, at(2, 0)).map((o) => o.state);
    const sorted = [...states].sort(
      (a, b) =>
        ['ok', 'unaffordable', 'locked'].indexOf(a) - ['ok', 'unaffordable', 'locked'].indexOf(b),
    );
    expect(states).toEqual(sorted);
    expect(states).toContain('ok');
    expect(states).toContain('unaffordable');
    expect(states).toContain('locked');
  });

  it('returns nothing for occupied tiles and foreign land', () => {
    const s = makeTestState(['ppp'], { goods: rich, ownAll: false });
    expect(buildOptionsFor(s, 0, at(1, 0))).toEqual([]);
    const t = makeTestState(['ppp'], { goods: rich });
    addBuilding(t, 'house', at(1, 0));
    expect(buildOptionsFor(t, 0, at(1, 0))).toEqual([]);
  });

  it('gives the border tower its number of new tiles', () => {
    const s = makeTestState(['ppppppp'], { goods: rich, ownAll: false });
    s.territory[0] = 0;
    s.territory[1] = 0;
    s.territory[2] = 0;
    const tower = buildOptionsFor(s, 0, at(2, 0)).find((o) => o.id === 'borderTower');
    expect(tower?.state).toBe('ok');
    expect(tower?.gain).toBeGreaterThan(0);
    const house = buildOptionsFor(s, 0, at(2, 0)).find((o) => o.id === 'house');
    expect(house?.gain).toBeUndefined();
  });

  it('shows a muted watchtower row with the count when the city is at its limit', () => {
    const s = makeTestState(['ppppp'], { goods: rich });
    addCity(s, at(0, 0), { radius: 4 });
    for (const x of [1, 2, 3]) addBuilding(s, 'borderTower', at(x, 0));
    const tower = buildOptionsFor(s, 0, at(4, 0)).find((o) => o.id === 'borderTower');
    expect(tower).toMatchObject({ state: 'limit', used: 3, max: 3 });
  });

  it('reports the road tiles an unconnected building needs, once per tile', () => {
    const s = makeTestState(['pppppp'], { goods: rich });
    addCity(s, at(0, 0));
    const far = buildOptionsFor(s, 0, at(5, 0));
    expect(far.find((o) => o.id === 'sawmill')?.roadTiles).toBeGreaterThan(0);
    // Storage buildings and houses need no link.
    expect(far.find((o) => o.id === 'storehouse')?.roadTiles).toBeUndefined();
    expect(far.find((o) => o.id === 'house')?.roadTiles).toBeUndefined();
    const near = buildOptionsFor(s, 0, at(1, 0));
    expect(near.find((o) => o.id === 'sawmill')?.roadTiles).toBeUndefined();
  });

  it('adds the road cost to the building cost', () => {
    const total = costWithRoad({ wood: 2 }, 3);
    expect(total.wood).toBe(2 + (economyConfig.roadCost.wood ?? 0) * 3);
    expect(needsConnection('storehouse')).toBe(false);
  });

  it('flags a building no road can reach', () => {
    // Plains at (5,0) are cut off from the city by an own-less gap.
    const s = makeTestState(['pppppp'], { goods: rich, ownAll: false });
    addCity(s, at(0, 0), { radius: 1 });
    for (const x of [4, 5]) s.territory[x] = 0;
    const opts = buildOptionsFor(s, 0, at(5, 0));
    const sawmill = opts.find((o) => o.id === 'sawmill');
    expect(sawmill?.noRoad).toBe(true);
    expect(sawmill?.roadTiles).toBeUndefined();
  });
});
