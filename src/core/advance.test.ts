// Advancing a city and marketplace trading, through applyAction.

import { describe, expect, it } from 'vitest';
import { BUILDINGS, CITY_LEVEL_DEFS, type Goods } from '../data';
import { range } from './hex';
import { tileIndex } from './map';
import { applyAction, type Action } from './actions';
import { advanceCheck, previewProduction } from './rules';
import type { GameState } from './state';
import { addBuilding, addCity, at, makeTestState } from './testing';

const POLIS_COST: Goods = { planks: 20, stone: 20, drachmas: 30 };

/** A city at (1,1); `oil` = true adds an olive grove + oil press (2 oil per turn) next to it. */
function cityState(goods: Goods = {}, residents = 20, oil = false): GameState {
  const s = makeTestState(['ppppp', 'ppppp', 'ppppp'], { goods });
  addCity(s, at(1, 1), { radius: 4, residents });
  if (oil) {
    addBuilding(s, 'oliveGrove', at(2, 1));
    addBuilding(s, 'oilPress', at(3, 1));
  }
  return s;
}

function code(s: GameState, a: Action): string {
  const r = applyAction(s, a);
  return r.ok ? 'ok' : r.error.code;
}

describe('advanceCity', () => {
  const advance = (id: number): Action => ({ type: 'advanceCity', cityId: id });

  it('fails in order: notOwnCity, notEnoughResidents, supplyNotReady, notAffordable', () => {
    expect(code(cityState(POLIS_COST), advance(99))).toBe('notOwnCity');
    const other = cityState(POLIS_COST);
    other.cities[0].owner = 1;
    expect(code(other, advance(other.cities[0].id))).toBe('notOwnCity');

    const id = 1;
    expect(code(cityState({}, 19, true), advance(id))).toBe('notEnoughResidents');
    // No oil production: makes 0, needs ceil(20 / 10) = 2 per turn (stock does not help).
    const r = applyAction(cityState({ ...POLIS_COST, oil: 50 }, 20), advance(id));
    expect(r).toMatchObject({
      ok: false,
      error: { code: 'supplyNotReady', good: 'oil', made: 0, needed: 2 },
    });
    const poor = applyAction(cityState({ planks: 20, stone: 5 }, 20, true), advance(id));
    expect(poor).toMatchObject({
      ok: false,
      error: { code: 'notAffordable', missing: { stone: 15, drachmas: 30 } },
    });
  });

  it('success pays the cost and raises the level', () => {
    const s = cityState({ ...POLIS_COST, wood: 5 }, 20, true);
    const r = applyAction(s, advance(1));
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.state.cities[0]).toMatchObject({ level: 'polis' });
    expect(r.state.players[0].goods).toMatchObject({ planks: 0, stone: 0, drachmas: 0, wood: 5 });
    expect(s.cities[0].level).toBe('settlement');
  });

  it('metropolis needs 50 residents, wine production and bronze', () => {
    const s = cityState({ planks: 40, stone: 40, drachmas: 80, bronze: 10 }, 50);
    s.cities[0].level = 'polis';
    // 50 residents need ceil(50 / 10) = 5 wine at the Metropolis; nothing makes wine yet.
    const r = applyAction(s, advance(1));
    expect(r).toMatchObject({
      ok: false,
      error: { code: 'supplyNotReady', good: 'wine', made: 0, needed: 5 },
    });
    const check = advanceCheck(s, 1)!;
    expect(check.supply).toEqual({ good: 'wine', made: 0, needed: 5, ok: false });
    // With a (fake) production report of 5 wine per turn the supply is fine.
    const report = previewProduction(s, 0);
    report.buildings.push({
      buildingId: 1,
      status: { kind: 'producing' },
      produced: { wine: 5 },
      consumed: {},
    });
    expect(advanceCheck(s, 1, report)).toMatchObject({
      supply: { made: 5, needed: 5, ok: true },
      canAdvance: true,
    });
  });

  it('made / needed counts the needs of all other own cities', () => {
    const s = makeTestState(['ppppppppp', 'ppppppppp', 'ppppppppp'], {
      goods: { ...POLIS_COST },
    });
    const a = addCity(s, at(1, 1), { residents: 20 });
    // A second city that already is a Polis with 20 residents: it uses 2 oil per turn.
    addCity(s, at(7, 1), { residents: 20, level: 'polis' });
    addBuilding(s, 'oliveGrove', at(2, 1));
    addBuilding(s, 'oilPress', at(3, 1));
    // One press makes 2 oil; city A would need 2 itself + 2 for the Polis = 4.
    expect(advanceCheck(s, a)).toMatchObject({
      supply: { good: 'oil', made: 2, needed: 4, ok: false },
      canAdvance: false,
    });
    addBuilding(s, 'oliveGrove', at(2, 0));
    addBuilding(s, 'oilPress', at(3, 0));
    expect(advanceCheck(s, a)).toMatchObject({
      supply: { made: 4, needed: 4, ok: true },
      canAdvance: true,
    });
  });

  it('the top level gives cityMaxLevel', () => {
    const s = cityState({}, 60);
    s.cities[0].level = 'metropolis';
    expect(code(s, advance(1))).toBe('cityMaxLevel');
    expect(advanceCheck(s, 1)).toMatchObject({ to: null, canAdvance: false });
  });

  it('advanceCheck reflects every field', () => {
    expect(advanceCheck(cityState(), 99)).toBeNull();
    const s = cityState({ planks: 25, stone: 5 }, 12, true);
    expect(advanceCheck(s, 1)).toEqual({
      to: 'polis',
      residents: { have: 12, need: 20, ok: false },
      supply: { good: 'oil', made: 2, needed: 2, ok: true },
      cost: { cost: POLIS_COST, missing: { stone: 15, drachmas: 30 }, ok: false },
      canAdvance: false,
    });
    const ready = advanceCheck(cityState(POLIS_COST, 20, true), 1)!;
    expect(ready).toMatchObject({ canAdvance: true, cost: { missing: {}, ok: true } });
  });
});

