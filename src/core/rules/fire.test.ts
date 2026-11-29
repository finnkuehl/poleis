import { describe, expect, it } from 'vitest';
import { applyAction } from '../actions';
import { militaryConfig, UNITS } from '../../data';
import { distance, hexEquals } from '../hex';
import { tileIndex } from '../map';
import type { GameState } from '../state';
import { addBuilding, addCity, addUnit, at, makeTestState } from '../testing';
import { runDefense } from './defense';
import { fireZone } from './fire';
import { reachableTiles, stepCost } from './movement';
import { planMoveOrder, runMoveOrders, walkOrder } from './orders';
import { updateExplored } from './vision';

/** Adds the enemy player 1 (without a city: tests add what they need). */
function addEnemy(s: GameState, explored = true): void {
  s.players.push({
    id: 1,
    isHuman: false,
    civ: 'sparta',
    name: '',
    color: 1,
    alive: true,
    goods: { ...s.players[0].goods },
    explored: s.map.tiles.map(() => explored),
  });
}

const unitOf = (s: GameState, id: number) => s.units.find((u) => u.id === id)!;
const idx = (s: GameState, col: number, row: number) => tileIndex(s.map, at(col, row));

describe('fireZone', () => {
  it('covers tiles within range 2 of an explored enemy shooter only', () => {
    const s = makeTestState(['pppppppppppp', 'pppppppppppp', 'pppppppppppp', 'pppppppppppp']);
    addEnemy(s);
    addBuilding(s, 'borderTower', at(5, 1), 1);
    const zone = fireZone(s, 0);
    expect(zone[idx(s, 5, 1)]).toBe(true);
    expect(zone[idx(s, 7, 1)]).toBe(true);
    expect(zone[idx(s, 8, 1)]).toBe(false);
    expect(zone[idx(s, 0, 0)]).toBe(false);
    // Own buildings never count.
    addBuilding(s, 'borderTower', at(0, 3), 0);
    expect(fireZone(s, 0)[idx(s, 0, 3)]).toBe(false);
  });

  it('ignores shooters on unexplored tiles and dead owners', () => {
    const s = makeTestState(['pppppppppppp', 'pppppppppppp', 'pppppppppppp', 'pppppppppppp']);
    addEnemy(s);
    addBuilding(s, 'borderTower', at(5, 1), 1);
    s.players[0].explored[idx(s, 5, 1)] = false;
    expect(fireZone(s, 0).some(Boolean)).toBe(false);
    s.players[0].explored[idx(s, 5, 1)] = true;
    s.players[1].alive = false;
    expect(fireZone(s, 0).some(Boolean)).toBe(false);
  });
});

describe('routes and fire zones', () => {
  it('a route goes around a fire zone when it can', () => {
    const s = makeTestState(Array.from({ length: 9 }, () => 'pppppppppppp'));
    addEnemy(s);
    addCity(s, at(5, 4), { owner: 1, radius: 0 });
    const id = addUnit(s, 'scout', at(0, 4));
    const r = planMoveOrder(s, id, at(10, 4));
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const zone = fireZone(s, 0);
    expect(r.plan.path.some((h) => zone[tileIndex(s.map, h)])).toBe(false);
  });

  it('a route goes through the zone when it is the only way', () => {
    const s = makeTestState(['pppppppppppp']);
    addEnemy(s);
    addCity(s, at(5, 0), { owner: 1, radius: 0 });
    const id = addUnit(s, 'scout', at(0, 0));
    const r = planMoveOrder(s, id, at(11, 0));
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const zone = fireZone(s, 0);
    expect(r.plan.path.some((h) => zone[tileIndex(s.map, h)])).toBe(true);
  });

  it('marks an order into the zone as intoFire, others not', () => {
    const s = makeTestState(Array.from({ length: 9 }, () => 'pppppppppppp'));
    addEnemy(s);
    addCity(s, at(8, 4), { owner: 1, radius: 0 });
    const a = addUnit(s, 'spearman', at(0, 4));
    const b = addUnit(s, 'spearman', at(0, 6));
    const r1 = applyAction(s, { type: 'setOrder', unitId: a, to: at(6, 4) });
    expect(r1.ok).toBe(true);
    if (!r1.ok) return;
    const r2 = applyAction(r1.state, { type: 'setOrder', unitId: b, to: at(0, 0) });
    expect(r2.ok).toBe(true);
    if (!r2.ok) return;
    expect(unitOf(r2.state, a).order?.intoFire).toBe(true);
    expect(unitOf(r2.state, b).order?.intoFire).toBeUndefined();
  });

  it('refuses an order whose first walk would end in enemy fire', () => {
    const s = makeTestState(['pppppppppppp']);
    addEnemy(s);
    addCity(s, at(6, 0), { owner: 1, radius: 0 });
    const id = addUnit(s, 'scout', at(2, 0));
    const r = applyAction(s, { type: 'setOrder', unitId: id, to: at(11, 0) });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.code).toBe('fireAhead');
  });
});

