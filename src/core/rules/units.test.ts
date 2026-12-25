import { describe, expect, it } from 'vitest';
import { applyAction } from '../actions';
import { UNITS } from '../../data';
import { createGameState, type GameState } from '../state';
import { neighbors } from '../hex';
import { tileIndex } from '../map';
import { addBuilding, addCity, addUnit, at, makeTestState } from '../testing';
import { endTurn } from '../turn';
import { attackTargets } from './combat';
import { isFreeLand, reachableTiles } from './movement';
import { isFreshUnit } from './units';

const RICH = { planks: 50, bronze: 50, drachmas: 50, grain: 50 };

/** 5x5 plains, city at (2,2) with barracks next to it at (1,2). */
function world(opts: { level?: 'settlement' | 'polis' | 'metropolis'; residents?: number } = {}) {
  const s = makeTestState(['ppppp', 'ppppp', 'ppppp', 'ppppp', 'ppppp'], { goods: RICH });
  const city = addCity(s, at(2, 2), { level: opts.level, residents: opts.residents ?? 4 });
  const barracks = addBuilding(s, 'barracks', at(1, 2));
  return { s, barracks, city };
}

function train(s: GameState, barracksId: number, unit: 'spearman' | 'settler' | 'hoplite') {
  return applyAction(s, { type: 'train', barracksId, unit });
}

