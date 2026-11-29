import { describe, expect, it } from 'vitest';
import { at, addBuilding, addCity, addRoad, makeTestState } from '../testing';
import {
  checkPlacement,
  placementStatus,
  towerTotals,
  towerUsage,
  validPlacements,
} from './placement';

const rich = { wood: 50, stone: 50, planks: 50 };

describe('placement', () => {
  it('outOfBounds', () => {
    const s = makeTestState(['ppp'], { goods: rich });
    expect(checkPlacement(s, 0, 'house', at(5, 0))?.code).toBe('outOfBounds');
  });
  it('cannotBuildType (city center)', () => {
    const s = makeTestState(['ppp'], { goods: rich });
    expect(checkPlacement(s, 0, 'cityCenter', at(1, 0))?.code).toBe('cannotBuildType');
  });
  it('notOwnTerritory', () => {
    const s = makeTestState(['ppp'], { goods: rich, ownAll: false });
    expect(checkPlacement(s, 0, 'house', at(1, 0))?.code).toBe('notOwnTerritory');
  });
  it('tileOccupied by building or road', () => {
    const s = makeTestState(['ppp'], { goods: rich });
    addBuilding(s, 'house', at(0, 0));
    addRoad(s, at(1, 0));
    expect(checkPlacement(s, 0, 'house', at(0, 0))?.code).toBe('tileOccupied');
    expect(checkPlacement(s, 0, 'house', at(1, 0))?.code).toBe('tileOccupied');
    expect(checkPlacement(s, 0, 'house', at(2, 0))).toBeNull();
  });
  it('woodcutter: on forest ok, next to forest ok, without forest needs neighbor', () => {
    const s = makeTestState(['pfp', 'ppp', 'ppp'], { goods: rich });
    expect(checkPlacement(s, 0, 'woodcutter', at(0, 0))).toBeNull();
    expect(checkPlacement(s, 0, 'woodcutter', at(1, 0))).toBeNull();
    const far = checkPlacement(s, 0, 'woodcutter', at(2, 2));
    expect(far).toEqual({ code: 'needsNeighbor', terrains: ['forest'] });
  });
  it('wrongTerrain lists allowed terrains', () => {
    const s = makeTestState(['pf'], { goods: rich });
    expect(checkPlacement(s, 0, 'house', at(1, 0))).toEqual({
      code: 'wrongTerrain',
      terrains: ['plains', 'hills'],
    });
    expect(checkPlacement(s, 0, 'farm', at(1, 0))).toEqual({
      code: 'wrongTerrain',
      terrains: ['plains'],
    });
  });
  it('quarry on hills, on mountains and on plains next to hills/mountains', () => {
    const s = makeTestState(['hpm', 'ppp', 'ppp'], { goods: rich });
    expect(checkPlacement(s, 0, 'quarry', at(0, 0))).toBeNull();
    expect(checkPlacement(s, 0, 'quarry', at(1, 0))).toBeNull();
    expect(checkPlacement(s, 0, 'quarry', at(2, 0))).toBeNull();
    expect(checkPlacement(s, 0, 'quarry', at(1, 2))).toEqual({
      code: 'needsNeighbor',
      terrains: ['hills', 'mountains'],
    });
  });
  it('mine only on mountains', () => {
    const s = makeTestState(['hpm'], { goods: rich });
    expect(checkPlacement(s, 0, 'mine', at(2, 0))).toBeNull();
    expect(checkPlacement(s, 0, 'mine', at(0, 0))).toEqual({
      code: 'wrongTerrain',
      terrains: ['mountains'],
    });
  });
  it('fishery next to coast', () => {
    const s = makeTestState(['pcp', 'ppp', 'ppp'], { goods: rich });
    expect(checkPlacement(s, 0, 'fishery', at(0, 0))).toBeNull();
    expect(checkPlacement(s, 0, 'fishery', at(2, 2))?.code).toBe('needsNeighbor');
  });
  it('notAffordable with exact missing, and ignoreCost', () => {
    const s = makeTestState(['ppp'], { goods: { wood: 1, stone: 2 } });
    expect(checkPlacement(s, 0, 'storehouse', at(0, 0))).toEqual({
      code: 'notAffordable',
      missing: { wood: 3 },
    });
    expect(checkPlacement(s, 0, 'storehouse', at(0, 0), { ignoreCost: true })).toBeNull();
  });
  it('validPlacements lists all valid tiles', () => {
    const s = makeTestState(['pfp'], { goods: rich });
    const valid = validPlacements(s, 0, 'house');
    expect(valid).toHaveLength(2);
  });
});