describe('trade', () => {
  function marketState(goods: Goods): GameState {
    const s = cityState(goods, 4);
    addBuilding(s, 'marketplace', at(2, 1));
    return s;
  }
  const trade = (good: 'wood' | 'drachmas', direction: 'sell' | 'buy', lots: number): Action => ({
    type: 'trade',
    good,
    direction,
    lots,
  });

  it('sells 2 goods per drachma and buys 1 good for 3 drachmas', () => {
    const s = marketState({ wood: 10, drachmas: 7 });
    const sold = applyAction(s, trade('wood', 'sell', 3));
    expect(sold.ok && sold.state.players[0].goods).toMatchObject({ wood: 4, drachmas: 10 });
    const bought = applyAction(s, trade('wood', 'buy', 2));
    expect(bought.ok && bought.state.players[0].goods).toMatchObject({ wood: 12, drachmas: 1 });
  });

  it('needs a connected, staffed, unpaused marketplace', () => {
    const none = cityState({ wood: 10 }, 4);
    expect(code(none, trade('wood', 'sell', 1))).toBe('noMarketplace');
    const far = cityState({ wood: 10 }, 4);
    addBuilding(far, 'marketplace', at(4, 0));
    expect(code(far, trade('wood', 'sell', 1))).toBe('noMarketplace');
    const paused = marketState({ wood: 10 });
    paused.buildings[1].paused = true;
    expect(code(paused, trade('wood', 'sell', 1))).toBe('noMarketplace');
  });

  it('rejects drachmas, short stock and invalid lots', () => {
    const s = marketState({ wood: 3, drachmas: 5 });
    expect(code(s, trade('drachmas', 'sell', 1))).toBe('cannotTradeGood');
    expect(applyAction(s, trade('wood', 'sell', 2))).toMatchObject({
      ok: false,
      error: { code: 'notAffordable', missing: { wood: 1 } },
    });
    expect(applyAction(s, trade('wood', 'buy', 2))).toMatchObject({
      ok: false,
      error: { code: 'notAffordable', missing: { drachmas: 1 } },
    });
    expect(code(s, trade('wood', 'sell', 0))).toBe('invalidAmount');
    expect(code(s, trade('wood', 'sell', 1.5))).toBe('invalidAmount');
  });
});