describe('train', () => {
  it('pays the cost and queues an order', () => {
    const { s, barracks } = world();
    const res = train(s, barracks, 'spearman');
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.state.players[0].goods.planks).toBe(48);
    expect(res.state.players[0].goods.bronze).toBe(49);
    expect(res.state.training).toEqual([{ barracksId: barracks, unit: 'spearman', owner: 0 }]);
    expect(res.state.units).toHaveLength(0);
  });

  it('settler takes 2 residents and needs at least 3', () => {
    const { s, city } = world({ residents: 4 });
    const res = train(s, city, 'settler');
    expect(res.ok && res.state.cities[0].residents).toBe(2);
    const small = world({ residents: 2 });
    const bad = train(small.s, small.city, 'settler');
    expect(bad.ok === false && bad.error.code).toBe('notEnoughResidents');
  });

  it('settler is paid with grain and planks', () => {
    const { s, city } = world({ residents: 4 });
    s.players[0].goods.grain = 10;
    s.players[0].goods.planks = 10;
    const res = train(s, city, 'settler');
    expect(res.ok && res.state.players[0].goods.grain).toBe(6);
    expect(res.ok && res.state.players[0].goods.planks).toBe(6);
    s.players[0].goods.grain = 3;
    const poor = train(s, city, 'settler');
    expect(poor.ok === false && poor.error.code).toBe('notAffordable');
  });

  it('a barracks cannot train settlers, a city center cannot train spearmen', () => {
    const { s, barracks, city } = world();
    const atBarracks = train(s, barracks, 'settler');
    expect(atBarracks.ok === false && atBarracks.error.code).toBe('wrongTrainingBuilding');
    const atCenter = train(s, city, 'spearman');
    expect(atCenter.ok === false && atCenter.error.code).toBe('wrongTrainingBuilding');
    expect(s.cities[0].residents).toBe(4);
  });

  it('the settler appears next turn on a free tile next to the city center', () => {
    const { s, city } = world({ residents: 5 });
    const res = train(s, city, 'settler');
    if (!res.ok) throw new Error('failed');
    expect(res.state.units).toHaveLength(0);
    const next = endTurn(res.state);
    const settler = next.units.find((u) => u.type === 'settler');
    // Not on the city center tile (it would block the city), but right next to it.
    expect(settler).toMatchObject({ owner: 0, hex: neighbors(at(2, 2))[0] });
  });

  it('a settler already queued at a barracks (old save) still finishes', () => {
    const { s, barracks } = world();
    s.training.push({ barracksId: barracks, unit: 'settler', owner: 0 });
    const next = endTurn(s);
    expect(next.units.find((u) => u.type === 'settler')?.hex).toEqual(neighbors(at(1, 2))[0]);
  });

  it('allows one order per barracks per turn', () => {
    const { s, barracks } = world();
    const first = train(s, barracks, 'spearman');
    if (!first.ok) throw new Error('first order failed');
    const second = train(first.state, barracks, 'spearman');
    expect(second.ok === false && second.error.code).toBe('alreadyTraining');
  });

  it('checks level, ownership and cost', () => {
    const { s, barracks } = world();
    const low = train(s, barracks, 'hoplite');
    expect(low.ok === false && low.error).toMatchObject({ code: 'levelTooLow', level: 'polis' });
    const polis = world({ level: 'polis' });
    expect(train(polis.s, polis.barracks, 'hoplite').ok).toBe(true);
    const wrong = train(s, 999, 'spearman');
    expect(wrong.ok === false && wrong.error.code).toBe('notOwnBuilding');
    const cityId = s.cities[0].id;
    expect(train(s, cityId, 'spearman').ok).toBe(false);
    s.players[0].goods.bronze = 0;
    const poor = train(s, barracks, 'spearman');
    expect(poor.ok === false && poor.error).toMatchObject({
      code: 'notAffordable',
      missing: { bronze: 1 },
    });
  });

  it('the unit appears next turn next to the barracks, not on its tile', () => {
    const { s, barracks } = world();
    const res = train(s, barracks, 'spearman');
    if (!res.ok) throw new Error('failed');
    const next = endTurn(res.state);
    expect(next.units).toHaveLength(1);
    expect(next.units[0]).toMatchObject({
      type: 'spearman',
      hex: neighbors(at(1, 2))[0],
      hp: 10,
      movesLeft: 0,
    });
    expect(next.training).toEqual([]);
    expect(next.lastReport?.units.spawned).toBe(1);
  });

  it('prefers a free neighbor inside its own territory, in a fixed order', () => {
    const { s, barracks } = world();
    const res = train(s, barracks, 'spearman');
    if (!res.ok) throw new Error('failed');
    const ring = neighbors(at(1, 2));
    // First neighbor in the fixed order when it is free and inside the territory.
    expect(endTurn(structuredClone(res.state)).units[0].hex).toEqual(ring[0]);
    // A neighbor outside the territory only comes after those inside.
    const outside = structuredClone(res.state);
    outside.territory[tileIndex(outside.map, ring[0])] = -1;
    expect(endTurn(outside).units[0].hex).toEqual(ring[1]);
    // A taken neighbor is skipped.
    const taken = structuredClone(res.state);
    addUnit(taken, 'scout', ring[0]);
    expect(endTurn(taken).units.find((u) => u.type === 'spearman')?.hex).toEqual(ring[1]);
    // Only foreign-territory neighbors are free: the first of them is used.
    const foreign = structuredClone(res.state);
    for (const h of ring) foreign.territory[tileIndex(foreign.map, h)] = -1;
    expect(endTurn(foreign).units[0].hex).toEqual(ring[0]);
  });

  it('uses the barracks tile only if no neighbor is free, waits if that is taken too', () => {
    const { s, barracks } = world();
    const res = train(s, barracks, 'spearman');
    if (!res.ok) throw new Error('failed');
    // Block all six neighbors with enemy units.
    const st = res.state;
    for (const h of neighbors(at(1, 2))) addUnit(st, 'spearman', h, { owner: 1 });
    const onTile = endTurn(structuredClone(st));
    expect(onTile.units.find((u) => u.owner === 0)?.hex).toEqual(at(1, 2));
    // The barracks tile is taken, too: the order waits.
    addUnit(st, 'spearman', at(1, 2), { owner: 1 });
    const waiting = endTurn(st);
    expect(waiting.units.filter((u) => u.owner === 0)).toHaveLength(0);
    expect(waiting.training).toHaveLength(1);
    // Free the barracks tile: it appears next turn.
    waiting.units = waiting.units.filter(
      (u) => !(u.owner === 1 && u.hex.q === at(1, 2).q && u.hex.r === at(1, 2).r),
    );
    const later = endTurn(waiting);
    expect(later.units.filter((u) => u.owner === 0)).toHaveLength(1);
  });
});