describe('nature rule', () => {
  const open = [
    'storehouse',
    'barracks',
    'house',
    'sawmill',
    'oilPress',
    'smelter',
    'winery',
  ] as const;
  /** One city (Metropolis, so no level lock) at the far left; the rows are tested to its right. */
  function cityState(rows: string[]) {
    const s = makeTestState(
      rows.map((r) => `p${r}`),
      { goods: rich, ownAll: false },
    );
    addCity(s, at(0, 0), { radius: 12, level: 'metropolis' });
    return s;
  }
  it('everything but raw-material buildings fits on plains and hills, not on forest or mountains', () => {
    const s = cityState(['phfm']);
    for (const t of [...open, 'marketplace', 'wonder'] as const) {
      const ig = { ignoreCost: true };
      expect(checkPlacement(s, 0, t, at(1, 0), ig), `${t} plains`).toBeNull();
      expect(checkPlacement(s, 0, t, at(2, 0), ig), `${t} hills`).toBeNull();
      expect(checkPlacement(s, 0, t, at(3, 0), ig)?.code, `${t} forest`).toBe('wrongTerrain');
      expect(checkPlacement(s, 0, t, at(4, 0), ig)?.code, `${t} mountains`).toBe('wrongTerrain');
    }
  });
  it('marketplace is available in a settlement', () => {
    const s = makeTestState(['ppp'], { goods: rich, ownAll: false });
    addCity(s, at(0, 0), { radius: 3 });
    expect(checkPlacement(s, 0, 'marketplace', at(1, 0))).toBeNull();
  });
  it('farm stays plains only', () => {
    const s = cityState(['ph']);
    expect(checkPlacement(s, 0, 'farm', at(1, 0))).toBeNull();
    expect(checkPlacement(s, 0, 'farm', at(2, 0))?.code).toBe('wrongTerrain');
  });
  it('fishery and harbor fit on a coastal hill, but not on an inland one', () => {
    const s = cityState(['hcpp', 'ppph', 'pppp']);
    for (const t of ['fishery', 'harbor'] as const) {
      expect(checkPlacement(s, 0, t, at(1, 0), { ignoreCost: true }), t).toBeNull();
      expect(checkPlacement(s, 0, t, at(4, 1), { ignoreCost: true })?.code).toBe('needsNeighbor');
    }
  });
});

describe('placementStatus', () => {
  it('ok when a tile exists, even without goods', () => {
    const s = makeTestState(['pp'], { goods: {} });
    expect(placementStatus(s, 0, 'house')).toEqual({ ok: true });
  });
  it('noTerrain when the terrain is missing in own land', () => {
    const s = makeTestState(['pp'], { goods: rich });
    expect(placementStatus(s, 0, 'mine')).toMatchObject({
      ok: false,
      reason: 'noTerrain',
      terrains: ['mountains'],
    });
  });
  it('fishery: noTerrain without coast, noFreeSpot when the coastal tiles are taken', () => {
    const inland = makeTestState(['pp'], { goods: rich });
    expect(placementStatus(inland, 0, 'fishery')).toMatchObject({ ok: false, reason: 'noTerrain' });
    const s = makeTestState(['pc'], { goods: rich });
    expect(placementStatus(s, 0, 'fishery')).toEqual({ ok: true });
    addBuilding(s, 'house', at(0, 0));
    expect(placementStatus(s, 0, 'fishery')).toMatchObject({ ok: false, reason: 'noFreeSpot' });
  });
  it('noFreeSpot when every fitting tile is taken; towerCanHelp follows the tower room', () => {
    const s = makeTestState(['pp'], { goods: rich });
    addCity(s, at(0, 0));
    addBuilding(s, 'house', at(1, 0));
    const st = placementStatus(s, 0, 'farm');
    expect(st).toMatchObject({ ok: false, reason: 'noFreeSpot', terrains: ['plains'] });
    expect(st.ok === false && st.towerCanHelp).toBe(false);
  });
});

