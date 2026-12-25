import { describe, expect, it } from 'vitest';
import { applyAction, type Action } from '../actions';
import { GOOD_IDS, type Stock } from '../../data';
import type { GameState } from '../state';
import { addBuilding, addCity, addUnit, at, makeTestState } from '../testing';

const ROW = 'pppppppppppppppp';

function setup(): GameState {
  const s = makeTestState([ROW, ROW, ROW, ROW, ROW]);
  const goods = {} as Stock;
  for (const id of GOOD_IDS) goods[id] = 1000;
  s.players[0].goods = goods;
  s.players.push({
    id: 1,
    isHuman: false,
    civ: null,
    name: '',
    color: 1,
    alive: true,
    goods: { ...goods },
    explored: s.map.tiles.map(() => true),
    eventsSeen: 0,
  });
  addCity(s, at(15, 4), { owner: 1, radius: 0 });
  return s;
}

function act(s: GameState, a: Action): GameState {
  const r = applyAction(s, a);
  if (!r.ok) throw new Error(`Action failed: ${r.error.code}`);
  return r.state;
}
const unitOf = (s: GameState, id: number) => s.units.find((u) => u.id === id)!;
const guard = (s: GameState, unitId: number) => act(s, { type: 'setGuard', unitId, on: true });

describe('setGuard', () => {
  it('sets and clears, ends the order and costs no movement', () => {
    const s = setup();
    const id = addUnit(s, 'spearman', at(0, 0));
    const ordered = act(s, { type: 'setOrder', unitId: id, to: at(8, 0) });
    const left = unitOf(ordered, id).movesLeft;
    const on = guard(ordered, id);
    expect(unitOf(on, id).guard).toEqual({ seenEnemies: [] });
    expect(unitOf(on, id).order).toBeNull();
    expect(unitOf(on, id).movesLeft).toBe(left);
    const off = act(on, { type: 'setGuard', unitId: id, on: false });
    expect('guard' in unitOf(off, id)).toBe(false);
  });

  it('rejects foreign units and passengers', () => {
    const s = setup();
    const foreign = addUnit(s, 'spearman', at(0, 0), { owner: 1 });
    const passenger = addUnit(s, 'spearman', at(1, 0));
    unitOf(s, passenger).aboard = addUnit(s, 'transport', at(1, 0));
    const code = (unitId: number) => {
      const r = applyAction(s, { type: 'setGuard', unitId, on: true });
      return r.ok ? 'ok' : r.error.code;
    };
    expect(code(foreign)).toBe('notOwnUnit');
    expect(code(999)).toBe('notOwnUnit');
    expect(code(passenger)).toBe('passengerCannotAct');
  });

  it('a guard still heals and survives JSON', () => {
    const s = setup();
    const id = addUnit(s, 'spearman', at(0, 0), { hp: 3 });
    let r = JSON.parse(JSON.stringify(guard(s, id))) as GameState;
    r = act(r, { type: 'endTurn' });
    expect(unitOf(r, id).hp).toBeGreaterThan(3);
    expect(unitOf(r, id).guard).toBeDefined();
    expect(r.lastReport!.woken).toEqual([]);
  });

  it('a settler on guard is not idle', () => {
    const s = setup();
    const id = addUnit(s, 'settler', at(0, 0));
    let r = act(s, { type: 'endTurn' });
    expect(unitOf(r, id).idleTurns).toBe(1);
    r = guard(r, id);
    r = act(act(r, { type: 'endTurn' }), { type: 'endTurn' });
    expect(unitOf(r, id).idleTurns).toBeUndefined();
  });
});

describe('the guard ends', () => {
  function guarding(type: 'spearman' | 'archer' = 'spearman') {
    const s = setup();
    const id = addUnit(s, type, at(3, 2));
    return { s: guard(s, id), id };
  }

  it('on a move, an order or a group order', () => {
    const { s, id } = guarding();
    const actions: Action[] = [
      { type: 'move', unitId: id, to: at(4, 2) },
      { type: 'setOrder', unitId: id, to: at(9, 2) },
      { type: 'setGroupOrder', unitIds: [id], to: at(9, 2) },
      { type: 'setGroupOrder', unitIds: [id], to: at(3, 2) },
    ];
    for (const a of actions) expect(unitOf(act(s, a), id).guard).toBeUndefined();
  });

  it('when the unit attacks a unit or a tower', () => {
    const { s, id } = guarding();
    const enemy = addUnit(s, 'spearman', at(4, 2), { owner: 1 });
    const attacked = act(s, { type: 'attack', unitId: id, targetId: enemy });
    expect(unitOf(attacked, id).guard).toBeUndefined();
    const t = guarding();
    const tower = addBuilding(t.s, 'borderTower', at(4, 2), 1);
    const hit = act(t.s, { type: 'attackTower', unitId: t.id, buildingId: tower });
    expect(unitOf(hit, t.id).guard).toBeUndefined();
  });

  it('when the unit is attacked or shot', () => {
    const { s, id } = guarding();
    const enemy = addUnit(s, 'spearman', at(4, 2), { owner: 1 });
    s.currentPlayer = 1;
    const attacked = act(s, { type: 'attack', unitId: enemy, targetId: id });
    expect(unitOf(attacked, id).guard).toBeUndefined();
    const t = guarding();
    addBuilding(t.s, 'borderTower', at(5, 2), 1);
    const shot = act(t.s, { type: 'endTurn' });
    expect(unitOf(shot, t.id).guard).toBeUndefined();
    expect(shot.lastReport!.woken).toEqual([]);
  });

  it('when a new enemy comes into sight, with a report', () => {
    const s = setup();
    const id = addUnit(s, 'spearman', at(3, 2));
    addUnit(s, 'spearman', at(5, 2), { owner: 1 });
    let r = guard(s, id);
    // The enemy that was there before does not wake the guard.
    r = act(r, { type: 'endTurn' });
    expect(unitOf(r, id).guard).toBeDefined();
    addUnit(r, 'spearman', at(1, 2), { owner: 1 });
    r = act(r, { type: 'endTurn' });
    expect(unitOf(r, id).guard).toBeUndefined();
    expect(r.lastReport!.woken).toEqual([{ unitId: id, unitType: 'spearman', hex: at(3, 2) }]);
  });
});
