// Situations found in the review of the army rules.
import { describe, expect, it } from 'vitest';
import { applyAction, type Action } from '../actions';
import { GOOD_IDS, type Stock, type UnitId } from '../../data';
import { distance, hexEquals, type Hex } from '../hex';
import { tileIndex } from '../map';
import type { GameState } from '../state';
import { addBuilding, addCity, addUnit, at, makeTestState } from '../testing';
import { goesInCircles } from './orders';

/** A state with a passive enemy (player 1); its city stands on `city` if given. */
function setup(rows: string[], city?: Hex): GameState {
  const s = makeTestState(rows);
  const goods = {} as Stock;
  for (const id of GOOD_IDS) goods[id] = 100000;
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
  addCity(s, city ?? at(rows[0].length - 1, rows.length - 1), { owner: 1, radius: 0 });
  return s;
}

function run(s: GameState, a: Action) {
  const r = applyAction(s, a);
  if (!r.ok) throw new Error(`Action failed: ${r.error.code}`);
  return r;
}
const unitOf = (s: GameState, id: number) => s.units.find((u) => u.id === id)!;
const endTurn = (s: GameState) => run(s, { type: 'endTurn' }).state;
const march = (s: GameState, unitIds: number[], to: Hex) =>
  run(s, { type: 'setGroupOrder', unitIds, to });
const units = (s: GameState, type: UnitId, spots: [number, number][]) =>
  spots.map(([c, r]) => addUnit(s, type, at(c, r)));