describe('new units', () => {
  /** The spawned unit after ordering it and ending the turn. */
  function spawned(type: 'spearman' | 'settler') {
    const { s, barracks, city } = world({ residents: 5 });
    const res = train(s, type === 'settler' ? city : barracks, type);
    if (!res.ok) throw new Error('failed');
    const next = endTurn(res.state);
    return { next, unit: next.units.find((u) => u.type === type)! };
  }

  it.each(['spearman', 'settler'] as const)('a new %s cannot act until the next turn', (type) => {
    const { next, unit } = spawned(type);
    expect(unit).toMatchObject({ movesLeft: 0, hasMoved: true, attacked: true, acted: false });
    expect(isFreshUnit(unit)).toBe(true);
    expect(reachableTiles(next, unit.id)).toEqual([]);
    expect(attackTargets(next, unit.id)).toEqual([]);
    for (const h of neighbors(unit.hex)) {
      const res = applyAction(next, { type: 'move', unitId: unit.id, to: h });
      expect(res.ok).toBe(false);
    }
    const later = endTurn(next);
    const ready = later.units.find((u) => u.id === unit.id)!;
    expect(isFreshUnit(ready)).toBe(false);
    expect(ready).toMatchObject({
      movesLeft: UNITS[type].movement,
      hasMoved: false,
      attacked: false,
    });
    expect(reachableTiles(later, unit.id).length).toBeGreaterThan(0);
  });

  it('a new ship waits a turn as well', () => {
    const s = makeTestState(['pppcc', 'pppcc', 'pppcc'], { goods: RICH });
    addCity(s, at(1, 1), { level: 'polis' });
    const harbor = addBuilding(s, 'harbor', at(2, 1));
    s.training.push({ barracksId: harbor, unit: 'transport', owner: 0 });
    const next = endTurn(s);
    const ship = next.units.find((u) => u.type === 'transport')!;
    expect(isFreshUnit(ship)).toBe(true);
    expect(reachableTiles(next, ship.id)).toEqual([]);
    const later = endTurn(next);
    expect(isFreshUnit(later.units.find((u) => u.id === ship.id)!)).toBe(false);
    expect(reachableTiles(later, ship.id).length).toBeGreaterThan(0);
  });

  it('a unit that attacked is not fresh', () => {
    const s = makeTestState(['pppp']);
    const a = addUnit(s, 'spearman', at(0, 0));
    const d = addUnit(s, 'spearman', at(1, 0), { owner: 1 });
    s.players.push({ ...structuredClone(s.players[0]), id: 1, isHuman: false });
    const res = applyAction(s, { type: 'attack', unitId: a, targetId: d });
    if (!res.ok) throw new Error('attack failed');
    expect(isFreshUnit(res.state.units.find((u) => u.id === a)!)).toBe(false);
  });

  it('a fresh unit still counterattacks', () => {
    const { next, unit } = spawned('spearman');
    const enemyHex = neighbors(unit.hex).find((h) => isFreeLand(next, h))!;
    const enemy = addUnit(next, 'spearman', enemyHex, { owner: 1 });
    next.players.push({ ...structuredClone(next.players[0]), id: 1, isHuman: false });
    next.currentPlayer = 1;
    const res = applyAction(next, { type: 'attack', unitId: enemy, targetId: unit.id });
    if (!res.ok) throw new Error('attack failed');
    expect(res.state.units.find((u) => u.id === enemy)!.hp).toBeLessThan(UNITS.spearman.hp);
  });
});

