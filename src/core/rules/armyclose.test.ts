import { describe, expect, it } from 'vitest';
import { applyAction, type Action } from '../actions';
import { GOOD_IDS, type Stock, type UnitId } from '../../data';
import { distance, hexEquals, type Hex } from '../hex';
import type { GameState } from '../state';
import { addCity, addUnit, at, makeTestState } from '../testing';

const ROW = 'p'.repeat(16);

function setup(rows: string[]): GameState {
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
  addCity(s, at(rows[0].length - 1, rows.length - 1), { owner: 1, radius: 0 });
  return s;
}

function run(s: GameState, a: Action) {
  const r = applyAction(s, a);
  if (!r.ok) throw new Error(`Action failed: ${r.error.code}`);
  return r;
}
const unitOf = (s: GameState, id: number) => s.units.find((u) => u.id === id)!;

/** Orders the army and ends turns until no member has an order (at most `turns` times). */
function play(s: GameState, ids: number[], to: Hex, turns = 30) {
  const first = run(s, { type: 'setGroupOrder', unitIds: ids, to });
  let state = first.state;
  const reports = [];
  for (let i = 0; i < turns && state.units.some((u) => u.order); i++) {
    state = run(state, { type: 'endTurn' }).state;
    reports.push(...state.lastReport!.orders);
  }
  return { state, reports, outcome: first.groupOutcome!, first: first.state };
}

/** Units that the test's shooting enemy did not remove. */
const alive = (s: GameState, ids: number[]) => ids.filter((id) => s.units.some((u) => u.id === id));

describe('closing up around a target', () => {
  it('the siege: nobody wanders around the back of the enemy', () => {
    const s = setup(Array.from({ length: 26 }, () => 'p'.repeat(20)));
    const target = at(8, 20);
    addUnit(s, 'hoplite', target, { owner: 1 });
    addCity(s, at(7, 20), { owner: 1, radius: 0 });
    const army: [UnitId, number, number][] = [
      ['hoplite', 9, 19],
      ['hoplite', 9, 20],
      ['archer', 9, 21],
      ['spearman', 10, 20],
      ['archer', 11, 19],
      ['hoplite', 10, 19],
      ['spearman', 10, 18],
      ['horseman', 11, 20],
    ];
    const ids = army.map(([t, c, r]) => addUnit(s, t, at(c, r)));
    const { state, first } = play(s, ids, target, 2);
    // Only the rear two still have an open spot next to the enemy to go to, on the near flank.
    expect(first.units.filter((u) => u.order).length).toBeLessThanOrEqual(2);
    expect(state.units.filter((u) => u.order)).toEqual([]);
    ids.forEach((id, i) => {
      const before = distance(at(army[i][1], army[i][2]), target);
      expect(distance(unitOf(state, id).hex, target)).toBeLessThanOrEqual(before);
    });
  });

  it('a long way around water is not wandering', () => {
    const s = setup([ROW, 'p' + 'c'.repeat(14) + 'p', ROW, ROW, ROW]);
    const target = at(2, 2);
    addUnit(s, 'hoplite', target, { owner: 1 });
    const ids = [1, 2, 3].map((c) => addUnit(s, 'spearman', at(c, 0)));
    s.players[0].explored = s.map.tiles.map(() => true);
    const { state } = play(s, ids, target);
    for (const id of alive(state, ids)) {
      expect(distance(unitOf(state, id).hex, target)).toBeLessThanOrEqual(2);
    }
  });

  it('an enemy in a narrow pass: the army queues up in front of him', () => {
    const wall = 'mmmmmmmmmmmmmmmm';
    const s = setup([wall, ROW, wall, ROW]);
    const target = at(10, 1);
    addUnit(s, 'hoplite', target, { owner: 1 });
    // The front already sees him, so he does not stop the march.
    const ids = [3, 4, 5, 6, 7, 8].map((c) => addUnit(s, 'spearman', at(c, 1)));
    const { state } = play(s, ids, target);
    expect(state.units.filter((u) => u.order)).toEqual([]);
    expect(ids.map((id) => unitOf(state, id).hex)).toEqual([4, 5, 6, 7, 8, 9].map((c) => at(c, 1)));
  });

  it('reports the arrival of an army once', () => {
    const s = setup([ROW, ROW, ROW, ROW, ROW]);
    const ids = [0, 3, 6].map((c) => addUnit(s, 'spearman', at(c, 2)));
    const { reports } = play(s, ids, at(10, 2));
    expect(reports).toEqual([
      expect.objectContaining({ outcome: 'arrived', army: true, unitType: 'spearman' }),
    ]);
  });
});

describe('every group order ends', () => {
  /** Small deterministic random numbers for the test maps. */
  const random = (seed: number) => () => (seed = (seed * 48271) % 2147483647) / 2147483647;

  it('for random armies on random maps, and nobody ends farther away', () => {
    for (let seed = 1; seed <= 20; seed++) {
      const rnd = random(seed * 977);
      const rows = Array.from({ length: 10 }, () =>
        Array.from({ length: 14 }, () => {
          const x = rnd();
          return x < 0.08 ? 'm' : x < 0.14 ? 'c' : x < 0.25 ? 'f' : 'p';
        }).join(''),
      );
      const s = setup(rows);
      const free: Hex[] = [];
      for (let col = 0; col < 14; col++) {
        for (let row = 0; row < 10; row++) {
          if ('pf'.includes(rows[row][col]) && !(col === 13 && row === 9)) free.push(at(col, row));
        }
      }
      const take = () => free.splice(Math.floor(rnd() * free.length), 1)[0];
      const target = take();
      if (seed % 2 === 0) addUnit(s, 'hoplite', target, { owner: 1 });
      const types: UnitId[] = ['spearman', 'archer', 'hoplite', 'horseman'];
      const ids = Array.from({ length: 3 + (seed % 9) }, (_, i) =>
        addUnit(s, types[i % 4], take()),
      );
      const before = new Map(ids.map((id) => [id, distance(unitOf(s, id).hex, target)]));
      const r = applyAction(s, { type: 'setGroupOrder', unitIds: ids, to: target });
      if (!r.ok) continue;
      let state = r.state;
      for (let i = 0; i < 30 && state.units.some((u) => u.order); i++) {
        // A passive enemy never fights back here; only the walking matters.
        state = run(state, { type: 'endTurn' }).state;
      }
      expect({ seed, open: state.units.filter((u) => u.order).length }).toEqual({ seed, open: 0 });
      for (const id of alive(state, ids)) {
        const hex = unitOf(state, id).hex;
        if (!hexEquals(hex, target)) {
          expect({ seed, id, farther: distance(hex, target) > before.get(id)! }).toEqual({
            seed,
            id,
            farther: false,
          });
        }
      }
    }
  }, 20000);
});