describe('orders and fire', () => {
  function shotWorld(): { s: GameState; id: number } {
    const s = makeTestState(Array.from({ length: 5 }, () => 'pppppppppppp'));
    addEnemy(s);
    addBuilding(s, 'borderTower', at(6, 2), 1);
    s.turn = militaryConfig.defense.defenseFromTurn;
    const id = addUnit(s, 'spearman', at(4, 2));
    return { s, id };
  }

  it('stops an order that was shot by surprise (underFire)', () => {
    const { s, id } = shotWorld();
    unitOf(s, id).order = { to: at(0, 0), seenEnemies: [] };
    runDefense(s, 1);
    expect(unitOf(s, id).hp).toBeLessThan(UNITS.spearman.hp);
    const reports = runMoveOrders(s, 0);
    expect(reports).toEqual([{ unitId: id, unitType: 'spearman', outcome: 'underFire' }]);
    expect(unitOf(s, id).order).toBeNull();
  });

  it('does not stop an order given in knowledge of the fire (intoFire)', () => {
    const { s, id } = shotWorld();
    unitOf(s, id).order = { to: at(0, 0), seenEnemies: [], intoFire: true };
    runDefense(s, 1);
    expect(runMoveOrders(s, 0)).toEqual([]);
    expect(unitOf(s, id).order).not.toBeNull();
    expect(unitOf(s, id).order?.shot).toBeUndefined();
  });

  it('stops before entering a tower zone discovered on the way (fireAhead)', () => {
    const s = makeTestState(['pppppppppppp', 'pppppppppppp', 'pppppppppppp'], {
      explored: false,
    });
    addEnemy(s);
    addBuilding(s, 'borderTower', at(7, 1), 1);
    const id = addUnit(s, 'scout', at(0, 1));
    updateExplored(s, 0);
    const unit = unitOf(s, id);
    unit.order = { to: at(11, 1), seenEnemies: [] };
    // First walk: the tower is still hidden.
    expect(walkOrder(s, unit)).toBe('underway');
    unit.movesLeft = 3;
    unit.hasMoved = false;
    expect(walkOrder(s, unit)).toBe('fireAhead');
    expect(unit.order).toBeNull();
    expect(distance(unit.hex, at(7, 1))).toBeGreaterThan(0);
  });
});

describe('enemy watchtowers block movement', () => {
  it('blocks enemy towers, not own towers or enemy city centers', () => {
    const s = makeTestState(['pppppppp']);
    addEnemy(s);
    addBuilding(s, 'borderTower', at(1, 0), 1);
    addBuilding(s, 'borderTower', at(3, 0), 0);
    addCity(s, at(5, 0), { owner: 1, radius: 0 });
    const id = addUnit(s, 'scout', at(2, 0));
    const u = unitOf(s, id);
    expect(stepCost(s, u, at(2, 0), at(1, 0))).toBeNull();
    expect(stepCost(s, u, at(2, 0), at(3, 0))).not.toBeNull();
    u.hex = at(4, 0);
    expect(stepCost(s, u, at(4, 0), at(5, 0))).not.toBeNull();
    const reach = reachableTiles(s, id).map((r) => r.hex);
    expect(reach.some((h) => hexEquals(h, at(1, 0)))).toBe(false);
  });

  it('lets a unit that stands on an enemy tower leave', () => {
    const s = makeTestState(['pppppppp']);
    addEnemy(s);
    addBuilding(s, 'borderTower', at(2, 0), 1);
    const id = addUnit(s, 'scout', at(2, 0));
    const reach = reachableTiles(s, id).map((r) => r.hex);
    expect(reach.some((h) => hexEquals(h, at(3, 0)))).toBe(true);
  });
});

describe('groups spread out', () => {
  it('sends a second unit next to an occupied destination', () => {
    const s = makeTestState(Array.from({ length: 5 }, () => 'pppppppppppp'));
    addUnit(s, 'scout', at(6, 2));
    const b = addUnit(s, 'scout', at(1, 2));
    const r = applyAction(s, { type: 'setOrder', unitId: b, to: at(6, 2) });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const unit = unitOf(r.state, b);
    // 5 tiles away at 3 moves per turn: still walking towards a tile next to the occupied one.
    expect(unit.order).not.toBeNull();
    expect(distance(unit.order!.to, at(6, 2))).toBe(1);
    const turn2 = r.state;
    unit.movesLeft = 3;
    unit.hasMoved = false;
    expect(runMoveOrders(turn2, 0)).toEqual([{ unitId: b, unitType: 'scout', outcome: 'arrived' }]);
    expect(distance(unitOf(turn2, b).hex, at(6, 2))).toBe(1);
  });

  it('moves to a free tile when the destination gets occupied during the walk', () => {
    const s = makeTestState(Array.from({ length: 5 }, () => 'pppppppppppp'));
    const b = addUnit(s, 'scout', at(0, 2));
    const r = applyAction(s, { type: 'setOrder', unitId: b, to: at(8, 2) });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const next = r.state;
    addUnit(next, 'scout', at(8, 2));
    const unit = unitOf(next, b);
    for (let i = 0; i < 4 && unit.order; i++) {
      unit.movesLeft = 3;
      unit.hasMoved = false;
      runMoveOrders(next, 0);
    }
    expect(unit.order).toBeNull();
    expect(distance(unit.hex, at(8, 2))).toBe(1);
  });
});