describe('turn: healing, reset, upkeep', () => {
  it('heals +2 idle outside own territory and +4 inside, not after acting, capped', () => {
    const s = makeTestState(['pppp'], { ownAll: false });
    s.territory[0] = 0; // only tile (0,0) is ours
    const inside = addUnit(s, 'spearman', at(0, 0), { hp: 3 });
    const outside = addUnit(s, 'spearman', at(2, 0), { hp: 3 });
    const acted = addUnit(s, 'spearman', at(1, 0), { hp: 3, acted: true });
    const nearFull = addUnit(s, 'spearman', at(3, 0), { hp: 9 });
    s.players[0].goods.grain = 50;
    s.players[0].goods.drachmas = 50;
    const next = endTurn(s);
    const hp = (id: number) => next.units.find((u) => u.id === id)!.hp;
    expect(hp(inside)).toBe(7);
    expect(hp(outside)).toBe(5);
    expect(hp(acted)).toBe(3);
    expect(hp(nearFull)).toBe(10);
  });

  it('resets movement and flags', () => {
    const s = makeTestState(['pppp']);
    s.players[0].goods.grain = 5;
    const id = addUnit(s, 'scout', at(0, 0), { movesLeft: 0, hasMoved: true, acted: true });
    const u = endTurn(s).units.find((x) => x.id === id)!;
    expect(u).toMatchObject({ movesLeft: 3, hasMoved: false, acted: false });
  });

  it('units eat 1 food each after the residents (fish first)', () => {
    const s = makeTestState(['ppppp', 'ppppp', 'ppppp']);
    addCity(s, at(2, 1), { residents: 4 });
    s.players[0].goods.fish = 1;
    s.players[0].goods.grain = 5;
    s.players[0].goods.drachmas = 10;
    addUnit(s, 'spearman', at(0, 0));
    addUnit(s, 'spearman', at(4, 2));
    const next = endTurn(s);
    // City eats 2 (fish 1 + grain 1) and produces 2 grain; units eat 2 grain.
    expect(next.lastReport?.units).toEqual({
      spawned: 0,
      upkeepEaten: { grain: 2 },
      upkeepPaid: 2,
      hungry: false,
      unpaid: false,
      starving: false,
      lost: 0,
    });
    // (The city's taxes come on top of the stock.)
    expect(next.lastReport?.units.upkeepPaid).toBe(2);
    expect(next.players[0].goods.grain).toBe(5 + 2 - 1 - 2);
    expect(next.lastReport?.delta.grain).toBe(2 - 1 - 2);
    expect(next.units.every((u) => u.hp === 10)).toBe(true);
  });

  it('starving units lose 2 HP each; units at 0 HP are removed', () => {
    const s = makeTestState(['pppp']);
    const a = addUnit(s, 'spearman', at(0, 0), { acted: true });
    const b = addUnit(s, 'scout', at(1, 0), { hp: 2, acted: true });
    s.players[0].goods.grain = 1;
    const next = endTurn(s);
    expect(next.lastReport?.units).toMatchObject({
      starving: true,
      lost: 1,
      upkeepEaten: { grain: 1 },
    });
    // Idle healing happened before hunger (acted -> no healing here).
    expect(next.units.find((u) => u.id === a)?.hp).toBe(8);
    expect(next.units.find((u) => u.id === b)).toBeUndefined();
  });

  /** Two idle spearmen without a city; food and pay as given. */
  function upkeepWorld(grain: number, drachmas: number) {
    const s = makeTestState(['pppp']);
    const a = addUnit(s, 'spearman', at(0, 0), { acted: true });
    const b = addUnit(s, 'spearman', at(1, 0), { acted: true });
    s.players[0].goods.grain = grain;
    s.players[0].goods.drachmas = drachmas;
    return { s, a, b };
  }

  it('units cost 1 drachma each; fed and paid units are unharmed', () => {
    const { s } = upkeepWorld(5, 5);
    const next = endTurn(s);
    expect(next.players[0].goods.drachmas).toBe(3);
    expect(next.lastReport?.units).toMatchObject({ upkeepPaid: 2, unpaid: false, starving: false });
    expect(next.units.every((u) => u.hp === 10)).toBe(true);
  });

  it('missing drachmas alone hurt every unit once', () => {
    const { s } = upkeepWorld(5, 1);
    const next = endTurn(s);
    expect(next.players[0].goods.drachmas).toBe(0);
    expect(next.players[0].goods.grain).toBe(3);
    expect(next.lastReport?.units).toMatchObject({
      upkeepPaid: 1,
      hungry: false,
      unpaid: true,
      starving: true,
    });
    expect(next.units.map((u) => u.hp)).toEqual([8, 8]);
  });

  it('missing food alone hurts every unit once and the pay is still paid', () => {
    const { s } = upkeepWorld(1, 5);
    const next = endTurn(s);
    expect(next.players[0].goods.drachmas).toBe(3);
    expect(next.lastReport?.units).toMatchObject({ hungry: true, unpaid: false, starving: true });
    expect(next.units.map((u) => u.hp)).toEqual([8, 8]);
  });

  it('food and pay both short: still only one hit', () => {
    const { s } = upkeepWorld(0, 0);
    const next = endTurn(s);
    expect(next.lastReport?.units).toMatchObject({ hungry: true, unpaid: true, starving: true });
    expect(next.units.map((u) => u.hp)).toEqual([8, 8]);
  });

  it('passengers aboard ships cost food and pay', () => {
    const s = makeTestState(['cccc', 'pppp', 'cccc']);
    addUnit(s, 'transport', at(0, 0), { acted: true });
    addUnit(s, 'spearman', at(1, 1), { acted: true });
    // The passenger sits on the ship's tile.
    const passenger = addUnit(s, 'spearman', at(0, 0), { acted: true });
    s.units.find((u) => u.id === passenger)!.aboard = s.units[0].id;
    s.players[0].goods.grain = 10;
    s.players[0].goods.drachmas = 10;
    const next = endTurn(s);
    // Three units pay: the ship, the spearman and the passenger.
    expect(next.players[0].goods.drachmas).toBe(7);
    expect(next.lastReport?.units.upkeepEaten).toEqual({ grain: 3 });
  });
});

describe('determinism and JSON', () => {
  it('same actions give the same state; units survive a JSON round trip', () => {
    const run = () => {
      let s = createGameState('units-det', { sandbox: true });
      const center = s.buildings[0].hex;
      void center;
      s.units.push({
        id: s.nextId++,
        type: 'scout',
        owner: 0,
        hex: s.cities[0].center,
        hp: 5,
        movesLeft: 3,
        hasMoved: false,
        acted: false,
        attacked: false,
        capturing: null,
        order: null,
        aboard: null,
      });
      s = endTurn(s);
      return s;
    };
    const a = run();
    const b = run();
    expect(a).toEqual(b);
    expect(JSON.parse(JSON.stringify(a))).toEqual(a);
    expect(a.units.filter((u) => u.owner === 0)).toHaveLength(1);
  });
});