describe('city land grows with the level', () => {
  const BIG = Array.from({ length: 15 }, () => 'p'.repeat(15));
  const center = at(7, 7);

  /** A city with free land around it; `level` is the level before advancing. */
  function landState(level: 'settlement' | 'polis') {
    const s = makeTestState(BIG, {
      ownAll: false,
      goods: { planks: 99, stone: 99, drachmas: 999, bronze: 99 },
    });
    addCity(s, center, { residents: 20, level });
    addBuilding(s, 'oliveGrove', at(8, 7));
    addBuilding(s, 'oilPress', at(9, 7));
    // Three vineyard + winery pairs in a row west of the city (6 wine per turn).
    for (let i = 0; i < 3; i++) {
      addBuilding(s, 'vineyard', at(6 - 2 * i, 7));
      addBuilding(s, 'winery', at(5 - 2 * i, 7));
    }
    return s;
  }
  const advance: Action = { type: 'advanceCity', cityId: 1 };
  const ownedWithin = (s: GameState, radius: number) =>
    range(center, radius).filter((h) => s.territory[tileIndex(s.map, h)] === 0).length;

  it('the settlement radius equals what founding a city claims', () => {
    expect(CITY_LEVEL_DEFS.settlement.territoryRadius).toBe(BUILDINGS.cityCenter.territoryRadius);
  });

  it('Polis claims radius 3, Metropolis radius 4, with tileCity set', () => {
    const s = landState('settlement');
    expect(ownedWithin(s, 3)).toBe(range(center, 2).length);
    const r1 = applyAction(s, advance);
    expect(r1.ok).toBe(true);
    if (!r1.ok) return;
    const polis = r1.state;
    expect(polis.cities[0].level).toBe('polis');
    const ring3 = range(center, 3);
    expect(ring3.every((h) => polis.territory[tileIndex(polis.map, h)] === 0)).toBe(true);
    expect(ring3.every((h) => polis.tileCity[tileIndex(polis.map, h)] === 1)).toBe(true);
    expect(ownedWithin(polis, 4)).toBe(ring3.length);

    // Enough residents, oil (3 presses make 6) and wine (3 wineries make 6) for a Metropolis.
    polis.cities[0].residents = 50;
    for (let i = 0; i < 2; i++) {
      addBuilding(polis, 'oliveGrove', at(8, 8 + i));
      addBuilding(polis, 'oilPress', at(9, 8 + i));
    }
    const r2 = applyAction(polis, advance);
    expect(r2.ok).toBe(true);
    if (!r2.ok) return;
    const metro = r2.state;
    expect(metro.cities[0].level).toBe('metropolis');
    expect(range(center, 4).every((h) => metro.tileCity[tileIndex(metro.map, h)] === 1)).toBe(true);
    // The input state is not mutated.
    expect(ownedWithin(s, 3)).toBe(range(center, 2).length);
  });

  it('leaves tiles of another civ or another own city untouched', () => {
    const s = landState('settlement');
    const foreign = tileIndex(s.map, at(10, 7));
    s.territory[foreign] = 1;
    const mine = tileIndex(s.map, at(7, 10));
    s.territory[mine] = 0;
    s.tileCity[mine] = 77;
    const r = applyAction(s, advance);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.state.territory[foreign]).toBe(1);
    expect(r.state.tileCity[foreign]).toBe(-1);
    expect(r.state.territory[mine]).toBe(0);
    expect(r.state.tileCity[mine]).toBe(77);
  });
});