describe('placementStatus level lock', () => {
  /** A full Polis on the left and a Settlement with free land on the right. */
  function twoCities() {
    const s = makeTestState(['ppppppp'], { goods: rich, ownAll: false });
    addCity(s, at(0, 0), { level: 'polis', radius: 1 });
    addCity(s, at(6, 0), { level: 'settlement', radius: 2 });
    addBuilding(s, 'house', at(1, 0));
    return s;
  }
  it('levelLocked when the only free tiles are in a city below the needed level', () => {
    const s = twoCities();
    expect(placementStatus(s, 0, 'temple')).toMatchObject({
      ok: false,
      reason: 'levelLocked',
      level: 'polis',
    });
  });
  it('no tower hint when the only free tower spots are in a city below the level', () => {
    const s = twoCities();
    // The Polis has tower room but no free tile; the Settlement has free tiles but is too low.
    const st = placementStatus(s, 0, 'temple');
    expect(st.ok === false && st.towerCanHelp).toBe(false);
    expect(placementStatus(s, 0, 'borderTower')).toEqual({ ok: true });
  });
  it('noFreeSpot when the Settlement tiles are taken, too', () => {
    const s = twoCities();
    addBuilding(s, 'house', at(5, 0));
    addBuilding(s, 'house', at(4, 0));
    expect(placementStatus(s, 0, 'temple')).toMatchObject({ ok: false, reason: 'noFreeSpot' });
  });
});

describe('placementStatus limits', () => {
  it('watchtower at its limit reports a tower limit, not a missing spot', () => {
    const s = makeTestState(['ppppppppp'], { goods: rich });
    const city = addCity(s, at(0, 0), { radius: 8 });
    s.tileCity.fill(city);
    for (const x of [2, 3, 4]) addBuilding(s, 'borderTower', at(x, 0));
    expect(placementStatus(s, 0, 'borderTower')).toMatchObject({
      ok: false,
      reason: 'limit',
      limit: 'tower',
      towerCanHelp: false,
    });
  });
  it('a second world wonder reports the wonder limit', () => {
    const s = makeTestState(['pppppp'], { goods: rich });
    addCity(s, at(0, 0), { radius: 5, level: 'metropolis' });
    expect(placementStatus(s, 0, 'wonder')).toEqual({ ok: true });
    addBuilding(s, 'wonder', at(2, 0));
    expect(placementStatus(s, 0, 'wonder')).toMatchObject({
      ok: false,
      reason: 'limit',
      limit: 'wonder',
      towerCanHelp: false,
    });
  });
  it('towerCanHelp is false when tower room exists but no tile can take a tower', () => {
    const s = makeTestState(['pp'], { goods: rich });
    addCity(s, at(0, 0));
    addBuilding(s, 'house', at(1, 0));
    expect(towerTotals(s, 0).hasRoom).toBe(true);
    expect(placementStatus(s, 0, 'farm')).toMatchObject({
      reason: 'noFreeSpot',
      towerCanHelp: false,
    });
    // A passed hint wins (the menu computes it once).
    expect(placementStatus(s, 0, 'farm', true)).toMatchObject({ towerCanHelp: true });
  });
});