describe('army review repros', () => {
  it('1: a tower the order knew about does not stop the army', () => {
    const s = setup([
      'mppppmpppppppppp',
      'pppppppppppppppp',
      'mppppppppppppppp',
      'pppppppppppmpppp',
      'ppmpppmmppmpmmpp',
      'pfpppfpppppppppp',
      'pmpppmfppppppppf',
      'pppmmpmppmmppppm',
      'mppppmfmmpmppppm',
    ]);
    addBuilding(s, 'borderTower', at(7, 2), 1);
    const ids = [addUnit(s, 'horseman', at(1, 3)), addUnit(s, 'spearman', at(3, 8))];
    let r = march(s, ids, at(12, 6)).state;
    for (let i = 0; i < 20; i++) {
      r = endTurn(r);
      expect(r.lastReport!.orders.map((o) => o.outcome)).not.toContain('fireAhead');
    }
    expect(r.units.filter((u) => u.order)).toEqual([]);
  });

  it('2: an archer leaves the empty city center to the melee units', () => {
    const s = setup(
      Array.from({ length: 7 }, () => 'p'.repeat(16)),
      at(8, 3),
    );
    const archer = addUnit(s, 'archer', at(8, 4));
    const hoplites = units(s, 'hoplite', [
      [7, 5],
      [7, 4],
    ]);
    const r = march(s, [archer, ...hoplites], at(8, 3)).state;
    expect(hexEquals(unitOf(r, archer).hex, at(8, 3))).toBe(false);
    const after = endTurn(r);
    expect(distance(unitOf(after, archer).hex, at(8, 3))).toBe(2);
  });

  it('3a: nobody retreats from a target whose surroundings are out of reach', () => {
    const wall = 'm'.repeat(12);
    const s = setup([wall, 'ppppppppmpmm', wall, 'p'.repeat(12)]);
    addUnit(s, 'hoplite', at(9, 1), { owner: 1 });
    const ids = units(s, 'spearman', [
      [7, 1],
      [6, 1],
      [5, 1],
    ]);
    expect(applyAction(s, { type: 'setGroupOrder', unitIds: ids, to: at(9, 1) })).toEqual({
      ok: false,
      error: { code: 'noPath' },
    });
  });

  it('3b: nobody marches to the shore for an enemy across the water', () => {
    const s = setup(Array.from({ length: 7 }, () => 'ppppppppcccppppp'));
    addUnit(s, 'hoplite', at(13, 3), { owner: 1 });
    addUnit(s, 'scout', at(12, 3));
    const ids = units(s, 'spearman', [
      [1, 2],
      [1, 3],
      [1, 4],
    ]);
    expect(applyAction(s, { type: 'setGroupOrder', unitIds: ids, to: at(13, 3) })).toEqual({
      ok: false,
      error: { code: 'noPath' },
    });
  });

  it('4: units do not pace back and forth forever', () => {
    const s = setup(
      ['mpfmmppmpp', 'fmfppfmmmm', 'fppppmmpmm', 'pfpppppmpf', 'ppmmmmpfpp', 'mfmpfmppfp'],
      at(9, 5),
    );
    addBuilding(s, 'borderTower', at(8, 0), 1);
    const ids = [
      ...units(s, 'spearman', [
        [8, 4],
        [5, 1],
      ]),
      ...units(s, 'hoplite', [
        [6, 3],
        [4, 3],
      ]),
      ...units(s, 'horseman', [
        [5, 3],
        [7, 2],
      ]),
    ];
    // Since repro 3 the tower's surroundings count as out of reach: then nothing may happen.
    const first = applyAction(s, { type: 'setGroupOrder', unitIds: ids, to: at(8, 0) });
    let r = first.ok ? first.state : s;
    for (let i = 0; i < 15; i++) {
      // Nobody dies of the tower's fire: only the walking matters here.
      for (const u of r.units) u.hp = 10;
      r = endTurn(r);
    }
    expect(r.units.filter((u) => u.order)).toEqual([]);
  });

  it('4: the loop guard sees pacing, not a march that turns back', () => {
    const s = setup(['p'.repeat(8)]);
    const id = addUnit(s, 'spearman', at(0, 0));
    /** Lets the lone member stand on these columns at the end of turn after turn. */
    const ends = (cols: number[]) => {
      const unit = unitOf(s, id);
      unit.order = { to: at(7, 0), seenEnemies: [] };
      return cols.map((c) => {
        unit.hex = at(c, 0);
        return goesInCircles(s, [unit]);
      });
    };
    expect(ends([1, 2, 1, 2, 1])).toEqual([false, false, false, false, true]);
    // Into a dead end and back the same way.
    expect(ends([1, 2, 3, 4, 3, 2, 1, 0])).not.toContain(true);
  });

  it('5: a single order does not plan through former companions', () => {
    const wall = 'm'.repeat(12);
    const s = setup([wall, 'p'.repeat(12), wall, 'p'.repeat(12)]);
    // Two companions in front: too many for the rear unit to walk through.
    const ids = units(s, 'spearman', [
      [2, 1],
      [1, 1],
      [0, 1],
    ]);
    const r = march(s, ids, at(10, 1)).state;
    expect(applyAction(r, { type: 'setOrder', unitId: ids[2], to: at(10, 1) })).toEqual({
      ok: false,
      error: { code: 'noPath' },
    });
  });

  it('6: a big army on a big map is ordered in reasonable time', () => {
    const rows = Array.from({ length: 40 }, () => 'p'.repeat(40));
    const s = setup(rows);
    addUnit(s, 'hoplite', at(20, 20), { owner: 1 });
    const ids = Array.from({ length: 12 }, (_, i) => addUnit(s, 'spearman', at(1 + i, 1)));
    s.players[0].explored[tileIndex(s.map, at(20, 20))] = true;
    const start = performance.now();
    endTurn(march(s, ids, at(20, 20)).state);
    expect(performance.now() - start).toBeLessThan(2000);
  });

  it('7: a blocked last unit still comes with the arrival of the army', () => {
    const wall = 'm'.repeat(26);
    const s = setup([wall, 'p'.repeat(26), wall, 'p'.repeat(26)]);
    const ids = units(s, 'spearman', [
      [20, 1],
      [0, 1],
    ]);
    let r = march(s, ids, at(22, 1)).state;
    expect(unitOf(r, ids[0]).order).toBeNull();
    // Two settlers in a row: too many to walk through.
    addUnit(r, 'settler', at(3, 1));
    addUnit(r, 'settler', at(4, 1));
    r = endTurn(r);
    expect(unitOf(r, ids[1]).order).toBeNull();
    expect(r.lastReport!.orders.map((o) => [o.unitId, o.outcome, o.army ?? false])).toEqual([
      [ids[1], 'blocked', false],
      [ids[1], 'arrived', true],
    ]);
  });

  it('A: a detour tile never counts as the destination', () => {
    const wall = 'm'.repeat(13);
    const s = setup([wall, 'ppppfppppppmm', 'mmmmpmmmmmmmm', wall, 'p'.repeat(13)]);
    addBuilding(s, 'borderTower', at(10, 1), 1);
    const ids = units(s, 'spearman', [
      [3, 1],
      [2, 1],
    ]);
    let r = march(s, ids, at(10, 1)).state;
    for (let i = 0; i < 12; i++) {
      for (const u of r.units) u.hp = 10;
      r = endTurn(r);
    }
    expect(r.units.filter((u) => u.order)).toEqual([]);
    // Both queue up in the corridor in front of the tower; nobody is left in the side pocket.
    expect(ids.map((id) => unitOf(r, id).hex)).toEqual([at(9, 1), at(8, 1)]);
  });

  it('A: a blocked march does not walk back and call that arrived', () => {
    const wall = 'm'.repeat(16);
    const row = 'p'.repeat(14) + 'mm';
    const s = setup([wall, row, wall, 'p'.repeat(16)]);
    addUnit(s, 'hoplite', at(12, 1), { owner: 1 });
    addUnit(s, 'scout', at(11, 1));
    addUnit(s, 'settler', at(7, 1));
    const id = addUnit(s, 'spearman', at(6, 1));
    const first = applyAction(s, { type: 'setGroupOrder', unitIds: [id], to: at(12, 1) });
    const r = first.ok ? first.state : s;
    expect(distance(unitOf(r, id).hex, at(12, 1))).toBeLessThanOrEqual(6);
  });

  it('B: the loop guard only compares turns without a gap', () => {
    const s = setup(
      [
        'pmppfppppmppp',
        'pppmpmppmpppp',
        'ppmpppppppmmp',
        'pppppmppmmpmp',
        'pmppppmppmppp',
        'mppppppmppmpm',
        'fpppppmpppmpp',
        'pmmpppmppmpmp',
      ],
      at(5, 7),
    );
    addBuilding(s, 'borderTower', at(10, 4), 1);
    // A second city, so that taking the first one does not end the game.
    addCity(s, at(0, 0), { owner: 1, radius: 0 });
    const ids = [
      addUnit(s, 'spearman', at(11, 6)),
      ...units(s, 'spearman', [
        [9, 6],
        [9, 5],
      ]),
      addUnit(s, 'hoplite', at(12, 4)),
      addUnit(s, 'archer', at(11, 4)),
    ];
    let r = march(s, ids, at(5, 7)).state;
    for (let i = 0; i < 30 && !r.result && r.units.some((u) => u.order); i++) {
      for (const u of r.units) u.hp = u.type === 'hoplite' ? 12 : 8;
      const marching = r.units.filter((u) => u.order).length;
      r = endTurn(r);
      const open = r.units.filter((u) => u.order);
      // After an arrival the loop guard has no turns left to compare with.
      if (open.length < marching) expect(open.filter((u) => u.order!.trail)).toEqual([]);
    }
    for (const id of ids) expect(distance(unitOf(r, id).hex, at(5, 7))).toBeLessThanOrEqual(2);
  });
});