describe('level-gated placement', () => {
  it('vineyard in a settlement: levelTooLow; in a polis: hills ok, plains wrong', () => {
    const s = makeTestState(['hpp', 'ppp'], { goods: rich, ownAll: false });
    addCity(s, at(1, 1), { radius: 3 });
    expect(checkPlacement(s, 0, 'vineyard', at(0, 0))).toEqual({
      code: 'levelTooLow',
      level: 'polis',
    });
    s.cities[0].level = 'polis';
    expect(checkPlacement(s, 0, 'vineyard', at(0, 0))).toBeNull();
    expect(checkPlacement(s, 0, 'vineyard', at(1, 0))?.code).toBe('wrongTerrain');
    expect(validPlacements(s, 0, 'vineyard')).toEqual([at(0, 0)]);
  });
  it('outside any city the territory error wins', () => {
    const s = makeTestState(['hpp', 'ppp'], { goods: rich, ownAll: false });
    addCity(s, at(0, 1), { radius: 1 });
    expect(checkPlacement(s, 0, 'temple', at(0, 0))?.code).toBe('levelTooLow');
    expect(checkPlacement(s, 0, 'temple', at(2, 0))?.code).toBe('notOwnTerritory');
  });
});

describe('watchtower limit per city', () => {
  const row = ['ppppppppp'];
  const code = (s: ReturnType<typeof makeTestState>, x: number) =>
    checkPlacement(s, 0, 'borderTower', at(x, 0))?.code ?? null;

  it('a settlement may have 3 watchtowers', () => {
    const s = makeTestState(row, { goods: rich });
    const city = addCity(s, at(0, 0), { radius: 8 });
    s.tileCity.fill(city);
    for (const x of [2, 3, 4]) {
      expect(code(s, x)).toBeNull();
      addBuilding(s, 'borderTower', at(x, 0));
    }
    expect(code(s, 5)).toBe('towerLimit');
    expect(checkPlacement(s, 0, 'borderTower', at(5, 0))?.max).toBe(3);
    expect(towerUsage(s, 0, city)).toEqual({ used: 3, max: 3 });
  });

  it('a polis may have 6 and a metropolis 9', () => {
    const s = makeTestState(row, { goods: rich });
    const city = addCity(s, at(0, 0), { radius: 8, level: 'polis' });
    s.tileCity.fill(city);
    for (const x of [1, 2, 3, 4, 5, 6]) {
      expect(code(s, x)).toBeNull();
      addBuilding(s, 'borderTower', at(x, 0));
    }
    expect(code(s, 7)).toBe('towerLimit');
    s.cities[0].level = 'metropolis';
    expect(towerUsage(s, 0, city).max).toBe(9);
    expect(code(s, 7)).toBeNull();
  });

  it('towers of other cities do not count', () => {
    const s = makeTestState(row, { goods: rich });
    const a = addCity(s, at(0, 0), { radius: 4 });
    const b = addCity(s, at(8, 0), { radius: 3 });
    for (const x of [1, 2, 3]) addBuilding(s, 'borderTower', at(x, 0));
    expect(s.tileCity[2]).toBe(a);
    expect(code(s, 4)).toBe('towerLimit');
    expect(code(s, 6)).toBeNull();
    expect(towerTotals(s, 0)).toEqual({ used: 3, max: 6, hasRoom: true });
    void b;
  });

  it('a captured city over its limit keeps its towers but cannot build more', () => {
    const s = makeTestState(row, { goods: rich });
    const city = addCity(s, at(0, 0), { radius: 8 });
    s.tileCity.fill(city);
    for (const x of [2, 3, 4, 5]) addBuilding(s, 'borderTower', at(x, 0));
    expect(towerUsage(s, 0, city)).toEqual({ used: 4, max: 3 });
    expect(code(s, 6)).toBe('towerLimit');
    expect(s.buildings.filter((b) => b.type === 'borderTower')).toHaveLength(4);
  });
});
